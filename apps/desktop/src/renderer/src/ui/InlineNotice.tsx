import { AlertCircle } from 'lucide-react'
import { cn } from './cn'

interface InlineNoticeProps {
  message: string | null | undefined
  className?: string
  children?: React.ReactNode
}

/** 原样显示可选取的提示文本。重试、关闭等操作由调用方提供，空间不足时换行。 */
export function InlineNotice({
  message,
  className,
  children
}: InlineNoticeProps): React.JSX.Element | null {
  if (!message) return null
  return (
    <span
      role="alert"
      className={cn(
        'flex w-fit min-w-0 max-w-full items-start gap-2 rounded-panel bg-danger-subtle px-3 py-2 text-ui text-fg/85',
        className
      )}
    >
      <AlertCircle
        aria-hidden="true"
        className="h-lh w-4.5 shrink-0 text-danger"
        strokeWidth={1.8}
      />
      <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <span className="min-w-0 wrap-anywhere whitespace-pre-wrap select-text">{message}</span>
        {children}
      </span>
    </span>
  )
}

export function NoticeAction({
  children,
  onClick
}: {
  children: string
  onClick: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      className="cursor-pointer font-medium underline decoration-fg/30 underline-offset-2 hover:text-fg hover:decoration-current"
      onClick={onClick}
    >
      {children}
    </button>
  )
}
