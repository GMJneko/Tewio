import { useState } from 'react'
import { cn } from './cn'

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

/**
 * 标题文字优雅切换：仅在同一实例的 `title` 变化时触发「旧标题柔雾淡出 + 新标题自左向右羽化渐显」，
 * 首次挂载与普通列表刷新不播放动画。需要切换对象时不播放动画的场景请传入对应 `key`。
 */
export function AnimatedTitle({
  title,
  className
}: {
  title: string
  className?: string
}): React.JSX.Element {
  const [current, setCurrent] = useState(title)
  const [previous, setPrevious] = useState<string | null>(null)

  if (current !== title) {
    setPrevious(prefersReducedMotion() ? null : current)
    setCurrent(title)
  }

  return (
    <span className={cn('relative flex min-w-0 flex-1 items-center overflow-hidden', className)}>
      {previous !== null && (
        <span
          key={`prev:${previous}`}
          aria-hidden="true"
          className="tewio-title-out pointer-events-none absolute inset-0 flex items-center"
        >
          <span className="truncate">{previous}</span>
        </span>
      )}
      <span
        key={title}
        className={cn('block max-w-full truncate', previous !== null && 'tewio-title-in')}
        onAnimationEnd={(event) => {
          if (event.animationName === 'tewio-title-in') {
            setPrevious(null)
          }
        }}
      >
        {title}
      </span>
    </span>
  )
}
