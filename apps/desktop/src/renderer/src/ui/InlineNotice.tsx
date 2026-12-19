import { AlertCircle, CircleCheck } from 'lucide-react'
import { cn } from './cn'

interface InlineNoticeProps {
  message: string | null | undefined
  kind?: 'err' | 'ok'
  className?: string
  children?: React.ReactNode
}

/** 原样显示可选取的提示文本。重试、关闭等操作由调用方提供，空间不足时换行。 */
export function InlineNotice({
  message,
  kind = 'err',
  className,
  children
}: InlineNoticeProps): React.JSX.Element | null {
  if (!message) return null
  const failed = kind === 'err'
  const Icon = failed ? AlertCircle : CircleCheck
  return (
    <span
      role={failed ? 'alert' : 'status'}
      className={cn(
        'flex w-fit min-w-0 max-w-full items-start gap-2 rounded-panel px-3 py-2 text-ui text-fg/85',
        failed ? 'bg-danger-subtle' : 'bg-success/6',
        className
      )}
    >
      <Icon
        aria-hidden="true"
        className={cn('h-lh w-4.5 shrink-0', failed ? 'text-danger' : 'text-success')}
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
