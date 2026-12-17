import { useState } from 'react'
import { Copy, CornerDownRight, Ellipsis, ListEnd, Pencil, Trash2 } from 'lucide-react'
import { DropdownMenu } from 'radix-ui'
import { useSessionStore } from '@renderer/stores/session-store'
import { MenuContent, MenuItem } from '@renderer/ui/Menu'
import { cn } from '@renderer/ui/cn'

const button =
  'inline-flex h-7 shrink-0 cursor-pointer items-center justify-center gap-1 rounded-control px-1.5 text-ui text-fg-secondary transition-colors hover:bg-hover hover:text-fg disabled:cursor-default disabled:opacity-50'

/** 输入框上方的待发区。仅尚未交给 Pi 的消息可以引导、取回或删除。 */
export function PendingMessages({ disabled }: { disabled: boolean }): React.JSX.Element | null {
  const queue = useSessionStore((s) => s.queue)
  const changePending = useSessionStore((s) => s.changePending)
  const [copyError, setCopyError] = useState<string>()
  if (!queue.length) return null

  async function edit(id: string): Promise<void> {
    if (await changePending(id, 'withdraw')) {
      document.querySelector<HTMLTextAreaElement>('[data-chat-input]')?.focus()
    }
  }

  async function copy(id: string, text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text)
      setCopyError(undefined)
    } catch {
      setCopyError(id)
    }
  }

  return (
    <div className="mx-3 -mb-6 rounded-card border border-hairline bg-surface px-2 pt-1 pb-6">
      {queue.some((item) => item.id === copyError) && (
        <div role="alert" className="px-2 text-caption text-danger">
          复制失败，请重试
        </div>
      )}
      <ul className="max-h-36 overflow-y-auto overscroll-contain" aria-label="待发消息">
        {queue.map(({ id, text, imageCount, state, delivery }) => {
          const pending = state === 'pending'
          const label = (imageCount ? `[${imageCount} 张图片] ` : '') + text
          return (
            <li key={id} className="flex h-9 items-center gap-1 pl-1 text-body">
              <ListEnd
                className="mr-1 size-4 shrink-0 -scale-x-100 text-fg-muted"
                strokeWidth={1.5}
              />
              <span className="min-w-0 flex-1 truncate font-medium text-fg" title={label}>
                {label}
              </span>
              {pending ? (
                <>
                  <button
                    type="button"
                    className={button}
                    disabled={disabled}
                    title="优先引导当前任务"
                    onClick={() => void changePending(id, 'steer')}
                  >
                    <CornerDownRight className="size-4" />
                    引导
                  </button>
                  <button
                    type="button"
                    className={cn(button, 'hover:text-danger')}
                    disabled={disabled}
                    aria-label="删除待发消息"
                    title="删除待发消息"
                    onClick={() => void changePending(id, 'delete')}
                  >
                    <Trash2 className="size-4" strokeWidth={1.75} />
                  </button>
                </>
              ) : (
                <span className="shrink-0 px-1.5 text-ui text-fg-muted" role="status">
                  {delivery === 'steer' ? '待引导' : '待发送'}
                </span>
              )}
              <DropdownMenu.Root>
                <DropdownMenu.Trigger asChild>
                  <button type="button" className={button} aria-label="更多操作" title="更多操作">
                    <Ellipsis className="size-4" />
                  </button>
                </DropdownMenu.Trigger>
                <MenuContent align="end" side="top">
                  {pending && (
                    <MenuItem
                      label="编辑"
                      icon={<Pencil className="size-4" />}
                      disabled={disabled}
                      onSelect={() => void edit(id)}
                    />
                  )}
                  <MenuItem
                    label="复制"
                    icon={<Copy className="size-4" />}
                    disabled={!text}
                    onSelect={() => void copy(id, text)}
                  />
                </MenuContent>
              </DropdownMenu.Root>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
