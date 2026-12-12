import { randomUUID } from 'node:crypto'
import { extractResultText, toTokenUsage } from './pi-message-mapper.ts'
import type { AssistantMessage } from '@earendil-works/pi-ai'
import type { AgentSessionEvent } from '@earendil-works/pi-coding-agent'
import type { AgentEvent } from '@tewio/protocol'

function asRecord(value: unknown): Record<string, unknown> {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
        return value as Record<string, unknown>
    }
    return {}
}

/**
 * 将单个 Pi `AgentSession` 的原生事件流归一化为 Tewio 点分 `AgentEvent`：
 * `session.step.*`、`session.reasoning.*`、`session.text.*`、`session.tool.*`、`session.compaction.*`、`session.retry.*`。
 */
export class PiEventMapper {
    private toolOwner = ''
    private currentAssistantMessageId: string | null = null
    public lastStopReason: string | null = null
    public lastErrorMessage: string | null = null

    constructor(private readonly sessionId: string) {}

    public map(ev: AgentSessionEvent): AgentEvent[] {
        const now = Date.now()
        const sessionId = this.sessionId

        switch (ev.type) {
            case 'message_start': {
                if (ev.message.role !== 'assistant') return []
                const messageId = randomUUID()
                this.currentAssistantMessageId = messageId
                return [
                    {
                        type: 'session.step.started',
                        created: now,
                        data: { sessionId, messageId }
                    }
                ]
            }

            case 'message_update': {
                const messageId = this.ensureAssistantMessageId()
                const sub = ev.assistantMessageEvent
                switch (sub.type) {
                    case 'thinking_start':
                        return [
                            {
                                type: 'session.reasoning.started',
                                created: now,
                                data: { sessionId, messageId, ordinal: sub.contentIndex }
                            }
                        ]
                    case 'thinking_delta':
                        return [
                            {
                                type: 'session.reasoning.delta',
                                created: now,
                                data: {
                                    sessionId,
                                    messageId,
                                    ordinal: sub.contentIndex,
                                    delta: sub.delta
                                }
                            }
                        ]
                    case 'thinking_end':
                        return [
                            {
                                type: 'session.reasoning.ended',
                                created: now,
                                data: {
                                    sessionId,
                                    messageId,
                                    ordinal: sub.contentIndex,
                                    text: sub.content
                                }
                            }
                        ]
                    case 'text_start':
                        return [
                            {
                                type: 'session.text.started',
                                created: now,
                                data: { sessionId, messageId, ordinal: sub.contentIndex }
                            }
                        ]
                    case 'text_delta':
                        return [
                            {
                                type: 'session.text.delta',
                                created: now,
                                data: {
                                    sessionId,
                                    messageId,
                                    ordinal: sub.contentIndex,
                                    delta: sub.delta
                                }
                            }
                        ]
                    case 'text_end':
                        return [
                            {
                                type: 'session.text.ended',
                                created: now,
                                data: {
                                    sessionId,
                                    messageId,
                                    ordinal: sub.contentIndex,
                                    text: sub.content
                                }
                            }
                        ]
                    case 'toolcall_start': {
                        const block = sub.partial.content[sub.contentIndex]
                        if (block && block.type === 'toolCall') {
                            return [
                                {
                                    type: 'session.tool.input.started',
                                    created: now,
                                    data: {
                                        sessionId,
                                        messageId,
                                        id: block.id,
                                        name: block.name
                                    }
                                }
                            ]
                        }
                        return []
                    }
                    default:
                        return []
                }
            }

            case 'message_end': {
                if (ev.message.role !== 'assistant') return []
                const assistant = ev.message as AssistantMessage
                const messageId = this.ensureAssistantMessageId()
                this.lastStopReason = assistant.stopReason
                this.lastErrorMessage = assistant.errorMessage ?? null
                this.toolOwner = messageId
                this.currentAssistantMessageId = null
                return [
                    {
                        type: 'session.step.ended',
                        created: now,
                        data: {
                            sessionId,
                            messageId,
                            tokens: toTokenUsage(assistant.usage),
                            stopReason: assistant.stopReason,
                            ...(assistant.errorMessage
                                ? { error: { message: assistant.errorMessage } }
                                : {})
                        }
                    }
                ]
            }

            case 'tool_execution_start': {
                return [
                    {
                        type: 'session.tool.called',
                        created: now,
                        data: {
                            sessionId,
                            messageId: this.toolOwner,
                            id: ev.toolCallId,
                            name: ev.toolName,
                            input: asRecord(ev.args)
                        }
                    }
                ]
            }

            case 'tool_execution_update': {
                const output = extractResultText(ev.partialResult)
                if (!output) return []
                return [
                    {
                        type: 'session.tool.progress',
                        created: now,
                        data: {
                            sessionId,
                            messageId: this.toolOwner,
                            id: ev.toolCallId,
                            name: ev.toolName,
                            output
                        }
                    }
                ]
            }

            case 'tool_execution_end': {
                const output = extractResultText(ev.result)
                const durationMs =
                    ev.durationMs !== undefined ? Math.max(0, Math.round(ev.durationMs)) : undefined
                if (ev.isError) {
                    return [
                        {
                            type: 'session.tool.failed',
                            created: now,
                            data: {
                                sessionId,
                                messageId: this.toolOwner,
                                id: ev.toolCallId,
                                name: ev.toolName,
                                output,
                                error: { message: output || `Tool '${ev.toolName}' failed` },
                                ...(durationMs !== undefined ? { durationMs } : {})
                            }
                        }
                    ]
                }
                return [
                    {
                        type: 'session.tool.succeeded',
                        created: now,
                        data: {
                            sessionId,
                            messageId: this.toolOwner,
                            id: ev.toolCallId,
                            name: ev.toolName,
                            output,
                            ...(durationMs !== undefined ? { durationMs } : {})
                        }
                    }
                ]
            }

            case 'compaction_start': {
                return [
                    {
                        type: 'session.compaction.started',
                        created: now,
                        data: { sessionId, reason: ev.reason }
                    }
                ]
            }

            case 'compaction_end': {
                if (ev.errorMessage) {
                    return [
                        {
                            type: 'session.compaction.failed',
                            created: now,
                            data: { sessionId, error: { message: ev.errorMessage } }
                        }
                    ]
                }
                return [
                    {
                        type: 'session.compaction.ended',
                        created: now,
                        data: {
                            sessionId,
                            summary: ev.result?.summary,
                            messageId: randomUUID(),
                            aborted: ev.aborted
                        }
                    }
                ]
            }

            case 'auto_retry_start': {
                return [
                    {
                        type: 'session.retry.scheduled',
                        created: now,
                        data: {
                            sessionId,
                            attempt: ev.attempt,
                            maxAttempts: ev.maxAttempts,
                            delayMs: ev.delayMs,
                            error: { message: ev.errorMessage }
                        }
                    }
                ]
            }

            case 'auto_retry_end': {
                return [
                    {
                        type: 'session.retry.ended',
                        created: now,
                        data: {
                            sessionId,
                            attempt: ev.attempt,
                            success: ev.success,
                            ...(ev.finalError ? { error: { message: ev.finalError } } : {})
                        }
                    }
                ]
            }

            default:
                return []
        }
    }

    private ensureAssistantMessageId(): string {
        if (!this.currentAssistantMessageId) {
            this.currentAssistantMessageId = randomUUID()
        }
        return this.currentAssistantMessageId
    }
}
