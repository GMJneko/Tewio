import { statSync } from 'node:fs'
import { resolve } from 'node:path'
import type { PiSession } from '../engine/pi-session.ts'
import { decodeSessionEntries, projectSessionEntriesToMessages } from '../engine/pi-message-mapper.ts'
import type {
    InteractionCancelRequest,
    InteractionReplyRequest,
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
 * 会话用例：会话查询/删除、启动运行、SSE 订阅、运行中控制（steer / follow-up / abort）与统一 HITL 交互回复。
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
        return (await this.sessionStore.list(options)).map((summary) => {
            const live = this.activeSessions.get(summary.session_id)
            return live ? { ...summary, status: live.status } : summary
        })
    }

    public async get(raw: string): Promise<SessionSummary> {
        const sessionId = assertValidSessionId(raw)
        const summary = await this.getSessionOrThrow(sessionId)
        const live = this.activeSessions.get(sessionId)
        return live ? { ...summary, status: live.status } : summary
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

    public async delete(raw: string): Promise<void> {
        const sessionId = assertValidSessionId(raw)
        this.assertNotShuttingDown()
        if (this.activeSessions.has(sessionId) || this.deleting.has(sessionId)) {
            throw new StateConflictError('Session is busy')
        }
        this.deleting.add(sessionId)
        try {
            if (!(await this.sessionStore.delete(sessionId)))
                throw new NotFoundError('Session not found')
            this.streamHub.delete(sessionId)
            this.returned.delete(sessionId)
        } finally {
            this.deleting.delete(sessionId)
        }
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
            const title = existing?.title || deriveTitle(request.prompt)

            // 同一轮的 Extension 和 Skill 共用一次快照，避免两次读取之间的启停操作只对其中一类生效。
            const resources = await this.enabledPlugins()
            const { result: skills } = this.skills.discover({
                workspaceDir,
                packageSkills: resources.skills,
                configuredSkills: config.skills
            })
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
                extensionPaths: resources.extensions,
                skills
            })
            this.assertNotShuttingDown()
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
            void this.runPromptLifecycle(active, createdSession, stream, request.prompt)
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

    public async steer(sessionId: string, message: string): Promise<void> {
        await (await this.requireActiveSession(sessionId)).agentSession!.enqueue('steer', message)
    }

    public async followUp(sessionId: string, message: string): Promise<void> {
        await (
            await this.requireActiveSession(sessionId)
        ).agentSession!.enqueue('follow_up', message)
    }

    public async abort(sessionIdRaw: string): Promise<void> {
        const active = await this.requireActiveSession(sessionIdRaw)
        const sessionId = active.stream!.sessionId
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

    private async runPromptLifecycle(
        active: ActiveSession,
        session: PiSession,
        stream: SessionStream,
        prompt: string
    ): Promise<void> {
        const { sessionId } = stream
        let status: 'idle' | 'failed' | 'aborted' = 'failed'
        let failure: unknown
        try {
            try {
                status = await session
                    .run(prompt, (event) => this.streamHub.emit(stream, event))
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
