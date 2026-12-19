import type { AgentEvent, SessionMessage, SessionMessageToolPart } from './events'

export function applyTranscriptEvent(messages: SessionMessage[], event: AgentEvent): void {
    if (event.type === 'session.user.submitted') {
        const { messageId, text, images, commandSource } = event.data
        messages.push({ id: messageId, type: 'user', text, images, commandSource, created: event.created })
        return
    }
    if (event.type === 'session.compaction.ended' && event.data.summary) {
        messages.push({
            id: event.data.messageId,
            type: 'compaction',
            summary: event.data.summary,
            created: event.created
        })
        return
    }
    if (!('messageId' in event.data) || event.type === 'session.compaction.ended') return
    const { messageId } = event.data
    const index = messages.findLastIndex((message) => message.id === messageId)
    const existing = messages[index]
    if (existing && existing.type !== 'assistant') return
    const content = existing ? [...existing.content] : []
    const message = existing
        ? { ...existing, content }
        : {
              type: 'assistant' as const,
              id: messageId,
              created: event.created,
              content
          }
    if (event.type === 'session.step.ended') {
        const { tokens, stopReason, error } = event.data
        Object.assign(message, { completed: event.created, tokens, stopReason, error })
    } else if ('ordinal' in event.data) {
        const part = content[event.data.ordinal]
        const type = event.type.startsWith('session.text.') ? 'text' : 'reasoning'
        const prefix = part?.type === type ? part.text : ''
        const text =
            'delta' in event.data
                ? prefix + event.data.delta
                : 'text' in event.data
                  ? event.data.text
                  : prefix
        content[event.data.ordinal] = { type, text }
    } else if ('id' in event.data) {
        const data = event.data
        const slot = content.findIndex((part) => part?.type === 'tool' && part.id === data.id)
        const previous = content[slot]
        const tool: SessionMessageToolPart = {
            type: 'tool',
            id: data.id,
            name: data.name,
            status: 'running',
            input: {},
            output: '',
            ...(previous?.type === 'tool' ? previous : {})
        }
        if ('input' in data) tool.input = data.input
        if ('output' in data) tool.output = data.output
        if (event.type === 'session.tool.failed' || event.type === 'session.tool.succeeded') {
            tool.status = event.type === 'session.tool.failed' ? 'error' : 'completed'
            tool.durationMs = event.data.durationMs
            if ('error' in event.data) tool.error = event.data.error
        }
        content[slot < 0 ? content.length : slot] = tool
    }
    messages[index < 0 ? messages.length : index] = message
}
