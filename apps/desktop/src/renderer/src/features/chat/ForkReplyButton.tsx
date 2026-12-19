import { GitBranch } from 'lucide-react'
import { AlertDialog } from 'radix-ui'
import { useSessionStore } from '@renderer/stores/session-store'
import { preventPointerCloseAutoFocus } from '@renderer/ui/focus'
import { toast } from '@renderer/ui/toast'

/** 回复旁的快捷操作先确认复制范围，用户确认后才创建并打开分支。 */
export function ForkReplyButton({
  sessionId,
  messageId,
  className
}: {
  sessionId: string | null
  messageId: string
  className: string
}): React.JSX.Element {
  return (
    <AlertDialog.Root>
      <AlertDialog.Trigger
        className={className}
        disabled={!sessionId}
        title="从这里创建分支"
        aria-label="从这里创建分支"
      >
        <GitBranch className="size-4" strokeWidth={1.85} />
      </AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="tewio-overlay" />
        <AlertDialog.Content
          onCloseAutoFocus={preventPointerCloseAutoFocus}
          className="tewio-dialog h-fit w-[400px] bg-surface p-5"
        >
          <AlertDialog.Title className="text-heading font-semibold text-fg">
            从这里创建分支？
          </AlertDialog.Title>
          <AlertDialog.Description className="mt-2 text-ui text-fg-secondary">
            将在新会话中保留这条回复及之前的对话。原会话不受影响。
          </AlertDialog.Description>
          <div className="mt-5 flex justify-end gap-2 text-ui">
            <AlertDialog.Cancel className="cursor-pointer rounded-control px-3 py-1.5 text-fg transition-colors hover:bg-hover">
              取消
            </AlertDialog.Cancel>
            <AlertDialog.Action
              disabled={!sessionId}
              onClick={() => {
                if (sessionId)
                  void useSessionStore
                    .getState()
                    .forkSession(sessionId, messageId)
                    .catch(toast.error)
              }}
              className="cursor-pointer rounded-control bg-accent px-3 py-1.5 font-medium text-accent-fg transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              创建分支
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  )
}
