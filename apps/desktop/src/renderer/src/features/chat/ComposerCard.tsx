import { useEffect, useRef } from 'react'
import { ArrowUp, Square } from 'lucide-react'
import type { ProjectedUsage } from '@renderer/sdk/event-projection'
import { useRuntimeStore } from '@renderer/stores/runtime-store'
import { useSessionStore } from '@renderer/stores/session-store'
import { cn } from '@renderer/ui/cn'
import { ModelSelector } from './ModelSelector'

interface ComposerCardProps {
  isRunning?: boolean
  latestUsage?: ProjectedUsage | null
  placeholder?: string
  className?: string
}

export function ComposerCard({
  isRunning = false,
  latestUsage = null,
  placeholder,
  className
}: ComposerCardProps): React.JSX.Element {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const text = useSessionStore((state) => state.drafts[state.activeSessionId ?? ''] ?? '')
  const setText = useSessionStore((state) => state.setDraft)
  const queue = useSessionStore((state) => state.queue)

  const connection = useRuntimeStore((s) => s.connection)

  const submitting = useSessionStore((s) =>
    Boolean(s.activeSessionId && s.submittingSessionIds[s.activeSessionId])
  )
  const submitPrompt = useSessionStore((s) => s.submitPrompt)
  const sendFollowUp = useSessionStore((s) => s.sendFollowUp)
  const sendSteer = useSessionStore((s) => s.sendSteer)
  const abortActiveTurn = useSessionStore((s) => s.abortActiveTurn)

  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`
  }, [text])

  const runtimeReady = connection?.status === 'ready' || connection?.status === 'attached'
  const canSubmit = runtimeReady && !submitting

  const effectivePlaceholder =
    placeholder ??
    (isRunning ? '执行中：Enter 排队，⌘/Ctrl+Enter 插话' : '描述任务，输入 / 调用技能')

  const handleSend = async (mode: 'normal' | 'steer' = 'normal'): Promise<void> => {
    const trimmed = text.trim()
    if (!trimmed || !canSubmit) return
    if (isRunning) {
      if (mode === 'steer') {
        await sendSteer(trimmed)
      } else {
        await sendFollowUp(trimmed)
      }
      return
    }
    await submitPrompt(trimmed)
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      void handleSend(isRunning ? 'steer' : 'normal')
      return
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      void handleSend('normal')
    }
  }

  const formatTokens = (n: number): string => {
    if (n >= 1000) return `${(n / 1000).toFixed(1)}k`
    return String(n)
  }

  return (
    <div
      className={cn(
        'rounded-[20px] bg-surface shadow-composer transition-shadow focus-within:shadow-composer-focus',
        className
      )}
    >
      {queue.length > 0 && (
        <ul
          className="max-h-28 space-y-1 overflow-y-auto border-b border-card px-4 py-2 text-ui"
          aria-label="待处理消息"
        >
          {queue.map((item) => (
            <li className="flex gap-3" key={item.id}>
              <span className="shrink-0 text-fg-muted">
                {item.delivery === 'steer' ? '插话' : '追加'}
              </span>
              <span className="truncate" title={item.text}>
                {item.text}
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="px-4 pb-1.5 pt-3.5">
        <textarea
          ref={textareaRef}
          rows={1}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={!runtimeReady || submitting}
          placeholder={runtimeReady ? effectivePlaceholder : '正在连接本地 Agent Runtime...'}
          className="max-h-[180px] min-h-[42px] w-full resize-none bg-transparent text-body text-black [-webkit-font-smoothing:auto] placeholder:text-fg-muted focus:outline-none disabled:opacity-60"
        />
      </div>

      {/* Bottom control bar inside floating composer */}
      <div className="flex items-center justify-end gap-2 px-3 pb-3 pt-1">
        <div className="flex items-center gap-1.5">
          {/* Compact token usage indicator */}
          {latestUsage && latestUsage.totalTokens > 0 && (
            <span
              title={`输入 ${latestUsage.input} · 输出 ${latestUsage.output} · 缓存 ${latestUsage.cacheRead + latestUsage.cacheWrite}`}
              className="hidden items-center gap-1 rounded-full bg-subtle px-2.5 py-0.5 text-caption text-fg-muted sm:inline-flex"
            >
              {formatTokens(latestUsage.totalTokens)} tok
            </span>
          )}

          <ModelSelector />

          {/* Running controls: Steer + Stop OR Idle Send button */}
          {isRunning ? (
            <div className="flex items-center gap-1">
              {text.trim() && (
                <button
                  type="button"
                  onClick={() => void handleSend('steer')}
                  title="立即插话纠偏 (⌘/Ctrl+Enter)"
                  className="inline-flex h-8 items-center rounded-full bg-subtle px-3 text-ui font-medium text-fg transition-colors hover:bg-active"
                >
                  插话
                </button>
              )}
              <button
                type="button"
                onClick={() => void abortActiveTurn()}
                title="中止当前执行"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-accent text-accent-fg transition-all hover:opacity-85 active:scale-95"
              >
                <Square className="h-3 w-3 fill-current" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => void handleSend('normal')}
              disabled={!canSubmit || !text.trim()}
              title="发送 (Enter)"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-accent text-accent-fg transition-all hover:opacity-85 active:scale-95 disabled:bg-disabled disabled:text-white disabled:active:scale-100"
            >
              <ArrowUp className="h-4 w-4" strokeWidth={2} />
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
