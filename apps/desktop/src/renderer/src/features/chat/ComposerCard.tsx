import { useRef } from 'react'
import { ArrowUp, FileText, Paperclip, Square, X } from 'lucide-react'
import { useRuntimeStore } from '@renderer/stores/runtime-store'
import { useSessionStore } from '@renderer/stores/session-store'
import { cn } from '@renderer/ui/cn'
import { ComposerInput } from './ComposerInput'
import { ImagePreview } from './ImagePreview'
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
  const picker = useRef<HTMLInputElement>(null)
  const addAttachments = useSessionStore((s) => s.addAttachments)
  const draft = useSessionStore((state) => state.drafts[state.activeSessionId ?? ''])
  const setDraft = useSessionStore((s) => s.setDraft)
  const images = draft?.images ?? []
  const files = draft?.files ?? []
  const hasContent = Boolean(draft?.text.trim() || images.length || files.length)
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
    (isRunning
      ? '执行中：Enter 排队，⌘/Ctrl+Enter 插话'
      : '描述任务，拖入或粘贴文件，输入 / 使用命令')

  const handleSend = async (mode: 'normal' | 'steer' = 'normal'): Promise<void> => {
    if (!hasContent || draft?.reading || !canSubmit) return
    if (isRunning) {
      if (mode === 'steer') {
        await sendSteer()
      } else {
        await sendFollowUp()
      }
      return
    }
    await submitPrompt()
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
                {item.imageCount ? `[${item.imageCount} 张图片] ` : ''}
                {item.text}
              </span>
            </li>
          ))}
        </ul>
      )}
      {(images.length > 0 || files.length > 0 || draft?.reading) && (
        <div
          className="flex max-h-44 flex-wrap items-center gap-2.5 overflow-y-auto px-4 pt-3 pb-1"
          aria-label="已添加的附件"
        >
          {images.map((image, index) => (
            <div key={index} className="relative">
              <ImagePreview
                image={image}
                index={index}
                className="size-16 rounded-control bg-subtle object-cover ring-1 ring-hairline"
              />
              <button
                type="button"
                title="移除图片"
                aria-label={`移除图片 ${index + 1}`}
                className="absolute -top-1 -right-1 grid size-5 place-items-center rounded-full bg-surface text-fg-secondary shadow-sm ring-1 ring-hairline hover:text-fg"
                disabled={submitting}
                onClick={() => setDraft({ images: images.filter((_, i) => i !== index) })}
              >
                <X className="size-3.5" />
              </button>
            </div>
          ))}
          {files.map((path) => {
            const name = path.split(/[\\/]/).pop()
            return (
              <div
                key={path}
                title={path}
                className="flex h-16 max-w-56 items-center gap-2.5 rounded-control bg-subtle pr-2 pl-3 ring-1 ring-hairline"
              >
                <FileText className="size-5 shrink-0 text-fg-secondary" strokeWidth={1.6} />
                <div className="min-w-0">
                  <div className="truncate text-ui font-medium text-fg">{name}</div>
                  <div className="text-caption text-fg-muted">本地文件</div>
                </div>
                <button
                  type="button"
                  aria-label={`移除文件 ${name}`}
                  title="移除文件"
                  className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-full text-fg-secondary hover:bg-active hover:text-fg"
                  disabled={submitting}
                  onClick={() => setDraft({ files: files.filter((item) => item !== path) })}
                >
                  <X className="size-3.5" />
                </button>
              </div>
            )
          })}
          {draft?.reading && (
            <span role="status" className="text-caption text-fg-muted">
              正在读取附件…
            </span>
          )}
        </div>
      )}
      <ComposerInput
        disabled={!canSubmit}
        placeholder={runtimeReady ? effectivePlaceholder : '正在连接本地 Agent Runtime...'}
        onSend={(mode) => void handleSend(mode)}
      />

      {/* Bottom control bar inside floating composer */}
      <div className="concentric-inset-3 flex items-center justify-end gap-2 px-3 pb-3 pt-1">
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          onChange={(event) => {
            const files = Array.from(event.currentTarget.files ?? [])
            event.currentTarget.value = ''
            void addAttachments(files)
          }}
        />
        <button
          type="button"
          title="添加文件或图片"
          aria-label="添加文件或图片"
          className="mr-auto grid size-8 cursor-pointer place-items-center rounded-full text-fg-secondary transition-colors hover:bg-hover hover:text-fg disabled:opacity-50"
          disabled={!canSubmit || draft?.reading}
          onClick={() => picker.current?.click()}
        >
          <Paperclip className="size-[18px]" strokeWidth={1.75} />
        </button>
        <div className="flex items-center gap-1.5">
          <ModelSelector />

          {/* Running controls: Steer + Stop OR Idle Send button */}
          {isRunning ? (
            <div className="flex items-center gap-1">
              {hasContent && (
                <button
                  type="button"
                  disabled={!canSubmit || draft?.reading}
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
              disabled={!canSubmit || !hasContent || draft?.reading}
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
