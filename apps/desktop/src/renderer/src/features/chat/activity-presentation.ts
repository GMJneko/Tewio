import {
  formatDurationZh,
  type ProjectedToolCall,
  type ProjectedTurnItem,
  type ToolSummaryCounts
} from '@renderer/sdk/event-projection'

export type ActivityStep = Extract<ProjectedTurnItem, { kind: 'thinking' | 'tool_group' }>

export type StepIconKind =
  'thinking' | 'search' | 'folder' | 'read' | 'command' | 'edit' | 'action' | 'error'

export interface ActivityPresentation {
  /** Logical step key; changing it triggers the horizontal blur-slide transition. */
  stepKey: string
  iconKind: StepIconKind | null
  label: string
  /** True while the step is actively running (enables left-to-right text light sweep). */
  shimmer: boolean
}

const SEARCH_TOOLS = new Set(['grep', 'find', 'glob', 'search'])
const DIR_TOOLS = new Set(['ls', 'list', 'list_dir'])
const EDIT_TOOLS = new Set(['edit', 'write', 'patch', 'str_replace', 'multi_edit', 'replace'])

function shortText(value: string, maxLen = 36): string {
  const singleLine = value.replace(/\s+/g, ' ').trim()
  if (singleLine.length <= maxLen) return singleLine
  return `${singleLine.slice(0, maxLen - 1)}…`
}

function baseName(rawPath: string): string {
  const trimmed = rawPath.trim().replace(/[\\/]+$/, '')
  if (!trimmed) return ''
  const parts = trimmed.split(/[\\/]/)
  return parts[parts.length - 1] || trimmed
}

function firstStringArg(args: Record<string, unknown>, keys: readonly string[]): string | null {
  for (const key of keys) {
    const val = args[key]
    if (typeof val === 'string' && val.trim()) return val.trim()
  }
  return null
}

function describeRunningTool(call: ProjectedToolCall): Omit<ActivityPresentation, 'shimmer'> {
  const lower = call.toolName.toLowerCase()
  const stepKey = `tool:${call.toolCallId}`

  if (SEARCH_TOOLS.has(lower) || lower.startsWith('search_')) {
    const query = firstStringArg(call.arguments, ['pattern', 'query', 'q', 'glob'])
    return {
      stepKey,
      iconKind: 'search',
      label: query ? `正在搜索 ${shortText(query, 32)}` : '正在搜索文件'
    }
  }

  if (DIR_TOOLS.has(lower)) {
    const dir = firstStringArg(call.arguments, ['path', 'dir', 'directory'])
    const name = dir ? baseName(dir) : ''
    return {
      stepKey,
      iconKind: 'folder',
      label: name ? `正在查看 ${shortText(name, 32)}` : '正在查看目录'
    }
  }

  if (call.category === 'read') {
    const path = firstStringArg(call.arguments, ['path', 'file_path', 'file'])
    const name = path ? baseName(path) : ''
    return {
      stepKey,
      iconKind: 'read',
      label: name ? `正在读取 ${shortText(name, 32)}` : '正在读取文件'
    }
  }

  if (call.category === 'command') {
    const cmd = firstStringArg(call.arguments, ['command', 'cmd'])
    return {
      stepKey,
      iconKind: 'command',
      label: cmd ? `正在运行 ${shortText(cmd, 34)}` : '正在运行命令'
    }
  }

  if (EDIT_TOOLS.has(lower) || lower.startsWith('write_') || lower.startsWith('edit_')) {
    const path = firstStringArg(call.arguments, ['path', 'file_path', 'file'])
    const name = path ? baseName(path) : ''
    const verb = lower.startsWith('write') ? '正在写入' : '正在编辑'
    return {
      stepKey,
      iconKind: 'edit',
      label: name ? `${verb} ${shortText(name, 32)}` : `${verb}文件`
    }
  }

  if (lower === 'ask_user_question') {
    return { stepKey, iconKind: 'action', label: '等待你的确认' }
  }

  return {
    stepKey,
    iconKind: 'action',
    label: `正在执行 ${shortText(call.toolName, 30)}`
  }
}

function buildCompletedSummary(steps: ActivityStep[]): ActivityPresentation {
  if (steps.length === 1 && steps[0]?.kind === 'thinking') {
    const dur = formatDurationZh(steps[0].durationMs)
    return {
      stepKey: 'summary',
      iconKind: 'thinking',
      label: dur ? `已思考 ${dur}` : '已思考',
      shimmer: false
    }
  }

  const counts: ToolSummaryCounts = { actions: 0, reads: 0, commands: 0 }
  let hasThinking = false
  let hasError = false

  for (const step of steps) {
    if (step.kind === 'thinking') {
      hasThinking = true
    } else {
      counts.actions += step.counts.actions
      counts.reads += step.counts.reads
      counts.commands += step.counts.commands
      for (const call of step.toolCalls) {
        if (call.status === 'error') hasError = true
      }
    }
  }

  const parts: string[] = []
  if (hasThinking) parts.push('已思考')
  if (counts.commands > 0) {
    parts.push(counts.commands === 1 ? '运行了命令' : `运行了 ${counts.commands} 条命令`)
  }
  if (counts.reads > 0) {
    parts.push(counts.reads === 1 ? '读取了文件' : `读取了 ${counts.reads} 个文件`)
  }
  if (counts.actions > 0) {
    parts.push(counts.actions === 1 ? '执行了操作' : `执行了 ${counts.actions} 个操作`)
  }

  const totalTools = counts.actions + counts.reads + counts.commands
  const iconKind: StepIconKind = hasError
    ? 'error'
    : totalTools === 0
      ? 'thinking'
      : counts.commands > 0 && counts.reads === 0 && counts.actions === 0
        ? 'command'
        : counts.reads > 0 && counts.commands === 0 && counts.actions === 0
          ? 'read'
          : 'action'

  return {
    stepKey: 'summary',
    iconKind,
    label: parts.join(' · '),
    shimmer: false
  }
}

/**
 * Resolve what a collapsible activity cluster displays in its header:
 * - While the cluster is in progress (`active` or any step still running), show ONLY the single
 *   currently executing step with a light sweep shimmer.
 * - Once all steps in the cluster finish, switch to the aggregated summary ("已思考 · 运行了命令").
 */
export function resolveActivityPresentation(
  steps: ActivityStep[],
  active: boolean
): ActivityPresentation {
  if (steps.length === 0) {
    return {
      stepKey: 'active:starting',
      iconKind: null,
      label: '正在启动任务',
      shimmer: active
    }
  }
  for (let i = steps.length - 1; i >= 0; i--) {
    const step = steps[i]
    if (!step) continue
    if (step.kind === 'tool_group') {
      for (let j = step.toolCalls.length - 1; j >= 0; j--) {
        const call = step.toolCalls[j]
        if (call?.status === 'running') {
          return { ...describeRunningTool(call), shimmer: true }
        }
      }
    } else if (step.streaming) {
      return {
        stepKey: 'active:thinking',
        iconKind: 'thinking',
        label: '正在思考',
        shimmer: true
      }
    }
  }

  // Turn is still running and this cluster is the live tail (gap between steps): stay in live mode
  // instead of flashing the completed summary before the next tool call or narration text arrives.
  if (active) {
    return {
      stepKey: 'active:thinking',
      iconKind: 'thinking',
      label: '正在思考',
      shimmer: true
    }
  }

  return buildCompletedSummary(steps)
}

export function formatCallPreview(call: ProjectedToolCall): string {
  const args = call.arguments
  if (typeof args.command === 'string' && args.command.trim()) {
    return args.command.replace(/\s+/g, ' ').trim()
  }
  const pathVal = args.path ?? args.file_path ?? args.pattern
  if (typeof pathVal === 'string' && pathVal.trim()) {
    return `${call.toolName} ${pathVal.trim()}`
  }
  const rest = Object.entries(args)
    .slice(0, 2)
    .map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`)
    .join(', ')
  return rest ? `${call.toolName} ${rest}` : call.toolName
}
