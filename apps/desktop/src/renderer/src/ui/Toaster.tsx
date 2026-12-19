import { useRef } from 'react'
import { createPortal } from 'react-dom'
import { Toast } from 'radix-ui'
import { CircleAlert, CircleCheck, X } from 'lucide-react'
import { useToasts, type ToastMessage } from './toast'

function ToastItem({ id, kind, text }: ToastMessage): React.JSX.Element {
  const ref = useRef<HTMLLIElement>(null)
  const failed = kind === 'error'

  return (
    <Toast.Root
      ref={ref}
      duration={failed ? 6000 : 3000}
      type={failed ? 'foreground' : 'background'}
      onOpenChange={async (open) => {
        if (open) return
        // Radix 切换到 closed 后等待实际退场动画，减少动态效果时直接移除。
        await Promise.allSettled(
          ref.current?.getAnimations().map((animation) => animation.finished) ?? []
        )
        useToasts.setState((items) => items.filter((item) => item.id !== id), true)
      }}
      className="tewio-toast app-no-drag pointer-events-auto flex w-fit max-w-full items-start gap-2.5 overflow-hidden rounded-panel bg-surface py-2.5 pr-2.5 pl-3.5 text-ui text-fg"
    >
      {failed ? (
        <CircleAlert className="mt-0.5 size-5 shrink-0 text-danger" />
      ) : (
        <CircleCheck className="mt-0.5 size-5 shrink-0 text-success" />
      )}
      <Toast.Description className="max-h-[22vh] min-w-0 overflow-y-auto py-0.5 wrap-anywhere whitespace-pre-wrap select-text">
        {text}
      </Toast.Description>
      <Toast.Close
        aria-label="关闭通知"
        onMouseDown={(event) => event.preventDefault()}
        className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-chip text-fg-muted transition-colors hover:bg-hover hover:text-fg"
      >
        <X className="size-4" strokeWidth={1.75} />
      </Toast.Close>
    </Toast.Root>
  )
}

/** 全局只挂载一次。最多同时展示三条，后续通知进入视口时才开始计时。 */
export function Toaster(): React.JSX.Element | null {
  const messages = useToasts()
  if (!messages.length) return null
  return createPortal(
    <Toast.Provider label="操作通知" swipeDirection="up">
      {messages.slice(0, 3).map((message) => (
        <ToastItem key={message.id} {...message} />
      ))}
      <Toast.Viewport
        label="操作通知（{hotkey}）"
        className="pointer-events-none fixed inset-x-0 top-4 z-(--z-toast) mx-auto flex w-[min(480px,92vw)] flex-col items-center gap-2 outline-none"
      />
    </Toast.Provider>,
    document.body
  )
}
