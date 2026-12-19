import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { Check, Copy, Pencil } from 'lucide-react'
import type { UserInput } from '@renderer/sdk/runtime-types'
import { useSessionStore } from '@renderer/stores/session-store'
import { cn } from '@renderer/ui/cn'
import { InlineNotice, NoticeAction } from '@renderer/ui/InlineNotice'
import { ImagePreview } from './ImagePreview'
import { MessageText } from './MessageText'

function formatMessageTime(iso: string): string {
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return ''
  const d = new Date(ms)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}

export const UserMessageBubble = memo(function UserMessageBubble({
  user: { text, images },
  startedAt,
  canEdit
}: {
  user: UserInput
  startedAt: string
  canEdit: boolean
}): React.JSX.Element {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<number | null>(null)
  const timeLabel = useMemo(() => formatMessageTime(startedAt), [startedAt])

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    }
  }, [])

  const handleCopy = (): void => {
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true)
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
      timerRef.current = window.setTimeout(() => {
        setCopied(false)
        timerRef.current = null
      }, 1600)
    })
  }

  return (
    <div className="flex justify-end">
      <div className="group/user flex max-w-[78%] flex-col items-end">
        {images?.length ? (
          <div className="flex flex-wrap justify-end gap-2 pb-1">
            {images.map((image, index) => (
              <ImagePreview
                key={index}
                image={image}
                index={index}
                className="max-h-48 max-w-full rounded-panel bg-subtle object-contain ring-1 ring-hairline"
              />
            ))}
          </div>
        ) : null}
        {text && (
          <div className="break-words rounded-dialog bg-bubble px-4 py-2.5 text-body text-black [-webkit-font-smoothing:auto] whitespace-pre-wrap select-text">
            <MessageText text={text} />
          </div>
        )}
        <div
          className={cn(
            'flex items-center gap-0.5 pt-1 pr-0.5 text-caption text-fg-secondary transition-opacity duration-150',
            copied
              ? 'opacity-100'
              : 'opacity-0 group-hover/user:opacity-100 focus-within:opacity-100'
          )}
        >
          {timeLabel && <span className="mr-1.5 tabular-nums select-none">{timeLabel}</span>}
          {text && (
            <button
              type="button"
              onClick={handleCopy}
              title={copied ? '已复制' : '复制'}
              aria-label={copied ? '已复制' : '复制'}
              className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-control text-fg-secondary transition-colors hover:bg-hover hover:text-fg"
            >
              {copied ? (
                <Check className="h-4 w-4 text-fg" strokeWidth={1.85} />
              ) : (
                <Copy className="h-4 w-4" strokeWidth={1.85} />
              )}
            </button>
          )}
          {canEdit && (
            <button
              type="button"
              title="编辑消息"
              aria-label="编辑消息"
              className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-control text-fg-secondary transition-colors hover:bg-hover hover:text-fg"
            >
              <Pencil className="h-4 w-4" strokeWidth={1.85} />
            </button>
          )}
        </div>
      </div>
    </div>
  )
})

/** 发送前后的临时气泡。请求被拒绝时原始草稿已退回，重试仍走正常提交流程。 */
export function OutgoingPrompt(): React.JSX.Element | null {
  const prompt = useSessionStore((s) => s.outgoingPrompt)
  const submit = useSessionStore((s) => s.submitPrompt)
  if (!prompt) return null
  return (
    <>
      <div className={prompt.failure !== null ? 'max-h-[30vh] overflow-y-auto' : undefined}>
        <UserMessageBubble user={prompt.user} startedAt={prompt.startedAt} canEdit={false} />
      </div>
      {prompt.failure !== null && (
        <InlineNotice className="ml-auto" message={`发送失败：${prompt.failure}`}>
          <NoticeAction onClick={() => void submit()}>重试发送</NoticeAction>
        </InlineNotice>
      )}
    </>
  )
}
