import { statSync } from 'node:fs'
import { resolve } from 'node:path'
import { compactRequest } from '../engine/pi-commands.ts'
import type { PiSession } from '../engine/pi-session.ts'
import { decodeSessionEntries, projectSessionEntriesToMessages } from '../engine/pi-message-mapper.ts'
import type {
    InteractionCancelRequest,
    InteractionReplyRequest,
    MessageControlRequest,
    UserInput,
    ModelEndpointInput,
    ModelRef,
    ParsedStartSessionRequest,
    RuntimeEvent,
    RuntimeMode,
    SessionMessage,
    SessionQueue,
    SessionSnapshot,
    ThinkingLevel,
    SessionStatus,
    SessionSummary,
    StartSessionResponse
} from '@tewio/protocol'
import type { InteractionGate } from '../engine/interaction-gate.ts'
import type { PiHost } from '../engine/pi-host.ts'
import { SessionStreamHub, type SessionStream } from '../engine/session-stream.ts'
import { InvalidInputError, NotFoundError, StateConflictError } from '../shared/errors.ts'
import type { SessionStore } from '../storage/session-store.ts'
import type { SettingsService } from './settings-service.ts'
import type { SkillService } from './skill-service.ts'
import type { PluginResources } from '../engine/pi-packages.ts'

export interface SessionServiceOptions {
    mode: RuntimeMode
    host: PiHost
    sessionStore: SessionStore
    interactionGate: InteractionGate
    settings: SettingsService
    skills: SkillService
    enabledPlugins: () => Promise<PluginResources>
}

interface ActiveSession {
    initialTitle?: string
    agentSession: PiSession | null
    stream: SessionStream | null
    status: SessionStatus
    readyPromise: Promise<void>
    donePromise: Promise<void>
    resolveDone: () => void
}

interface ResolvedRunConfig {
    endpoint: ModelEndpointInput | null
    modelRef: ModelRef | null
    thinkingLevel: ThinkingLevel | null
    skills: string[]
}

const ABORT_MESSAGE = 'Run aborted by user'

/** 从首条输入生成临时标题，供新会话立即展示，也作为异步改名时的比对值。 */
function deriveTitle(prompt: string): string {
    const cleaned = prompt.replace(/\s+/g, ' ').trim()
    return cleaned.length > 80 ? `${cleaned.slice(0, 77)}...` : cleaned
}

const SESSION_ID_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/

function assertValidSessionId(raw: string): string {
    const sessionId = raw.trim()
    if (!sessionId) {
        throw new InvalidInputError('session_id is required')
    }
    if (!SESSION_ID_PATTERN.test(sessionId)) {
        throw new InvalidInputError(
            `Invalid session_id '${sessionId}': must contain only alphanumeric characters, '-', '_', and '.', and start and end with an alphanumeric character`
        )
    }
    return sessionId
}

/**
 * 管理会话与运行状态，提供会话和 Slash 命令查询、运行控制、SSE 订阅及 HITL 交互回复。
 * 会话元数据与 Pi 会话树统一由 `SessionStore`（SQLite）持久化；本服务维护运行中 `PiSession` 与实时流扇出。
 */
export class SessionService {
    private readonly mode: RuntimeMode
    private readonly host: PiHost
    private readonly sessionStore: SessionStore
    private readonly interactionGate: InteractionGate
    private readonly settings: SettingsService
    private readonly skills: SkillService
    private readonly enabledPlugins: () => Promise<PluginResources>
    private readonly activeSessions = new Map<string, ActiveSession>()
    // 标题可能在首轮结束后才返回，不能随 activeSessions 一起清理。
    private readonly pendingTitles = new Map<string, AbortController>()
    private readonly returned = new Map<string, SessionQueue>()
    private readonly deleting = new Set<string>()
    private readonly streamHub: SessionStreamHub = new SessionStreamHub()
    private readonly unsubscribeGate: () => void
    private shuttingDown = false

    constructor(options: SessionServiceOptions) {
        this.mode = options.mode
        this.host = options.host
        this.sessionStore = options.sessionStore
        this.interactionGate = options.interactionGate
        this.settings = options.settings
        this.skills = options.skills
        this.enabledPlugins = options.enabledPlugins

        this.unsubscribeGate = this.interactionGate.subscribe({
            onRequested: (interaction) => {
                const active = this.activeSessions.get(interaction.session_id)
                if (!active?.stream) return
                active.agentSession?.checkpoint()
                active.status = 'waiting_interaction'
                this.streamHub.emit(active.stream, {
                    type: 'interaction.requested',
                    created: Date.now(),
                    data: { sessionId: interaction.session_id, interaction }
                })
            },
            onReplied: (sessionId, interactionId, kind) => {
                const active = this.activeSessions.get(sessionId)
                if (!active?.stream) return
                active.status = this.interactionGate.hasPending(sessionId)
                    ? 'waiting_interaction'
                    : 'running'
                this.streamHub.emit(active.stream, {
                    type: 'interaction.replied',
                    created: Date.now(),
                    data: { sessionId, interactionId, kind }
                })
            },
            onCancelled: (sessionId, interactionId, kind, reason) => {
                const active = this.activeSessions.get(sessionId)
                if (!active?.stream) return
                active.status = this.interactionGate.hasPending(sessionId)
                    ? 'waiting_interaction'
                    : 'running'
                this.streamHub.emit(active.stream, {
                    type: 'interaction.cancelled',
                    created: Date.now(),
                    data: {
                        sessionId,
                        interactionId,
                        kind,
                        ...(reason ? { reason } : {})
                    }
                })
            }
        })
    }

    /** 判断是否有尚未结束的会话轮次，包括准备会话和清理 Extension 的阶段，供 PluginService 判断能否变更 npm 依赖。 */
    get hasActiveRuns(): boolean {
        return this.activeSessions.size > 0
    }

    public async list(options?: {
        workspaceDir?: string | null
        limit?: number
    }): Promise<SessionSummary[]> {
        return (await this.sessionStore.list(options)).map((summary) => this.liveSummary(summary))
    }

    /** 为列表、单会话查询和快照补上运行状态与独立的标题生成进度。 */
    private liveSummary(summary: SessionSummary): SessionSummary {
        const live = this.activeSessions.get(summary.session_id)
        return {
            ...summary,
            status: live?.status ?? summary.status,
            ...(this.pendingTitles.has(summary.session_id) ? { title_pending: true } : {})
        }
    }

    public async get(raw: string): Promise<SessionSummary> {
        const sessionId = assertValidSessionId(raw)
        return this.liveSummary(await this.getSessionOrThrow(sessionId))
    }

    public async getMessages(raw: string): Promise<SessionMessage[]> {
        const history = await this.sessionStore.loadEntries(assertValidSessionId(raw))
        return projectSessionEntriesToMessages(decodeSessionEntries(history.entries))
    }

    public async snapshot(raw: string): Promise<SessionSnapshot> {
        const sessionId = assertValidSessionId(raw)
        const active = this.activeSessions.get(sessionId)
        if (active && !active.stream) await active.readyPromise
        const session = await this.get(sessionId)
        const messages = active?.agentSession?.messages ?? (await this.getMessages(sessionId))
        // 读取历史期间运行可能已切换，不能把旧消息和新运行的 SSE 游标拼成同一份快照。
        if (active !== this.activeSessions.get(sessionId)) return this.snapshot(sessionId)
        return {
            session,
            messages,
            runId: active?.stream?.runId ?? null,
            seq: active?.stream?.seq ?? 0,
            pendingInteractions: this.interactionGate.requests(sessionId),
            queue: active?.agentSession?.queue ?? [],
            returned: this.returned.get(sessionId) ?? []
        }
    }

    /** 重命名会话标题。手动改名可在运行中执行；自动生成标题必须携带临时标题，不能覆盖后续的命名。 */
    public async rename(raw: string, title: string, initialTitle?: string): Promise<SessionSummary> {
        const sessionId = assertValidSessionId(raw)
        this.assertNotShuttingDown()
        if (this.deleting.has(sessionId)) throw new StateConflictError('Session is being deleted')
        const summary = await this.sessionStore.rename(sessionId, title, initialTitle)
        if (!summary) {
            if (initialTitle !== undefined) return this.get(sessionId)
            throw new NotFoundError('Session not found')
        }
        if (initialTitle === undefined) {
            // 用户也可能在 Pi 提交首条输入之前改名，此时还没有可取消的模型请求。
            const active = this.activeSessions.get(sessionId)
            if (active) active.initialTitle = undefined
            this.pendingTitles.get(sessionId)?.abort()
            this.pendingTitles.delete(sessionId)
        }
        return this.liveSummary(summary)
    }

    public async delete(raw: string): Promise<void> {
        const sessionId = assertValidSessionId(raw)
        this.assertNotShuttingDown()
        if (this.activeSessions.has(sessionId) || this.deleting.has(sessionId)) {
            throw new StateConflictError('Session is busy')
        }
        this.deleting.add(sessionId)
        try {
            this.pendingTitles.get(sessionId)?.abort()
            if (!(await this.sessionStore.delete(sessionId)))
                throw new NotFoundError('Session not found')
            this.streamHub.delete(sessionId)
            this.returned.delete(sessionId)
        } finally {
            this.deleting.delete(sessionId)
        }
    }

    /**
     * 返回工作区可用的 Slash 命令列表。未指定工作区时，跳过工作区资源。
     * 传入 sessionId 时，直接读取该会话当前轮次的命令。会话不存在或未运行时抛错。
     */
    async listCommands(workspace?: string, sessionId?: string) {
        if (sessionId) {
            const active = await this.requireActiveSession(sessionId)
            return active.agentSession!.commands
        }
        const workspaceDir = workspace?.trim() ? resolve(workspace.trim()) : null
        const configured = this.mode === 'local' ? this.settings.read().skills : []
        return this.host.listCommands(workspaceDir, await this.resources(workspaceDir, configured))
    }

    /** 返回 Slash 命令查询和会话启动共用的 Skill 加载结果、Extension 入口和 Prompt Template 路径。 */
    private async resources(workspaceDir: string | null, configuredSkills: string[]) {
        const { extensions, skills: packageSkills, prompts } = await this.enabledPlugins()
        const { result: skills } = this.skills.discover({ workspaceDir, packageSkills, configuredSkills })
        return { skills, extensionPaths: extensions, promptPaths: prompts }
    }

    public async start(
        sessionIdRaw: string,
        request: ParsedStartSessionRequest
    ): Promise<StartSessionResponse> {
        const sessionId = assertValidSessionId(sessionIdRaw)
        this.assertNotShuttingDown()
        if (this.activeSessions.has(sessionId) || this.deleting.has(sessionId)) {
            throw new StateConflictError(
                `Session '${sessionId}' is already running; use steer, follow-up, or abort instead`
            )
        }

        // 在任何 await 之前同步占位，防止并发 start 竞争
        let resolveReady!: () => void
        let resolveDone!: () => void
        const active: ActiveSession = {
            agentSession: null,
            stream: null,
            status: 'running',
            readyPromise: new Promise<void>((res) => {
                resolveReady = res
            }),
            donePromise: new Promise<void>((res) => {
                resolveDone = res
            }),
            resolveDone: () => resolveDone()
        }
        this.activeSessions.set(sessionId, active)

        let createdSession: PiSession | null = null
        try {
            const existing = await this.sessionStore.get(sessionId)
            const workspaceDir = this.resolveWorkspaceDir(
                sessionId,
                existing,
                request.workspace_dir
            )
            const config = this.resolveRunConfig(request)
            const input = { text: request.prompt, images: request.images }
            const title = existing?.title || deriveTitle(request.prompt) || '图片'
            if (!existing && request.prompt) active.initialTitle = title

            if (!existing && compactRequest(request.prompt)) {
                throw new InvalidInputError('新会话没有可压缩的历史消息')
            }
            createdSession = await this.host.createSessionForRun({
                sessionId,
                workspaceDir,
                store: this.sessionStore,
                history: existing ? await this.sessionStore.loadEntries(sessionId) : undefined,
                gate: this.interactionGate,
                modelRef: config.modelRef
                    ? {
                          providerId: config.modelRef.provider_id,
                          modelId: config.modelRef.model_id
                      }
                    : null,
                endpoint: config.endpoint,
                thinkingLevel: config.thinkingLevel,
                ...(await this.resources(workspaceDir, config.skills))
            })
            this.assertNotShuttingDown()
            createdSession.validateInput(input)
            await createdSession.initialize(workspaceDir, title, !!existing)

            this.assertNotShuttingDown()
            const stream = this.streamHub.create(sessionId)
            active.agentSession = createdSession
            active.stream = stream
            this.returned.delete(sessionId)
            this.streamHub.activate(stream)

            this.streamHub.emit(stream, {
                type: 'session.execution.started',
                created: Date.now(),
                data: { sessionId }
            })
            resolveReady()
            void this.runPromptLifecycle(active, createdSession, stream, input)
            return { session_id: sessionId, runId: stream.runId, status: 'running' }
        } catch (err) {
            try {
                await createdSession?.dispose()
            } finally {
                this.activeSessions.delete(sessionId)
                active.resolveDone()
                resolveReady()
            }
            throw err
        }
    }

    public async subscribe(
        sessionIdRaw: string,
        afterSeq = 0,
        signal?: AbortSignal,
        runId?: string
    ): Promise<AsyncGenerator<RuntimeEvent>> {
        const sessionId = assertValidSessionId(sessionIdRaw)
        const pending = this.activeSessions.get(sessionId)
        if (pending && !pending.stream) {
            await pending.readyPromise
        }

        const stream = this.streamHub.get(sessionId)
        if (!stream) await this.getSessionOrThrow(sessionId)
        this.streamHub.validate(stream, runId, afterSeq)
        return this.streamHub.iterate(stream, afterSeq, signal)
    }

    public async steer(sessionId: string, { message, images }: MessageControlRequest): Promise<void> {
        const active = await this.requireActiveSession(sessionId)
        await active.agentSession!.enqueue('steer', { text: message, images })
    }

    public async followUp(sessionId: string, { message, images }: MessageControlRequest): Promise<void> {
        const active = await this.requireActiveSession(sessionId)
        await active.agentSession!.enqueue('follow_up', { text: message, images })
    }

    public async queue(sessionId: string, { message, images }: MessageControlRequest): Promise<void> {
        const active = await this.requireActiveSession(sessionId)
        await active.agentSession!.enqueue('pending', { text: message, images })
    }

    public async steerPending(sessionId: string, messageId: string): Promise<void> {
        const active = await this.requireActiveSession(sessionId)
        await active.agentSession!.steerPending(messageId)
    }

    public async removePending(sessionId: string, messageId: string) {
        const active = await this.requireActiveSession(sessionId)
        return active.agentSession!.removePending(messageId)
    }

    public async abort(sessionIdRaw: string): Promise<void> {
        const active = await this.requireActiveSession(sessionIdRaw)
        const sessionId = active.stream!.sessionId
        this.pendingTitles.get(sessionId)?.abort()
        active.agentSession!.abort()
        this.interactionGate.cancelAllForSession(sessionId, ABORT_MESSAGE)
        // 等本轮发布终态并释放会话占位，确保客户端收到 204 后可以立即续聊。
        await active.donePromise
    }

    public async replyInteraction(
        sessionIdRaw: string,
        interactionId: string,
        body: InteractionReplyRequest
    ): Promise<void> {
        const active = await this.requireActiveSession(sessionIdRaw)
        this.interactionGate.reply(active.stream!.sessionId, interactionId, body)
    }

    public async cancelInteraction(
        sessionIdRaw: string,
        interactionId: string,
        body?: InteractionCancelRequest
    ): Promise<void> {
        const active = await this.requireActiveSession(sessionIdRaw)
        this.interactionGate.cancel(active.stream!.sessionId, interactionId, body?.reason)
    }

    public async shutdown(): Promise<void> {
        this.shuttingDown = true
        for (const controller of this.pendingTitles.values()) {
            controller.abort()
        }
        const runs = Array.from(this.activeSessions.entries())
        await Promise.allSettled(runs.map(([, run]) => run.readyPromise))

        const done = Array.from(this.activeSessions.entries(), ([sessionId, run]) => {
            void this.abort(sessionId).catch(() => undefined)
            return run.donePromise
        })
        await Promise.allSettled(done)
        this.unsubscribeGate()
    }

    private async closeRun(session: PiSession, stream: SessionStream): Promise<void> {
        const { sessionId } = stream
        try {
            this.interactionGate.cancelAllForSession(sessionId, ABORT_MESSAGE)
            const queue = session.takeRemaining()
            if (queue.length) {
                this.returned.set(sessionId, queue)
                this.streamHub.emit(stream, {
                    type: 'session.queue.returned',
                    created: Date.now(),
                    data: { sessionId, queue }
                })
            }
        } finally {
            await session.dispose()
        }
    }

    /** 后台生成标题，不延迟本轮终态。结果返回时 Pi 会话可能已经关闭，因此只更新会话摘要，失败时保留临时标题。 */
    private async generateTitle(
        sessionId: string, session: PiSession, prompt: string, initialTitle: string
    ): Promise<void> {
        const controller = new AbortController()
        this.pendingTitles.set(sessionId, controller)
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)])
        try {
            const title = await session.generateTitle(prompt, signal)
            if (!signal.aborted) {
                await this.rename(sessionId, title, initialTitle)
            }
        } catch (error) {
            if (!controller.signal.aborted) {
                const detail = error instanceof Error ? error.message : String(error)
                console.warn(`Title generation failed for ${sessionId}: ${detail}; keeping initial title`)
            }
        } finally {
            // 删除后可能复用同一会话 ID，旧任务退出时不能清除新任务的标记。
            if (this.pendingTitles.get(sessionId) === controller) {
                this.pendingTitles.delete(sessionId)
            }
        }
    }

    private async runPromptLifecycle(
        active: ActiveSession,
        session: PiSession,
        stream: SessionStream,
        input: UserInput
    ): Promise<void> {
        const { sessionId } = stream
        let status: 'idle' | 'failed' | 'aborted' = 'failed'
        let failure: unknown
        try {
            try {
                status = await session
                    .run(input, (event) => {
                        this.streamHub.emit(stream, event)
                        // 等 Pi 真正提交首条输入再发起请求，避免为准备阶段已取消的输入生成标题。
                        if (active.initialTitle !== undefined && event.type === 'session.user.submitted' && event.data.delivery === 'prompt') {
                            const initialTitle = active.initialTitle
                            active.initialTitle = undefined
                            void this.generateTitle(sessionId, session, input.text, initialTitle)
                        }
                    })
                    .finally(() => this.closeRun(session, stream))
            } catch (error) {
                status = 'failed'
                failure = error
            }
            await this.sessionStore.updateStatus(sessionId, status)
            if (status === 'failed') throw failure ?? new Error('Agent execution failed')
            this.streamHub.emit(stream, {
                type:
                    status === 'aborted'
                        ? 'session.execution.interrupted'
                        : 'session.execution.succeeded',
                created: Date.now(),
                data: { sessionId }
            })
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            this.streamHub.emit(stream, {
                type: 'session.execution.failed',
                created: Date.now(),
                data: { sessionId, error: { message } }
            })
        } finally {
            this.streamHub.finish(stream)
            this.activeSessions.delete(sessionId)
            active.resolveDone()
        }
    }

    private assertNotShuttingDown(): void {
        if (this.shuttingDown) {
            throw new StateConflictError('Runtime is shutting down')
        }
    }

    private async getSessionOrThrow(sessionId: string): Promise<SessionSummary> {
        const found = await this.sessionStore.get(sessionId)
        if (!found) {
            throw new NotFoundError(`Session '${sessionId}' not found`)
        }
        return found
    }

    private async requireActiveSession(sessionIdRaw: string): Promise<ActiveSession> {
        const sessionId = assertValidSessionId(sessionIdRaw)
        const run = this.activeSessions.get(sessionId)
        if (run && !run.stream) {
            await run.readyPromise
        }
        const active = this.activeSessions.get(sessionId)
        if (!active?.stream || !active.agentSession) {
            await this.getSessionOrThrow(sessionId)
            throw new StateConflictError(`Session '${sessionId}' is not currently running`)
        }
        return active
    }

    private resolveWorkspaceDir(
        sessionId: string,
        existing: SessionSummary | null,
        requested: string | null
    ): string {
        let workspaceDir: string
        if (existing) {
            workspaceDir = resolve(existing.workspace_dir)
            if (requested && resolve(requested) !== workspaceDir) {
                throw new StateConflictError(
                    `Session '${sessionId}' is bound to workspace '${workspaceDir}' and cannot switch to '${resolve(requested)}'`
                )
            }
        } else {
            if (!requested) {
                throw new InvalidInputError(
                    `workspace_dir is required when creating new session '${sessionId}'`
                )
            }
            workspaceDir = resolve(requested)
        }
        if (!statSync(workspaceDir, { throwIfNoEntry: false })?.isDirectory()) {
            throw new InvalidInputError(`Workspace directory does not exist: ${workspaceDir}`)
        }
        return workspaceDir
    }

    private resolveRunConfig(request: ParsedStartSessionRequest): ResolvedRunConfig {
        const thinkingLevel = request.thinking_level ?? null
        if (this.mode === 'cloud') {
            if (request.model) {
                throw new InvalidInputError(
                    'Named local models are not supported in cloud mode; pass endpoint explicitly'
                )
            }
            if (!request.endpoint) {
                throw new InvalidInputError('Cloud mode requires an explicit model endpoint')
            }
            return {
                endpoint: request.endpoint,
                modelRef: null,
                thinkingLevel,
                skills: request.skills ?? []
            }
        }

        const settings = this.settings.read()
        const endpoint = request.endpoint ?? null
        return {
            endpoint,
            modelRef: endpoint ? null : (request.model ?? settings.default_model),
            thinkingLevel,
            skills: request.skills ?? settings.skills
        }
    }
}
