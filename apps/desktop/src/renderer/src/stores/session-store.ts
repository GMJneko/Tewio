/** 会话操作的统一入口。列表、草稿和流读取共享单个 Zustand store。 */
import { useComposerPrefsStore } from '@renderer/stores/composer-prefs-store'
import { useNavigationStore } from '@renderer/stores/navigation-store'
import { useWorkspaceStore } from '@renderer/stores/workspace-store'
import { useSettingsStore } from '@renderer/stores/settings-store'
import { useProvidersStore } from '@renderer/stores/providers-store'
import { useConnectionStore, isConnected } from '@renderer/stores/connection-store'
import { create } from 'zustand'
import { assertImageCount, draftText } from '@renderer/sdk/attachments'
import type { RuntimeClient } from '@renderer/sdk/runtime-client'
import { isActiveStatus, type SessionStoreState } from './session/state'
import { createSessionList } from './session/list'
import { createSessionDrafts } from './session/drafts'
import { createSessionStream } from './session/stream'
import { resolveActiveModel } from '@renderer/sdk/model-selection'
function createSessionId(): string {
  return `ses_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`
}

function omitSessionFlag(flags: Record<string, true>, sessionId: string): Record<string, true> {
  if (!(sessionId in flags)) return flags
  const next = { ...flags }
  delete next[sessionId]
  return next
}

export const useSessionStore = create<SessionStoreState>((set, get) => {
  const access = { set, get }
  const drafts = createSessionDrafts(access)
  const list = createSessionList(access)
  const stream = createSessionStream(access, list, drafts)
  const { restore, clearSent } = drafts
  const { fetchSessions, syncBackgroundPolling } = list
  const { isCurrentView, syncSession, sessionReader } = stream
  // 队列操作与发送共用会话级提交锁。仅对发起操作的页面显示结果，草稿始终归原会话。
  const submitDuringExecution = async (
    submit: (client: RuntimeClient, sessionId: string) => Promise<void>
  ): Promise<boolean> => {
    const { activeSessionId: sessionId, isStreaming, submittingSessionIds } = get()
    const client = useConnectionStore.getState().client
    if (!sessionId || !isStreaming || !client || submittingSessionIds[sessionId]) return false
    const epoch = stream.epoch
    set((s) => ({
      error: null,
      submittingSessionIds: { ...s.submittingSessionIds, [sessionId]: true }
    }))
    try {
      await submit(client, sessionId)
      return isCurrentView(epoch, sessionId)
    } catch (error) {
      if (isCurrentView(epoch, sessionId))
        set({ error: error instanceof Error ? error.message : String(error) })
      return false
    } finally {
      set((s) => ({ submittingSessionIds: omitSessionFlag(s.submittingSessionIds, sessionId) }))
    }
  }

  const sendQueued = async (delivery: 'steer' | 'pending'): Promise<void> => {
    const draft = get().drafts[get().activeSessionId ?? '']
    if (!draft || draft.reading) return
    const message = draftText(draft)
    if (!message && !draft.images?.length) return
    const body = { message, images: draft.images }
    await submitDuringExecution(async (client, sessionId) => {
      if (delivery === 'steer') await client.steerSession(sessionId, body)
      else await client.queueMessage(sessionId, body)
      if (isConnected(client)) clearSent(sessionId, draft)
    })
  }

  // HTTP 确认和 SSE 均可先到，失败时保留原问题供用户重试。
  async function respond(
    id: string,
    send: (client: RuntimeClient, session: string) => Promise<void>
  ): Promise<void> {
    const session = get().activeSessionId
    if (!session) return
    const epoch = stream.epoch
    set({ error: null })
    try {
      const client = useConnectionStore.getState().client
      if (!client) throw Error('本地 Runtime 尚未就绪')
      await send(client, session)
      if (isCurrentView(epoch, session))
        set((s) => ({ pendingInteractions: s.pendingInteractions.filter((i) => i.id !== id) }))
    } catch (error) {
      if (isCurrentView(epoch, session))
        set({ error: error instanceof Error ? error.message : String(error) })
    }
  }

  const emptyView = {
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
  return {
    sessions: [],
    drafts: {},
    submittingSessionIds: {},
    ...list.actions,
    ...drafts.actions,
    ...emptyView,
    clearError: () =>
      set((s) => ({
        error: null,
        outgoingPrompt: s.outgoingPrompt?.failure === null ? s.outgoingPrompt : null
      })),

    connectionChanged: () => {
      stream.reset()
      list.invalidate()
      const { activeSessionId } = get()
      if (!useConnectionStore.getState().client) {
        set({ isStreaming: false, loadingSession: false })
        return
      }
      void fetchSessions(true)
      if (activeSessionId) {
        set({ loadingSession: true, error: null })
        void syncSession(activeSessionId, stream.epoch)
      }
    },
    startNewTask: () => {
      stream.reset()
      useNavigationStore.getState().setActivePage('chat')
      set(emptyView)
      syncBackgroundPolling()
    },

    openSession: async (session) => {
      const client = useConnectionStore.getState().client
      if (!client) return
      stream.reset()
      const epoch = stream.epoch

      useNavigationStore.getState().setActivePage('chat')
      useWorkspaceStore.getState().setSelectedWorkspace(session.workspace_dir)

      set({
        ...emptyView,
        activeSessionId: session.session_id,
        activeWorkspaceDir: session.workspace_dir,
        isStreaming: isActiveStatus(session.status),
        loadingSession: true
      })
      await syncSession(session.session_id, epoch)
    },

    /** 右键可操作后台会话。请求发出后用户若已导航离开，只更新列表，保留当前视图。 */
    forkSession: async (sessionId, messageId) => {
      if (get().submittingSessionIds[sessionId]) return
      const epoch = stream.epoch
      const page = useNavigationStore.getState().activePageId
      set((s) => ({ submittingSessionIds: { ...s.submittingSessionIds, [sessionId]: true } }))
      try {
        const branch = await list.fork(sessionId, messageId)
        if (stream.epoch === epoch && useNavigationStore.getState().activePageId === page) {
          await get().openSession(branch)
        }
      } finally {
        set((s) => ({ submittingSessionIds: omitSessionFlag(s.submittingSessionIds, sessionId) }))
      }
    },

    submitPrompt: async () => {
      const state = get()
      const draftKey = state.activeSessionId ?? ''
      const draft = state.drafts[draftKey]
      if (!draft || draft.reading) return
      const prompt = draftText(draft)
      if (!prompt && !draft.images?.length) return
      const client = useConnectionStore.getState().client
      if (!client) {
        set({ error: '本地 Runtime 尚未就绪' })
        return
      }

      const workspaceDir =
        state.activeWorkspaceDir || useWorkspaceStore.getState().selectedWorkspaceDir
      if (!workspaceDir) {
        set({ error: '请先在下方选择一个本地项目目录' })
        return
      }

      const isNewSession = !state.activeSessionId
      const sessionId = state.activeSessionId || createSessionId()
      if (state.submittingSessionIds[sessionId]) return

      if (isNewSession) {
        stream.reset()
      }
      const epoch = stream.epoch
      const outgoingPrompt = {
        user: { text: prompt, images: draft.images },
        startedAt: new Date().toISOString(),
        failure: null
      }
      const emptyDraft = { text: '' }
      set((s) => ({
        ...(isNewSession ? emptyView : {}),
        submittingSessionIds: { ...s.submittingSessionIds, [sessionId]: true },
        error: null,
        activeSessionId: sessionId,
        activeWorkspaceDir: workspaceDir,
        outgoingPrompt,
        drafts: { ...s.drafts, [draftKey]: emptyDraft }
      }))
      syncBackgroundPolling()

      const prefs = useComposerPrefsStore.getState()
      const resolvedModel = resolveActiveModel(
        useProvidersStore.getState().providers,
        prefs.selectedModel,
        useSettingsStore.getState().settings?.default_model
      )
      const effectiveThinkingLevel = resolvedModel
        ? prefs.selectedThinkingLevel !== null &&
          resolvedModel.model.variants.includes(prefs.selectedThinkingLevel)
          ? prefs.selectedThinkingLevel
          : null
        : prefs.selectedThinkingLevel
      let executionId: string
      try {
        const started = await client.startSession(sessionId, {
          prompt,
          images: draft.images,
          workspace_dir: workspaceDir,
          model: resolvedModel?.ref ?? prefs.selectedModel,
          thinking_level: effectiveThinkingLevel
        })
        executionId = started.executionId
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        set((s) => {
          const submittingSessionIds = omitSessionFlag(s.submittingSessionIds, sessionId)
          // 请求期间可能已切换视图并输入新草稿。只还原本次提交清空的草稿。
          const drafts =
            s.drafts[draftKey] === emptyDraft ? { ...s.drafts, [draftKey]: draft } : s.drafts
          if (!isCurrentView(epoch, sessionId)) return { submittingSessionIds, drafts }
          return {
            submittingSessionIds,
            drafts,
            outgoingPrompt: { ...outgoingPrompt, failure: message },
            ...(isNewSession ? { activeSessionId: null, activeWorkspaceDir: null } : {})
          }
        })
        syncBackgroundPolling()
        return
      }

      if (isConnected(client)) useWorkspaceStore.getState().registerWorkspaces([workspaceDir])
      set((s) => ({
        submittingSessionIds: omitSessionFlag(s.submittingSessionIds, sessionId)
      }))
      if (isCurrentView(epoch, sessionId)) {
        // Slash 命令可能在首次快照前就已结束，从本轮开头重放 SSE 才能收到失败事件。
        set({ isStreaming: true })
        sessionReader(sessionId, epoch)?.watch(executionId, 0)
      }
      void fetchSessions(false)
    },

    queueDraft: () => sendQueued('pending'),
    sendSteer: () => sendQueued('steer'),
    changePending: (id, action) =>
      submitDuringExecution(async (client, sessionId) => {
        const item = get().queue.find((message) => message.id === id)
        if (item?.state !== 'pending') throw new Error('消息已投递或已不在待发区')
        if (action === 'steer') return client.steerPending(sessionId, id)
        if (action === 'delete') return client.deletePending(sessionId, id)

        const draft = get().drafts[sessionId]
        if (draft?.reading) throw new Error('请等待附件读取完成后再编辑')
        assertImageCount((draft?.images?.length ?? 0) + (item.imageCount ?? 0))
        const withdrawn = await client.withdrawPending(sessionId, id)
        if (isConnected(client)) restore(sessionId, [withdrawn])
      }),

    abortActiveTurn: async () => {
      const { activeSessionId, isStreaming } = get()
      const client = useConnectionStore.getState().client
      if (!activeSessionId || !isStreaming || !client) return
      const sessionId = activeSessionId
      const epoch = stream.epoch
      try {
        await client.abortSession(sessionId)
      } catch (err) {
        if (isCurrentView(epoch, sessionId)) {
          set({ error: err instanceof Error ? err.message : String(err) })
        }
      }
    },

    replyInteraction: (id, body) =>
      respond(id, (client, session) => client.replyInteraction(session, id, body)),
    cancelInteraction: (id, body) =>
      respond(id, (client, session) => client.cancelInteraction(session, id, body))
  }
})
