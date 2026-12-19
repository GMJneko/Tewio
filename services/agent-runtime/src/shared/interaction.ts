import type { InteractionReplyRequest, InteractionRequest } from '@tewio/protocol'

export type InteractionOutcome =
    | { status: 'replied'; reply: InteractionReplyRequest }
    | { status: 'cancelled'; reason?: string }

/**
 * HITL 交互门对工具侧暴露的契约。extensions 只依赖此接口，具体实现（`engine/interaction-gate.ts`）
 * 由 SessionExecutions 为本轮创建，通过 PiHost 注入工具，避免 extensions 反向依赖 engine。
 */
export interface InteractionRequester {
    request(req: InteractionRequest, signal?: AbortSignal): Promise<InteractionOutcome>
}
