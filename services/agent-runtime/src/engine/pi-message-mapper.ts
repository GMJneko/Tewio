/**
 * Pi 消息与 Tewio `SessionMessage` 之间的转换，历史回放与实时事件共用。
 */
import type { AssistantMessage, ToolResultMessage, Usage, UserMessage } from '@earendil-works/pi-ai'
import type { SessionEntry } from '@earendil-works/pi-coding-agent'
import { ImageMimeTypeSchema } from '@tewio/protocol'
import type {
    UserInput,
    SessionMessage,
    SessionMessageAssistantPart,
    SessionMessageToolPart,
    TokenUsage
} from '@tewio/protocol'
import type { StoredSessionEntry } from '../storage/session-store.ts'

export function extractUserInput(content: UserMessage['content']): UserInput {
    if (typeof content === 'string') return { text: content }
    const text = content
        .filter((part) => part.type === 'text')
        .map((part) => part.text)
        .filter(Boolean)
        .join('\n')
    const images = content
        .filter((part) => part.type === 'image')
        .map(({ mimeType, data }) => ({ mimeType: ImageMimeTypeSchema.parse(mimeType), data }))
    return images.length ? { text, images } : { text }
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

export function decodeSessionEntries(stored: readonly StoredSessionEntry[]) {
    const messageIds = new Map<string, string>()
    const entries = stored.map(({ id, payload, messageId }) => {
        if (messageId !== null) messageIds.set(id, messageId)
        return JSON.parse(payload) as SessionEntry
    })
    return { entries, messageIds }
}

export type DecodedHistory = ReturnType<typeof decodeSessionEntries>

export function projectSessionEntriesToMessages({
    entries,
    messageIds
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
                    ...extractUserInput(msg.content),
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
