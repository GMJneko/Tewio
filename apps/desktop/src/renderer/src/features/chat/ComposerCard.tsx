import { ArrowUp, Square } from 'lucide-react'
import { useRuntimeStore } from '@renderer/stores/runtime-store'
import { useSessionStore } from '@renderer/stores/session-store'
import { cn } from '@renderer/ui/cn'
import { ComposerInput } from './ComposerInput'
import { ModelSelector } from './ModelSelector'

interface ComposerCardProps {
  isRunning?: boolean
  placeholder?: string
  className?: string
}

export function ComposerCard({
  isRunning = false,
  placeholder,
  className
}: ComposerCardProps): React.JSX.Element {
  const text = useSessionStore((state) => state.drafts[state.activeSessionId ?? ''] ?? '')
  const queue = useSessionStore((state) => state.queue)

  const connection = useRuntimeStore((s) => s.connection)

  const submitting = useSessionStore((s) =>
    Boolean(s.activeSessionId && s.submittingSessionIds[s.activeSessionId])
  )
  const submitPrompt = useSessionStore((s) => s.submitPrompt)
  const sendFollowUp = useSessionStore((s) => s.sendFollowUp)
  const sendSteer = useSessionStore((s) => s.sendSteer)
  const abortActiveTurn = useSessionStore((s) => s.abortActiveTurn)

  const runtimeReady = connection?.status === 'ready' || connection?.status === 'attached'
  const canSubmit = runtimeReady && !submitting

  const effectivePlaceholder =
    placeholder ??
    (isRunning ? '执行中：Enter 排队，⌘/Ctrl+Enter 插话' : '描述任务，输入 / 使用命令和技能')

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

  return (
    <div
      className={cn(
        'rounded-composer bg-surface shadow-composer transition-shadow focus-within:shadow-composer-focus',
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
      <ComposerInput
        disabled={!canSubmit}
        placeholder={runtimeReady ? effectivePlaceholder : '正在连接本地 Agent Runtime...'}
        onSend={(mode) => void handleSend(mode)}
      />

      {/* Bottom control bar inside floating composer */}
      <div className="concentric-inset-3 flex items-center justify-end gap-2 px-3 pb-3 pt-1">
        <div className="flex items-center gap-1.5">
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
