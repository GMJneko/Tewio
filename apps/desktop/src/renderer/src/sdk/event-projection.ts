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

export interface ProjectedUsage {
  input: number
  output: number
  reasoning: number
  cacheRead: number
  cacheWrite: number
  totalTokens: number
}

export interface ProjectedTurn {
  id: string
  user: UserInput | null
  items: ProjectedTurnItem[]
  status: 'running' | 'completed' | 'failed' | 'aborted'
  startedAt: string
  completedAt: string | null
  durationMs: number | null
  usage: ProjectedUsage | null
  error: string | null
}

export interface ProjectedTimeline {
  turns: ProjectedTurn[]
  pendingInteractions: InteractionRequest[]
  latestUsage: ProjectedUsage | null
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

function toProjectedUsage(tokens: TokenUsage | undefined | null): ProjectedUsage | null {
  if (!tokens) return null
  const input = Math.max(0, Math.round(tokens.input))
  const output = Math.max(0, Math.round(tokens.output))
  const reasoning = Math.max(0, Math.round(tokens.reasoning))
  const cacheRead = Math.max(0, Math.round(tokens.cacheRead))
  const cacheWrite = Math.max(0, Math.round(tokens.cacheWrite))
  const totalTokens = Math.max(
    Math.round(tokens.totalTokens),
    input + output + reasoning + cacheRead + cacheWrite
  )
  if (totalTokens === 0) return null
  return { input, output, reasoning, cacheRead, cacheWrite, totalTokens }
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

export function projectSessionToTimeline(
  messages: readonly SessionMessage[],
  isRunning = false,
  pendingInteractions: InteractionRequest[] = [],
  notice: Extract<ProjectedTurnItem, { kind: 'notice' }> | null = null
): ProjectedTimeline {
  const turns: ProjectedTurn[] = []
  let latestUsage: ProjectedUsage | null = null
  let currentTurn: ProjectedTurn | null = null

  const ensurePersistedTurn = (id: string, startedAt: string): ProjectedTurn => {
    if (!currentTurn) {
      currentTurn = {
        id,
        user: null,
        items: [],
        status: 'completed',
        startedAt,
        completedAt: startedAt,
        durationMs: null,
        usage: null,
        error: null
      }
      turns.push(currentTurn)
    }
    return currentTurn
  }

  for (const msg of messages) {
    if (msg.type === 'user') {
      const ts = toIso(msg.created)
      currentTurn = {
        id: `msg:${msg.id}`,
        user: msg,
        items: [],
        status: 'completed',
        startedAt: ts,
        completedAt: ts,
        durationMs: null,
        usage: null,
        error: null
      }
      turns.push(currentTurn)
    } else if (msg.type === 'assistant') {
      const createdAt = toIso(msg.created)
      const turn = ensurePersistedTurn(`msg:${msg.id}`, createdAt)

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

      const usage = toProjectedUsage(msg.tokens)
      if (usage) {
        turn.usage = usage
        latestUsage = usage
      }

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
      const turn = ensurePersistedTurn(`msg:${msg.id}`, toIso(msg.created))
      turn.items.push({
        id: `${msg.id}:compaction`,
        kind: 'notice',
        noticeKind: 'compaction',
        text: `上下文已压缩${msg.summary ? `：${msg.summary}` : ''}`
      })
    }
  }

  const last = turns.at(-1)
  if (isRunning && last) {
    last.status = 'running'
    last.completedAt = null
    last.durationMs = null
    if (notice) last.items.push(notice)
  }
  return { turns, pendingInteractions, latestUsage, isRunning }
}
