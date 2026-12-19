/** 当前视图只保留一个读取者。快照、游标和 SSE 订阅共享中止信号。 */
import type { SessionMessage, SessionSummary } from '@renderer/sdk/runtime-types'
import { useConnectionStore } from '../connection-store'
import type { SessionAccess } from './state'
import type { createSessionList } from './list'
import type { createSessionDrafts } from './drafts'
import { createEventBuffer } from './events'
import { RuntimeApiError, type RuntimeClient } from '@renderer/sdk/runtime-client'
interface SessionReader {
  client: RuntimeClient
  current: () => boolean
  fail: (error: unknown) => void
  watch: (executionId: string, seq: number) => void
}

function upsertSessionSummary(
  sessions: readonly SessionSummary[],
  latest: SessionSummary
): SessionSummary[] {
  const index = sessions.findIndex((s) => s.session_id === latest.session_id)
  if (index === -1) return [latest, ...sessions]
  const next = sessions.slice()
  next[index] = latest
  return next
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((v, i) => deepEqual(v, b[i]))
    )
  }
  const left = a as Record<string, unknown>
  const right = b as Record<string, unknown>
  for (const key of Object.keys(left)) {
    if (!deepEqual(left[key], right[key])) return false
  }
  for (const key of Object.keys(right)) {
    if (right[key] !== undefined && !(key in left)) return false
  }
  return true
}

/** 合并快照消息时复用未变化的旧引用，避免历史轮次和滚动监听因整组替换而无效重算。 */
function reconcileMessages(
  prev: readonly SessionMessage[],
  next: SessionMessage[]
): SessionMessage[] {
  let changed = prev.length !== next.length
  const merged = next.map((message, index) => {
    const existing = prev[index]
    if (existing && deepEqual(existing, message)) return existing
    changed = true
    return message
  })
  return changed ? merged : (prev as SessionMessage[])
}

export function createSessionStream(
  access: SessionAccess,
  list: ReturnType<typeof createSessionList>,
  { restore }: ReturnType<typeof createSessionDrafts>
) {
  const { set, get } = access
  const { fetchSessions, syncBackgroundPolling } = list
  let viewEpoch = 0
  let activeAbortController: AbortController | null = null
  const isCurrentView = (epoch: number, sessionId: string): boolean =>
    viewEpoch === epoch && get().activeSessionId === sessionId

  const { clear, enqueueEvent, flushBufferedEvents } = createEventBuffer(
    access,
    isCurrentView,
    restore
  )
  const cancelActiveStream = (): void => {
    if (activeAbortController) {
      activeAbortController.abort()
      activeAbortController = null
    }

    clear()
  }
  /**
   * 为当前视图创建 SessionReader，用于读取会话快照和订阅 SSE。创建时会取消上一次订阅。
   * Runtime 尚未连接或视图已切换时返回 undefined。
   */
  const sessionReader = (sessionId: string, epoch: number): SessionReader | undefined => {
    const client = useConnectionStore.getState().client
    if (!client || !isCurrentView(epoch, sessionId)) return
    cancelActiveStream()
    const controller = new AbortController()
    activeAbortController = controller
    const current = (): boolean => !controller.signal.aborted && isCurrentView(epoch, sessionId)
    const fail = (error: unknown): void => {
      if (!current()) return
      set({
        loadingSession: false,
        isStreaming: false,
        outgoingPrompt: null,
        error: error instanceof Error ? error.message : String(error)
      })
      void fetchSessions(false)
    }
    const watch = (executionId: string, seq: number): void => {
      if (!current()) return
      void client.streamSessionEvents(sessionId, {
        executionId,
        afterSeq: seq,
        signal: controller.signal,
        onEvent: (event) => {
          if (!current()) return
          enqueueEvent(epoch, sessionId, event)
          if (event.event.type.startsWith('interaction.')) void fetchSessions(false)
        },
        onError: (error) => {
          if (!current()) return
          if (error instanceof RuntimeApiError && error.code === 'resync_required') {
            void syncSession(sessionId, epoch)
          } else fail(error)
        },
        onDone: () => {
          if (!current()) return
          flushBufferedEvents(epoch, sessionId)
          void syncSession(sessionId, epoch)
          void fetchSessions(false)
        }
      })
    }
    return { client, current, fail, watch }
  }

  const syncSession = async (sessionId: string, epoch: number): Promise<void> => {
    const reader = sessionReader(sessionId, epoch)
    if (!reader) return
    const { client, current, fail, watch } = reader
    try {
      const beforeRename = list.renameSeq
      const snapshot = await client.snapshot(sessionId)
      if (!current()) return
      const { session, executionId, seq, queue, pendingInteractions, returned } = snapshot
      const { afterMessageId } = get()
      const boundary = afterMessageId
        ? snapshot.messages.findIndex((m) => m.id === afterMessageId)
        : -1
      if (afterMessageId && boundary < 0) throw Error('找不到临时会话的起始回复')
      const messages = afterMessageId ? snapshot.messages.slice(boundary + 1) : snapshot.messages
      restore(sessionId, returned)
      set((state) => ({
        messages: reconcileMessages(state.messages, messages),
        queue,
        pendingInteractions,
        notice: null,
        loadingSession: false,
        isStreaming: !!executionId,
        // 游标重同步时，若仍在准备输入且快照尚无本轮消息，继续显示临时气泡。
        outgoingPrompt:
          executionId &&
          state.outgoingPrompt &&
          !messages.slice(state.messages.length).some((m) => m.type === 'user')
            ? state.outgoingPrompt
            : null,
        // 重命名期间返回的旧快照仍可恢复消息和游标，但不能回写旧标题。
        sessions:
          session.kind === 'ephemeral' ||
          (beforeRename !== list.renameSeq &&
            state.sessions.some((item) => item.session_id === sessionId))
            ? state.sessions
            : upsertSessionSummary(state.sessions, session)
      }))
      syncBackgroundPolling()
      if (executionId) watch(executionId, seq)
    } catch (error) {
      fail(error)
    }
  }

  function reset(): void {
    viewEpoch++
    cancelActiveStream()
  }
  function disconnect(): void {
    reset()
    list.invalidate()
  }

  function connectionChanged(): void {
    disconnect()
    const { activeSessionId } = get()
    if (!useConnectionStore.getState().client) {
      set({ isStreaming: false, loadingSession: false })
      return
    }
    void fetchSessions(true)
    if (activeSessionId) {
      set({ loadingSession: true, error: null })
      void syncSession(activeSessionId, viewEpoch)
    }
  }

  return {
    reset,
    disconnect,
    connectionChanged,
    isCurrentView,
    syncSession,
    sessionReader,
    get epoch() {
      return viewEpoch
    }
  }
}
