import { randomUUID } from 'node:crypto'
import {
    SessionManager,
    type AgentSessionRuntime,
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
    // 输入钩子和鉴权期间 Pi 仍可能处于空闲状态，必须记住此时收到的取消请求。
    private cancelled = false
    // count 限制 SQLite 追加范围，leaf 决定关闭钩子写入的条目应该接在哪个父节点下。
    private discardedStart?: { count: number; leaf: string | null }
    private clearing = false
    private committed: number
    private writes = Promise.resolve()
    private failure?: Error
    private unsubscribe?: () => void
    private emit!: (event: AgentEvent) => void

    constructor(
        private readonly sessionId: string,
        private readonly runtime: AgentSessionRuntime,
        private readonly store: SessionStore,
        history?: StoredSessionEntries
    ) {
        this.committed = history?.entries.length ?? 0
        this.messages = projectSessionEntriesToMessages(history?.entries ?? [])
        this.mapper = new PiEventMapper(sessionId)
    }

    private get agent() {
        return this.runtime.session
    }

    private get manager() {
        return this.agent.sessionManager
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
                const end = this.discardedStart?.count ?? this.manager.getEntryCount()
                if (this.failure || end === this.committed) return
                const entries = this.manager.getEntries().slice(this.committed, end).map(this.serialize)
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
            if (this.finished || this.cancelled) throw new StateConflictError('Run already ended')
            this.submitting = { id: randomUUID(), delivery, text }
            try {
                if (delivery === 'steer') {
                    await this.agent.steer(text)
                } else {
                    await this.agent.followUp(text)
                }
            } finally {
                this.submitting = undefined
            }
        })
    }

    private onEvent = (event: AgentSessionEvent): void => {
        // 续聊可能先压缩历史，再触发 preflightResult。压缩控制器到此时才可取消。
        if (event.type === 'compaction_start' && this.cancelled) {
            this.agent.abortCompaction()
        }
        // Pi 仍会发送被取消的首轮消息事件。只保留队列变化，用于退回未消费的草稿。
        if (this.discardedStart && event.type !== 'queue_update') {
            return
        }
        const sessionId = this.sessionId
        if (event.type === 'queue_update') {
            // 中止时 clearQueue 也会触发队列缩短，不能把待退回草稿的消息误判为已出队。
            if (this.clearing) {
                return
            }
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
            await this.agent.prompt(prompt, {
                preflightResult: (state) => {
                    if (state !== 'started' || !this.cancelled) return
                    // Pi 启动时会重置取消标记。在首条消息追加前记录边界，并在 agent_start 前再次中止。
                    this.discardedStart = {
                        count: this.manager.getEntryCount(),
                        leaf: this.manager.getLeafId()
                    }
                    // abort() 等待本轮空闲，不能在本轮启动回调里等待它完成。
                    void this.agent.abort().catch(() => undefined)
                }
            })
        } catch (error) {
            if (!this.cancelled) {
                throw error
            }
        } finally {
            this.finished = true
            // 已进入提交区的请求仍可能触发入队事件，等它们结束后再停止跟踪队列。
            await this.submissions.run(() => undefined)
            this.unsubscribe?.()
        }
        if (this.failure) throw this.failure
        if (this.cancelled) return 'aborted'
        if (this.mapper.lastStopReason === 'error')
            throw new Error(this.mapper.lastErrorMessage || 'Agent execution failed')
        return this.mapper.lastStopReason === 'aborted' ? 'aborted' : 'idle'
    }

    takeRemaining(): SessionQueue {
        const remaining = this.pending.splice(0)
        this.agent.clearQueue()
        return remaining
    }

    abort(): void {
        if (this.finished || this.cancelled) return
        this.cancelled = true
        this.clearing = true
        this.agent.clearQueue()
        this.clearing = false
        void this.agent.abort().catch(() => undefined)
    }

    private async closeRuntime(): Promise<void> {
        try {
            if (this.discardedStart) {
                // Pi 会话树只追加不删除。先写完边界前的条目，再回到原叶子并让写入游标跳过废弃分支。
                this.checkpoint()
                await this.writes
                const { leaf } = this.discardedStart
                if (leaf) {
                    this.manager.branch(leaf)
                }
                else this.manager.resetLeaf()
                this.committed = this.manager.getEntryCount()
                this.discardedStart = undefined
            }
        } finally {
            await this.runtime.dispose()
        }
    }

    async dispose(): Promise<void> {
        try {
            await this.closeRuntime()
        } finally {
            // session_shutdown 可以异步追加条目，最后一次落库必须等它结束。初始化失败时可能尚未建会话。
            if (this.finished) {
                this.checkpoint()
                await this.writes
                if (this.failure) {
                    throw this.failure
                }
            }
        }
    }
}
