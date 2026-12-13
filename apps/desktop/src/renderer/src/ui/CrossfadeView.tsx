import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { cn } from './cn'

interface CrossfadeLayer<T> {
  id: number
  key: string
  value: T
}

interface CrossfadeState<T> {
  active: CrossfadeLayer<T>
  exiting: CrossfadeLayer<T> | null
  nextId: number
}

export interface CrossfadeViewProps<T> {
  /** Logical key identifying the current view; changing it starts a crossfade. */
  activeKey: string
  /** Data backing the active view; snapshot is retained for the exiting layer during fade. */
  value: T
  /** Pure renderer invoked for both the active layer and (while fading) the exiting layer. */
  render: (value: T) => ReactNode
  /** Crossfade duration in ms (default 150). */
  durationMs?: number
  /** Outer container classes (should establish dimensions, e.g. `flex-1`). */
  className?: string
  /** Opaque background class applied to the incoming layer so cross-dissolve never flashes white. */
  surfaceClassName?: string
  /** Semantic tag for the outer container (default `'div'`). */
  as?: 'div' | 'main'
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

/**
 * True cross-dissolve stage: keeps the exiting view mounted underneath (inert, scroll intact)
 * while the incoming view fades from 0 -> 1 on top with an opaque surface, eliminating the
 * white-flash blink of single-layer opacity fades.
 */
export function CrossfadeView<T>({
  activeKey,
  value,
  render,
  durationMs = 150,
  className,
  surfaceClassName = 'bg-canvas',
  as = 'div'
}: CrossfadeViewProps<T>): React.JSX.Element {
  const [state, setState] = useState<CrossfadeState<T>>(() => ({
    active: { id: 1, key: activeKey, value },
    exiting: null,
    nextId: 2
  }))

  if (state.active.key !== activeKey) {
    setState({
      active: { id: state.nextId, key: activeKey, value },
      exiting: prefersReducedMotion() ? null : state.active,
      nextId: state.nextId + 1
    })
  } else if (!Object.is(state.active.value, value)) {
    setState({
      ...state,
      active: { ...state.active, value }
    })
  }

  const exitingId = state.exiting?.id ?? null

  // Safety fallback in case `animationend` is skipped (backgrounded window, reduced motion, tests).
  useEffect(() => {
    if (exitingId === null) return
    const timer = window.setTimeout(() => {
      setState((prev) => (prev.exiting?.id === exitingId ? { ...prev, exiting: null } : prev))
    }, durationMs + 40)
    return () => window.clearTimeout(timer)
  }, [exitingId, durationMs])

  const Container = as
  const isTransitioning = state.exiting !== null

  return (
    <Container className={cn('relative', className)}>
      {state.exiting && (
        <div
          key={state.exiting.id}
          aria-hidden="true"
          inert
          className="pointer-events-none absolute inset-0 z-0 flex min-h-0 min-w-0 flex-col overflow-hidden"
        >
          {render(state.exiting.value)}
        </div>
      )}

      <div
        key={state.active.id}
        style={
          isTransitioning
            ? ({ '--tewio-crossfade-ms': `${durationMs}ms` } as CSSProperties)
            : undefined
        }
        onAnimationEnd={
          isTransitioning
            ? (e) => {
                if (e.target !== e.currentTarget) return
                const activeId = state.active.id
                setState((prev) =>
                  prev.active.id === activeId && prev.exiting !== null
                    ? { ...prev, exiting: null }
                    : prev
                )
              }
            : undefined
        }
        className={cn(
          'relative z-10 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden',
          isTransitioning && ['tewio-crossfade-in', surfaceClassName]
        )}
      >
        {render(value)}
      </div>
    </Container>
  )
}
