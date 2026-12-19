import { useComposerPrefsStore } from '@renderer/stores/composer-prefs-store'
import { useNavigationStore } from '@renderer/stores/navigation-store'
import { useWorkspaceStore } from '@renderer/stores/workspace-store'
import { useConnectionStore } from '@renderer/stores/connection-store'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTimelineProjector } from '@renderer/sdk/event-projection'
import { RuntimeClient } from '@renderer/sdk/runtime-client'
import type {
  AgentEvent,
  RuntimeEvent,
  SessionMessage,
  SessionSummary,
  SessionSnapshot
} from '@renderer/sdk/runtime-types'
import { useSessionStore } from './session-store'

interface Deferred<T = void> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (err: unknown) => void
}

function createDeferred<T = void>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (err: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const BASE_MS = Date.parse('2026-12-01T10:00:00.000Z')

function makeSummary(sessionId: string, overrides: Partial<SessionSummary> = {}): SessionSummary {
  return {
    kind: 'normal',
    session_id: sessionId,
    workspace_dir: overrides.workspace_dir ?? `/workspace/${sessionId}`,
    title: overrides.title ?? `Task ${sessionId}`,
    status: overrides.status ?? 'idle',
    created_at: '2026-12-01T10:00:00.000Z',
    updated_at: '2026-12-01T10:00:00.000Z',
    ...overrides
  }
}

function makeMessage(
  id: string,
  role: 'user' | 'assistant',
  text: string,
  seq = 1
): SessionMessage {
  const ts = BASE_MS + seq * 1000
  if (role === 'user') {
    return { id, type: 'user', text, created: ts }
  }
  return {
    id,
    type: 'assistant',
    content: [{ type: 'text', text }],
    stopReason: 'stop',
    created: ts,
    completed: ts
  }
}

function makeEvent(seq: number, event: AgentEvent): RuntimeEvent {
  return { executionId: 'execution-1', seq, event }
}

function snapshot(
  session: SessionSummary,
  messages: SessionMessage[] = [],
  seq = 0
): SessionSnapshot {
  return {
    session,
    messages,
    seq,
    executionId: session.status === 'running' ? 'execution-1' : null,
    pendingInteractions: [],
    queue: [],
    returned: []
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  })
}

interface SseChannel {
  response: Response
  push: (ev: RuntimeEvent) => void
  close: () => void
  isAborted: () => boolean
}

function createSseChannel(signal?: AbortSignal | null): SseChannel {
  const encoder = new TextEncoder()
  let controllerRef: ReadableStreamDefaultController<Uint8Array> | null = null
  let closed = false
  let aborted = Boolean(signal?.aborted)

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controllerRef = controller
      if (signal) {
        signal.addEventListener(
          'abort',
          () => {
            aborted = true
            if (!closed) {
              closed = true
              try {
                controller.error(new DOMException('Aborted', 'AbortError'))
              } catch {
                // Ignore
              }
            }
          },
          { once: true }
        )
      }
    },
    cancel() {
      closed = true
    }
  })

  return {
    response: new Response(stream, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' }
    }),
    push(ev) {
      if (closed || !controllerRef) return
      const frame = `id: ${ev.seq}\nevent: ${ev.event.type}\ndata: ${JSON.stringify(ev)}\n\n`
      controllerRef.enqueue(encoder.encode(frame))
    },
    close() {
      if (closed || !controllerRef) return
      closed = true
      controllerRef.close()
    },
    isAborted: () => aborted
  }
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve()
  await new Promise((r) => setTimeout(r, 15))
}

const png = {
  mimeType: 'image/png',
  data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
} as const

const projectSessionToTimeline = createTimelineProjector()

describe('useSessionStore async races, session switching, and live stream sync', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    useSessionStore.getState().startNewTask()
    useSessionStore.setState({
      sessions: [],
      activeSessionId: null,
      activeWorkspaceDir: null,
      isStreaming: false,
      messages: [],
      drafts: {},
      loadingSession: false,
      submittingSessionIds: {},
      error: null
    })
    useWorkspaceStore.setState({ selectedWorkspaceDir: null, savedWorkspaces: [] })
    useComposerPrefsStore.setState({ selectedModel: null, selectedThinkingLevel: null })
    useNavigationStore.setState({ activePageId: 'chat' })
    useConnectionStore.setState({
      client: new RuntimeClient({ baseUrl: 'http://127.0.0.1:9999', authToken: 'tok' }),
      connection: {
        baseUrl: 'http://127.0.0.1:9999',
        authToken: 'tok',
        status: 'ready',
        mode: 'managed',
        error: null
      }
    })
  })

  afterEach(() => {
    useSessionStore.getState().startNewTask()
    globalThis.fetch = originalFetch
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('keeps a new fork in the list without overriding later navigation or the source draft', async () => {
    const source = makeSummary('source')
    const other = makeSummary('other')
    const child = makeSummary('child', {
      title: '[fork]Task source',
      workspace_dir: source.workspace_dir
    })
    const fork = createDeferred<Response>()
    const refresh = createDeferred<Response>()
    const requests = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/source/fork')) return fork.promise
      if (url.endsWith('/other/snapshot')) return jsonResponse(snapshot(other))
      if (url.includes('/sessions?')) return refresh.promise
      throw new Error('Unexpected request ' + url)
    })
    globalThis.fetch = requests
    useSessionStore.setState({ activeSessionId: 'source', sessions: [source, other] })
    const store = useSessionStore.getState()
    store.setDraft({ text: '未发送的内容' })
    const loading = store.refreshSessions()
    const branching = store.forkSession('source', 'reply')
    await store.forkSession('source', 'reply')
    await store.openSession(other)
    fork.resolve(jsonResponse(child, 201))
    await branching
    refresh.resolve(jsonResponse([source, other]))
    await loading
    expect(requests.mock.calls.filter(([url]) => String(url).endsWith('/fork'))).toHaveLength(1)
    expect(useSessionStore.getState()).toMatchObject({
      activeSessionId: 'other',
      sessions: [child, source, other],
      drafts: { source: { text: '未发送的内容' } },
      submittingSessionIds: {}
    })
  })

  it('restores the welcome draft when the runtime rejects a new command', async () => {
    useWorkspaceStore.getState().setSelectedWorkspace('/workspace/test')
    useSessionStore.getState().setDraft({ text: '/compact ' })
    globalThis.fetch = vi
      .fn()
      .mockResolvedValue(jsonResponse({ error: { message: 'No history' } }, 400))
    await useSessionStore.getState().submitPrompt()
    const { activeSessionId, drafts, outgoingPrompt } = useSessionStore.getState()
    expect(activeSessionId).toBeNull()
    expect(drafts).toEqual({ '': { text: '/compact ' } })
    expect(outgoingPrompt?.failure).toBe('No history')
  })

  it('sends local files alone or alongside text and images, retaining rejected attachments', async () => {
    const path = '/workspace/test/本地 记录.md'
    const file = new File(['private content'], '本地 记录.md', { type: 'text/markdown' })
    vi.stubGlobal('window', { tewioDesktop: { getPathForFile: () => path } })
    useWorkspaceStore.getState().setSelectedWorkspace('/workspace/test')
    const request = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ error: { message: 'Rejected' } }, 400))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
    globalThis.fetch = request
    const store = useSessionStore.getState()
    await store.addAttachments([file, file])
    await store.submitPrompt()
    const { prompt } = JSON.parse(request.mock.calls[0]?.[1].body)
    expect(prompt.split(path)).toHaveLength(2)
    expect(prompt).not.toContain('private content')
    expect(useSessionStore.getState().drafts['']?.files).toEqual([{ path, size: file.size }])
    useSessionStore.setState({ activeSessionId: 'edit', isStreaming: true })
    store.setDraft({ text: '看看这些', images: [png] })
    await store.addAttachments([file])
    await store.queueDraft()
    expect(request.mock.calls[1]?.[0]).toMatch(/\/queue$/)
    const queued = JSON.parse(request.mock.calls[1]?.[1].body)
    expect(queued.message).toContain(path)
    expect(queued.message).toContain('看看这些')
    expect(queued.images).toEqual([png])
    expect(useSessionStore.getState().drafts.edit?.files).toEqual([])
  })

  it('sends an image without text and restores it when the selected model rejects it', async () => {
    useWorkspaceStore.getState().setSelectedWorkspace('/workspace/test')
    const request = vi
      .fn()
      .mockResolvedValue(jsonResponse({ error: { message: 'Text only' } }, 400))
    globalThis.fetch = request
    useSessionStore.getState().setDraft({ images: [png] })
    await useSessionStore.getState().submitPrompt()
    expect(JSON.parse(request.mock.calls[0]?.[1].body)).toMatchObject({ prompt: '', images: [png] })
    expect(useSessionStore.getState()).toMatchObject({
      activeSessionId: null,
      drafts: { '': { text: '', images: [png] } },
      outgoingPrompt: { user: { images: [png] }, failure: 'Text only' }
    })
  })

  it('surfaces a command failure even if the execution has ended before the first snapshot', async () => {
    const session = makeSummary('quick', { status: 'failed' })
    useSessionStore.setState({
      activeSessionId: 'quick',
      activeWorkspaceDir: session.workspace_dir
    })
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/start'))
        return jsonResponse(
          { session_id: 'quick', executionId: 'execution-1', status: 'running' },
          202
        )
      if (url.endsWith('/snapshot')) return jsonResponse(snapshot(session))
      if (url.includes('/stream?execution_id=execution-1')) {
        const channel = createSseChannel()
        channel.push(
          makeEvent(1, {
            type: 'session.execution.failed',
            created: BASE_MS,
            data: { sessionId: 'quick', error: { message: 'Too short' } }
          })
        )
        channel.close()
        return channel.response
      }
      return jsonResponse([session])
    })
    useSessionStore.getState().setDraft({ text: '/compact' })
    await useSessionStore.getState().submitPrompt()
    await flushMicrotasks()
    expect(useSessionStore.getState().error).toBe('Too short')
    expect(useSessionStore.getState().isStreaming).toBe(false)
    expect(useSessionStore.getState().outgoingPrompt).toBeNull()
  })

  it('waits for the new turn across HTTP acceptance without reopening the previous reply', async () => {
    const session = makeSummary('startup')
    const previous = [makeMessage('old', 'assistant', 'finished')]
    const start = createDeferred<Response>()
    const channel = createSseChannel()
    globalThis.fetch = vi.fn(async (input) => {
      const url = String(input)
      if (url.endsWith('/start')) return start.promise
      if (url.includes('/stream')) return channel.response
      return jsonResponse([session])
    })
    useSessionStore.setState({
      activeSessionId: session.session_id,
      activeWorkspaceDir: session.workspace_dir,
      messages: previous
    })
    const store = useSessionStore.getState()
    store.setDraft({ text: 'next' })
    const sending = store.submitPrompt()
    expect(useSessionStore.getState()).toMatchObject({
      outgoingPrompt: { user: { text: 'next' }, failure: null },
      drafts: { startup: { text: '' } },
      messages: previous
    })
    start.resolve(
      jsonResponse({ session_id: 'startup', executionId: 'execution-1', status: 'running' }, 202)
    )
    await sending
    channel.push(
      makeEvent(1, {
        type: 'session.execution.started',
        created: BASE_MS,
        data: { sessionId: 'startup' }
      })
    )
    await flushMicrotasks()
    expect(useSessionStore.getState()).toMatchObject({
      outgoingPrompt: { user: { text: 'next' } },
      messages: previous
    })
    channel.push(
      makeEvent(2, {
        type: 'session.user.submitted',
        created: BASE_MS,
        data: { sessionId: 'startup', messageId: 'current', text: 'next', delivery: 'prompt' }
      })
    )
    await flushMicrotasks()
    expect(useSessionStore.getState().outgoingPrompt).toBeNull()
    const { messages, isStreaming } = useSessionStore.getState()
    expect(projectSessionToTimeline(messages, isStreaming).turns.at(-1)).toMatchObject({
      status: 'running',
      items: []
    })
  })

  it('switching to session B while session A submitPrompt is in-flight must not hijack B stream, workspace, or error', async () => {
    const promptADeferred = createDeferred<Response>()
    const streamCalls: string[] = []
    const messagesB: SessionMessage[] = [makeMessage('mb-1', 'user', 'Hello B')]

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = init?.method ?? 'GET'

      if (url.endsWith('/sessions/ses_A/start') && method === 'POST') {
        return promptADeferred.promise
      }
      if (url.includes('/sessions/ses_B/snapshot')) {
        return jsonResponse(snapshot(makeSummary('ses_B'), messagesB))
      }
      if (url.endsWith('/sessions/ses_B') && method === 'GET') {
        return jsonResponse(makeSummary('ses_B'))
      }
      if (url.includes('/stream')) {
        streamCalls.push(url)
        const ch = createSseChannel(init?.signal)
        ch.close()
        return ch.response
      }
      if (url.includes('/sessions?limit=')) {
        return jsonResponse([makeSummary('ses_A', { status: 'running' }), makeSummary('ses_B')])
      }
      return jsonResponse({})
    }) as typeof fetch

    useSessionStore.setState({
      activeSessionId: 'ses_A',
      activeWorkspaceDir: '/workspace/ses_A',
      messages: [],
      drafts: {}
    })

    useSessionStore.getState().setDraft({ text: 'Prompt for A' })
    const submitAPromise = useSessionStore.getState().submitPrompt()
    await flushMicrotasks()

    await useSessionStore.getState().openSession(makeSummary('ses_B'))
    expect(useSessionStore.getState().activeSessionId).toBe('ses_B')
    expect(useSessionStore.getState().outgoingPrompt).toBeNull()
    expect(useSessionStore.getState().messages).toEqual(messagesB)

    promptADeferred.resolve(jsonResponse({ session_id: 'ses_A', status: 'running' }, 202))
    await submitAPromise
    await flushMicrotasks()

    const state = useSessionStore.getState()
    expect(state.activeSessionId).toBe('ses_B')
    expect(state.activeWorkspaceDir).toBe('/workspace/ses_B')
    expect(state.messages).toEqual(messagesB)
    expect(state.submittingSessionIds).toEqual({})
    expect(streamCalls).toEqual([])
  })

  it('prevents ABA stale overwrite when rapidly switching A -> B -> A', async () => {
    const firstGetA = createDeferred<Response>()
    const secondGetA = createDeferred<Response>()
    let getACallCount = 0

    const staleMessagesA: SessionMessage[] = [makeMessage('ma-old', 'user', 'Stale A')]
    const freshMessagesA: SessionMessage[] = [
      makeMessage('ma-1', 'user', 'Fresh A', 1),
      makeMessage('ma-2', 'assistant', 'Fresh reply', 2)
    ]
    const messagesB: SessionMessage[] = [makeMessage('mb-1', 'user', 'Task B')]

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/sessions/ses_A/snapshot')) {
        getACallCount += 1
        return getACallCount === 1 ? firstGetA.promise : secondGetA.promise
      }
      if (url.includes('/sessions/ses_B/snapshot')) {
        return jsonResponse(snapshot(makeSummary('ses_B'), messagesB))
      }
      return jsonResponse([])
    }) as typeof fetch

    const openA1 = useSessionStore.getState().openSession(makeSummary('ses_A'))
    const openB = useSessionStore.getState().openSession(makeSummary('ses_B'))
    const openA2 = useSessionStore.getState().openSession(makeSummary('ses_A'))

    secondGetA.resolve(jsonResponse(snapshot(makeSummary('ses_A'), freshMessagesA)))
    await openA2
    expect(useSessionStore.getState().messages).toEqual(freshMessagesA)

    firstGetA.resolve(jsonResponse(snapshot(makeSummary('ses_A'), staleMessagesA)))
    await Promise.all([openA1, openB])

    expect(useSessionStore.getState().activeSessionId).toBe('ses_A')
    expect(useSessionStore.getState().messages).toEqual(freshMessagesA)
  })

  it('loads prior messages and merges live stream without duplicating active turn when opening a running session', async () => {
    const priorMessages: SessionMessage[] = [
      makeMessage('m1', 'user', 'Turn 1', 1),
      makeMessage('m2', 'assistant', 'Reply 1', 2),
      makeMessage('m3', 'user', 'Turn 2', 3)
    ]
    let activeChannel: SseChannel | null = null

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/sessions/ses_live/snapshot')) {
        return jsonResponse(
          snapshot(makeSummary('ses_live', { status: 'running' }), priorMessages, 2)
        )
      }
      if (url.includes('/sessions/ses_live/stream')) {
        activeChannel = createSseChannel(init?.signal)
        return activeChannel.response
      }
      if (url.includes('/sessions?limit=')) {
        return jsonResponse([makeSummary('ses_live', { status: 'running' })])
      }
      return jsonResponse({})
    }) as typeof fetch

    await useSessionStore.getState().openSession(makeSummary('ses_live', { status: 'running' }))
    await flushMicrotasks()

    expect(activeChannel).not.toBeNull()

    activeChannel!.push(
      makeEvent(3, {
        created: BASE_MS + 3200,
        type: 'session.text.delta',
        data: {
          sessionId: 'ses_live',
          messageId: 'm4',
          ordinal: 0,
          delta: 'Streaming...'
        }
      })
    )
    await flushMicrotasks()

    const { messages, isStreaming } = useSessionStore.getState()
    const timeline = projectSessionToTimeline(messages, isStreaming)
    expect(timeline.turns).toHaveLength(2)
    expect(timeline.turns[0]?.user?.text).toBe('Turn 1')
    expect(timeline.turns[1]?.user?.text).toBe('Turn 2')
    expect(timeline.isRunning).toBe(true)
  })

  it('resumes partial content after an unexpected EOF and ignores repeated frames', async () => {
    let requests = 0
    const session = makeSummary('resume', { status: 'running' })
    const item = { id: 'pending', text: 'more', delivery: 'follow_up', state: 'pending' }
    const channels: SseChannel[] = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/snapshot')) {
        requests++
        return jsonResponse({
          ...snapshot(session, [makeMessage('reply', 'assistant', 'before')], 7),
          queue: requests === 1 ? [] : [item]
        })
      }
      if (!url.includes('/stream')) return jsonResponse([session])
      const channel = createSseChannel(init?.signal)
      channels.push(channel)
      return channel.response
    }) as typeof fetch
    await useSessionStore.getState().openSession(session)
    if (!channels[0]) throw Error('Missing first stream')
    channels[0].close()
    await flushMicrotasks()
    expect(requests).toBe(2)
    expect(useSessionStore.getState().queue).toEqual([item])
    const frame = makeEvent(8, {
      created: BASE_MS,
      type: 'session.text.delta',
      data: { sessionId: 'resume', messageId: 'reply', ordinal: 0, delta: ' after' }
    })
    if (!channels[1]) throw Error('Missing resumed stream')
    channels[1].push(frame)
    channels[1].push(frame)
    channels[1].push(
      makeEvent(9, {
        created: BASE_MS,
        type: 'session.queue.updated',
        data: { sessionId: 'resume', queue: [{ ...item, delivery: 'steer', state: 'queued' }] }
      })
    )
    await flushMicrotasks()
    expect(useSessionStore.getState().queue).toEqual([
      { ...item, delivery: 'steer', state: 'queued' }
    ])
    expect(useSessionStore.getState().messages).toMatchObject([
      { content: [{ text: 'before after' }] }
    ])
  })

  it('resyncs an expired cursor and restores returned drafts only once after switching', async () => {
    let requests = 0
    const session = makeSummary('retry')
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/stream')) {
        expect(new Headers(init?.headers).get('Last-Event-ID')).toBe('9')
        return jsonResponse({ error: { code: 'resync_required', message: 'expired' } }, 409)
      }
      if (!url.endsWith('/snapshot')) return jsonResponse([])
      if (++requests === 1) return jsonResponse(snapshot({ ...session, status: 'running' }, [], 9))
      return jsonResponse({
        ...snapshot(session),
        returned: [{ id: 'back', text: 'pending', delivery: 'steer', images: [png] }]
      })
    }) as typeof fetch
    useSessionStore.setState({ drafts: { retry: { text: 'editing' } } })
    await useSessionStore.getState().openSession(session)
    await flushMicrotasks()
    expect(requests).toBe(2)
    useSessionStore.getState().startNewTask()
    await useSessionStore.getState().openSession(session)
    expect(useSessionStore.getState().drafts.retry).toEqual({
      text: 'editing\n\npending',
      images: [png]
    })
  })

  it('keeps draft after rejected queue input and preserves new edits on late acceptance', async () => {
    useSessionStore.setState({
      activeSessionId: 'edit',
      isStreaming: true,
      drafts: { edit: { text: 'original', images: [png] } }
    })
    const response = createDeferred<Response>()
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ error: { message: 'failed' } }, 409))
      .mockReturnValueOnce(response.promise)
    await useSessionStore.getState().sendSteer()
    expect(useSessionStore.getState().drafts.edit).toEqual({ text: 'original', images: [png] })
    const sending = useSessionStore.getState().queueDraft()
    useSessionStore.getState().setDraft({ text: 'next' })
    response.resolve(new Response(null, { status: 204 }))
    await sending
    expect(useSessionStore.getState().drafts.edit).toEqual({ text: 'next', images: [] })
  })

  it('checks image capacity before withdrawal and restores edits only to the original session', async () => {
    const original = { id: 'photo', delivery: 'follow_up' as const, text: 'caption' }
    useSessionStore.setState({
      activeSessionId: 'edit',
      isStreaming: true,
      queue: [{ ...original, state: 'pending', imageCount: 1 }],
      drafts: {
        edit: {
          text: 'existing',
          images: [png, png, png, png],
          files: [{ path: 'file', size: 42 }]
        }
      }
    })
    const response = createDeferred<Response>()
    const request = vi.fn().mockReturnValue(response.promise)
    globalThis.fetch = request
    const store = useSessionStore.getState()
    expect(await store.changePending('photo', 'withdraw')).toBe(false)
    expect(useSessionStore.getState().error).toContain('4 张图片')
    expect(request).not.toHaveBeenCalled()
    store.setDraft({ images: [png] })
    const editing = store.changePending('photo', 'withdraw')
    expect(await store.changePending('photo', 'delete')).toBe(false)
    expect(request).toHaveBeenCalledTimes(1)
    expect(request.mock.calls[0]?.[0]).toMatch(/\/queue\/photo\/withdraw$/)
    store.startNewTask()
    response.resolve(jsonResponse({ ...original, images: [png] }))
    expect(await editing).toBe(false)
    expect(useSessionStore.getState().drafts.edit).toEqual({
      text: 'existing\n\ncaption',
      images: [png, png],
      files: [{ path: 'file', size: 42 }]
    })
  })

  it('refreshSessions registers discovered workspaces without hijacking selectedWorkspaceDir', async () => {
    useWorkspaceStore.setState({
      selectedWorkspaceDir: '/workspace/chosen',
      savedWorkspaces: ['/workspace/chosen']
    })

    globalThis.fetch = vi.fn(async () =>
      jsonResponse([
        makeSummary('ses_1', { workspace_dir: '/workspace/discovered-1' }),
        makeSummary('ses_2', { workspace_dir: '/workspace/discovered-2' })
      ])
    ) as typeof fetch

    await useSessionStore.getState().refreshSessions()
    const wb = useWorkspaceStore.getState()
    expect(wb.selectedWorkspaceDir).toBe('/workspace/chosen')
    expect(wb.savedWorkspaces).toContain('/workspace/discovered-1')
    expect(wb.savedWorkspaces).toContain('/workspace/discovered-2')
  })

  it('keeps a manual rename across stale reads and deletes only the target session', async () => {
    const first = makeSummary('first')
    const second = makeSummary('second')
    const renamed = { ...second, title: '手动命名' }
    const stale = createDeferred<Response>()
    globalThis.fetch = vi.fn(async (input, init) => {
      if (init?.method === 'PATCH') {
        expect(String(input)).toMatch(/\/sessions\/second$/)
        expect(JSON.parse(String(init.body))).toEqual({ title: renamed.title })
        return jsonResponse(renamed)
      }
      if (init?.method === 'DELETE') return new Response(null, { status: 204 })
      return stale.promise
    }) as typeof fetch
    useSessionStore.setState({
      sessions: [first, second],
      activeSessionId: first.session_id,
      drafts: { first: { text: '草稿一' }, second: { text: '草稿二' } },
      messages: [makeMessage('one', 'user', '第一条消息')]
    })
    const store = useSessionStore.getState()
    const refresh = store.refreshSessions()
    await store.renameSession('second', renamed.title)
    stale.resolve(jsonResponse([first, second]))
    await refresh
    expect(useSessionStore.getState().sessions).toEqual([first, renamed])
    await store.deleteSession('second')
    expect(useSessionStore.getState()).toMatchObject({
      sessions: [first],
      activeSessionId: 'first',
      messages: store.messages
    })
    expect(useSessionStore.getState().drafts).toEqual({ first: { text: '草稿一' } })
    await store.deleteSession('first')
    expect(useSessionStore.getState()).toMatchObject({
      activeSessionId: null,
      messages: [],
      sessions: []
    })
  })

  it('syncs background session status transitions and stops polling once all sessions settle', async () => {
    vi.useFakeTimers()
    let pollCount = 0

    globalThis.fetch = vi.fn(async () => {
      pollCount += 1
      if (pollCount === 1) {
        return jsonResponse([makeSummary('ses_bg', { status: 'running' })])
      }
      if (pollCount === 2) {
        return jsonResponse([makeSummary('ses_bg', { status: 'idle', title_pending: true })])
      }
      return jsonResponse([makeSummary('ses_bg', { status: 'idle', title: '新标题' })])
    }) as typeof fetch

    await useSessionStore.getState().refreshSessions()
    expect(useSessionStore.getState().sessions[0]?.status).toBe('running')

    await vi.advanceTimersByTimeAsync(2050)
    expect(useSessionStore.getState().sessions[0]?.status).toBe('idle')
    expect(pollCount).toBe(2)

    await vi.advanceTimersByTimeAsync(2050)
    expect(useSessionStore.getState().sessions[0]?.title).toBe('新标题')

    await vi.advanceTimersByTimeAsync(6000)
    expect(pollCount).toBe(3)
  })

  it('does not leak error from a previous session control request after switching sessions', async () => {
    const abortDeferred = createDeferred<Response>()

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/sessions/ses_A/abort') && init?.method === 'POST') {
        return abortDeferred.promise
      }
      if (url.endsWith('/sessions/ses_B')) {
        return jsonResponse(makeSummary('ses_B'))
      }
      if (url.includes('/sessions/ses_B/snapshot')) {
        return jsonResponse(snapshot(makeSummary('ses_B')))
      }
      return jsonResponse([])
    }) as typeof fetch

    useSessionStore.setState({
      activeSessionId: 'ses_A',
      activeWorkspaceDir: '/workspace/ses_A',
      isStreaming: true
    })

    const abortPromise = useSessionStore.getState().abortActiveTurn()
    await useSessionStore.getState().openSession(makeSummary('ses_B'))

    abortDeferred.resolve(
      jsonResponse({ error: { code: 'state_conflict', message: 'Not running' } }, 409)
    )
    await abortPromise

    expect(useSessionStore.getState().activeSessionId).toBe('ses_B')
    expect(useSessionStore.getState().error).toBeNull()
  })

  it('preserves unchanged message references across post-stream snapshot sync', async () => {
    const session = makeSummary('stable')
    const prior = [
      makeMessage('u1', 'user', 'Turn 1', 1),
      makeMessage('a1', 'assistant', 'Reply 1', 2)
    ]
    const user2 = makeMessage('u2', 'user', 'Turn 2', 3)
    const reply2 = makeMessage('a2', 'assistant', 'Done', 4)
    let channel: SseChannel | null = null

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/start'))
        return jsonResponse(
          { session_id: 'stable', executionId: 'execution-1', status: 'running' },
          202
        )
      if (url.includes('/stream')) {
        channel = createSseChannel(init?.signal)
        return channel.response
      }
      if (url.endsWith('/snapshot')) {
        return jsonResponse(
          snapshot(
            session,
            [...prior, user2, reply2].map((m) => ({ ...m }))
          )
        )
      }
      return jsonResponse([session])
    }) as typeof fetch

    useSessionStore.setState({
      activeSessionId: session.session_id,
      activeWorkspaceDir: session.workspace_dir,
      messages: prior
    })
    useSessionStore.getState().setDraft({ text: 'Turn 2' })
    await useSessionStore.getState().submitPrompt()
    await flushMicrotasks()

    channel!.push(
      makeEvent(1, {
        type: 'session.user.submitted',
        created: user2.created,
        data: { sessionId: 'stable', messageId: 'u2', text: 'Turn 2', delivery: 'prompt' }
      })
    )
    channel!.push(
      makeEvent(2, {
        type: 'session.text.delta',
        created: reply2.created,
        data: { sessionId: 'stable', messageId: 'a2', ordinal: 0, delta: 'Done' }
      })
    )
    channel!.push(
      makeEvent(3, {
        type: 'session.step.ended',
        created: reply2.created,
        data: { sessionId: 'stable', messageId: 'a2', stopReason: 'stop' }
      })
    )
    await flushMicrotasks()
    const liveMessages = useSessionStore.getState().messages
    expect(liveMessages).toHaveLength(4)
    channel!.push(
      makeEvent(4, {
        type: 'session.execution.succeeded',
        created: reply2.created + 10,
        data: { sessionId: 'stable' }
      })
    )
    channel!.close()
    await flushMicrotasks()

    const settled = useSessionStore.getState().messages
    expect(settled).toBe(liveMessages)
    expect(settled[0]).toBe(prior[0])
    expect(settled[1]).toBe(prior[1])
  })

  it('submits interaction reply and cancel requests to unified interaction routes', async () => {
    const calls: Array<{ url: string; body: unknown }> = []

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        body: init?.body ? JSON.parse(String(init.body)) : undefined
      })
      return new Response(null, { status: 204 })
    }) as typeof fetch

    useSessionStore.setState({ activeSessionId: 'ses_int' })

    await useSessionStore
      .getState()
      .replyInteraction('int_1', { kind: 'question', answers: { db: 'sqlite' } })
    await useSessionStore.getState().cancelInteraction('int_2', { reason: 'Skip' })

    expect(calls).toEqual([
      {
        url: 'http://127.0.0.1:9999/sessions/ses_int/interactions/int_1/reply',
        body: { kind: 'question', answers: { db: 'sqlite' } }
      },
      {
        url: 'http://127.0.0.1:9999/sessions/ses_int/interactions/int_2/cancel',
        body: { reason: 'Skip' }
      }
    ])
  })
})
