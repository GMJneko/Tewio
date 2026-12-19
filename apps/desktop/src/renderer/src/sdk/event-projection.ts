import type { InteractionRequest, SessionMessage, TokenUsage, UserInput } from './runtime-types'

export type ToolCategory = 'read' | 'command' | 'action'

export interface ProjectedToolCall {
  toolCallId: string
  toolName: string
  category: ToolCategory
  arguments: Record<string, unknown>
  output: string
  status: 'running' | 'completed' | 'error'
  durationMs: number | null
}

export interface ToolSummaryCounts {
  actions: number
  reads: number
  commands: number
}

export type ProjectedTurnItem =
  | {
      id: string
      kind: 'thinking'
      text: string
      streaming: boolean
      durationMs: number | null
    }
  | {
      id: string
      kind: 'text'
      text: string
      streaming: boolean
    }
  | {
      id: string
      kind: 'tool_group'
      toolCalls: ProjectedToolCall[]
      counts: ToolSummaryCounts
    }
  | {
      id: string
      kind: 'notice'
      noticeKind: 'compaction' | 'retry'
      text: string
    }

export interface ProjectedTurn {
  id: string
  /** 已完成回复的真实消息 ID。轮次 ID 通常来自用户消息，不能用于创建会话分支。 */
  replyMessageId?: string
  user: UserInput | null
  items: ProjectedTurnItem[]
  status: 'running' | 'completed' | 'failed' | 'aborted'
  startedAt: string
  completedAt: string | null
  durationMs: number | null
  error: string | null
}

export interface ProjectedTimeline {
  turns: ProjectedTurn[]
  pendingInteractions: InteractionRequest[]
  latestUsage: TokenUsage | null
  isRunning: boolean
}

const READ_TOOLS = new Set(['read', 'grep', 'find', 'ls', 'glob', 'list', 'list_dir', 'search'])
const COMMAND_TOOLS = new Set(['bash', 'shell', 'exec', 'terminal', 'run_command'])

export function formatDurationZh(ms: number | null): string {
  if (ms === null || ms < 0) return ''
  const secs = Math.max(1, Math.round(ms / 1000))
  if (secs < 60) return `${secs}秒`
  const mins = Math.floor(secs / 60)
  const rem = secs % 60
  return rem > 0 ? `${mins}分 ${rem}秒` : `${mins}分`
}

export function classifyTool(toolName: string): ToolCategory {
  const lower = toolName.toLowerCase()
  if (READ_TOOLS.has(lower) || lower.startsWith('read_') || lower.startsWith('search_')) {
    return 'read'
  }
  if (COMMAND_TOOLS.has(lower) || lower.includes('bash') || lower.includes('shell')) {
    return 'command'
  }
  return 'action'
}

/**
 * 最近一次有效的模型用量已经包含此前的上下文和推理输出。压缩会使之前的读数失效，
 * 包括侧聊继承的分支点读数，直到模型再次返回用量。
 */
export function latestContextUsage(
  messages: readonly SessionMessage[],
  inherited: TokenUsage | null = null
): TokenUsage | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]!
    if (message.type === 'compaction') return null
    if (
      message.type === 'assistant' &&
      message.stopReason !== 'aborted' &&
      message.stopReason !== 'error' &&
      message.tokens &&
      message.tokens.totalTokens > 0
    )
      return message.tokens
  }
  return inherited
}

function toIso(ms: number): string {
  return new Date(ms).toISOString()
}

function pushToolCall(
  turn: ProjectedTurn,
  params: {
    idPrefix: string
    toolCallId: string
    toolName: string
    args: Record<string, unknown>
    output?: string
    status: 'running' | 'completed' | 'error'
    durationMs?: number | null
  }
): ProjectedToolCall {
  const category = classifyTool(params.toolName)
  const item: ProjectedToolCall = {
    toolCallId: params.toolCallId,
    toolName: params.toolName,
    category,
    arguments: params.args,
    output: params.output ?? '',
    status: params.status,
    durationMs: params.durationMs ?? null
  }

  const last = turn.items[turn.items.length - 1]
  if (last && last.kind === 'tool_group') {
    last.toolCalls.push(item)
    if (category === 'read') last.counts.reads += 1
    else if (category === 'command') last.counts.commands += 1
    else last.counts.actions += 1
  } else {
    turn.items.push({
      id: `${params.idPrefix}:tools:${params.toolCallId}`,
      kind: 'tool_group',
      toolCalls: [item],
      counts: {
        actions: category === 'action' ? 1 : 0,
        reads: category === 'read' ? 1 : 0,
        commands: category === 'command' ? 1 : 0
      }
    })
  }
  return item
}

type Notice = Extract<ProjectedTurnItem, { kind: 'notice' }>

/** 每个视图独立复用已完成的轮次。消息引用或分组边界变化后重新投影。 */
export function createTimelineProjector(inheritedUsage: TokenUsage | null = null) {
  const completed = new WeakMap<
    SessionMessage,
    { messages: SessionMessage[]; turn: ProjectedTurn }
  >()
  return function projectSessionToTimeline(
    messages: readonly SessionMessage[],
    isRunning = false,
    pendingInteractions: InteractionRequest[] = [],
    notice: Notice | null = null
  ): ProjectedTimeline {
    const turns: ProjectedTurn[] = []
    for (let start = 0; start < messages.length;) {
      const first = messages[start]!
      let end = start + 1
      while (end < messages.length && messages[end]?.type !== 'user') end++
      const live = isRunning && end === messages.length
      const cached = live ? undefined : completed.get(first)
      let turn: ProjectedTurn
      if (
        cached &&
        cached.messages.length === end - start &&
        cached.messages.every((msg, i) => msg === messages[start + i])
      ) {
        turn = cached.turn
      } else {
        const group = messages.slice(start, end)
        turn = projectTurn(first, group, live, notice)
        if (!live) completed.set(first, { messages: group, turn })
      }
      turns.push(turn)
      start = end
    }
    return {
      turns,
      pendingInteractions,
      latestUsage: latestContextUsage(messages, inheritedUsage),
      isRunning
    }
  }
}

function projectTurn(
  first: SessionMessage,
  messages: readonly SessionMessage[],
  isRunning: boolean,
  notice: Notice | null
): ProjectedTurn {
  const startedAt = toIso(first.created)
  const turn: ProjectedTurn = {
    id: 'msg:' + first.id,
    user: first.type === 'user' ? first : null,
    items: [],
    status: 'completed',
    startedAt,
    completedAt: startedAt,
    durationMs: null,
    error: null
  }
  for (const msg of messages) {
    if (msg.type === 'assistant') {
      let thinkOrdinal = 0
      let textOrdinal = 0
      msg.content.forEach((part, idx) => {
        if (!part) return
        const streaming = isRunning && msg.completed === undefined && idx === msg.content.length - 1
        // Pi 的 reasoning.started 先于首段思考文字；历史中仍跳过空内容。
        // 按同类可见序号编号，避免实时流含空块而快照省略空块时 React key 偏移导致重挂载。
        if (part.type === 'reasoning' && (part.text || streaming)) {
          turn.items.push({
            id: `${msg.id}:think:${thinkOrdinal++}`,
            kind: 'thinking',
            text: part.text,
            streaming,
            durationMs: part.durationMs ?? null
          })
        } else if (part.type === 'text' && part.text) {
          turn.items.push({
            id: `${msg.id}:text:${textOrdinal++}`,
            kind: 'text',
            text: part.text,
            streaming
          })
        } else if (part.type === 'tool') {
          pushToolCall(turn, {
            idPrefix: msg.id,
            toolCallId: part.id,
            toolName: part.name,
            args: part.input,
            output: part.output || part.error?.message || '',
            status: part.status,
            durationMs: part.durationMs ?? null
          })
        }
      })

      // 压缩提示可能排在最终正文之后。只允许从有正文的完整回复分支，避免指向中间工具调用。
      turn.replyMessageId =
        textOrdinal > 0 &&
        (msg.stopReason === 'stop' || msg.stopReason === 'length') &&
        !msg.content.some((part) => part?.type === 'tool')
          ? msg.id
          : undefined
      const completedMs = msg.completed ?? msg.created
      turn.completedAt = toIso(completedMs)
      const startMs = Date.parse(turn.startedAt)
      if (Number.isFinite(startMs) && completedMs >= startMs) {
        turn.durationMs = completedMs - startMs
      }

      if (msg.error) {
        turn.status = 'failed'
        turn.error = msg.error.message
      } else if (msg.stopReason === 'aborted') {
        turn.status = 'aborted'
      }
    } else if (msg.type === 'compaction') {
      turn.items.push({
        id: `${msg.id}:compaction`,
        kind: 'notice',
        noticeKind: 'compaction',
        text: `上下文已压缩${msg.summary ? `：${msg.summary}` : ''}`
      })
    }
  }

  if (isRunning) {
    turn.status = 'running'
    turn.completedAt = null
    turn.durationMs = null
    if (notice) turn.items.push(notice)
  }
  return turn
}
