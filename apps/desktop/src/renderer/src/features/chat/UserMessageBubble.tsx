import { memo, useContext, useMemo } from 'react'
import { Copy, Pencil } from 'lucide-react'
import { matchSlashCommand } from '@tewio/protocol'
import type { UserInput } from '@renderer/sdk/runtime-types'
import { useSessionStore } from '@renderer/stores/session-store'
import { copyText } from '@renderer/ui/clipboard'
import { InlineNotice, NoticeAction } from '@renderer/ui/InlineNotice'
import { ImagePreview } from './ImagePreview'
import { MessageText } from './MessageText'
import { CommandCatalog } from './command-catalog'
import { CommandMark } from './CommandMark'
import { splitCommand } from './slash-commands'

function formatMessageTime(iso: string): string {
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return ''
  const d = new Date(ms)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}

export const UserMessageBubble = memo(function UserMessageBubble({
  user,
  startedAt,
  canEdit
}: {
  user: UserInput
  startedAt: string
  canEdit: boolean
}): React.JSX.Element {
  const timeLabel = useMemo(() => formatMessageTime(startedAt), [startedAt])
  const { text, images } = user
  const content = splitCommand(user)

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
            {content.command && <CommandMark {...content.command} />}
            <MessageText text={content.text} />
          </div>
        )}
        <div className="flex items-center gap-0.5 pt-1 pr-0.5 text-caption text-fg-secondary opacity-0 transition-opacity duration-150 group-hover/user:opacity-100 focus-within:opacity-100">
          {timeLabel && <span className="mr-1.5 tabular-nums select-none">{timeLabel}</span>}
          {text && (
            <button
              type="button"
              onClick={() => void copyText(text)}
              title="复制"
              aria-label="复制"
              className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-control text-fg-secondary transition-colors hover:bg-hover hover:text-fg"
            >
              <Copy className="h-4 w-4" strokeWidth={1.85} />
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
  const catalog = useContext(CommandCatalog)
  if (!prompt) return null
  const command = catalog && matchSlashCommand(prompt.user.text, catalog.commands)
  const user = command ? { ...prompt.user, commandSource: command.source } : prompt.user
  return (
    <>
      <div className={prompt.failure !== null ? 'max-h-[30vh] overflow-y-auto' : undefined}>
        <UserMessageBubble user={user} startedAt={prompt.startedAt} canEdit={false} />
      </div>
      {prompt.failure !== null && (
        <InlineNotice className="ml-auto" message={`发送失败：${prompt.failure}`}>
          <NoticeAction onClick={() => void submit()}>重试发送</NoticeAction>
        </InlineNotice>
      )}
    </>
  )
}
