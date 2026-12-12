import { randomUUID } from 'node:crypto'
import {
    SessionManager,
    type AgentSession,
    type AgentSessionEvent,
    type SessionEntry
} from '@earendil-works/pi-coding-agent'
import {
    applyTranscriptEvent,
    type AgentEvent,
    type QueuedMessage,
    type SessionQueue
} from '@tewio/protocol'
import { SerialLock } from '../shared/async.ts'
import { StateConflictError } from '../shared/errors.ts'
import type {
    StoredSessionEntries,
    StoredSessionEntry,
    SessionStore
} from '../storage/session-store.ts'
import { PiEventMapper } from './pi-event-mapper.ts'
import { extractUserText, projectSessionEntriesToMessages } from './pi-message-mapper.ts'

export function restoreManager(
    sessionId: string,
    workspace: string,
    history?: StoredSessionEntries
): SessionManager {
    return SessionManager.inMemory(
        workspace,
        { id: sessionId },
        history && [
            JSON.parse(history.header),
            ...history.entries.map((entry) => JSON.parse(entry.payload))
        ]
    )
}

export class PiSession {
    readonly messages
    private readonly mapper: PiEventMapper
    // Pi 事件与会话树条目共享消息对象，按对象关联实时 ID，避免相同文本的消息串号。
    private readonly ids = new WeakMap<object, string>()
    private readonly submissions = new SerialLock()
    private readonly pending: SessionQueue = []
    private readonly delivering: SessionQueue = []
    private submitting?: QueuedMessage
    private finished = false
    private clearing = false
    private committed: number
    private writes = Promise.resolve()
    private failure?: Error
    private unsubscribe?: () => void
    private emit!: (event: AgentEvent) => void

    constructor(
        private readonly sessionId: string,
        private readonly agent: AgentSession,
        private readonly manager: SessionManager,
        private readonly store: SessionStore,
        history?: StoredSessionEntries
    ) {
        this.committed = history?.entries.length ?? 0
        this.messages = projectSessionEntriesToMessages(history?.entries ?? [])
        this.mapper = new PiEventMapper(sessionId)
    }

    private serialize = (entry: SessionEntry): StoredSessionEntry => ({
        id: entry.id,
        type: entry.type,
        parentId: entry.parentId,
        timestamp: entry.timestamp,
        payload: JSON.stringify(entry),
        messageId: this.ids.get(entry.type === 'message' ? entry.message : entry) ?? null,
        title: entry.type === 'session_info' ? entry.name?.trim() : undefined
    })

    async initialize(workspaceDir: string, title: string, existing: boolean): Promise<void> {
        const entries = this.manager.getEntries().slice(this.committed).map(this.serialize)
        if (!existing) {
            await this.store.create({
                sessionId: this.sessionId,
                workspaceDir,
                title,
                header: JSON.stringify(this.manager.getHeader()),
                entries
            })
        } else if (entries.length) {
            await this.store.appendEntries(this.sessionId, entries)
        }
        this.committed += entries.length
    }

    checkpoint(): void {
        // 在前一批提交后再取增量，避免相邻事件读到同一起点。只有成功写入才推进游标。
        this.writes = this.writes
            .then(async () => {
                if (this.failure || this.manager.getEntryCount() === this.committed) return
                const entries = this.manager.getEntries().slice(this.committed).map(this.serialize)
                await this.store.appendEntries(this.sessionId, entries)
                this.committed += entries.length
            })
            .catch((error) => {
                this.failure = new Error(`Session persistence failed: ${String(error)}`)
                void this.agent.abort().catch(() => undefined)
            })
    }

    get queue(): SessionQueue {
        return this.pending
            .slice()
            .sort(
                (left, right) =>
                    Number(right.delivery === 'steer') - Number(left.delivery === 'steer')
            )
    }

    enqueue(delivery: QueuedMessage['delivery'], text: string): Promise<void> {
        return this.submissions.run(async () => {
            if (this.finished) throw new StateConflictError('Run already ended')
            this.submitting = { id: randomUUID(), delivery, text }
            try {
                if (delivery === 'steer') await this.agent.steer(text)
                else await this.agent.followUp(text)
            } finally {
                this.submitting = undefined
            }
        })
    }

    private onEvent = (event: AgentSessionEvent): void => {
        const sessionId = this.sessionId
        if (event.type === 'queue_update') {
            // 中止时 clearQueue 也会触发队列缩短，不能把待退回草稿的消息误判为已出队。
            if (this.clearing) return
            for (const delivery of ['steer', 'follow_up'] as const) {
                const size = delivery === 'steer' ? event.steering.length : event.followUp.length
                const count = this.pending.filter((item) => item.delivery === delivery).length
                if (size > count && this.submitting?.delivery === delivery)
                    this.pending.push(this.submitting)
                // Pi 先通知出队，再发用户 message_start。按各自队列的顺序传递 ID，后者才进入时间线。
                for (let remaining = count; remaining > size; remaining--) {
                    const index = this.pending.findIndex((item) => item.delivery === delivery)
                    this.delivering.push(...this.pending.splice(index, 1))
                }
            }
            this.emit({
                type: 'session.queue.updated',
                created: Date.now(),
                data: { sessionId, queue: this.queue }
            })
        }
        if (event.type === 'message_start' && event.message.role === 'user') {
            const item = this.delivering.shift()
            const messageId = item?.id ?? randomUUID()
            this.ids.set(event.message, messageId)
            this.publish({
                type: 'session.user.submitted',
                created: event.message.timestamp,
                data: {
                    sessionId,
                    messageId,
                    text: extractUserText(event.message.content),
                    delivery: item?.delivery ?? 'prompt'
                }
            })
        }
        for (const mapped of this.mapper.map(event)) {
            if (mapped.type === 'session.step.ended' && event.type === 'message_end') {
                this.ids.set(event.message, mapped.data.messageId)
            }
            if (mapped.type === 'session.compaction.ended' && mapped.data.summary) {
                const entry = this.manager
                    .getEntries()
                    .findLast((entry) => entry.type === 'compaction')
                if (entry) this.ids.set(entry, mapped.data.messageId)
            }
            this.publish(mapped)
        }
        if (
            event.type === 'message_end' ||
            event.type === 'turn_end' ||
            event.type === 'compaction_end'
        )
            this.checkpoint()
    }

    private publish(event: AgentEvent): void {
        applyTranscriptEvent(this.messages, event)
        this.emit(event)
    }

    async run(prompt: string, emit: (event: AgentEvent) => void): Promise<'idle' | 'aborted'> {
        this.emit = emit
        this.unsubscribe = this.agent.subscribe(this.onEvent)
        try {
            await this.agent.prompt(prompt)
        } finally {
            this.finished = true
            // 等待已经进入提交区的插话或追加请求结束，再做最后一次持久化。
            await this.submissions.run(() => undefined)
            this.checkpoint()
            await this.writes
        }
        if (this.failure) throw this.failure
        if (this.mapper.lastStopReason === 'error')
            throw new Error(this.mapper.lastErrorMessage || 'Agent execution failed')
        return this.mapper.lastStopReason === 'aborted' ? 'aborted' : 'idle'
    }

    takeRemaining(): SessionQueue {
        const remaining = this.pending.splice(0)
        this.unsubscribe?.()
        this.agent.clearQueue()
        return remaining
    }

    abort(): Promise<void> {
        this.finished = true
        this.clearing = true
        this.agent.clearQueue()
        this.clearing = false
        return this.agent.abort()
    }

    dispose(): void {
        this.unsubscribe?.()
        this.agent.dispose()
    }
}
