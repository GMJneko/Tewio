/** 管理列表请求、轮询与摘要写入。创建分支、重命名和删除使之前发出的列表请求失效。 */
import { useConnectionStore, requireClient, isConnected } from '../connection-store'
import { useWorkspaceStore } from '../workspace-store'
import { isActiveStatus, type SessionAccess, type SessionStoreState } from './state'
const BACKGROUND_POLL_INTERVAL_MS = 2000

export function createSessionList({ set, get }: SessionAccess) {
  let refreshSeq = 0
  let renameSeq = 0
  let pollTimer: ReturnType<typeof setTimeout> | null = null
  const clearPollTimer = (): void => {
    if (pollTimer !== null) {
      clearTimeout(pollTimer)
      pollTimer = null
    }
  }

  const hasActiveSessions = (): boolean => {
    const state = get()
    // 主对话的 SSE 可能先于标题请求结束，此时仍需轮询列表才能收到最终标题。
    return (
      state.isStreaming ||
      Object.keys(state.submittingSessionIds).length > 0 ||
      state.sessions.some((s) => s.title_pending || isActiveStatus(s.status))
    )
  }

  const syncBackgroundPolling = (): void => {
    const client = useConnectionStore.getState().client
    if (get().afterMessageId || !client || !hasActiveSessions()) {
      clearPollTimer()
      return
    }
    if (pollTimer !== null) return
    pollTimer = setTimeout(() => {
      pollTimer = null
      void fetchSessions(false)
    }, BACKGROUND_POLL_INTERVAL_MS)
  }

  const fetchSessions = async (reportError: boolean): Promise<void> => {
    const client = useConnectionStore.getState().client
    if (get().afterMessageId || !client) {
      clearPollTimer()
      return
    }
    const seq = ++refreshSeq
    try {
      const sessions = await client.listSessions({ limit: 100 })
      if (seq !== refreshSeq) return
      set({ sessions })
      const dirs = sessions.map((s) => s.workspace_dir).filter(Boolean)
      if (dirs.length > 0) {
        useWorkspaceStore.getState().registerWorkspaces(dirs)
      }
    } catch (err) {
      if (reportError && seq === refreshSeq) {
        set({ error: err instanceof Error ? err.message : String(err) })
      }
    } finally {
      syncBackgroundPolling()
    }
  }

  const actions: Pick<SessionStoreState, 'refreshSessions' | 'renameSession' | 'deleteSession'> = {
    refreshSessions: () => fetchSessions(true),

    /** 重命名指定会话并更新会话列表。使写入前发出的列表请求失效；仅更新目标行，不切换当前会话或中断 SSE。 */
    renameSession: async (sessionId, title) => {
      const client = requireClient()
      const summary = await client.renameSession(sessionId, { title })
      if (!isConnected(client)) throw Error('连接已变更，请重新检查会话名称')
      refreshSeq += 1
      renameSeq += 1
      set((state) => ({
        sessions: state.sessions.map((item) => (item.session_id === sessionId ? summary : item))
      }))
      syncBackgroundPolling()
    },

    /** 删除指定会话并从会话列表移除。删除成功后清理对应草稿，仅在用户仍停留于被删会话时重置工作区视图。 */
    deleteSession: async (sessionId) => {
      const client = requireClient()
      await client.deleteSession(sessionId)
      if (!isConnected(client)) throw Error('连接已变更，请重新检查会话')
      refreshSeq += 1
      if (get().activeSessionId === sessionId) get().startNewTask()
      set((state) => {
        const drafts = { ...state.drafts }
        delete drafts[sessionId]
        return { drafts, sessions: state.sessions.filter((item) => item.session_id !== sessionId) }
      })
      syncBackgroundPolling()
    }
  }
  return {
    actions,
    async fork(sessionId: string, messageId?: string) {
      const client = requireClient()
      const branch = await client.forkSession(sessionId, { message_id: messageId })
      if (!isConnected(client)) throw Error('连接已变更，请重新检查会话列表')
      refreshSeq++
      set(({ sessions }) => ({
        sessions: [branch, ...sessions.filter((item) => item.session_id !== branch.session_id)]
      }))
      return branch
    },
    fetchSessions,
    syncBackgroundPolling,
    get renameSeq() {
      return renameSeq
    },
    invalidate() {
      refreshSeq++
      clearPollTimer()
    }
  }
}
