import { memo } from 'react'
import { Tooltip } from 'radix-ui'
import type { TokenUsage } from '@renderer/sdk/runtime-types'
import { cn } from '@renderer/ui/cn'

const count = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 })

function percentLabel(percent: number): string {
  if (percent > 0 && percent < 1) return '<1%'
  if (percent > 99 && percent < 100) return '>99%'
  return `${Math.round(percent)}%`
}

/** 用当前选中模型的窗口显示最近一次用量。新对话从零开始，已有历史但缺少读数时显示待更新。 */
export const ContextUsageIndicator = memo(function ContextUsageIndicator({
  usage,
  limit
}: {
  usage: TokenUsage | null | undefined
  limit?: number
}): React.JSX.Element | null {
  const used = usage?.totalTokens ?? 0
  const capacity = limit && limit > 0 ? limit : null
  if (!capacity && !used) return null

  const percent = capacity && usage !== null ? (used * 100) / capacity : null
  const fill = percent === null ? null : Math.min(percent, 100)
  const prompt = usage && usage.input + usage.cacheRead + usage.cacheWrite
  const cacheHit = usage && prompt ? percentLabel((usage.cacheRead * 100) / prompt) : null
  const status =
    percent === null ? '待更新' : percent > 100 ? '超出上限' : `${percentLabel(percent)} 已用`
  const tone =
    fill !== null && fill >= 90
      ? 'text-danger'
      : fill !== null && fill >= 75
        ? 'text-warning'
        : 'text-fg-secondary'
  const detail = capacity
    ? `${usage === null ? '上限 ' : count.format(used) + ' / '}${count.format(capacity)} tokens`
    : `已用 ${count.format(used)} tokens`

  return (
    <Tooltip.Root delayDuration={150}>
      <Tooltip.Trigger asChild>
        <span
          tabIndex={0}
          role={fill === null ? 'img' : 'meter'}
          aria-label={fill === null ? `上下文窗口，${detail}` : '上下文窗口'}
          aria-valuemin={fill === null ? undefined : 0}
          aria-valuemax={fill === null ? undefined : 100}
          aria-valuenow={fill ?? undefined}
          aria-valuetext={fill === null ? undefined : `${status}，${detail}`}
          className={cn(
            'inline-flex size-8 shrink-0 cursor-default items-center justify-center rounded-nested transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-focus-ring',
            tone
          )}
        >
          <svg viewBox="0 0 18 18" className="size-4.5" fill="none" strokeWidth="2.4" aria-hidden>
            <circle
              cx="9"
              cy="9"
              r="6.5"
              className="stroke-fg-muted/35"
              strokeDasharray={fill === null ? '2 2' : undefined}
            />
            {fill !== null && fill > 0 && (
              <circle
                cx="9"
                cy="9"
                r="6.5"
                pathLength="100"
                stroke="currentColor"
                strokeLinecap="round"
                strokeDasharray="100"
                strokeDashoffset={100 - fill}
                transform="rotate(-90 9 9)"
                className="motion-safe:transition-[stroke-dashoffset]"
              />
            )}
          </svg>
        </span>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          side="top"
          sideOffset={8}
          collisionPadding={8}
          className="tewio-menu tewio-context-usage z-50 w-[220px] rounded-card bg-menu px-4 py-3 text-ui text-menu-ink tabular-nums select-none"
        >
          <div className="flex items-center justify-between gap-2 font-medium">
            上下文窗口
            {capacity && <span className={tone}>{status}</span>}
          </div>
          {fill !== null && (
            <div className="mt-2.5 h-1 overflow-hidden rounded-full bg-subtle">
              <div
                className={cn(
                  'h-full rounded-full bg-current motion-safe:transition-[width]',
                  tone
                )}
                style={{ width: `${fill}%` }}
              />
            </div>
          )}
          <div className="mt-2 text-caption text-menu-ink-muted">{detail}</div>
          {cacheHit && (
            <div className="mt-2.5 flex justify-between border-t border-menu-separator pt-2 text-caption text-menu-ink-muted">
              缓存命中率
              <span className="font-medium text-menu-ink">{cacheHit}</span>
            </div>
          )}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  )
})
