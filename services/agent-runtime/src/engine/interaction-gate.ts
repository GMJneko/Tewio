import type { AgentEvent, InteractionReplyRequest, InteractionRequest } from '@tewio/protocol'
import { InvalidInputError, NotFoundError } from '../shared/errors.ts'
import type { InteractionOutcome, InteractionRequester } from '../shared/interaction.ts'

interface PendingEntry {
    request: InteractionRequest
    resolve: (outcome: InteractionOutcome) => void
    cleanup: () => void
}

/** 单轮交互门。工具提交请求后挂起，回复、中止和信号取消都只结算一次。 */
export class InteractionGate implements InteractionRequester {
    private readonly pending = new Map<string, PendingEntry>()

    constructor(private readonly emit: (event: AgentEvent) => void) {}

    get hasPending(): boolean {
        return this.pending.size > 0
    }

    get requests(): InteractionRequest[] {
        return Array.from(this.pending.values(), (entry) => entry.request)
    }

    request(interaction: InteractionRequest, signal?: AbortSignal): Promise<InteractionOutcome> {
        if (signal?.aborted) {
            return Promise.resolve({ status: 'cancelled', reason: 'Execution aborted' })
        }

        return new Promise<InteractionOutcome>((resolve) => {
            const onAbort = () => this.cancel(interaction.id, 'Execution aborted')
            this.pending.set(interaction.id, {
                request: interaction,
                resolve,
                cleanup: () => signal?.removeEventListener('abort', onAbort)
            })
            signal?.addEventListener('abort', onAbort, { once: true })
            this.emit({
                type: 'interaction.requested',
                created: Date.now(),
                data: { sessionId: interaction.session_id, interaction }
            })
        })
    }

    reply(interactionId: string, reply: InteractionReplyRequest): void {
        this.settle(interactionId, { status: 'replied', reply })
    }

    cancel(interactionId: string, reason?: string): void {
        this.settle(interactionId, { status: 'cancelled', reason })
    }

    cancelAll(reason: string): void {
        for (const id of this.pending.keys()) this.cancel(id, reason)
    }

    private settle(interactionId: string, outcome: InteractionOutcome): void {
        const entry = this.pending.get(interactionId)
        if (!entry) throw new NotFoundError(`Interaction '${interactionId}' not found`)
        const { session_id: sessionId, kind } = entry.request
        if (outcome.status === 'replied' && kind !== outcome.reply.kind) {
            throw new InvalidInputError(
                `Interaction '${interactionId}' expects kind '${kind}', got '${outcome.reply.kind}'`
            )
        }
        this.pending.delete(interactionId)
        entry.cleanup()
        const data = { sessionId, interactionId, kind }
        if (outcome.status === 'replied') {
            this.emit({ type: 'interaction.replied', created: Date.now(), data })
        } else {
            this.emit({
                type: 'interaction.cancelled',
                created: Date.now(),
                data: outcome.reason ? { ...data, reason: outcome.reason } : data
            })
        }
        entry.resolve(outcome)
    }
}
