/**
 * Pi 消息与 Tewio `SessionMessage` 之间的转换，历史回放与实时事件共用。
 */
import type { AssistantMessage, ToolResultMessage, Usage, UserMessage } from '@earendil-works/pi-ai'
import { parseSkillBlock, type SessionEntry } from '@earendil-works/pi-coding-agent'
import { ImageMimeTypeSchema } from '@tewio/protocol'
import type {
    UserInput,
    SessionMessage,
    SessionMessageAssistantPart,
    SessionMessageToolPart,
    TokenUsage
} from '@tewio/protocol'
import type { StoredSessionEntry } from '../../storage/session-store.ts'

export type CommandInvocation = Required<Pick<UserInput, 'text' | 'commandSource'>>

export function extractUserInput(content: UserMessage['content'], command?: CommandInvocation): UserInput {
    const parts = typeof content === 'string' ? [] : content
    const images = parts
        .filter((part) => part.type === 'image')
        .map(({ mimeType, data }) => ({ mimeType: ImageMimeTypeSchema.parse(mimeType), data }))
    const attachments = images.length ? { images } : {}
    if (command) {
        return { ...command, ...attachments }
    }
    const text = typeof content === 'string' ? content : parts
        .filter((part) => part.type === 'text')
        .map((part) => part.text)
        .filter(Boolean)
        .join('\n')
    // Pi 原生 Skill 块自带调用名和参数，已有会话也能还原。
    const skill = parseSkillBlock(text)
    if (skill) {
        const invocation = [`/skill:${skill.name}`, skill.userMessage].filter(Boolean).join(' ')
        return { text: invocation, commandSource: 'skill', ...attachments }
    }
    return { text, ...attachments }
}

export function toTokenUsage(usage: Usage | undefined): TokenUsage | undefined {
    if (!usage) return undefined
    const input = Math.max(0, Math.round(usage.input))
    const output = Math.max(0, Math.round(usage.output))
    const reasoning = Math.max(0, Math.round(usage.reasoning ?? 0))
    const cacheRead = Math.max(0, Math.round(usage.cacheRead))
    const cacheWrite = Math.max(0, Math.round(usage.cacheWrite))
    const totalTokens =
        usage.totalTokens > 0
            ? Math.round(usage.totalTokens)
            : input + output + cacheRead + cacheWrite
    if (totalTokens === 0) return undefined
    return { input, output, reasoning, cacheRead, cacheWrite, totalTokens }
}

export function extractResultText(result: unknown): string {
    if (!result || typeof result !== 'object') return ''
    const content = (result as { content?: unknown }).content
    if (!Array.isArray(content)) return ''
    return content
        .map((part) => {
            if (!part || typeof part !== 'object') return ''
            const typed = part as { type?: string; text?: string; mimeType?: string }
            if (typed.type === 'text' && typeof typed.text === 'string') return typed.text
            if (typed.type === 'image') return `[image: ${typed.mimeType ?? 'image'}]`
            return ''
        })
        .filter(Boolean)
        .join('\n')
}

/** 实时追加和分支复制共用同一编码，保留 Pi 原生条目以及 Tewio 的消息身份和命令原文。 */
export function encodeSessionEntry(
    entry: SessionEntry,
    messageId?: string,
    command?: CommandInvocation
): StoredSessionEntry {
    return {
        id: entry.id,
        type: entry.type,
        parentId: entry.parentId,
        timestamp: entry.timestamp,
        payload: JSON.stringify(command ? { ...entry, tewioCommand: command } : entry),
        messageId: messageId ?? null,
        title: entry.type === 'session_info' ? entry.name?.trim() : undefined
    }
}

export function decodeSessionEntries(stored: readonly StoredSessionEntry[]) {
    const messageIds = new Map<string, string>()
    const commands = new Map<string, CommandInvocation>()
    const entries = stored.map(({ id, payload, messageId }) => {
        if (messageId !== null) messageIds.set(id, messageId)
        const entry = JSON.parse(payload) as SessionEntry & { tewioCommand?: CommandInvocation }
        if (entry.tewioCommand) {
            commands.set(id, entry.tewioCommand)
            delete entry.tewioCommand
        }
        return entry
    })
    return { entries, messageIds, commands }
}

export type DecodedHistory = ReturnType<typeof decodeSessionEntries>

export function projectSessionEntriesToMessages({
    entries,
    messageIds,
    commands
}: DecodedHistory): SessionMessage[] {
    const messages: SessionMessage[] = []
    const toolById = new Map<string, SessionMessageToolPart>()

    for (const entry of entries) {
        if (entry.type === 'message') {
            const msg = entry.message
            if (msg.role === 'user') {
                messages.push({
                    id: messageIds.get(entry.id) ?? entry.id,
                    type: 'user',
                    ...extractUserInput(msg.content, commands.get(entry.id)),
                    created: msg.timestamp
                })
            } else if (msg.role === 'assistant') {
                const assistant = msg as AssistantMessage
                toolById.clear()
                const parts: SessionMessageAssistantPart[] = []
                for (const block of assistant.content) {
                    if (block.type === 'thinking' && block.thinking) {
                        parts.push({ type: 'reasoning', text: block.thinking })
                    } else if (block.type === 'text' && block.text) {
                        parts.push({ type: 'text', text: block.text })
                    } else if (block.type === 'toolCall') {
                        const toolPart: SessionMessageToolPart = {
                            type: 'tool',
                            id: block.id,
                            name: block.name,
                            input: (block.arguments ?? {}) as Record<string, unknown>,
                            output: '',
                            status: 'running'
                        }
                        toolById.set(block.id, toolPart)
                        parts.push(toolPart)
                    }
                }
                const completed =
                    assistant.durationMs !== undefined
                        ? assistant.timestamp + Math.max(0, Math.round(assistant.durationMs))
                        : assistant.timestamp
                messages.push({
                    id: messageIds.get(entry.id) ?? entry.id,
                    type: 'assistant',
                    content: parts,
                    tokens: toTokenUsage(assistant.usage),
                    stopReason: assistant.stopReason,
                    ...(assistant.errorMessage
                        ? { error: { message: assistant.errorMessage } }
                        : {}),
                    created: assistant.timestamp,
                    completed
                })
            } else if (msg.role === 'toolResult') {
                const result = msg as ToolResultMessage
                const text = extractResultText(result)
                const target = toolById.get(result.toolCallId)
                if (target) {
                    target.output = text
                    target.status = result.isError ? 'error' : 'completed'
                    if (result.durationMs !== undefined) {
                        target.durationMs = Math.max(0, Math.round(result.durationMs))
                    }
                    if (result.isError) {
                        target.error = { message: text || 'Tool execution failed' }
                    }
                }
            }
        } else if (entry.type === 'compaction') {
            const parsedTs = Date.parse(entry.timestamp)
            messages.push({
                id: messageIds.get(entry.id) ?? entry.id,
                type: 'compaction',
                summary: entry.summary,
                tokensBefore: entry.tokensBefore,
                created: Number.isFinite(parsedTs) ? parsedTs : Date.now()
            })
        }
    }

    return messages
}
