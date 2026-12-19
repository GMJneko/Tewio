/** 一份会话状态，内部模块共用同一对 Zustand 读写操作。 */
import type { StoreApi } from 'zustand'
import type { MessageDraft } from '@renderer/sdk/attachments'
import type { ProjectedTurnItem } from '@renderer/sdk/event-projection'
import type {
  InteractionCancelRequest,
  InteractionReplyRequest,
  InteractionRequest,
  PendingQueue,
  SessionMessage,
  SessionStatus,
  SessionSummary,
  TokenUsage,
  UserInput
} from '@renderer/sdk/runtime-types'
export interface SessionStoreState {
  sessions: SessionSummary[]
  /** 临时分支只展示此回复之后的对话，继承的历史仍由 Runtime 传给模型。 */
  afterMessageId?: string
  /** 分支点之前的消息不在侧聊时间线内，保留其最近一次用量。 */
  inheritedUsage?: TokenUsage | null

  activeSessionId: string | null
  activeWorkspaceDir: string | null
  isStreaming: boolean
  /** 当前视图的临时气泡。只有 Runtime 确认的消息才进入 messages。 */
  outgoingPrompt: { user: UserInput; startedAt: string; failure: string | null } | null
  messages: SessionMessage[]
  queue: PendingQueue
  pendingInteractions: InteractionRequest[]
  notice: Extract<ProjectedTurnItem, { kind: 'notice' }> | null
  drafts: Record<string, MessageDraft>
  setDraft: (input: Partial<Omit<MessageDraft, 'reading'>>) => void
  addAttachments: (files: File[]) => Promise<void>
  loadingSession: boolean
  submittingSessionIds: Record<string, true>
  error: string | null

  disconnect: () => void
  connectionChanged: () => void
  refreshSessions: () => Promise<void>
  renameSession: (sessionId: string, title: string) => Promise<void>
  forkSession: (sessionId: string, messageId?: string) => Promise<void>
  deleteSession: (sessionId: string) => Promise<void>
  startNewTask: () => void
  openSession: (session: SessionSummary) => Promise<void>
  submitPrompt: () => Promise<void>
  queueDraft: () => Promise<void>
  sendSteer: () => Promise<void>
  changePending: (id: string, action: 'steer' | 'withdraw' | 'delete') => Promise<boolean>
  abortActiveTurn: () => Promise<void>
  replyInteraction: (interactionId: string, body: InteractionReplyRequest) => Promise<void>
  cancelInteraction: (interactionId: string, body?: InteractionCancelRequest) => Promise<void>
  clearError: () => void
}

/** 每个视图独立创建初始状态，切换主会话时保留既有草稿。 */
export function emptyView() {
  return {
    activeSessionId: null,
    activeWorkspaceDir: null,
    isStreaming: false,
    outgoingPrompt: null,
    messages: [],
    queue: [],
    pendingInteractions: [],
    notice: null,
    loadingSession: false,
    error: null
  }
}

export interface SessionAccess {
  set: StoreApi<SessionStoreState>['setState']
  get: StoreApi<SessionStoreState>['getState']
}
export function isActiveStatus(status: SessionStatus): boolean {
  return status === 'running' || status === 'waiting_interaction'
}
