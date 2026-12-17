import { describe, expect, it } from 'vitest'
import { resolveActivityPresentation, type ActivityStep } from './activity-presentation'

const THINKING_DONE: ActivityStep = {
  id: 'm1:think:0',
  kind: 'thinking',
  text: '先查一下当前目录',
  streaming: false,
  durationMs: 2000
}

const THINKING_STREAMING: ActivityStep = {
  id: 'm1:think:0',
  kind: 'thinking',
  text: '思考中',
  streaming: true,
  durationMs: null
}

describe('resolveActivityPresentation', () => {
  it('shows a shimmering startup label without a step icon before the first activity', () => {
    expect(resolveActivityPresentation([], true)).toEqual({
      stepKey: 'active:starting',
      iconKind: null,
      label: '正在启动任务',
      shimmer: true
    })
  })

  it('shows only the currently running step with shimmer while executing', () => {
    expect(resolveActivityPresentation([THINKING_STREAMING], true)).toEqual({
      stepKey: 'active:thinking',
      iconKind: 'thinking',
      label: '正在思考',
      shimmer: true
    })

    const runningCmd: ActivityStep = {
      id: 'm1:tools:c1',
      kind: 'tool_group',
      counts: { actions: 0, reads: 1, commands: 1 },
      toolCalls: [
        {
          toolCallId: 'r1',
          toolName: 'read',
          category: 'read',
          arguments: { path: 'src/app/tokens.css' },
          output: '...',
          status: 'completed',
          durationMs: 120
        },
        {
          toolCallId: 'c1',
          toolName: 'bash',
          category: 'command',
          arguments: { command: 'pnpm check' },
          output: '',
          status: 'running',
          durationMs: null
        }
      ]
    }

    const res = resolveActivityPresentation([THINKING_DONE, runningCmd], true)
    expect(res).toEqual({
      stepKey: 'tool:c1',
      iconKind: 'command',
      label: '正在运行 pnpm check',
      shimmer: true
    })
  })

  it('stays in live step mode during inter-step gaps instead of flashing the summary', () => {
    const doneTool: ActivityStep = {
      id: 'm1:tools:r1',
      kind: 'tool_group',
      counts: { actions: 0, reads: 1, commands: 0 },
      toolCalls: [
        {
          toolCallId: 'r1',
          toolName: 'grep',
          category: 'read',
          arguments: { pattern: 'tewio-blur' },
          output: 'match',
          status: 'completed',
          durationMs: 80
        }
      ]
    }

    expect(resolveActivityPresentation([THINKING_DONE, doneTool], true)).toEqual({
      stepKey: 'active:thinking',
      iconKind: 'thinking',
      label: '正在思考',
      shimmer: true
    })
  })

  it('switches to aggregated summary without shimmer once the cluster finishes', () => {
    const finishedTools: ActivityStep = {
      id: 'm1:tools:c1',
      kind: 'tool_group',
      counts: { actions: 0, reads: 1, commands: 1 },
      toolCalls: [
        {
          toolCallId: 'r1',
          toolName: 'read',
          category: 'read',
          arguments: { path: 'tokens.css' },
          output: 'ok',
          status: 'completed',
          durationMs: 50
        },
        {
          toolCallId: 'c1',
          toolName: 'bash',
          category: 'command',
          arguments: { command: 'pnpm check' },
          output: 'ok',
          status: 'completed',
          durationMs: 400
        }
      ]
    }

    expect(resolveActivityPresentation([THINKING_DONE, finishedTools], false)).toEqual({
      stepKey: 'summary',
      iconKind: 'action',
      label: '已思考 · 运行了命令 · 读取了文件',
      shimmer: false
    })

    expect(resolveActivityPresentation([THINKING_DONE], false)).toEqual({
      stepKey: 'summary',
      iconKind: 'thinking',
      label: '已思考 2秒',
      shimmer: false
    })
  })
})
