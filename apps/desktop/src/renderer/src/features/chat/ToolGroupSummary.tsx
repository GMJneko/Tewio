import { useContext, useEffect, useState } from 'react'
import { Collapsible } from 'radix-ui'
import {
  AlertCircle,
  Brain,
  ChevronRight,
  FilePenLine,
  FileText,
  FolderSearch,
  Loader2,
  Search,
  SquareTerminal,
  Wrench
} from 'lucide-react'
import {
  formatDurationZh,
  type ProjectedToolCall,
  type ProjectedTurnItem
} from '@renderer/sdk/event-projection'
import { ToolRendererContext } from '@renderer/shell/contracts'
import { cn } from '@renderer/ui/cn'
import {
  formatCallPreview,
  resolveActivityPresentation,
  type ActivityPresentation,
  type ActivityStep,
  type StepIconKind
} from './activity-presentation'

export type { ActivityStep }

const STEP_TRANSITION_MS = 320

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

function StepIcon({ kind }: { kind: StepIconKind }): React.JSX.Element {
  switch (kind) {
    case 'thinking':
      return <Brain className="h-3.5 w-3.5 shrink-0 text-fg-muted" strokeWidth={1.65} />
    case 'search':
      return <Search className="h-3.5 w-3.5 shrink-0 text-fg-muted" strokeWidth={1.7} />
    case 'folder':
      return <FolderSearch className="h-3.5 w-3.5 shrink-0 text-fg-muted" strokeWidth={1.65} />
    case 'read':
      return <FileText className="h-3.5 w-3.5 shrink-0 text-fg-muted" strokeWidth={1.65} />
    case 'command':
      return <SquareTerminal className="h-3.5 w-3.5 shrink-0 text-fg-muted" strokeWidth={1.65} />
    case 'edit':
      return <FilePenLine className="h-3.5 w-3.5 shrink-0 text-fg-muted" strokeWidth={1.65} />
    case 'error':
      return <AlertCircle className="h-3.5 w-3.5 shrink-0 text-danger" strokeWidth={1.7} />
    case 'action':
      return <Wrench className="h-3.5 w-3.5 shrink-0 text-fg-muted" strokeWidth={1.65} />
  }
}

interface StepSlotItem {
  id: number
  presentation: ActivityPresentation
}

interface StepTickerState {
  active: StepSlotItem
  exiting: StepSlotItem | null
  nextId: number
}

function AnimatedStepStatus({
  presentation
}: {
  presentation: ActivityPresentation
}): React.JSX.Element {
  const [state, setState] = useState<StepTickerState>(() => ({
    active: { id: 1, presentation },
    exiting: null,
    nextId: 2
  }))

  if (state.active.presentation.stepKey !== presentation.stepKey) {
    setState({
      active: { id: state.nextId, presentation },
      exiting: prefersReducedMotion() ? null : state.active,
      nextId: state.nextId + 1
    })
  } else if (
    state.active.presentation.label !== presentation.label ||
    state.active.presentation.iconKind !== presentation.iconKind ||
    state.active.presentation.shimmer !== presentation.shimmer
  ) {
    setState({
      ...state,
      active: { ...state.active, presentation }
    })
  }

  const exitingId = state.exiting?.id ?? null

  useEffect(() => {
    if (exitingId === null) return
    const timer = window.setTimeout(() => {
      setState((prev) => (prev.exiting?.id === exitingId ? { ...prev, exiting: null } : prev))
    }, STEP_TRANSITION_MS + 60)
    return () => window.clearTimeout(timer)
  }, [exitingId])

  const isTransitioning = state.exiting !== null

  return (
    <span className="relative inline-grid min-w-0 max-w-full items-center">
      {state.exiting && (
        <span
          key={state.exiting.id}
          aria-hidden="true"
          className="tewio-step-exit pointer-events-none absolute inset-y-0 left-0 flex max-w-full items-center gap-1.5 whitespace-nowrap"
        >
          <StepIcon kind={state.exiting.presentation.iconKind} />
          <span
            className={cn('truncate', state.exiting.presentation.shimmer && 'tewio-step-shimmer')}
          >
            {state.exiting.presentation.label}
          </span>
        </span>
      )}

      <span
        key={state.active.id}
        onAnimationEnd={
          isTransitioning
            ? (e) => {
                if (e.target !== e.currentTarget || e.animationName !== 'tewio-step-enter') return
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
          'col-start-1 row-start-1 flex min-w-0 items-center gap-1.5 whitespace-nowrap',
          isTransitioning && 'tewio-step-enter'
        )}
      >
        <StepIcon kind={presentation.iconKind} />
        <span className={cn('truncate', presentation.shimmer && 'tewio-step-shimmer')}>
          {presentation.label}
        </span>
      </span>
    </span>
  )
}

export function ThinkingBlock({
  item
}: {
  item: Extract<ProjectedTurnItem, { kind: 'thinking' }>
}): React.JSX.Element {
  const [open, setOpen] = useState(false)

  return (
    <Collapsible.Root open={open} onOpenChange={setOpen}>
      <Collapsible.Trigger className="inline-flex items-center gap-1.5 rounded-lg py-0.5 text-ui text-fg-muted transition-colors hover:text-fg-secondary">
        <Brain className="h-3.5 w-3.5" strokeWidth={1.6} />
        <span className={cn(item.streaming && 'tewio-step-shimmer')}>
          {item.streaming
            ? '正在思考'
            : item.durationMs !== null
              ? `已思考 ${formatDurationZh(item.durationMs)}`
              : '已思考'}
        </span>
        <ChevronRight className={cn('tewio-chevron h-3.5 w-3.5', open && 'rotate-90')} />
      </Collapsible.Trigger>
      <Collapsible.Content className="tewio-collapsible">
        <div className="mt-1.5 rounded-xl border border-hairline bg-subtle/50 px-3.5 py-2.5 text-ui text-fg-secondary whitespace-pre-wrap">
          {item.text}
        </div>
      </Collapsible.Content>
    </Collapsible.Root>
  )
}

function ToolCategoryIcon({
  category,
  status
}: {
  category: ProjectedToolCall['category']
  status: ProjectedToolCall['status']
}): React.JSX.Element {
  if (status === 'running') {
    return <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-fg-muted" />
  }
  if (status === 'error') {
    return <AlertCircle className="h-3.5 w-3.5 shrink-0 text-danger" />
  }
  if (category === 'command') {
    return <SquareTerminal className="h-3.5 w-3.5 shrink-0 text-fg-muted" strokeWidth={1.65} />
  }
  if (category === 'read') {
    return <FileText className="h-3.5 w-3.5 shrink-0 text-fg-muted" strokeWidth={1.65} />
  }
  return <Wrench className="h-3.5 w-3.5 shrink-0 text-fg-muted" strokeWidth={1.65} />
}

/**
 * Unified collapsible cluster for consecutive silent thinking + tool steps between narration texts.
 */
export function ActivityCluster({
  steps,
  active = false
}: {
  steps: ActivityStep[]
  /** True when the enclosing turn is still streaming and this cluster is the active tail block. */
  active?: boolean
}): React.JSX.Element | null {
  const [open, setOpen] = useState(false)
  const listToolRenderers = useContext(ToolRendererContext)
  if (steps.length === 0) return null

  const presentation = resolveActivityPresentation(steps, active)
  const singleThinking = steps.length === 1 && steps[0].kind === 'thinking' ? steps[0] : null
  const customRenderers = listToolRenderers()

  return (
    <Collapsible.Root open={open} onOpenChange={setOpen}>
      <Collapsible.Trigger className="group inline-flex max-w-full items-center gap-1.5 rounded-lg py-0.5 text-ui text-fg-muted transition-colors hover:text-fg-secondary">
        <AnimatedStepStatus presentation={presentation} />
        <ChevronRight
          className={cn('tewio-chevron h-3.5 w-3.5 shrink-0 text-fg-muted', open && 'rotate-90')}
        />
      </Collapsible.Trigger>

      <Collapsible.Content className="tewio-collapsible">
        {singleThinking ? (
          <div className="mt-1.5 rounded-xl border border-hairline bg-subtle/50 px-3.5 py-2.5 text-ui text-fg-secondary whitespace-pre-wrap">
            {singleThinking.text}
          </div>
        ) : (
          <div className="ml-1.5 mt-1.5 space-y-1.5 border-l border-hairline pl-3">
            {steps.map((step) => {
              if (step.kind === 'thinking') {
                return <ThinkingBlock key={step.id} item={step} />
              }
              return step.toolCalls.map((call) => {
                const custom = customRenderers.find((r) => r.matches(call))
                if (custom) {
                  const CustomComponent = custom.Component
                  return <CustomComponent key={call.toolCallId} toolCall={call} />
                }
                return <DefaultToolRow key={call.toolCallId} call={call} />
              })
            })}
          </div>
        )}
      </Collapsible.Content>
    </Collapsible.Root>
  )
}

function DefaultToolRow({ call }: { call: ProjectedToolCall }): React.JSX.Element {
  const [expanded, setExpanded] = useState(call.status === 'running')
  const preview = formatCallPreview(call)

  return (
    <Collapsible.Root open={expanded} onOpenChange={setExpanded} className="text-ui">
      <Collapsible.Trigger className="flex w-full items-center justify-between gap-2 rounded-lg px-1.5 py-1 text-left text-fg-muted transition-colors hover:bg-hover/70 hover:text-fg-secondary">
        <div className="flex min-w-0 items-center gap-2">
          <ToolCategoryIcon category={call.category} status={call.status} />
          <span className="truncate font-mono text-code">{preview}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5 text-caption text-fg-muted">
          {call.durationMs !== null && <span>{(call.durationMs / 1000).toFixed(2)}s</span>}
          <ChevronRight className={cn('tewio-chevron h-3 w-3', expanded && 'rotate-90')} />
        </div>
      </Collapsible.Trigger>

      <Collapsible.Content className="tewio-collapsible">
        <div className="mt-1.5 space-y-2 rounded-xl border border-hairline bg-surface px-3 py-2.5">
          {Object.keys(call.arguments).length > 0 && (
            <pre className="overflow-x-auto rounded-lg bg-subtle p-2 font-mono text-code text-fg-secondary">
              {JSON.stringify(call.arguments, null, 2)}
            </pre>
          )}
          {call.output && (
            <pre
              className={cn(
                'max-h-[240px] overflow-auto rounded-lg p-2 font-mono text-code whitespace-pre-wrap',
                call.status === 'error' ? 'bg-danger-subtle text-danger' : 'bg-subtle/70 text-fg'
              )}
            >
              {call.output}
            </pre>
          )}
        </div>
      </Collapsible.Content>
    </Collapsible.Root>
  )
}
