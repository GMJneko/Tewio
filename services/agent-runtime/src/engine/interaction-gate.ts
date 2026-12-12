import type {
    InteractionKind,
    InteractionReplyRequest,
    InteractionRequest
} from '@tewio/protocol'
import { InvalidInputError, NotFoundError } from '../shared/errors.ts'

export type InteractionOutcome =
    | { status: 'replied'; reply: InteractionReplyRequest }
    | { status: 'cancelled'; reason?: string }

export interface InteractionGateListener {
    onRequested(request: InteractionRequest): void
    onReplied(sessionId: string, interactionId: string, kind: InteractionKind): void
    onCancelled(sessionId: string, interactionId: string, kind: InteractionKind, reason?: string): void
}

interface PendingEntry {
    request: InteractionRequest
    resolve: (outcome: InteractionOutcome) => void
    cleanup: () => void
}

/**
 * 统一 HITL 交互门（支持 AskUserQuestion 与预留的 permission 审批）：
 * 工具或钩子调用 `request()` 挂起等待；外部 HTTP 路由调用 `reply()` / `cancel()` 或会话中止时立即唤醒。
 */
export class InteractionGate {
    private readonly pending = new Map<string, PendingEntry>()
    private readonly listeners = new Set<InteractionGateListener>()

    public subscribe(listener: InteractionGateListener): () => void {
        this.listeners.add(listener)
        return () => {
            this.listeners.delete(listener)
        }
    }

    public hasPending(sessionId: string): boolean {
        for (const entry of this.pending.values()) {
            if (entry.request.session_id === sessionId) return true
        }
        return false
    }

    public requests(sessionId: string): InteractionRequest[] {
        return Array.from(this.pending.values(), entry => entry.request)
            .filter(request => request.session_id === sessionId)
    }

    public request(
        req: InteractionRequest,
        signal?: AbortSignal
    ): Promise<InteractionOutcome> {
        if (signal?.aborted) {
            return Promise.resolve({ status: 'cancelled', reason: 'Run aborted' })
        }

        return new Promise<InteractionOutcome>((resolve) => {
            const onAbort = (): void => {
                if (!this.pending.has(req.id)) return
                this.pending.delete(req.id)
                cleanup()
                for (const l of this.listeners) {
                    l.onCancelled(req.session_id, req.id, req.kind, 'Run aborted')
                }
                resolve({ status: 'cancelled', reason: 'Run aborted' })
            }

            const cleanup = (): void => {
                signal?.removeEventListener('abort', onAbort)
            }

            this.pending.set(req.id, { request: req, resolve, cleanup })
            signal?.addEventListener('abort', onAbort, { once: true })

            for (const l of this.listeners) {
                l.onRequested(req)
            }
        })
    }

    public reply(sessionId: string, interactionId: string, reply: InteractionReplyRequest): void {
        const entry = this.pending.get(interactionId)
        if (!entry || entry.request.session_id !== sessionId) {
            throw new NotFoundError(`Interaction '${interactionId}' not found`)
        }
        if (entry.request.kind !== reply.kind) {
            throw new InvalidInputError(
                `Interaction '${interactionId}' expects kind '${entry.request.kind}', got '${reply.kind}'`
            )
        }
        this.pending.delete(interactionId)
        entry.cleanup()
        for (const l of this.listeners) {
            l.onReplied(sessionId, interactionId, entry.request.kind)
        }
        entry.resolve({ status: 'replied', reply })
    }

    public cancel(sessionId: string, interactionId: string, reason?: string): void {
        const entry = this.pending.get(interactionId)
        if (!entry || entry.request.session_id !== sessionId) {
            throw new NotFoundError(`Interaction '${interactionId}' not found`)
        }
        this.pending.delete(interactionId)
        entry.cleanup()
        for (const l of this.listeners) {
            l.onCancelled(sessionId, interactionId, entry.request.kind, reason)
        }
        entry.resolve({ status: 'cancelled', reason })
    }

    public cancelAllForSession(sessionId: string, reason?: string): void {
        for (const [id, entry] of Array.from(this.pending.entries())) {
            if (entry.request.session_id !== sessionId) continue
            this.pending.delete(id)
            entry.cleanup()
            for (const l of this.listeners) {
                l.onCancelled(sessionId, id, entry.request.kind, reason)
            }
            entry.resolve({ status: 'cancelled', reason })
        }
    }
}
