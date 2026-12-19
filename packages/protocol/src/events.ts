import type { CommandInfo, InteractionKind, InteractionRequest, MessageImage, SessionSummary } from './api'

/** Token usage breakdown normalized across providers. */
export interface TokenUsage {
    input: number
    output: number
    reasoning: number
    cacheRead: number
    cacheWrite: number
    totalTokens: number
}

export interface SessionMessageToolPart {
    type: 'tool'
    id: string
    name: string
    input: Record<string, unknown>
    output: string
    status: 'running' | 'completed' | 'error'
    durationMs?: number
    error?: { message: string }
}

export interface SessionMessageReasoningPart {
    type: 'reasoning'
    text: string
    durationMs?: number
}

export interface SessionMessageTextPart {
    type: 'text'
    text: string
}

export type SessionMessageAssistantPart =
    | SessionMessageReasoningPart
    | SessionMessageTextPart
    | SessionMessageToolPart

export interface UserInput {
    text: string
    images?: MessageImage[]
    /** 命令消息的 text 保留原始调用和参数，来源固定为提交时的命令来源。 */
    commandSource?: CommandInfo['source']
}

export interface SessionMessageUser extends UserInput {
    id: string
    type: 'user'
    created: number
}

export interface SessionMessageAssistant {
    id: string
    type: 'assistant'
    content: SessionMessageAssistantPart[]
    tokens?: TokenUsage
    stopReason?: string
    error?: { message: string }
    created: number
    completed?: number
}

export interface SessionMessageCompaction {
    id: string
    type: 'compaction'
    summary: string
    tokensBefore?: number
    created: number
}

/**
 * Engine-agnostic persisted transcript item returned by `GET /sessions/:id/messages`.
 * Projected deterministically from Pi `session_entries` stored in SQLite.
 */
export type SessionMessage =
    | SessionMessageUser
    | SessionMessageAssistant
    | SessionMessageCompaction

export type UserMessageDelivery = 'prompt' | 'steer' | 'follow_up'

export interface QueuedMessage extends UserInput {
    id: string
    delivery: 'steer' | 'follow_up'
}

export type SessionQueue = QueuedMessage[]

/** 排队期间只展示图片数量，避免每次队列变动都重传所有原图。退回草稿时才携带原图。 */
export type PendingQueue = Array<Omit<QueuedMessage, 'images'> & {
    /** pending 仍可操作，queued 已交给引擎调度。 */
    state: 'pending' | 'queued'
    imageCount?: number
}>

export interface SessionSnapshot {
    session: SessionSummary
    messages: SessionMessage[]
    executionId: string | null
    seq: number
    pendingInteractions: InteractionRequest[]
    queue: PendingQueue
    returned: SessionQueue
}

/**
 * Normalized dotted `<domain>.<subject>.<action>` agent event stream.
 * Produced by `services/agent-runtime` from Pi `AgentSessionEvent` and Tewio HITL lifecycle.
 */
export type AgentEvent =
    | {
          type: 'session.queue.updated'
          created: number
          data: { sessionId: string; queue: PendingQueue }
      }
    | {
          type: 'session.queue.returned'
          created: number
          data: { sessionId: string; queue: SessionQueue }
      }
    | {
          type: 'session.execution.started'
          created: number
          data: { sessionId: string }
      }
    | {
          type: 'session.execution.succeeded'
          created: number
          data: { sessionId: string }
      }
    | {
          type: 'session.execution.failed'
          created: number
          data: { sessionId: string; error: { message: string } }
      }
    | {
          type: 'session.execution.interrupted'
          created: number
          data: { sessionId: string }
      }
    | {
          type: 'session.user.submitted'
          created: number
          data: UserInput & {
              sessionId: string
              messageId: string
              delivery: UserMessageDelivery
          }
      }
    | {
          type: 'session.step.started'
          created: number
          data: { sessionId: string; messageId: string }
      }
    | {
          type: 'session.step.ended'
          created: number
          data: {
              sessionId: string
              messageId: string
              tokens?: TokenUsage
              stopReason?: string
              error?: { message: string }
          }
      }
    | {
          type: 'session.reasoning.started'
          created: number
          data: { sessionId: string; messageId: string; ordinal: number }
      }
    | {
          type: 'session.reasoning.delta'
          created: number
          data: { sessionId: string; messageId: string; ordinal: number; delta: string }
      }
    | {
          type: 'session.reasoning.ended'
          created: number
          data: { sessionId: string; messageId: string; ordinal: number; text: string }
      }
    | {
          type: 'session.text.started'
          created: number
          data: { sessionId: string; messageId: string; ordinal: number }
      }
    | {
          type: 'session.text.delta'
          created: number
          data: { sessionId: string; messageId: string; ordinal: number; delta: string }
      }
    | {
          type: 'session.text.ended'
          created: number
          data: { sessionId: string; messageId: string; ordinal: number; text: string }
      }
    | {
          type: 'session.tool.input.started'
          created: number
          data: { sessionId: string; messageId: string; id: string; name: string }
      }
    | {
          type: 'session.tool.called'
          created: number
          data: {
              sessionId: string
              messageId: string
              id: string
              name: string
              input: Record<string, unknown>
          }
      }
    | {
          type: 'session.tool.progress'
          created: number
          data: { sessionId: string; messageId: string; id: string; name: string; output: string }
      }
    | {
          type: 'session.tool.succeeded'
          created: number
          data: {
              sessionId: string
              messageId: string
              id: string
              name: string
              output: string
              durationMs?: number
          }
      }
    | {
          type: 'session.tool.failed'
          created: number
          data: {
              sessionId: string
              messageId: string
              id: string
              name: string
              output: string
              error: { message: string }
              durationMs?: number
          }
      }
    | {
          type: 'session.compaction.started'
          created: number
          data: { sessionId: string; reason: 'manual' | 'threshold' | 'overflow' }
      }
    | {
          type: 'session.compaction.ended'
          created: number
          data: { sessionId: string; messageId: string; summary?: string; aborted: boolean }
      }
    | {
          type: 'session.compaction.failed'
          created: number
          data: { sessionId: string; error: { message: string } }
      }
    | {
          type: 'session.retry.scheduled'
          created: number
          data: {
              sessionId: string
              attempt: number
              maxAttempts: number
              delayMs: number
              error: { message: string }
          }
      }
    | {
          type: 'session.retry.ended'
          created: number
          data: {
              sessionId: string
              attempt: number
              success: boolean
              error?: { message: string }
          }
      }
    | {
          type: 'interaction.requested'
          created: number
          data: { sessionId: string; interaction: InteractionRequest }
      }
    | {
          type: 'interaction.replied'
          created: number
          data: { sessionId: string; interactionId: string; kind: InteractionKind }
      }
    | {
          type: 'interaction.cancelled'
          created: number
          data: {
              sessionId: string
              interactionId: string
              kind: InteractionKind
              reason?: string
          }
      }

/**
 * Thin SSE replay envelope around normalized `AgentEvent`.
 * `seq` is monotonically increasing per execution so clients can resume via `Last-Event-ID`.
 */
export interface RuntimeEvent {
    executionId: string
    seq: number
    event: AgentEvent
}

export const TERMINAL_EVENT_TYPES = new Set<string>([
    'session.execution.succeeded',
    'session.execution.failed',
    'session.execution.interrupted'
])
