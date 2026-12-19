import { useSettingsStore } from '@renderer/stores/settings-store'
import { useProvidersStore } from '@renderer/stores/providers-store'
import { useConnectionStore, isConnected } from '@renderer/stores/connection-store'
import { create } from 'zustand'
import { applyTranscriptEvent, TERMINAL_EVENT_TYPES } from '@tewio/protocol'
import {
  assertImageCount,
  draftText,
  readAttachments,
  type MessageDraft
} from '@renderer/sdk/attachments'
import { resolveActiveModel } from '@renderer/sdk/model-selection'
import { RuntimeApiError, type RuntimeClient } from '@renderer/sdk/runtime-client'
import type { ProjectedTurnItem } from '@renderer/sdk/event-projection'
import type {
  InteractionCancelRequest,
  InteractionReplyRequest,
  InteractionRequest,
  PendingQueue,
  SessionQueue,
  RuntimeEvent,
  SessionMessage,
  SessionStatus,
  SessionSummary,
  UserInput
} from '@renderer/sdk/runtime-types'
import { useWorkbenchStore } from './workbench-store'

const BACKGROUND_POLL_INTERVAL_MS = 2000

type FrameHandle = number | ReturnType<typeof setTimeout>

interface SessionReader {
  client: RuntimeClient
  current: () => boolean
  fail: (error: unknown) => void
  watch: (runId: string, seq: number) => void
}

interface SessionStoreState {
  sessions: SessionSummary[]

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

  connectionChanged: () => void
  refreshSessions: () => Promise<void>
  renameSession: (sessionId: string, title: string) => Promise<void>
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

function createSessionId(): string {
  return `ses_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`
}

function isActiveStatus(status: SessionStatus): boolean {
  return status === 'running' || status === 'waiting_interaction'
}

function omitSessionFlag(flags: Record<string, true>, sessionId: string): Record<string, true> {
  if (!(sessionId in flags)) return flags
  const next = { ...flags }
  delete next[sessionId]
  return next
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

const HIGH_FREQUENCY_EVENTS = new Set<string>([
  'session.text.delta',
  'session.reasoning.delta',
  'session.tool.progress'
])

function isHighFrequencyEvent(ev: RuntimeEvent): boolean {
  return HIGH_FREQUENCY_EVENTS.has(ev.event.type)
}

function scheduleFrame(cb: () => void): FrameHandle {
  if (typeof globalThis.requestAnimationFrame === 'function') {
    return globalThis.requestAnimationFrame(cb)
  }
  return setTimeout(cb, 0)
}

function cancelFrame(handle: FrameHandle): void {
  if (typeof globalThis.cancelAnimationFrame === 'function') {
    globalThis.cancelAnimationFrame(handle as number)
  } else {
    clearTimeout(handle)
  }
}

export const useSessionStore = create<SessionStoreState>((set, get) => {
  const recovered = new Set<string>()
  const restore = (sessionId: string, returned: SessionQueue): void => {
    // 同一条退回消息可能先由 SSE 推送，再出现在重连快照里。按 ID 去重，保留内容相同的不同提交。
    const items = returned.filter((item) => !recovered.has(item.id))
    if (!items.length) return
    for (const item of items) recovered.add(item.id)
    const draft = get().drafts[sessionId]
    updateDraft(sessionId, {
      text: [draft?.text, ...items.map((item) => item.text)].filter(Boolean).join('\n\n'),
      images: [...(draft?.images ?? []), ...items.flatMap((item) => item.images ?? [])]
    })
  }
  const updateDraft = (key: string, patch: Partial<MessageDraft>): void => {
    set(({ drafts, activeSessionId, outgoingPrompt }) => ({
      // 用户开始修改退回的草稿后，旧气泡上的重试操作不再代表当前输入。
      ...(key === (activeSessionId ?? '') && outgoingPrompt && outgoingPrompt.failure !== null
        ? { outgoingPrompt: null }
        : {}),
      drafts: { ...drafts, [key]: { ...(drafts[key] ?? { text: '' }), ...patch } }
    }))
  }
  const clearSent = (key: string, sent: MessageDraft): void => {
    // 队列请求返回前可能有新的粘贴或退回，只移除已发送的附件。
    const current = get().drafts[key]
    if (!current) return
    updateDraft(key, {
      text: current.text === sent.text ? '' : current.text,
      files: current.files?.filter((file) => !sent.files?.includes(file)),
      images: current.images?.filter((image) => !sent.images?.includes(image))
    })
  }
  let viewEpoch = 0
  let refreshSeq = 0
  let renameSeq = 0
  let activeAbortController: AbortController | null = null
  let pendingEventsBuffer: RuntimeEvent[] = []
  let pendingBufferEpoch = 0
  let frameHandle: FrameHandle | null = null
  let pollTimer: ReturnType<typeof setTimeout> | null = null

  const isCurrentView = (epoch: number, sessionId: string): boolean =>
    viewEpoch === epoch && get().activeSessionId === sessionId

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
    if (!client || !hasActiveSessions()) {
      clearPollTimer()
      return
    }
    if (pollTimer !== null) return
    pollTimer = setTimeout(() => {
      pollTimer = null
      void fetchSessions(false)
    }, BACKGROUND_POLL_INTERVAL_MS)
  }

  const cancelActiveStream = (): void => {
    if (activeAbortController) {
      activeAbortController.abort()
      activeAbortController = null
    }
    if (frameHandle !== null) {
      cancelFrame(frameHandle)
      frameHandle = null
    }
    pendingEventsBuffer = []
  }

  const flushBufferedEvents = (epoch: number, sessionId: string): void => {
    if (frameHandle !== null) {
      cancelFrame(frameHandle)
      frameHandle = null
    }
    if (pendingBufferEpoch !== epoch || !isCurrentView(epoch, sessionId)) {
      if (pendingBufferEpoch === epoch) {
        pendingEventsBuffer = []
      }
      return
    }
    if (pendingEventsBuffer.length === 0) return
    const batch = pendingEventsBuffer
    pendingEventsBuffer = []
    set((state) => {
      const nextMessages = state.messages.slice()
      let { queue, pendingInteractions, notice, error } = state
      for (const { event, seq } of batch) {
        applyTranscriptEvent(nextMessages, event)
        switch (event.type) {
          case 'session.queue.updated':
            queue = event.data.queue
            break
          case 'session.queue.returned':
            queue = []
            break
          case 'interaction.requested':
            pendingInteractions = [...pendingInteractions, event.data.interaction]
            break
          case 'interaction.cancelled':
          case 'interaction.replied': {
            const { interactionId } = event.data
            pendingInteractions = pendingInteractions.filter((item) => item.id !== interactionId)
            break
          }
          case 'session.execution.failed':
            error = event.data.error.message
            break
          case 'session.compaction.started':
            notice = {
              id: String(seq),
              kind: 'notice',
              noticeKind: 'compaction',
              text: '正在压缩对话上下文…'
            }
            break
          case 'session.retry.scheduled':
            notice = {
              id: String(seq),
              kind: 'notice',
              noticeKind: 'retry',
              text: '正在自动重试（第 ' + event.data.attempt + ' 次）'
            }
            break
          case 'session.compaction.failed':
            notice = {
              id: String(seq),
              kind: 'notice',
              noticeKind: 'compaction',
              text: event.data.error.message
            }
            break
          case 'session.compaction.ended':
          case 'session.retry.ended':
            notice = null
            break
        }
      }
      const messagesChanged =
        nextMessages.length !== state.messages.length ||
        nextMessages.some((item, index) => item !== state.messages[index])
      const messages = messagesChanged ? nextMessages : state.messages
      // HTTP 202 和 execution.started 只表示运行已创建。命令也可能直接结束，不产生用户消息。
      const confirmed = batch.some(
        ({ event }) =>
          (event.type === 'session.user.submitted' && event.data.delivery === 'prompt') ||
          TERMINAL_EVENT_TYPES.has(event.type)
      )
      return {
        messages,
        queue,
        pendingInteractions,
        notice,
        error,
        outgoingPrompt: confirmed ? null : state.outgoingPrompt
      }
    })
    for (const { event } of batch)
      if (event.type === 'session.queue.returned') restore(sessionId, event.data.queue)
  }

  const enqueueEvent = (epoch: number, sessionId: string, ev: RuntimeEvent): void => {
    if (!isCurrentView(epoch, sessionId)) return
    pendingBufferEpoch = epoch
    pendingEventsBuffer.push(ev)
    if (!isHighFrequencyEvent(ev)) {
      flushBufferedEvents(epoch, sessionId)
      return
    }
    if (frameHandle === null) {
      frameHandle = scheduleFrame(() => flushBufferedEvents(epoch, sessionId))
    }
  }

  const fetchSessions = async (reportError: boolean): Promise<void> => {
    const client = useConnectionStore.getState().client
    if (!client) {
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
        useWorkbenchStore.getState().registerWorkspaces(dirs)
      }
    } catch (err) {
      if (reportError && seq === refreshSeq) {
        set({ error: err instanceof Error ? err.message : String(err) })
      }
    } finally {
      syncBackgroundPolling()
    }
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
    const watch = (runId: string, seq: number): void => {
      if (!current()) return
      void client.streamSessionEvents(sessionId, {
        runId,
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
      const beforeRename = renameSeq
      const snapshot = await client.snapshot(sessionId)
      if (!current()) return
      const { session, runId, seq, messages, queue, pendingInteractions, returned } = snapshot
      restore(sessionId, returned)
      set((state) => ({
        messages: reconcileMessages(state.messages, messages),
        queue,
        pendingInteractions,
        notice: null,
        loadingSession: false,
        isStreaming: !!runId,
        // 游标重同步时，若仍在准备输入且快照尚无本轮消息，继续显示临时气泡。
        outgoingPrompt:
          runId &&
          state.outgoingPrompt &&
          !messages.slice(state.messages.length).some((m) => m.type === 'user')
            ? state.outgoingPrompt
            : null,
        // 重命名期间返回的旧快照仍可恢复消息和游标，但不能回写旧标题。
        sessions:
          beforeRename !== renameSeq && state.sessions.some((item) => item.session_id === sessionId)
            ? state.sessions
            : upsertSessionSummary(state.sessions, session)
      }))
      syncBackgroundPolling()
      if (runId) watch(runId, seq)
    } catch (error) {
      fail(error)
    }
  }

  // 队列操作与发送共用会话级提交锁。仅对发起操作的页面显示结果，草稿始终归原会话。
  const submitDuringRun = async (
    submit: (client: RuntimeClient, sessionId: string) => Promise<void>
  ): Promise<boolean> => {
    const { activeSessionId: sessionId, isStreaming, submittingSessionIds } = get()
    const client = useConnectionStore.getState().client
    if (!sessionId || !isStreaming || !client || submittingSessionIds[sessionId]) return false
    const epoch = viewEpoch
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
    await submitDuringRun(async (client, sessionId) => {
      if (delivery === 'steer') await client.steerSession(sessionId, body)
      else await client.queueMessage(sessionId, body)
      clearSent(sessionId, draft)
    })
  }

  // HTTP 确认和 SSE 均可先到，失败时保留原问题供用户重试。
  async function respond(
    id: string,
    send: (client: RuntimeClient, session: string) => Promise<void>
  ): Promise<void> {
    const session = get().activeSessionId
    if (!session) return
    const epoch = viewEpoch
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

  return {
    sessions: [],
    drafts: {},
    setDraft: (patch) => updateDraft(get().activeSessionId ?? '', patch),
    addAttachments: async (files) => {
      const key = get().activeSessionId ?? ''
      const current = get().drafts[key]
      if (!files.length || get().submittingSessionIds[key]) return
      if (current?.reading) return set({ error: '请等待附件读取完成后再添加' })
      set({ error: null })
      updateDraft(key, { reading: true })
      try {
        const { localFiles, images } = await readAttachments(files)
        const draft = get().drafts[key]
        if (!draft) return
        // 读取期间草稿可能被编辑或收到退回的消息，只对本次添加的内容去重。
        const byPath = new Map(draft.files?.map((file) => [file.path, file]))
        for (const file of localFiles) byPath.set(file.path, file)
        const merged = [...(draft.images ?? [])]
        for (const image of images) {
          if (!merged.some((item) => item.mimeType === image.mimeType && item.data === image.data))
            merged.push(image)
        }
        assertImageCount(merged.length)
        updateDraft(key, { files: [...byPath.values()], images: merged, reading: false })
      } catch (error) {
        if (get().drafts[key]) updateDraft(key, { reading: false })
        if ((get().activeSessionId ?? '') === key)
          set({ error: error instanceof Error ? error.message : String(error) })
      }
    },

    activeSessionId: null,
    activeWorkspaceDir: null,
    isStreaming: false,
    outgoingPrompt: null,
    messages: [],
    queue: [],
    pendingInteractions: [],
    notice: null,
    loadingSession: false,
    submittingSessionIds: {},
    error: null,

    clearError: () =>
      set((s) => ({
        error: null,
        outgoingPrompt: s.outgoingPrompt?.failure === null ? s.outgoingPrompt : null
      })),

    connectionChanged: () => {
      viewEpoch++
      refreshSeq++
      clearPollTimer()
      cancelActiveStream()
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
    },
    refreshSessions: () => fetchSessions(true),

    /** 重命名指定会话并更新会话列表。使写入前发出的列表请求失效；仅更新目标行，不切换当前会话或中断 SSE。 */
    renameSession: async (sessionId, title) => {
      const client = useConnectionStore.getState().client
      if (!client) throw new Error('本地 Runtime 尚未就绪')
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
      const client = useConnectionStore.getState().client
      if (!client) throw new Error('本地 Runtime 尚未就绪')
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
    },

    startNewTask: () => {
      viewEpoch += 1
      cancelActiveStream()
      const wb = useWorkbenchStore.getState()
      wb.setActivePage('chat')
      set({
        activeSessionId: null,
        activeWorkspaceDir: null,
        isStreaming: false,
        outgoingPrompt: null,
        loadingSession: false,
        messages: [],
        queue: [],
        pendingInteractions: [],
        notice: null,
        error: null
      })
      syncBackgroundPolling()
    },

    openSession: async (session) => {
      const client = useConnectionStore.getState().client
      if (!client) return
      viewEpoch += 1
      const epoch = viewEpoch
      cancelActiveStream()

      const wb = useWorkbenchStore.getState()
      wb.setActivePage('chat')
      wb.setSelectedWorkspace(session.workspace_dir)

      set({
        activeSessionId: session.session_id,
        activeWorkspaceDir: session.workspace_dir,
        isStreaming: isActiveStatus(session.status),
        outgoingPrompt: null,
        loadingSession: true,
        messages: [],
        queue: [],
        pendingInteractions: [],
        notice: null,
        error: null
      })

      await syncSession(session.session_id, epoch)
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

      const wb = useWorkbenchStore.getState()

      const workspaceDir = state.activeWorkspaceDir || wb.selectedWorkspaceDir
      if (!workspaceDir) {
        set({ error: '请先在下方选择一个本地项目目录' })
        return
      }

      const isNewSession = !state.activeSessionId
      const sessionId = state.activeSessionId || createSessionId()
      if (state.submittingSessionIds[sessionId]) return

      if (isNewSession) {
        viewEpoch += 1
        cancelActiveStream()
      }
      const epoch = viewEpoch
      const outgoingPrompt = {
        user: { text: prompt, images: draft.images },
        startedAt: new Date().toISOString(),
        failure: null
      }
      const emptyDraft = { text: '' }
      set((s) => ({
        submittingSessionIds: { ...s.submittingSessionIds, [sessionId]: true },
        error: null,
        activeSessionId: sessionId,
        activeWorkspaceDir: workspaceDir,
        outgoingPrompt,
        drafts: { ...s.drafts, [draftKey]: emptyDraft },
        ...(isNewSession
          ? {
              messages: [],
              queue: [],
              pendingInteractions: [],
              notice: null,
              isStreaming: false,
              loadingSession: false
            }
          : {})
      }))
      syncBackgroundPolling()

      const resolvedModel = resolveActiveModel(
        useProvidersStore.getState().providers,
        wb.selectedModel,
        useSettingsStore.getState().settings?.default_model
      )
      const effectiveThinkingLevel = resolvedModel
        ? wb.selectedThinkingLevel !== null &&
          resolvedModel.model.variants.includes(wb.selectedThinkingLevel)
          ? wb.selectedThinkingLevel
          : null
        : wb.selectedThinkingLevel
      let runId: string
      try {
        const started = await client.startSession(sessionId, {
          prompt,
          images: draft.images,
          workspace_dir: workspaceDir,
          model: resolvedModel?.ref ?? wb.selectedModel,
          thinking_level: effectiveThinkingLevel
        })
        runId = started.runId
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

      if (isConnected(client)) wb.registerWorkspaces([workspaceDir])
      set((s) => ({
        submittingSessionIds: omitSessionFlag(s.submittingSessionIds, sessionId)
      }))
      if (isCurrentView(epoch, sessionId)) {
        // Slash 命令可能在首次快照前就已结束，从本轮开头重放 SSE 才能收到失败事件。
        set({ isStreaming: true })
        sessionReader(sessionId, epoch)?.watch(runId, 0)
      }
      void fetchSessions(false)
    },

    queueDraft: () => sendQueued('pending'),
    sendSteer: () => sendQueued('steer'),
    changePending: (id, action) =>
      submitDuringRun(async (client, sessionId) => {
        const item = get().queue.find((message) => message.id === id)
        if (item?.state !== 'pending') throw new Error('消息已投递或已不在待发区')
        if (action === 'steer') return client.steerPending(sessionId, id)
        if (action === 'delete') return client.deletePending(sessionId, id)

        const draft = get().drafts[sessionId]
        if (draft?.reading) throw new Error('请等待附件读取完成后再编辑')
        assertImageCount((draft?.images?.length ?? 0) + (item.imageCount ?? 0))
        const withdrawn = await client.withdrawPending(sessionId, id)
        restore(sessionId, [withdrawn])
      }),

    abortActiveTurn: async () => {
      const { activeSessionId, isStreaming } = get()
      const client = useConnectionStore.getState().client
      if (!activeSessionId || !isStreaming || !client) return
      const sessionId = activeSessionId
      const epoch = viewEpoch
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
