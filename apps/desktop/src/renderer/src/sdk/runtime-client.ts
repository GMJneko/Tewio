import { TERMINAL_EVENT_TYPES } from '@tewio/protocol'
import { SseFrameParser } from './sse-parser'
import type {
  CommandInfo,
  CustomProviderInput,
  CustomProviderModel,
  DiscoveredModel,
  DiscoverModelsRequest,
  ForkSessionRequest,
  HealthResponse,
  InteractionCancelRequest,
  InteractionReplyRequest,
  LocalSettingsResponse,
  LocalSettingsUpdate,
  McpConfig,
  McpServer,
  McpServerSummary,
  McpTestRequest,
  McpTestResult,
  MessageControlRequest,
  PluginCatalog,
  PluginInstall,
  PluginSelection,
  ProviderInfo,
  QueuedMessage,
  RenameSessionRequest,
  RuntimeEvent,
  SessionSnapshot,
  SessionSummary,
  SkillInfo,
  StartSessionRequest,
  StartSessionResponse
} from './runtime-types'

export class RuntimeApiError extends Error {
  public readonly status: number
  public readonly code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'RuntimeApiError'
    this.status = status
    this.code = code
  }
}

export interface RuntimeClientConfig {
  baseUrl: string
  authToken: string | null
}

export interface StreamSessionOptions {
  executionId: string
  afterSeq: number
  signal?: AbortSignal
  onEvent: (event: RuntimeEvent) => void
  onError?: (error: Error) => void
  onDone?: () => void
}

export class RuntimeClient {
  private readonly baseUrl: string
  private readonly authToken: string | null

  constructor(config: RuntimeClientConfig) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, '')
    this.authToken = config.authToken
  }

  public healthz(): Promise<HealthResponse> {
    return this.request<HealthResponse>('GET', '/healthz', { auth: false })
  }

  public listSessions(params?: {
    workspaceDir?: string
    limit?: number
  }): Promise<SessionSummary[]> {
    const query = new URLSearchParams()
    if (params?.workspaceDir) query.set('workspace_dir', params.workspaceDir)
    if (params?.limit !== undefined) query.set('limit', String(params.limit))
    const suffix = query.toString() ? `?${query.toString()}` : ''
    return this.request<SessionSummary[]>('GET', `/sessions${suffix}`)
  }

  public getSession(sessionId: string): Promise<SessionSummary> {
    return this.request<SessionSummary>('GET', `/sessions/${encodeURIComponent(sessionId)}`)
  }

  public renameSession(sessionId: string, body: RenameSessionRequest): Promise<SessionSummary> {
    return this.request('PATCH', `/sessions/${encodeURIComponent(sessionId)}`, { body })
  }

  public forkSession(sessionId: string, body: ForkSessionRequest): Promise<SessionSummary> {
    return this.request('POST', `/sessions/${encodeURIComponent(sessionId)}/fork`, { body })
  }

  public deleteSession(sessionId: string): Promise<void> {
    return this.request<void>('DELETE', `/sessions/${encodeURIComponent(sessionId)}`)
  }

  public snapshot(sessionId: string): Promise<SessionSnapshot> {
    return this.request<SessionSnapshot>(
      'GET',
      `/sessions/${encodeURIComponent(sessionId)}/snapshot`
    )
  }

  public startSession(sessionId: string, body: StartSessionRequest): Promise<StartSessionResponse> {
    return this.request<StartSessionResponse>(
      'POST',
      `/sessions/${encodeURIComponent(sessionId)}/start`,
      { body }
    )
  }

  public steerSession(sessionId: string, body: MessageControlRequest): Promise<void> {
    return this.request<void>('POST', `/sessions/${encodeURIComponent(sessionId)}/steer`, {
      body
    })
  }

  public followUpSession(sessionId: string, body: MessageControlRequest): Promise<void> {
    return this.request<void>('POST', `/sessions/${encodeURIComponent(sessionId)}/follow-up`, {
      body
    })
  }

  public queueMessage(sessionId: string, body: MessageControlRequest): Promise<void> {
    return this.request('POST', `/sessions/${encodeURIComponent(sessionId)}/queue`, { body })
  }

  public steerPending(sessionId: string, id: string): Promise<void> {
    return this.request(
      'POST',
      `/sessions/${encodeURIComponent(sessionId)}/queue/${encodeURIComponent(id)}/steer`
    )
  }

  public withdrawPending(sessionId: string, id: string): Promise<QueuedMessage> {
    return this.request(
      'POST',
      `/sessions/${encodeURIComponent(sessionId)}/queue/${encodeURIComponent(id)}/withdraw`
    )
  }

  public deletePending(sessionId: string, id: string): Promise<void> {
    return this.request(
      'DELETE',
      `/sessions/${encodeURIComponent(sessionId)}/queue/${encodeURIComponent(id)}`
    )
  }

  public abortSession(sessionId: string): Promise<void> {
    return this.request<void>('POST', `/sessions/${encodeURIComponent(sessionId)}/abort`)
  }

  public replyInteraction(
    sessionId: string,
    interactionId: string,
    body: InteractionReplyRequest
  ): Promise<void> {
    return this.request<void>(
      'POST',
      `/sessions/${encodeURIComponent(sessionId)}/interactions/${encodeURIComponent(interactionId)}/reply`,
      { body }
    )
  }

  public cancelInteraction(
    sessionId: string,
    interactionId: string,
    body?: InteractionCancelRequest
  ): Promise<void> {
    return this.request<void>(
      'POST',
      `/sessions/${encodeURIComponent(sessionId)}/interactions/${encodeURIComponent(interactionId)}/cancel`,
      body ? { body } : undefined
    )
  }

  public listMcpServers(): Promise<McpServerSummary[]> {
    return this.request('GET', '/mcp')
  }

  public saveMcpServer(body: McpConfig, id?: string): Promise<McpServer> {
    return id
      ? this.request('PUT', `/mcp/${encodeURIComponent(id)}`, { body })
      : this.request('POST', '/mcp', { body })
  }

  public removeMcpServer(id: string): Promise<void> {
    return this.request('DELETE', `/mcp/${encodeURIComponent(id)}`)
  }

  public testMcpServer(body: McpTestRequest, signal: AbortSignal): Promise<McpTestResult> {
    return this.request('POST', '/mcp/test', { body, signal })
  }

  public listPlugins(): Promise<PluginCatalog> {
    return this.request('GET', '/plugins')
  }

  public installPlugin(body: PluginInstall): Promise<{ id: string }> {
    return this.request('POST', '/plugins', { body })
  }

  public updatePlugin(id: string, body: PluginSelection): Promise<void> {
    return this.request('PUT', `/plugins/${encodeURIComponent(id)}`, { body })
  }

  public removePlugin(id: string): Promise<void> {
    return this.request('DELETE', `/plugins/${encodeURIComponent(id)}`)
  }

  /** 获取 Slash 命令列表。指定运行中的会话时，按会话查询并忽略工作区参数。 */
  public listCommands(
    workspaceDir: string | null,
    runningSessionId: string | null
  ): Promise<CommandInfo[]> {
    const params = new URLSearchParams()
    if (runningSessionId) params.set('session_id', runningSessionId)
    else if (workspaceDir) params.set('workspace_dir', workspaceDir)
    return this.request('GET', params.size ? `/commands?${params}` : '/commands')
  }

  public listSkills(workspaceDir?: string | null): Promise<SkillInfo[]> {
    const suffix = workspaceDir ? `?workspace_dir=${encodeURIComponent(workspaceDir)}` : ''
    return this.request<SkillInfo[]>('GET', `/skills${suffix}`)
  }

  public getSettings(): Promise<LocalSettingsResponse> {
    return this.request<LocalSettingsResponse>('GET', '/settings')
  }

  public updateSettings(body: LocalSettingsUpdate): Promise<LocalSettingsResponse> {
    return this.request<LocalSettingsResponse>('PUT', '/settings', { body })
  }

  public listProviders(): Promise<ProviderInfo[]> {
    return this.request<ProviderInfo[]>('GET', '/providers')
  }

  public reloadProviders(): Promise<ProviderInfo[]> {
    return this.request<ProviderInfo[]>('POST', '/providers/reload')
  }

  public connectProvider(providerId: string, apiKey: string): Promise<ProviderInfo> {
    return this.request<ProviderInfo>(
      'POST',
      `/providers/${encodeURIComponent(providerId)}/connect`,
      { body: { api_key: apiKey } }
    )
  }

  public disconnectProvider(providerId: string): Promise<void> {
    return this.request<void>('DELETE', `/providers/${encodeURIComponent(providerId)}/connect`)
  }

  public upsertCustomProvider(
    providerId: string,
    body: CustomProviderInput
  ): Promise<ProviderInfo> {
    return this.request<ProviderInfo>(
      'PUT',
      `/providers/custom/${encodeURIComponent(providerId)}`,
      { body }
    )
  }

  /** 删除自定义兼容服务并清理对应凭据。 */
  public deleteCustomProvider(providerId: string): Promise<void> {
    return this.request<void>('DELETE', `/providers/custom/${encodeURIComponent(providerId)}`)
  }

  /** 为任意供应商（含内置供应商）新增或覆盖自定义模型。 */
  public upsertProviderCustomModel(
    providerId: string,
    model: CustomProviderModel
  ): Promise<ProviderInfo> {
    return this.request<ProviderInfo>(
      'PUT',
      `/providers/${encodeURIComponent(providerId)}/models`,
      { body: model }
    )
  }

  /** 删除指定供应商上的自定义模型配置。 */
  public deleteProviderCustomModel(providerId: string, modelId: string): Promise<ProviderInfo> {
    return this.request<ProviderInfo>(
      'DELETE',
      `/providers/${encodeURIComponent(providerId)}/models?model_id=${encodeURIComponent(modelId)}`
    )
  }

  public discoverModels(body: DiscoverModelsRequest): Promise<DiscoveredModel[]> {
    return this.request<DiscoveredModel[]>('POST', '/providers/discover-models', { body })
  }

  /**
   * Subscribe to a session's SSE event stream using fetch + ReadableStream so Authorization
   * headers and Last-Event-ID replay work reliably in Electron.
   */
  public async streamSessionEvents(
    sessionId: string,
    options: StreamSessionOptions
  ): Promise<void> {
    let lastSeq = options.afterSeq
    let attempts = 0
    const maxRetries = 3

    while (!options.signal?.aborted) {
      const headers: Record<string, string> = {
        Accept: 'text/event-stream'
      }
      if (this.authToken) {
        headers.Authorization = `Bearer ${this.authToken}`
      }
      if (lastSeq > 0) {
        headers['Last-Event-ID'] = String(lastSeq)
      }

      const url = `${this.baseUrl}/sessions/${encodeURIComponent(sessionId)}/stream?execution_id=${encodeURIComponent(options.executionId)}`
      let sawTerminal = false

      try {
        const response = await fetch(url, {
          method: 'GET',
          headers,
          signal: options.signal
        })

        if (!response.ok) {
          throw await this.parseHttpError(response)
        }
        if (!response.body) {
          throw new Error('SSE response body is empty')
        }

        const accept = (ev: RuntimeEvent): void => {
          if (ev.executionId !== options.executionId || ev.seq > lastSeq + 1) {
            throw new RuntimeApiError(409, 'resync_required', 'Stream cursor expired')
          }
          if (ev.seq <= lastSeq) return
          lastSeq = ev.seq
          attempts = 0
          if (TERMINAL_EVENT_TYPES.has(ev.event.type)) sawTerminal = true
          options.onEvent(ev)
        }
        const reader = response.body.getReader()
        const decoder = new TextDecoder()
        const parser = new SseFrameParser()

        try {
          while (true) {
            const { done, value } = await reader.read()
            if (done) break
            const text = decoder.decode(value, { stream: true })
            for (const frame of parser.feed(text)) {
              accept(JSON.parse(frame.data) as RuntimeEvent)
            }
          }
          const remaining = decoder.decode()
          for (const frame of [...parser.feed(remaining), ...parser.flush()]) {
            accept(JSON.parse(frame.data) as RuntimeEvent)
          }
        } finally {
          await reader.cancel().catch(() => undefined)
          reader.releaseLock()
        }

        if (!sawTerminal) throw new RuntimeApiError(409, 'resync_required', 'Unexpected stream end')
        options.onDone?.()
        return
      } catch (err) {
        if (options.signal?.aborted) {
          return
        }
        if (err instanceof RuntimeApiError && err.status >= 400 && err.status < 500) {
          options.onError?.(err)
          return
        }
        if (sawTerminal) {
          options.onDone?.()
          return
        }
        attempts += 1
        if (attempts > maxRetries) {
          options.onError?.(err instanceof Error ? err : new Error(String(err)))
          return
        }
        await new Promise((resolveDelay) => setTimeout(resolveDelay, 400 * attempts))
      }
    }
  }

  private async request<T>(
    method: string,
    path: string,
    options?: { body?: unknown; auth?: boolean; signal?: AbortSignal }
  ): Promise<T> {
    const headers: Record<string, string> = {}
    if (options?.auth !== false && this.authToken) {
      headers.Authorization = `Bearer ${this.authToken}`
    }
    if (options?.body !== undefined) {
      headers['Content-Type'] = 'application/json'
    }

    const response = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      signal: options?.signal,
      body: options?.body !== undefined ? JSON.stringify(options.body) : undefined
    })

    if (!response.ok) {
      throw await this.parseHttpError(response)
    }
    if (response.status === 204) {
      return undefined as T
    }
    return (await response.json()) as T
  }

  private async parseHttpError(response: Response): Promise<RuntimeApiError> {
    try {
      const data = (await response.json()) as {
        error?: { code?: string; message?: string }
      }
      if (data?.error?.message) {
        return new RuntimeApiError(
          response.status,
          data.error.code ?? `http_${response.status}`,
          data.error.message
        )
      }
    } catch {
      // Fall through to status text
    }
    return new RuntimeApiError(
      response.status,
      `http_${response.status}`,
      response.statusText || `HTTP ${response.status}`
    )
  }
}
