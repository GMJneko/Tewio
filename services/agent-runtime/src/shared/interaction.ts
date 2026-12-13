import type { InteractionReplyRequest, InteractionRequest } from '@tewio/protocol'

export type InteractionOutcome =
    | { status: 'replied'; reply: InteractionReplyRequest }
    | { status: 'cancelled'; reason?: string }

/**
 * HITL 交互门对工具侧暴露的契约。extensions 只依赖此接口，具体实现（`engine/interaction-gate.ts`）
 * 由组装根注入，避免 extensions 反向依赖 engine（engine 本身依赖 extensions）。
 */
export interface InteractionRequester {
    request(req: InteractionRequest, signal?: AbortSignal): Promise<InteractionOutcome>
}
