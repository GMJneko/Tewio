import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronRight } from 'lucide-react'
import { THINKING_LEVEL_OPTIONS, formatVariantLabel } from '@renderer/sdk/model-format'
import {
  groupAvailableModelsByProvider,
  resolveActiveModel,
  type ProviderModelGroup,
  type ResolvedModelEntry
} from '@renderer/sdk/model-selection'
import type { ProviderModelInfo, ThinkingLevel, TokenUsage } from '@renderer/sdk/runtime-types'
import { useComposerPrefsStore } from '@renderer/stores/composer-prefs-store'
import { useProvidersStore } from '@renderer/stores/providers-store'
import { useSettingsStore } from '@renderer/stores/settings-store'
import { cn } from '@renderer/ui/cn'
import { MENU_CLASSES } from '@renderer/ui/menu-styles'
import { Popover, PopoverContent, PopoverTrigger } from '@renderer/ui/primitives/Popover'
import { ContextUsageIndicator } from './ContextUsageIndicator'

const THINKING_RANK = new Map<string, number>(
  THINKING_LEVEL_OPTIONS.map((option, index) => [option.value, index])
)

function sortThinkingLevels(levels: readonly ThinkingLevel[]): ThinkingLevel[] {
  return Array.from(new Set(levels)).sort(
    (a, b) =>
      (THINKING_RANK.get(a) ?? Number.MAX_SAFE_INTEGER) -
      (THINKING_RANK.get(b) ?? Number.MAX_SAFE_INTEGER)
  )
}

/** 切换模型时若新模型不支持当前档位，按档位顺序吸附到最接近的可用档位。 */
function reconcileThinkingLevel(
  current: ThinkingLevel | null,
  variants: readonly ThinkingLevel[]
): ThinkingLevel | null {
  if (current === null || variants.length === 0 || variants.includes(current)) return current
  const sorted = sortThinkingLevels(variants)
  const targetRank = THINKING_RANK.get(current)
  if (targetRank === undefined) return sorted[0] ?? null
  return sorted.reduce((nearest, level) =>
    Math.abs((THINKING_RANK.get(level) ?? 0) - targetRank) <
    Math.abs((THINKING_RANK.get(nearest) ?? 0) - targetRank)
      ? level
      : nearest
  )
}

function ThinkingLevelSlider({
  levels,
  value,
  onChange
}: {
  levels: readonly ThinkingLevel[]
  value: ThinkingLevel | null
  onChange: (level: ThinkingLevel) => void
}): React.JSX.Element {
  const trackRef = useRef<HTMLDivElement | null>(null)
  const activeIndex = value !== null ? levels.indexOf(value) : -1
  const hasSelection = activeIndex >= 0
  const maxIndex = Math.max(levels.length - 1, 1)
  const fraction = hasSelection ? (levels.length > 1 ? activeIndex / maxIndex : 1) : 0

  const selectAtClientX = (clientX: number): void => {
    const track = trackRef.current
    if (!track || levels.length === 0) return
    const rect = track.getBoundingClientRect()
    const inset = rect.height / 2
    const usable = Math.max(rect.width - inset * 2, 1)
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left - inset) / usable))
    const nextIndex = levels.length > 1 ? Math.round(ratio * maxIndex) : 0
    const next = levels[nextIndex]
    if (next && next !== value) onChange(next)
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (!levels.length) return
    const keyMap: Record<string, number> = {
      ArrowRight: activeIndex < 0 ? 0 : Math.min(levels.length - 1, activeIndex + 1),
      ArrowUp: activeIndex < 0 ? 0 : Math.min(levels.length - 1, activeIndex + 1),
      ArrowLeft: activeIndex < 0 ? 0 : Math.max(0, activeIndex - 1),
      ArrowDown: activeIndex < 0 ? 0 : Math.max(0, activeIndex - 1),
      Home: 0,
      End: levels.length - 1
    }
    const nextIndex = keyMap[event.key]
    if (nextIndex === undefined) return
    event.preventDefault()
    const next = levels[nextIndex]
    if (next && next !== value) onChange(next)
  }

  return (
    <div
      ref={trackRef}
      role="slider"
      tabIndex={0}
      aria-label="思考等级"
      aria-valuemin={0}
      aria-valuemax={Math.max(levels.length - 1, 0)}
      aria-valuenow={hasSelection ? activeIndex : undefined}
      aria-valuetext={value ? formatVariantLabel(value) : '未设置'}
      onPointerDown={(event) => {
        if (event.button !== 0) return
        event.currentTarget.setPointerCapture(event.pointerId)
        selectAtClientX(event.clientX)
      }}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          selectAtClientX(event.clientX)
        }
      }}
      onPointerUp={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId)
        }
      }}
      onKeyDown={handleKeyDown}
      className="relative h-[25px] w-full cursor-pointer touch-none rounded-full bg-hover/85 ring-1 ring-inset ring-black/[0.06] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
    >
      {hasSelection && (
        <div
          aria-hidden
          style={{ width: `calc(25px + (100% - 25px) * ${fraction})` }}
          className="pointer-events-none absolute inset-y-0 left-0 rounded-full bg-slider-fill transition-[width] duration-150 ease-out"
        />
      )}

      {levels.map((level, index) => {
        const pos = levels.length > 1 ? index / maxIndex : 1
        const filled = hasSelection && index < activeIndex
        const current = hasSelection && index === activeIndex
        return (
          <span
            key={level}
            aria-hidden
            style={{ left: `calc(12.5px + (100% - 25px) * ${pos})` }}
            className={cn(
              'pointer-events-none absolute top-1/2 size-[4px] -translate-x-1/2 -translate-y-1/2 rounded-full transition-colors duration-150',
              current ? 'opacity-0' : filled ? 'bg-white/45' : 'bg-fg-muted/60'
            )}
          />
        )
      })}

      {hasSelection && (
        <div
          aria-hidden
          style={{ left: `calc(12.5px + (100% - 25px) * ${fraction})` }}
          className="pointer-events-none absolute top-1/2 z-10 size-[27px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-surface shadow-slider-thumb transition-[left] duration-150 ease-out"
        />
      )}
    </div>
  )
}

/**
 * 浮层主体固定在底边锚点上，思考滑块与模型列表共享同一卡片容器；
 * 切换时内部视图做左右推入/推出滑动，同时卡片底边不动、顶部同步平滑增高/收回。
 */
function ModelSelectorPopoverBody({
  activeView,
  canShowThinking,
  triggerModelLabel,
  effectiveThinkingLabel,
  activeVariants,
  effectiveThinkingLevel,
  groups,
  activeEntry,
  onSwitchView,
  onSelectThinking,
  onSelectModel
}: {
  activeView: 'thinking' | 'models'
  canShowThinking: boolean
  triggerModelLabel: string
  effectiveThinkingLabel: string | null
  activeVariants: readonly ThinkingLevel[]
  effectiveThinkingLevel: ThinkingLevel | null
  groups: readonly ProviderModelGroup[]
  activeEntry: ResolvedModelEntry | null
  onSwitchView: (next: 'thinking' | 'models') => void
  onSelectThinking: (level: ThinkingLevel) => void
  onSelectModel: (providerId: string, model: ProviderModelInfo) => void
}): React.JSX.Element {
  const thinkingRef = useRef<HTMLDivElement | null>(null)
  const modelsRef = useRef<HTMLDivElement | null>(null)
  const [heights, setHeights] = useState<{ thinking: number; models: number } | null>(null)
  const [transitionReady, setTransitionReady] = useState(false)

  useLayoutEffect(() => {
    const measure = (): void => {
      const thinking = thinkingRef.current?.offsetHeight ?? 0
      const models = modelsRef.current?.offsetHeight ?? 0
      setHeights((prev) =>
        prev && prev.thinking === thinking && prev.models === models ? prev : { thinking, models }
      )
    }
    measure()
    const observer = new ResizeObserver(measure)
    if (thinkingRef.current) observer.observe(thinkingRef.current)
    if (modelsRef.current) observer.observe(modelsRef.current)
    return () => observer.disconnect()
  }, [canShowThinking, groups.length])

  useEffect(() => {
    const id = window.requestAnimationFrame(() => setTransitionReady(true))
    return () => window.cancelAnimationFrame(id)
  }, [])

  const showModels = activeView === 'models'
  const height = heights ? (showModels ? heights.models : heights.thinking) : undefined
  const slideTransition =
    transitionReady &&
    'motion-safe:transition-[translate,opacity] motion-safe:duration-[240ms] motion-safe:ease-[cubic-bezier(0.32,0.72,0,1)]'

  return (
    <div
      style={{ height }}
      className={cn(
        'pointer-events-auto absolute inset-x-0 bottom-0 overflow-hidden rounded-card bg-menu text-menu-ink shadow-floating select-none [-webkit-font-smoothing:auto] group-data-[side=bottom]/popover:top-0 group-data-[side=bottom]/popover:bottom-auto',
        transitionReady &&
          'motion-safe:transition-[height] motion-safe:duration-[240ms] motion-safe:ease-[cubic-bezier(0.32,0.72,0,1)]'
      )}
    >
      <div
        ref={modelsRef}
        inert={!showModels || undefined}
        aria-hidden={!showModels}
        className={cn(
          'absolute inset-x-0 top-0',
          slideTransition,
          showModels
            ? 'translate-x-0 opacity-100'
            : 'pointer-events-none translate-x-full opacity-0'
        )}
      >
        <div className="max-h-[min(310px,calc(100vh-140px))] overflow-y-auto concentric-p-1.5">
          <div className="px-2.5 pb-1 pt-1 text-ui text-fg-muted">选择模型</div>

          {groups.length === 0 ? (
            <div className="px-2.5 py-5 text-center text-ui text-fg-muted">暂无可用模型</div>
          ) : (
            groups.map((group, groupIndex) => (
              <div key={group.provider.id} className={cn(groupIndex > 0 && 'mt-1.5')}>
                {groups.length > 1 && (
                  <div className={cn(MENU_CLASSES.label, groupIndex === 0 && 'pt-1')}>
                    {group.provider.name}
                  </div>
                )}

                <div className="space-y-0.5">
                  {group.models.map((model) => {
                    const isSelected =
                      activeEntry?.provider.id === group.provider.id &&
                      activeEntry?.model.id === model.id
                    const displayName = model.name || model.id

                    return (
                      <button
                        key={model.id}
                        type="button"
                        onClick={() => onSelectModel(group.provider.id, model)}
                        className={cn(
                          MENU_CLASSES.itemBase,
                          MENU_CLASSES.itemDefault,
                          'w-full text-left hover:bg-menu-hover',
                          isSelected && 'bg-menu-hover'
                        )}
                      >
                        <span className="truncate font-normal">{displayName}</span>
                        {isSelected && <Check className={MENU_CLASSES.check} strokeWidth={1.85} />}
                      </button>
                    )
                  })}
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {canShowThinking && (
        <div
          ref={thinkingRef}
          inert={showModels || undefined}
          aria-hidden={showModels}
          className={cn(
            'absolute inset-x-0 bottom-0 px-3.5 pt-3 pb-3.5',
            slideTransition,
            showModels
              ? 'pointer-events-none -translate-x-full opacity-0'
              : 'translate-x-0 opacity-100'
          )}
        >
          <div className="flex flex-col items-center text-center">
            <span
              className={cn(
                'text-body font-medium leading-snug',
                effectiveThinkingLabel ? 'text-slider-ink' : 'text-fg-secondary'
              )}
            >
              {effectiveThinkingLabel ?? '思考等级'}
            </span>
            <button
              type="button"
              onClick={() => onSwitchView('models')}
              className="mt-0.5 inline-flex max-w-full cursor-pointer items-center gap-0.5 rounded-full px-2.5 py-0.5 text-label text-fg-secondary transition-colors hover:bg-menu-hover hover:text-menu-ink"
            >
              <span className="truncate">{triggerModelLabel}</span>
              <ChevronRight className="size-3 shrink-0 text-fg-muted" strokeWidth={1.6} />
            </button>
          </div>

          <div className="mt-2.5">
            <ThinkingLevelSlider
              levels={activeVariants}
              value={effectiveThinkingLevel}
              onChange={onSelectThinking}
            />
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * 输入框底部模型与思考等级选择器：
 * - 当前模型支持思考等级时，先展示紧凑的思考等级滑块卡片，点击模型名后从共享底边向上展开模型列表；
 * - 当前模型无思考等级时，直接展示按 Provider 分组的模型选择列表。
 */
export function ModelSelector({ usage }: { usage?: TokenUsage | null }): React.JSX.Element {
  const settings = useSettingsStore((s) => s.settings)
  const providers = useProvidersStore((s) => s.providers)

  const selectedModel = useComposerPrefsStore((s) => s.selectedModel)
  const setSelectedModel = useComposerPrefsStore((s) => s.setSelectedModel)
  const selectedThinkingLevel = useComposerPrefsStore((s) => s.selectedThinkingLevel)
  const setSelectedThinkingLevel = useComposerPrefsStore((s) => s.setSelectedThinkingLevel)

  const [open, setOpen] = useState(false)
  const [view, setView] = useState<'thinking' | 'models'>('thinking')

  const activeEntry = useMemo(
    () => resolveActiveModel(providers, selectedModel, settings?.default_model),
    [providers, selectedModel, settings?.default_model]
  )

  const groups = useMemo(() => groupAvailableModelsByProvider(providers), [providers])

  const activeVariants = useMemo(
    () => (activeEntry ? sortThinkingLevels(activeEntry.model.variants) : []),
    [activeEntry]
  )

  const effectiveThinkingLevel: ThinkingLevel | null =
    activeEntry && selectedThinkingLevel !== null && activeVariants.includes(selectedThinkingLevel)
      ? selectedThinkingLevel
      : null

  const effectiveThinkingLabel =
    effectiveThinkingLevel !== null ? formatVariantLabel(effectiveThinkingLevel) : null

  const triggerModelLabel = activeEntry
    ? activeEntry.model.name || activeEntry.model.id
    : '选择模型'

  const canShowThinking = activeVariants.length > 0
  const activeView = canShowThinking ? view : 'models'

  const handleOpenChange = (next: boolean): void => {
    setOpen(next)
    if (next) {
      setView(canShowThinking ? 'thinking' : 'models')
    }
  }

  const handleSelectModel = (providerId: string, model: ProviderModelInfo): void => {
    setSelectedModel({ provider_id: providerId, model_id: model.id })
    const nextThinking = reconcileThinkingLevel(selectedThinkingLevel, model.variants)
    if (nextThinking !== selectedThinkingLevel) {
      setSelectedThinkingLevel(nextThinking)
    }
    if (model.variants.length > 0) {
      setView('thinking')
    } else {
      setOpen(false)
    }
  }

  return (
    <div className="flex min-w-0 items-center gap-0.5">
      <ContextUsageIndicator usage={usage} limit={activeEntry?.model.context_limit} />
      <Popover open={open} onOpenChange={handleOpenChange}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="inline-flex h-8 min-w-0 max-w-[280px] cursor-default items-center gap-1.5 rounded-full px-2.5 text-ui font-[460] text-menu-ink transition-colors hover:bg-hover data-[state=open]:bg-hover"
          >
            <span className="truncate">{triggerModelLabel}</span>
            {effectiveThinkingLabel && (
              <span className="shrink-0 font-normal text-fg-muted">{effectiveThinkingLabel}</span>
            )}
          </button>
        </PopoverTrigger>

        <PopoverContent
          side="top"
          align="end"
          sideOffset={8}
          className="group/popover pointer-events-none relative h-[92px] w-[244px] space-y-0 overflow-visible bg-transparent p-0 shadow-none"
        >
          <ModelSelectorPopoverBody
            activeView={activeView}
            canShowThinking={canShowThinking}
            triggerModelLabel={triggerModelLabel}
            effectiveThinkingLabel={effectiveThinkingLabel}
            activeVariants={activeVariants}
            effectiveThinkingLevel={effectiveThinkingLevel}
            groups={groups}
            activeEntry={activeEntry}
            onSwitchView={setView}
            onSelectThinking={setSelectedThinkingLevel}
            onSelectModel={handleSelectModel}
          />
        </PopoverContent>
      </Popover>
    </div>
  )
}
