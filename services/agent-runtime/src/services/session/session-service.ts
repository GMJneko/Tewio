import { resolve } from 'node:path'
import type {
    ForkSessionRequest,
    InteractionCancelRequest,
    InteractionReplyRequest,
    MessageControlRequest,
    ParsedStartSessionRequest,
    RuntimeEvent,
    SessionMessage,
    SessionSnapshot,
    SessionSummary,
    StartSessionResponse
} from '@tewio/protocol'
import {
    decodeSessionEntries,
    projectSessionEntriesToMessages
} from '../../engine/pi/message-mapper.ts'
import { forkSession } from '../../engine/pi/session-fork.ts'
import { InvalidInputError, NotFoundError, StateConflictError } from '../../shared/errors.ts'
import { sessionKind } from '../../shared/session-kind.ts'
import { SessionExecutions, type SessionServiceOptions } from './executions.ts'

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
 * 对外提供会话管理、快照查询和运行控制。历史记录由存储提供，当前轮次由 SessionExecutions 管理。
 */
export class SessionService {
    private readonly executions: SessionExecutions
    private readonly reserved = new Set<string>()

    constructor(private readonly options: SessionServiceOptions) {
        this.executions = new SessionExecutions(options)
    }

    get hasActiveExecutions(): boolean {
        return this.executions.busy
    }

    public async list(options?: {
        workspaceDir?: string | null
        limit?: number
    }): Promise<SessionSummary[]> {
        return (await this.options.sessionStore.list(options)).map((summary) =>
            this.liveSummary(summary)
        )
    }

    /** 为列表、单会话查询和快照补上运行状态与独立的标题生成进度。 */
    private liveSummary(summary: SessionSummary): SessionSummary {
        return {
            ...summary,
            status: this.executions.status(summary.session_id) ?? summary.status,
            ...(this.executions.titles.pending(summary.session_id) ? { title_pending: true } : {})
        }
    }

    public async get(raw: string): Promise<SessionSummary> {
        const sessionId = assertValidSessionId(raw)
        return this.liveSummary(await this.getSessionOrThrow(sessionId))
    }

    public async getMessages(raw: string): Promise<SessionMessage[]> {
        const history = await this.options.sessionStore.loadEntries(assertValidSessionId(raw))
        return projectSessionEntriesToMessages(decodeSessionEntries(history.entries))
    }

    public async snapshot(raw: string): Promise<SessionSnapshot> {
        const sessionId = assertValidSessionId(raw)
        const active = await this.executions.get(sessionId)
        const summary = await this.getSessionOrThrow(sessionId)
        const messages = active?.session.messages ?? (await this.getMessages(sessionId))
        // 读取历史期间运行可能已切换，不能把旧消息和新运行的 SSE 游标拼成同一份快照。
        if (active !== this.executions.get(sessionId)) return this.snapshot(sessionId)
        return {
            session: this.liveSummary(summary),
            messages,
            executionId: active?.stream.executionId ?? null,
            seq: active?.stream.seq ?? 0,
            pendingInteractions: active?.gate.requests ?? [],
            queue: active?.session.queue.snapshot ?? [],
            returned: this.executions.drafts(sessionId)
        }
    }

    /** 手动改名同时取消尚未触发和已经在生成的标题任务。 */
    public async rename(raw: string, title: string): Promise<SessionSummary> {
        const sessionId = assertValidSessionId(raw)
        this.executions.assertOpen()
        if (this.reserved.has(sessionId)) throw new StateConflictError('Session is busy')
        const summary = await this.options.sessionStore.rename(sessionId, title)
        if (!summary) throw new NotFoundError('Session not found')
        this.executions.titles.cancel(sessionId)
        return this.liveSummary(summary)
    }

    /** 从已落库的 Pi 历史创建独立会话。创建时不启动执行，也不带入原会话的交互和草稿。 */
    public async fork(raw: string, request: ForkSessionRequest): Promise<SessionSummary> {
        const sessionId = assertValidSessionId(raw)
        const { kind = 'normal', message_id: messageId, initial_message: initial } = request
        return this.withReservedSession(sessionId, async () => {
            // 指定的历史路径只读已提交的条目，不读取运行中的消息或游标。
            if (!messageId && this.executions.get(sessionId))
                throw new StateConflictError('Session is busy')
            const source = await this.getSessionOrThrow(sessionId)
            const history = await this.options.sessionStore.loadEntries(sessionId)
            const branch = forkSession(source.workspace_dir, history, kind, messageId)
            await this.options.sessionStore.create({
                ...branch,
                workspaceDir: source.workspace_dir,
                title: kind === 'normal' ? `[fork]${source.title}` : source.title
            })
            if (initial) this.executions.setInitialMessage(branch.sessionId, initial)
            return this.getSessionOrThrow(branch.sessionId)
        })
    }

    public async delete(raw: string): Promise<void> {
        const sessionId = assertValidSessionId(raw)
        await this.withReservedSession(sessionId, async () => {
            const execution = this.executions.get(sessionId)
            if (execution) {
                if (sessionKind(sessionId) !== 'ephemeral')
                    throw new StateConflictError('Session is busy')
                // 丢弃临时会话要等准备、交互和 Pi 关闭钩子全部结束，避免删除后又有写入。
                const active = await execution
                if (active && this.executions.get(sessionId) === active)
                    await this.executions.abort(active)
            }
            this.executions.titles.cancel(sessionId)
            if (!(await this.options.sessionStore.delete(sessionId)))
                throw new NotFoundError('Session not found')
            this.executions.forget(sessionId)
        })
    }

    /** 首次等待前占位，确保复制历史和删除期间源会话无法启动新执行。 */
    private async withReservedSession<T>(sessionId: string, action: () => Promise<T>): Promise<T> {
        this.executions.assertOpen()
        if (this.reserved.has(sessionId)) {
            throw new StateConflictError('Session is busy')
        }
        this.reserved.add(sessionId)
        try {
            return await action()
        } finally {
            this.reserved.delete(sessionId)
        }
    }

    /**
     * 返回工作区可用的 Slash 命令列表。未指定工作区时，跳过工作区资源。
     * 传入 sessionId 时，直接读取该会话当前轮次的命令。会话不存在或未运行时抛错。
     */
    async listCommands(workspace?: string, sessionId?: string) {
        if (sessionId) {
            const active = await this.requireExecution(sessionId)
            return active.session.commands
        }
        const workspaceDir = workspace?.trim() ? resolve(workspace.trim()) : null
        return this.options.host.listCommands(
            workspaceDir,
            await this.options.skills.resources(workspaceDir)
        )
    }

    public async start(
        raw: string,
        request: ParsedStartSessionRequest
    ): Promise<StartSessionResponse> {
        const sessionId = assertValidSessionId(raw)
        if (this.reserved.has(sessionId)) throw new StateConflictError('Session is busy')
        return this.executions.start(sessionId, request)
    }

    public async subscribe(
        sessionIdRaw: string,
        afterSeq = 0,
        signal?: AbortSignal,
        executionId?: string
    ): Promise<AsyncGenerator<RuntimeEvent>> {
        const sessionId = assertValidSessionId(sessionIdRaw)
        await this.executions.get(sessionId)
        const { streams } = this.executions
        const stream = streams.get(sessionId)
        if (!stream) await this.getSessionOrThrow(sessionId)
        return streams.subscribe(stream, executionId, afterSeq, signal)
    }

    public async steer(
        sessionId: string,
        { message, images }: MessageControlRequest
    ): Promise<void> {
        const active = await this.requireExecution(sessionId)
        await active.session.queue.enqueue('steer', { text: message, images })
    }

    public async followUp(
        sessionId: string,
        { message, images }: MessageControlRequest
    ): Promise<void> {
        const active = await this.requireExecution(sessionId)
        await active.session.queue.enqueue('follow_up', { text: message, images })
    }

    public async queue(
        sessionId: string,
        { message, images }: MessageControlRequest
    ): Promise<void> {
        const active = await this.requireExecution(sessionId)
        await active.session.queue.enqueue('pending', { text: message, images })
    }

    public async steerPending(sessionId: string, messageId: string): Promise<void> {
        const active = await this.requireExecution(sessionId)
        await active.session.queue.steerPending(messageId)
    }

    public async removePending(sessionId: string, messageId: string) {
        const active = await this.requireExecution(sessionId)
        return active.session.queue.removePending(messageId)
    }

    public async abort(sessionId: string): Promise<void> {
        const execution = await this.requireExecution(sessionId)
        await this.executions.abort(execution)
    }

    public async replyInteraction(
        sessionIdRaw: string,
        interactionId: string,
        body: InteractionReplyRequest
    ): Promise<void> {
        const active = await this.requireExecution(sessionIdRaw)
        active.gate.reply(interactionId, body)
    }

    public async cancelInteraction(
        sessionIdRaw: string,
        interactionId: string,
        body?: InteractionCancelRequest
    ): Promise<void> {
        const active = await this.requireExecution(sessionIdRaw)
        active.gate.cancel(interactionId, body?.reason)
    }

    public shutdown(): Promise<void> {
        return this.executions.shutdown()
    }

    private async getSessionOrThrow(sessionId: string): Promise<SessionSummary> {
        const found = await this.options.sessionStore.get(sessionId)
        if (!found) {
            throw new NotFoundError(`Session '${sessionId}' not found`)
        }
        return found
    }

    private async requireExecution(raw: string) {
        const sessionId = assertValidSessionId(raw)
        const active = await this.executions.get(sessionId)
        if (!active || active !== this.executions.get(sessionId)) {
            await this.getSessionOrThrow(sessionId)
            throw new StateConflictError(`Session '${sessionId}' is not currently running`)
        }
        return active
    }
}
