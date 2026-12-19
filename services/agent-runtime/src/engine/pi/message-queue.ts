import { randomUUID } from 'node:crypto'
import type { AgentSessionEvent, AgentSessionRuntime } from '@earendil-works/pi-coding-agent'
import type { PendingQueue, QueuedMessage, SessionQueue, UserInput } from '@tewio/protocol'
import { SerialLock } from '../../shared/async.ts'
import { StateConflictError } from '../../shared/errors.ts'
import { compactRequest, prepareInput } from './commands.ts'

export type InputState = 'open' | 'closing' | 'cancelled'

export function piImages(input: UserInput) {
    return input.images?.map((image) => ({ type: 'image' as const, ...image }))
}

/** 跟踪一轮内的可编辑草稿和 Pi 已接受的消息，串行提交、引导和取回操作。 */
export class PiMessageQueue {
    private readonly submissions = new SerialLock()
    // 同一条消息保留两种顺序：中止按提交顺序退回，Pi 按实际入队顺序分通道消费。
    private readonly remaining = new Map<string, QueuedMessage>()
    private readonly queued = new Set<QueuedMessage>()

    constructor(
        private readonly runtime: AgentSessionRuntime,
        private readonly state: () => InputState,
        private readonly publishQueue: () => void
    ) {}

    private get agent() {
        return this.runtime.session
    }

    get snapshot(): PendingQueue {
        const queued = [...this.queued].sort(
            (left, right) => Number(right.delivery === 'steer') - Number(left.delivery === 'steer')
        )
        const pending = [...this.remaining.values()].filter((item) => !this.queued.has(item))
        return [...queued, ...pending].map((item) => ({
            id: item.id,
            text: item.text,
            commandSource: item.commandSource,
            delivery: item.delivery,
            state: this.queued.has(item) ? 'queued' : 'pending',
            ...(item.images?.length ? { imageCount: item.images.length } : {})
        }))
    }

    /**
     * 向当前轮次提交插话或追加消息，保留已入队消息的原文以便中止时退回。
     * Extension 命令立即执行。运行已结束、已取消或请求手动压缩时抛出 StateConflictError。
     */
    enqueue(delivery: QueuedMessage['delivery'] | 'pending', input: UserInput): Promise<void> {
        return this.submissions.run(async () => {
            if (this.state() !== 'open') throw new StateConflictError('Execution already ended')
            const prepared = prepareInput(this.agent, input)
            if (compactRequest(prepared.text)) {
                throw new StateConflictError('请等待当前任务结束后再压缩上下文')
            }
            // Pi 的 steer() 和 followUp() 拒绝接收 Extension 命令，须交给 prompt() 立即执行。
            if (prepared.commandSource === 'extension') {
                await this.agent.prompt(prepared.text)
                return
            }
            const item: QueuedMessage = {
                id: randomUUID(),
                delivery: delivery === 'pending' ? 'follow_up' : delivery,
                ...prepared
            }
            if (delivery === 'pending') {
                this.remaining.set(item.id, item)
                this.publishQueue()
            } else {
                await this.deliver(item, delivery)
            }
        })
    }

    private pending(id: string): QueuedMessage {
        const item = this.remaining.get(id)
        if (this.state() !== 'open' || !item || this.queued.has(item)) {
            throw new StateConflictError('消息已投递或已不在待发区')
        }
        return item
    }

    /** 引导保留原 ID，不重复提交原文或执行两次输入钩子。 */
    steerPending(id: string): Promise<void> {
        return this.submissions.run(() => this.deliver(this.pending(id), 'steer'))
    }

    removePending(id: string): Promise<QueuedMessage> {
        return this.submissions.run(() => {
            const item = this.pending(id)
            this.remaining.delete(id)
            this.publishQueue()
            return item
        })
    }

    /** 每次正常收尾只交给 Pi 一条。被扩展直接处理的输入不会触发新一轮，继续取下一条。 */
    deliverNext(): Promise<void> {
        return this.submissions.run(async () => {
            for (const item of this.remaining.values()) {
                if (this.state() !== 'open' || this.agent.pendingMessageCount) return
                if (!this.queued.has(item)) await this.deliver(item, 'follow_up')
            }
        })
    }

    private async deliver(item: QueuedMessage, delivery: QueuedMessage['delivery']): Promise<void> {
        const result =
            delivery === 'steer'
                ? await this.agent.steer(item.text, piImages(item))
                : await this.agent.followUp(item.text, piImages(item))
        if (result === 'handled') {
            if (this.remaining.delete(item.id)) this.publishQueue()
            return
        }
        item.delivery = delivery
        this.remaining.set(item.id, item)
        this.queued.add(item)
        // 中止时立即清空 Pi 队列。正常收尾要等事件退订后再清空，否则通道缩短会被误认为消费。
        if (this.state() === 'cancelled') this.agent.clearQueue()
        else this.publishQueue()
    }

    /** Pi 1.10 先缩短一个通道再发用户 message_start。按通道 FIFO 交接 ID，忽略新增通知。 */
    consume(
        event: Extract<AgentSessionEvent, { type: 'queue_update' }>
    ): QueuedMessage | undefined {
        if (event.steering.length + event.followUp.length >= this.queued.size) return
        const identities = [...this.queued]
        const steering = identities.filter((item) => item.delivery === 'steer').length
        const delivery = event.steering.length < steering ? 'steer' : 'follow_up'
        const item = identities.find((item) => item.delivery === delivery)
        if (!item) throw new Error('Pi queue channel does not match the submitted messages')
        this.queued.delete(item)
        this.remaining.delete(item.id)
        this.publishQueue()
        return item
    }

    /** 等待已进入提交区的输入钩子结束，再退回尚未消费的原文。 */
    drain(): Promise<void> {
        return this.submissions.run(() => undefined)
    }

    takeRemaining(): SessionQueue {
        this.agent.clearQueue()
        const items = [...this.remaining.values()]
        this.remaining.clear()
        this.queued.clear()
        return items
    }
}
