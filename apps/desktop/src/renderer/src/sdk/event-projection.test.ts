import { applyTranscriptEvent } from '@tewio/protocol'
import { describe, expect, it } from 'vitest'
import { classifyTool, createTimelineProjector } from './event-projection'
import type { AgentEvent, RuntimeEvent, SessionMessage } from './runtime-types'

function makeEvent(seq: number, event: AgentEvent): RuntimeEvent {
  return { executionId: 'execution-1', seq, event }
}

const BASE_MS = Date.parse('2026-12-01T07:00:00.000Z')

const projectSessionToTimeline = createTimelineProjector()

describe('event-projection', () => {
  it('switches from startup to thinking before the first reasoning delta, only while live', () => {
    const messages: SessionMessage[] = []
    applyTranscriptEvent(messages, {
      type: 'session.step.started',
      created: BASE_MS,
      data: { sessionId: 'session', messageId: 'response' }
    })
    expect(projectSessionToTimeline(messages, true).turns[0]?.items).toEqual([])
    applyTranscriptEvent(messages, {
      type: 'session.reasoning.started',
      created: BASE_MS,
      data: { sessionId: 'session', messageId: 'response', ordinal: 0 }
    })
    expect(projectSessionToTimeline(messages, true).turns[0]?.items).toMatchObject([
      { kind: 'thinking', streaming: true, text: '' }
    ])
    expect(projectSessionToTimeline(messages).turns[0]?.items).toEqual([])
  })

  it('projects persisted SessionMessage[] with reasoning, text, tool calls, and usage', () => {
    const messages: SessionMessage[] = [
      {
        id: 'msg_u1',
        type: 'user',
        text: 'Check git status',
        created: BASE_MS + 1000
      },
      {
        id: 'msg_a1',
        type: 'assistant',
        content: [
          {
            type: 'reasoning',
            text: 'Inspecting repo...',
            durationMs: 800
          },
          { type: 'text', text: '我先看一下 Git 状态。' },
          {
            type: 'tool',
            id: 'tc-1',
            name: 'bash',
            input: { command: 'git status' },
            output: 'On branch main',
            status: 'completed',
            durationMs: 1200
          }
        ],
        tokens: {
          input: 100,
          output: 40,
          reasoning: 10,
          cacheRead: 20,
          cacheWrite: 0,
          totalTokens: 160
        },
        stopReason: 'toolUse',
        created: BASE_MS + 2000,
        completed: BASE_MS + 4200
      },
      {
        id: 'msg_a2',
        type: 'assistant',
        content: [{ type: 'text', text: '全部检查完成。' }],
        tokens: {
          input: 120,
          output: 30,
          reasoning: 0,
          cacheRead: 20,
          cacheWrite: 0,
          totalTokens: 170
        },
        stopReason: 'stop',
        created: BASE_MS + 4300,
        completed: BASE_MS + 5000
      }
    ]

    const timeline = projectSessionToTimeline(messages)
    expect(timeline.turns).toHaveLength(1)
    const turn = timeline.turns[0]
    if (!turn) throw Error('Missing turn')
    expect(turn.user?.text).toBe('Check git status')
    expect(turn.replyMessageId).toBe('msg_a2')
    expect(projectSessionToTimeline(messages.slice(0, 2)).turns[0]?.replyMessageId).toBeUndefined()
    const compacted = projectSessionToTimeline([
      ...messages,
      { id: 'summary', type: 'compaction', summary: 'Done', created: BASE_MS + 5100 }
    ])
    expect(compacted.turns[0]?.replyMessageId).toBe('msg_a2')
    expect(compacted.latestUsage).toBeNull()
    expect(projectSessionToTimeline(messages.slice(0, 2), true).latestUsage?.totalTokens).toBe(160)
    expect(turn.status).toBe('completed')
    expect(turn.items.map((item) => item.kind)).toEqual(['thinking', 'text', 'tool_group', 'text'])

    const toolGroup = turn.items[2]
    expect(toolGroup?.kind).toBe('tool_group')
    if (toolGroup?.kind === 'tool_group') {
      expect(toolGroup.counts).toEqual({ actions: 0, reads: 0, commands: 1 })
      expect(toolGroup.toolCalls[0]?.output).toBe('On branch main')
      expect(toolGroup.toolCalls[0]?.status).toBe('completed')
    }

    expect(timeline.latestUsage).toEqual({
      input: 120,
      output: 30,
      reasoning: 0,
      cacheRead: 20,
      cacheWrite: 0,
      totalTokens: 170
    })
  })

  it('keeps the last successful measurement until compaction and uses the next reported usage', () => {
    const messages: SessionMessage[] = []
    const measure = (id: string, input: number, stopReason: string) => {
      applyTranscriptEvent(messages, {
        type: 'session.step.ended',
        created: BASE_MS,
        data: {
          sessionId: 'session',
          messageId: id,
          stopReason,
          tokens: {
            input,
            output: 30,
            reasoning: 20,
            cacheRead: 50,
            cacheWrite: 20,
            totalTokens: input + 100
          }
        }
      })
    }
    measure('valid', 5000, 'stop')
    measure('interrupted', 5500, 'aborted')
    measure('failed', 5800, 'error')
    expect(projectSessionToTimeline(messages).latestUsage?.totalTokens).toBe(5100)
    applyTranscriptEvent(messages, {
      type: 'session.compaction.ended',
      created: BASE_MS,
      data: { sessionId: 'session', messageId: 'compact', summary: 'Summary', aborted: false }
    })
    expect(projectSessionToTimeline(messages).latestUsage).toBeNull()
    measure('next', 300, 'stop')
    expect(projectSessionToTimeline(messages).latestUsage?.totalTokens).toBe(400)
  })

  it('projects live normalized events including reasoning, text, tools, and unified interactions', () => {
    const live: RuntimeEvent[] = [
      makeEvent(1, {
        created: BASE_MS + 1000,
        type: 'session.execution.started',
        data: { sessionId: 'ses_1' }
      }),
      makeEvent(2, {
        created: BASE_MS + 1100,
        type: 'session.user.submitted',
        data: {
          sessionId: 'ses_1',
          messageId: 'msg_u1',
          text: 'Run tests',
          delivery: 'prompt'
        }
      }),
      makeEvent(3, {
        created: BASE_MS + 1200,
        type: 'session.reasoning.delta',
        data: {
          sessionId: 'ses_1',
          messageId: 'msg_a1',
          ordinal: 0,
          delta: 'Planning...'
        }
      }),
      makeEvent(4, {
        created: BASE_MS + 1300,
        type: 'session.text.delta',
        data: {
          sessionId: 'ses_1',
          messageId: 'msg_a1',
          ordinal: 1,
          delta: 'Running now.'
        }
      }),
      makeEvent(5, {
        created: BASE_MS + 1400,
        type: 'session.tool.input.started',
        data: { sessionId: 'ses_1', messageId: 'msg_a1', id: 'tc-1', name: 'bash' }
      }),
      makeEvent(6, {
        created: BASE_MS + 1500,
        type: 'session.tool.called',
        data: {
          sessionId: 'ses_1',
          messageId: 'msg_a1',
          id: 'tc-1',
          name: 'bash',
          input: { command: 'pnpm test' }
        }
      }),
      makeEvent(7, {
        created: BASE_MS + 1600,
        type: 'interaction.requested',
        data: {
          sessionId: 'ses_1',
          interaction: {
            id: 'int_1',
            session_id: 'ses_1',
            kind: 'question',
            title: 'Select test scope',
            questions: [
              {
                id: 'scope',
                question: 'Which suite?',
                type: 'single_select',
                options: [{ value: 'all', label: 'All tests' }],
                allow_custom: true
              }
            ]
          }
        }
      })
    ]

    const messages: SessionMessage[] = []
    for (const { event } of live) applyTranscriptEvent(messages, event)
    const active = projectSessionToTimeline(messages, true)
    expect(active.isRunning).toBe(true)
    expect(active.turns[0]?.items.map((item) => item.kind)).toEqual([
      'thinking',
      'text',
      'tool_group'
    ])
    applyTranscriptEvent(messages, {
      type: 'session.tool.succeeded',
      created: BASE_MS + 2500,
      data: {
        sessionId: 'ses_1',
        messageId: 'msg_a1',
        id: 'tc-1',
        name: 'bash',
        output: 'All tests passed'
      }
    })
    expect(projectSessionToTimeline(messages).turns[0]?.items.at(-1)).toMatchObject({
      toolCalls: [{ status: 'completed', output: 'All tests passed' }]
    })
  })

  it('keeps identical prompts and reused tool identifiers in separate turns', () => {
    const messages: SessionMessage[] = []
    for (const id of ['first', 'second']) {
      messages.push({ type: 'user', text: 'same', id, created: BASE_MS })
      applyTranscriptEvent(messages, {
        type: 'session.tool.succeeded',
        created: BASE_MS,
        data: { sessionId: 's', messageId: 'reply_' + id, id: 'tc', name: 'read', output: id }
      })
    }
    expect(projectSessionToTimeline(messages).turns.map((turn) => turn.items[0])).toMatchObject([
      { toolCalls: [{ output: 'first' }] },
      { toolCalls: [{ output: 'second' }] }
    ])
  })

  it('keeps stable text item ids when a snapshot omits an empty leading reasoning part', () => {
    const live: SessionMessage[] = []
    applyTranscriptEvent(live, {
      type: 'session.reasoning.started',
      created: BASE_MS,
      data: { sessionId: 'ses_1', messageId: 'msg_a1', ordinal: 0 }
    })
    applyTranscriptEvent(live, {
      type: 'session.text.delta',
      created: BASE_MS + 100,
      data: { sessionId: 'ses_1', messageId: 'msg_a1', ordinal: 1, delta: 'Answer' }
    })
    const liveItem = projectSessionToTimeline(live, true).turns[0]?.items.at(-1)
    const persisted: SessionMessage[] = [
      {
        id: 'msg_a1',
        type: 'assistant',
        content: [{ type: 'text', text: 'Answer' }],
        stopReason: 'stop',
        created: BASE_MS,
        completed: BASE_MS + 200
      }
    ]
    const persistedItem = projectSessionToTimeline(persisted, false).turns[0]?.items.at(-1)
    expect(liveItem?.id).toBe('msg_a1:text:0')
    expect(persistedItem?.id).toBe(liveItem?.id)
  })

  it('classifies read, command, and action tools deterministically', () => {
    expect(classifyTool('read')).toBe('read')
    expect(classifyTool('grep')).toBe('read')
    expect(classifyTool('shell')).toBe('command')
    expect(classifyTool('bash')).toBe('command')
    expect(classifyTool('write')).toBe('action')
    expect(classifyTool('edit')).toBe('action')
  })
})

it('keeps settled turns stable during deltas and invalidates them for corrected or regrouped history', () => {
  const question: SessionMessage = { id: 'q', type: 'user', created: 1, text: 'first' }
  const answer: SessionMessage = {
    id: 'a',
    type: 'assistant',
    created: 2,
    completed: 3,
    content: [{ type: 'text', text: 'old' }]
  }
  const followUp: SessionMessage = { id: 'q2', type: 'user', created: 4, text: 'next' }
  const messages: SessionMessage[] = [question, answer, followUp]
  const first = projectSessionToTimeline(messages, true)
  applyTranscriptEvent(messages, {
    type: 'session.text.delta',
    created: 5,
    data: { sessionId: 's', messageId: 'a2', ordinal: 0, delta: 'new' }
  })
  const next = projectSessionToTimeline(messages, true)
  expect(next.turns[0]).toBe(first.turns[0])
  expect(next.turns[1]?.items[0]).toMatchObject({ text: 'new', streaming: true })
  const settled = projectSessionToTimeline(messages)
  expect(settled.turns[1]?.status).toBe('completed')
  expect(next.turns[1]?.status).toBe('running')
  const corrected = projectSessionToTimeline([
    question,
    { ...answer, content: [{ type: 'text', text: 'corrected' }] },
    followUp
  ])
  expect(corrected.turns[0]?.items[0]).toMatchObject({ text: 'corrected' })
  expect(projectSessionToTimeline([question, followUp]).turns[0]?.items).toEqual([])
  expect(projectSessionToTimeline([]).turns).toEqual([])
})
