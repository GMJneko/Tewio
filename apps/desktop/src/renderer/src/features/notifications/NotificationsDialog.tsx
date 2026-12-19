import { useLayoutEffect } from 'react'
import { Dialog } from 'radix-ui'
import { AlertCircle, Bell, CheckCheck, CircleStop, PauseCircle, X } from 'lucide-react'
import { markRead, useSessionNotifications } from '@renderer/stores/notification-store'
import { useSessionStore } from '@renderer/stores/session-store'
import { useWorkbenchStore } from '@renderer/stores/workbench-store'
import { cn } from '@renderer/ui/cn'
import { preventPointerCloseAutoFocus } from '@renderer/ui/focus'

const timeFormat = new Intl.DateTimeFormat('zh-CN', {
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit'
})

export function NotificationsDialog(): React.JSX.Element {
  const open = useWorkbenchStore((s) => s.notificationsOpen)
  const setOpen = useWorkbenchStore((s) => s.setNotificationsOpen)
  const inChat = useWorkbenchStore((s) => s.activePageId === 'chat')
  const activeSessionId = useSessionStore((s) => s.activeSessionId)
  const openSession = useSessionStore((s) => s.openSession)
  const { notifications, unread } = useSessionNotifications()

  // 切到其他页面时仍保留会话 ID。只有正在查看的聊天在绘制前自动已读。
  const visible = inChat && activeSessionId && unread.has(activeSessionId) ? activeSessionId : null
  useLayoutEffect(() => {
    if (visible) markRead([visible])
  }, [visible])

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="tewio-overlay" />
        <Dialog.Content
          onCloseAutoFocus={preventPointerCloseAutoFocus}
          className="tewio-dialog h-fit w-[460px] overflow-hidden bg-surface shadow-floating"
        >
          <div className="flex items-center gap-2 border-b border-hairline px-4 py-3">
            <Dialog.Title className="inline-flex items-center gap-2 text-heading font-semibold text-fg">
              <Bell className="h-4 w-4 text-fg-secondary" />
              消息
            </Dialog.Title>
            <Dialog.Description className="flex-1 text-caption text-fg-muted" aria-live="polite">
              {unread.size > 0 ? `${unread.size} 条未读` : `共 ${notifications.length} 条`}
            </Dialog.Description>
            <button
              type="button"
              disabled={!unread.size}
              onClick={() => markRead(unread)}
              className="inline-flex h-7 items-center gap-1 rounded-control px-2 text-ui text-fg-secondary enabled:hover:bg-hover disabled:text-fg-muted disabled:opacity-50"
            >
              <CheckCheck className="h-4 w-4" />
              全部已读
            </button>
            <Dialog.Close
              aria-label="关闭消息"
              className="inline-flex h-7 w-7 items-center justify-center rounded-control text-fg-muted hover:bg-hover"
            >
              <X className="h-4 w-4" />
            </Dialog.Close>
          </div>
          <div className="max-h-[60vh] space-y-2 overflow-y-auto concentric-p-3">
            {notifications.length === 0 ? (
              <div className="py-10 text-center text-ui text-fg-muted">暂无消息</div>
            ) : (
              notifications.map((session) => {
                const isUnread = unread.has(session.session_id)
                const waiting = session.status === 'waiting_interaction'
                const failed = session.status === 'failed'
                const Icon = waiting ? PauseCircle : failed ? AlertCircle : CircleStop
                return (
                  <button
                    key={session.session_id}
                    type="button"
                    onClick={() => {
                      setOpen(false)
                      void openSession(session)
                    }}
                    className="flex w-full cursor-pointer items-center gap-3 rounded-menu border border-card bg-surface px-3.5 py-3 text-left transition-colors hover:border-fg-muted/40 hover:bg-subtle/50"
                  >
                    <span
                      className={cn(
                        'grid size-8 shrink-0 place-items-center rounded-full',
                        waiting
                          ? 'bg-warning/10 text-warning'
                          : failed && isUnread
                            ? 'bg-danger/10 text-danger'
                            : 'bg-subtle text-fg-secondary'
                      )}
                    >
                      <Icon className="size-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span
                          className={cn(
                            'truncate text-ui text-fg',
                            isUnread ? 'font-semibold' : 'font-medium'
                          )}
                        >
                          {session.title}
                        </span>
                        {isUnread && (
                          <span
                            aria-label="未读"
                            className="size-1.5 shrink-0 rounded-full bg-brand"
                          />
                        )}
                      </span>
                      <span className="mt-1 flex items-center justify-between gap-2 text-caption">
                        <span className="text-fg-secondary">
                          {waiting ? '等待审批或输入' : failed ? '执行失败' : '执行已中止'}
                        </span>
                        <time
                          className="shrink-0 tabular-nums text-fg-muted"
                          dateTime={session.updated_at}
                        >
                          {timeFormat.format(new Date(session.updated_at))}
                        </time>
                      </span>
                    </span>
                  </button>
                )
              })
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
