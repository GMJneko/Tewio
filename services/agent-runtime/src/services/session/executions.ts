import type {
    LocalSettingsResponse,
    ParsedStartSessionRequest,
    RuntimeMode,
    SessionQueue,
    StartSessionResponse,
    UserInput
} from '@tewio/protocol'
import { InteractionGate } from '../../engine/interaction-gate.ts'
import type { PiHost } from '../../engine/pi/host.ts'
import type { PiSession } from '../../engine/pi/session.ts'
import { SessionStreamHub, type SessionStream } from '../../engine/session-stream.ts'
import { NotFoundError, StateConflictError } from '../../shared/errors.ts'
import { sessionKind } from '../../shared/session-kind.ts'
import type { SessionStore } from '../../storage/session-store.ts'
import type { McpService } from '../mcp-service.ts'
import type { SkillService } from '../skill-service.ts'
import { resolveExecutionConfig } from './execution-config.ts'
import { SessionTitles } from './titles.ts'

export interface SessionServiceOptions {
    mode: RuntimeMode
    host: PiHost
    sessionStore: SessionStore
    readSettings: () => LocalSettingsResponse
    skills: SkillService
    mcp?: McpService
}

/** 一次 /start 对应的 Pi 会话、事件流和交互门，同一次执行可以包含多个 Pi Turn。 */
interface Execution {
    session: PiSession
    stream: SessionStream
    gate: InteractionGate
}

interface ActiveExecution extends Execution {
    done: Promise<void>
}

const ABORT_MESSAGE = 'Execution aborted by user'

/**
 * 管理每个会话唯一的运行占位。准备期间请求等待启动结果，成功后同时取得 Pi 会话、交互门和流。
 * 关闭扩展、排空写入并发布终态后才释放占位，abort 和 shutdown 等待同一份完成结果。
 */
export class SessionExecutions {
    private readonly active = new Map<
        string,
        Promise<ActiveExecution | undefined> | ActiveExecution
    >()
    private readonly initialMessages = new Map<string, () => string | undefined>()
    private readonly returned = new Map<string, SessionQueue>()
    private shuttingDown = false
    readonly streams = new SessionStreamHub()
    readonly titles: SessionTitles

    constructor(private readonly options: SessionServiceOptions) {
        this.titles = new SessionTitles(options.sessionStore)
    }

    get busy(): boolean {
        return this.active.size > 0
    }

    get(sessionId: string) {
        return this.active.get(sessionId)
    }

    status(sessionId: string) {
        const execution = this.active.get(sessionId)
        if (!execution) return undefined
        return 'gate' in execution && execution.gate.hasPending ? 'waiting_interaction' : 'running'
    }

    drafts(sessionId: string): SessionQueue {
        return this.returned.get(sessionId) ?? []
    }

    /** 只在内存中等待首次模型调用。初始化失败、取消或本地命令不会提前消费。 */
    setInitialMessage(sessionId: string, message: string): void {
        this.initialMessages.set(sessionId, () =>
            this.initialMessages.delete(sessionId) ? message : undefined
        )
    }

    forget(sessionId: string): void {
        this.initialMessages.delete(sessionId)
        this.streams.delete(sessionId)
        this.returned.delete(sessionId)
    }

    assertOpen(): void {
        if (this.shuttingDown) throw new StateConflictError('Runtime is shutting down')
    }

    async start(
        sessionId: string,
        request: ParsedStartSessionRequest
    ): Promise<StartSessionResponse> {
        this.assertOpen()
        if (this.active.has(sessionId)) {
            throw new StateConflictError(
                `Session '${sessionId}' is already running; use steer, follow-up, or abort instead`
            )
        }

        // 任何 await 之前占位，拒绝并发启动和 npm 依赖变更。
        const ready = Promise.withResolvers<ActiveExecution | undefined>()
        this.active.set(sessionId, ready.promise)
        const { mode, host, sessionStore, readSettings, skills } = this.options
        let session: PiSession | undefined
        try {
            const existing = await sessionStore.get(sessionId)
            if (!existing && sessionKind(sessionId) === 'ephemeral') {
                throw new NotFoundError('临时会话不存在或已失效')
            }
            const { configuredSkills, ...config } = resolveExecutionConfig(
                sessionId,
                existing,
                request,
                mode,
                readSettings()
            )
            const title = existing?.title ?? this.titles.prepare(sessionId, request.prompt)
            const gate = new InteractionGate((event) => {
                const execution = this.active.get(sessionId)
                if (!execution || !('gate' in execution) || execution.gate !== gate) return
                if (event.type === 'interaction.requested') execution.session.checkpoint()
                this.streams.emit(execution.stream, event)
            })
            session = await host.createSessionForExecution({
                sessionId,
                ...config,
                store: sessionStore,
                mcpServers: this.options.mcp?.forWorkspace(config.workspaceDir),
                takeInitialMessage: this.initialMessages.get(sessionId),
                history: existing ? await sessionStore.loadEntries(sessionId) : undefined,
                gate,
                ...(await skills.resources(config.workspaceDir, configuredSkills))
            })
            this.assertOpen()
            const input = await session.initialize(config.workspaceDir, title, !!existing, {
                text: request.prompt,
                images: request.images
            })
            this.assertOpen()
            const stream = this.streams.create(sessionId)
            const execution = { session, stream, gate }
            // 先登记运行，再让 Pi 产生任何事件。
            const done = Promise.resolve().then(() => this.execute(execution, input))
            const active = { ...execution, done }
            this.active.set(sessionId, active)
            this.returned.delete(sessionId)
            this.streams.emit(stream, {
                type: 'session.execution.started',
                created: Date.now(),
                data: { sessionId }
            })
            ready.resolve(active)
            return { session_id: sessionId, executionId: stream.executionId, status: 'running' }
        } catch (error) {
            try {
                await session?.dispose()
            } finally {
                this.release(sessionId)
                ready.resolve(undefined)
            }
            throw error
        }
    }

    async abort(execution: ActiveExecution): Promise<void> {
        this.titles.cancel(execution.stream.sessionId)
        execution.session.abort()
        execution.gate.cancelAll(ABORT_MESSAGE)
        await execution.done
    }

    async shutdown(): Promise<void> {
        this.shuttingDown = true
        this.titles.cancelAll()
        await Promise.all(
            Array.from(this.active.values(), async (entry) => {
                const execution = await entry
                if (execution) await this.abort(execution)
            })
        )
    }

    private release(sessionId: string): void {
        this.titles.finishExecution(sessionId)
        this.active.delete(sessionId)
    }

    private async close({ session, stream, gate }: Execution): Promise<void> {
        const { sessionId } = stream
        try {
            gate.cancelAll(ABORT_MESSAGE)
            const queue = session.queue.takeRemaining()
            if (queue.length) {
                this.returned.set(sessionId, queue)
                this.streams.emit(stream, {
                    type: 'session.queue.returned',
                    created: Date.now(),
                    data: { sessionId, queue }
                })
            }
        } finally {
            await session.dispose()
        }
    }

    private async execute(execution: Execution, input: UserInput): Promise<void> {
        const { session, stream } = execution
        const { sessionId } = stream
        const { sessionStore } = this.options
        try {
            const status = await session
                .execute(input, (event) => {
                    this.streams.emit(stream, event)
                    if (
                        event.type === 'session.user.submitted' &&
                        event.data.delivery === 'prompt'
                    ) {
                        void this.titles.submitted(sessionId, session, input.text)
                    }
                })
                .finally(() => this.close(execution))
                .catch(async (error) => {
                    await sessionStore.updateStatus(sessionId, 'failed')
                    throw error
                })
            await sessionStore.updateStatus(sessionId, status)
            this.streams.emit(stream, {
                type:
                    status === 'aborted'
                        ? 'session.execution.interrupted'
                        : 'session.execution.succeeded',
                created: Date.now(),
                data: { sessionId }
            })
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            this.streams.emit(stream, {
                type: 'session.execution.failed',
                created: Date.now(),
                data: { sessionId, error: { message } }
            })
        } finally {
            this.streams.finish(stream)
            this.release(sessionId)
        }
    }
}
