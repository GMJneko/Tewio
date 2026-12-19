/** 按帧合并增量，状态切换事件立即写入。取消订阅时一并作废缓冲和待执行帧。 */
import type { RuntimeEvent, SessionQueue } from '@renderer/sdk/runtime-types'
import type { SessionAccess } from './state'
import { applyTranscriptEvent, TERMINAL_EVENT_TYPES } from '@tewio/protocol'
type FrameHandle = number | ReturnType<typeof setTimeout>
const HIGH_FREQUENCY_EVENTS = new Set<string>([
  'session.text.delta',
  'session.reasoning.delta',
  'session.tool.progress'
])

function isHighFrequencyEvent(ev: RuntimeEvent): boolean {
  return HIGH_FREQUENCY_EVENTS.has(ev.event.type)
}

function scheduleFrame(cb: () => void): FrameHandle {
  if (typeof globalThis.requestAnimationFrame === 'function') {
    return globalThis.requestAnimationFrame(cb)
  }
  return setTimeout(cb, 0)
}

function cancelFrame(handle: FrameHandle): void {
  if (typeof globalThis.cancelAnimationFrame === 'function') {
    globalThis.cancelAnimationFrame(handle as number)
  } else {
    clearTimeout(handle)
  }
}

export function createEventBuffer(
  { set }: SessionAccess,
  isCurrentView: (epoch: number, sessionId: string) => boolean,
  restore: (id: string, queue: SessionQueue) => void
) {
  let pendingEventsBuffer: RuntimeEvent[] = []
  let pendingBufferEpoch = 0
  let frameHandle: FrameHandle | null = null

  const clear = (): void => {
    if (frameHandle !== null) {
      cancelFrame(frameHandle)
      frameHandle = null
    }
    pendingEventsBuffer = []
  }

  const flushBufferedEvents = (epoch: number, sessionId: string): void => {
    if (frameHandle !== null) {
      cancelFrame(frameHandle)
      frameHandle = null
    }
    if (pendingBufferEpoch !== epoch || !isCurrentView(epoch, sessionId)) {
      if (pendingBufferEpoch === epoch) {
        pendingEventsBuffer = []
      }
      return
    }
    if (pendingEventsBuffer.length === 0) return
    const batch = pendingEventsBuffer
    pendingEventsBuffer = []
    set((state) => {
      const nextMessages = state.messages.slice()
      let { queue, pendingInteractions, notice, error } = state
      for (const { event, seq } of batch) {
        applyTranscriptEvent(nextMessages, event)
        switch (event.type) {
          case 'session.queue.updated':
            queue = event.data.queue
            break
          case 'session.queue.returned':
            queue = []
            break
          case 'interaction.requested':
            pendingInteractions = [...pendingInteractions, event.data.interaction]
            break
          case 'interaction.cancelled':
          case 'interaction.replied': {
            const { interactionId } = event.data
            pendingInteractions = pendingInteractions.filter((item) => item.id !== interactionId)
            break
          }
          case 'session.execution.failed':
            error = event.data.error.message
            break
          case 'session.compaction.started':
            notice = {
              id: String(seq),
              kind: 'notice',
              noticeKind: 'compaction',
              text: '正在压缩对话上下文…'
            }
            break
          case 'session.retry.scheduled':
            notice = {
              id: String(seq),
              kind: 'notice',
              noticeKind: 'retry',
              text: '正在自动重试（第 ' + event.data.attempt + ' 次）'
            }
            break
          case 'session.compaction.failed':
            notice = {
              id: String(seq),
              kind: 'notice',
              noticeKind: 'compaction',
              text: event.data.error.message
            }
            break
          case 'session.compaction.ended':
          case 'session.retry.ended':
            notice = null
            break
        }
      }
      const messagesChanged =
        nextMessages.length !== state.messages.length ||
        nextMessages.some((item, index) => item !== state.messages[index])
      const messages = messagesChanged ? nextMessages : state.messages
      // HTTP 202 和 execution.started 只表示运行已创建。命令也可能直接结束，不产生用户消息。
      const confirmed = batch.some(
        ({ event }) =>
          (event.type === 'session.user.submitted' && event.data.delivery === 'prompt') ||
          TERMINAL_EVENT_TYPES.has(event.type)
      )
      return {
        messages,
        queue,
        pendingInteractions,
        notice,
        error,
        outgoingPrompt: confirmed ? null : state.outgoingPrompt
      }
    })
    for (const { event } of batch)
      if (event.type === 'session.queue.returned') restore(sessionId, event.data.queue)
  }

  const enqueueEvent = (epoch: number, sessionId: string, ev: RuntimeEvent): void => {
    if (!isCurrentView(epoch, sessionId)) return
    pendingBufferEpoch = epoch
    pendingEventsBuffer.push(ev)
    if (!isHighFrequencyEvent(ev)) {
      flushBufferedEvents(epoch, sessionId)
      return
    }
    if (frameHandle === null) {
      frameHandle = scheduleFrame(() => flushBufferedEvents(epoch, sessionId))
    }
  }

  return { clear, flushBufferedEvents, enqueueEvent }
}
