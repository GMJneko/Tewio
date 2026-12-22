import { desktop } from '@renderer/sdk/desktop-bridge'
import type { TokenUsage } from '@renderer/sdk/runtime-types'
import { useWorkspaceMissing, useWorkspaceStore } from '@renderer/stores/workspace-store'
import { useConnectionStore } from '@renderer/stores/connection-store'
import { openTab } from '@renderer/stores/sidebar-store'
import { useRef } from 'react'
import { ArrowUp, File as FileIcon, FileCode, FileText, Paperclip, Square, X } from 'lucide-react'
import { useChatStore } from './chat-store'
import { cn } from '@renderer/ui/cn'
import { ComposerInput } from './ComposerInput'
import { ImagePreview } from './ImagePreview'
import { ModelSelector } from './ModelSelector'
import { PendingMessages } from './PendingMessages'

const codeFile =
  /\.(tsx?|jsx?|mjs|cjs|py|go|rs|java|kt|c|cpp|h|hpp|cs|rb|php|sh|sql|json|ya?ml|toml|xml|html|css|scss)$/i

function fileIcon(name: string): typeof FileIcon {
  if (codeFile.test(name)) return FileCode
  if (/\.(md|markdown|txt|csv|log|pdf)$/i.test(name)) return FileText
  return FileIcon
}

function fileSize(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let unit = 0
  while (bytes >= 1024 && unit < units.length - 1) {
    bytes /= 1024
    unit++
  }
  return `${Number(bytes.toFixed(1))} ${units[unit]}`
}

function RemoveAttachment({
  name,
  disabled,
  onRemove
}: {
  name: string
  disabled: boolean
  onRemove: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      title={`移除 ${name}`}
      aria-label={`移除 ${name}`}
      disabled={disabled}
      onClick={onRemove}
      className="absolute -top-1.5 -right-1.5 grid size-5 cursor-pointer place-items-center rounded-full bg-accent text-accent-fg opacity-0 shadow-xs transition-opacity group-hover/attachment:opacity-100 focus-visible:opacity-100 disabled:pointer-events-none"
    >
      <X className="size-3" strokeWidth={2.2} />
    </button>
  )
}

interface ComposerCardProps {
  isRunning?: boolean
  usage?: TokenUsage | null
  placeholder?: string
  className?: string
}

export function ComposerCard({
  isRunning = false,
  usage,
  placeholder,
  className
}: ComposerCardProps): React.JSX.Element {
  const input = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const addAttachments = useChatStore((s) => s.addAttachments)
  const sessionId = useChatStore((state) => state.activeSessionId)
  const draft = useChatStore((state) => state.drafts[state.activeSessionId ?? ''])
  const setDraft = useChatStore((s) => s.setDraft)
  const images = draft?.images ?? []
  const files = draft?.files ?? []
  const hasContent = Boolean(draft?.text.trim() || images.length || files.length)

  const connection = useConnectionStore((s) => s.connection)

  const submitting = useChatStore((s) =>
    Boolean(s.activeSessionId && s.submittingSessionIds[s.activeSessionId])
  )
  const submitPrompt = useChatStore((s) => s.submitPrompt)
  const queueDraft = useChatStore((s) => s.queueDraft)
  const sendSteer = useChatStore((s) => s.sendSteer)
  const abortActiveTurn = useChatStore((s) => s.abortActiveTurn)

  const runtimeReady = connection?.status === 'ready' || connection?.status === 'attached'
  const selectedDir = useWorkspaceStore((s) => s.selectedWorkspaceDir)
  const missing = useWorkspaceMissing(useChatStore((s) => s.activeWorkspaceDir) ?? selectedDir)
  const canSubmit = runtimeReady && !submitting && !missing

  const effectivePlaceholder =
    placeholder ??
    (isRunning
      ? '执行中：Enter 排队，⌘/Ctrl+Enter 插话'
      : '描述任务，粘贴文件或图片，输入 / 使用命令')

  const handleSend = async (mode: 'normal' | 'steer' = 'normal'): Promise<void> => {
    if (!hasContent || draft?.reading || !canSubmit) return
    if (isRunning) {
      if (mode === 'steer') {
        await sendSteer()
      } else {
        await queueDraft()
      }
      return
    }
    await submitPrompt()
  }

  function attach(files: File[]): void {
    if (!files.length || !canSubmit) return
    void addAttachments(files)
    input.current?.focus()
  }

  function handlePaste(event: React.ClipboardEvent<HTMLDivElement>): void {
    const clipboard = event.clipboardData
    const files = clipboard.files.length
      ? Array.from(clipboard.files)
      : Array.from(clipboard.items).flatMap((item) => item.getAsFile() ?? [])
    if (!files.length) return
    // 表格等富文本可能同时提供位图。Finder 则会在复制文件时附带纯文本文件名。
    if (
      clipboard.getData('text/plain').trim() &&
      !files.some((file) => desktop().getPathForFile(file))
    )
      return
    event.preventDefault()
    attach(files)
  }

  const composer = (
    <div
      onPaste={handlePaste}
      className={cn(
        'relative rounded-composer bg-surface shadow-composer transition-shadow focus-within:shadow-composer-focus group-data-dragging/chat:bg-subtle/40 group-data-dragging/chat:ring-2 group-data-dragging/chat:ring-accent/30',
        className
      )}
    >
      {(images.length > 0 || files.length > 0 || draft?.reading) && (
        <div
          className="flex max-h-44 flex-wrap items-center gap-2 overflow-y-auto px-3.5 pt-3 pb-0.5"
          aria-label="已添加的附件"
        >
          {images.map((image, index) => (
            <div key={index} className="group/attachment relative size-14 shrink-0">
              <ImagePreview
                image={image}
                index={index}
                className="size-14 rounded-control border border-card bg-subtle object-cover"
              />
              <RemoveAttachment
                name={`图片 ${index + 1}`}
                disabled={submitting}
                onRemove={() => {
                  setDraft({ images: images.filter((_, i) => i !== index) })
                  input.current?.focus()
                }}
              />
            </div>
          ))}
          {files.map((file) => {
            const name = file.path.split(/[\\/]/).pop()!
            const Icon = fileIcon(name)
            return (
              <div
                key={file.path}
                title={file.path}
                className="group/attachment relative flex h-14 max-w-[220px] items-center gap-2 rounded-control border border-card bg-subtle/70 pr-6 pl-2.5"
              >
                <div className="grid size-8 shrink-0 place-items-center rounded-chip border border-hairline bg-surface text-fg-secondary">
                  <Icon className="size-4" strokeWidth={1.7} />
                </div>
                <button
                  type="button"
                  disabled={!sessionId}
                  onClick={() => openTab({ kind: 'file', path: file.path })}
                  className="min-w-0 flex-1 text-left text-caption hover:underline"
                >
                  <span className="block truncate font-medium text-fg">{name}</span>
                  <span className="text-fg-muted">{fileSize(file.size)}</span>
                </button>
                <RemoveAttachment
                  name={name}
                  disabled={submitting}
                  onRemove={() => {
                    setDraft({ files: files.filter((item) => item !== file) })
                    input.current?.focus()
                  }}
                />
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
        ref={input}
        disabled={!runtimeReady || missing}
        readOnly={submitting}
        placeholder={
          missing
            ? '项目目录不存在，请恢复目录或选择其他项目'
            : runtimeReady
              ? effectivePlaceholder
              : '正在连接本地 Agent Runtime...'
        }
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
            attach(files)
          }}
        />
        <button
          type="button"
          title="添加文件或图片（也可直接粘贴或拖拽）"
          aria-label="添加文件或图片"
          className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-nested text-fg-secondary transition-colors hover:bg-hover hover:text-fg disabled:cursor-not-allowed disabled:opacity-50"
          disabled={!canSubmit || draft?.reading}
          onClick={() => picker.current?.click()}
        >
          <Paperclip className="size-4" strokeWidth={1.75} />
        </button>
        <span className="hidden truncate text-ui text-fg-secondary group-data-dragging/chat:block">
          松开鼠标添加文件或图片
        </span>
        <div className="ml-auto flex min-w-0 items-center gap-1.5">
          <ModelSelector usage={usage} />

          {isRunning ? (
            <button
              type="button"
              onClick={() => void abortActiveTurn()}
              title="中止当前执行"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent text-accent-fg transition-all hover:opacity-85 active:scale-95"
            >
              <Square className="h-3 w-3 fill-current" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleSend('normal')}
              disabled={!canSubmit || !hasContent || draft?.reading}
              title="发送 (Enter)"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent text-accent-fg transition-all hover:opacity-85 active:scale-95 disabled:bg-disabled disabled:text-white disabled:active:scale-100"
            >
              <ArrowUp className="h-4 w-4" strokeWidth={2} />
            </button>
          )}
        </div>
      </div>
    </div>
  )

  return (
    <div>
      <PendingMessages disabled={!canSubmit} focusInput={() => input.current?.focus()} />
      {composer}
    </div>
  )
}
