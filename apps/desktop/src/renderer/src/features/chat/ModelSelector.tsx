import { useComposerPrefsStore } from '@renderer/stores/composer-prefs-store'
import { useSettingsStore } from '@renderer/stores/settings-store'
import { useProvidersStore } from '@renderer/stores/providers-store'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronRight } from 'lucide-react'
import { formatVariantLabel } from '@renderer/sdk/model-format'
import { groupAvailableModelsByProvider, resolveActiveModel } from '@renderer/sdk/model-selection'
import type { ProviderModelInfo, ThinkingLevel, TokenUsage } from '@renderer/sdk/runtime-types'
import { ContextUsageIndicator } from './ContextUsageIndicator'
import { cn } from '@renderer/ui/cn'
import { MENU_CLASSES } from '@renderer/ui/menu-styles'
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger
} from '@renderer/ui/primitives/Popover'

const HOVER_CLOSE_DELAY_MS = 140

/**
 * 输入框底部模型与思考等级选择器：
 * - 触发器直接展示当前生效模型的显示名称与思考等级；
 * - 弹出面板按 Provider 分组平铺所有可用模型；
 * - 所有支持思考等级的模型均在行尾展示右箭头，悬停即可在右侧弹出思考等级选择浮层。
 */
export function ModelSelector({ usage }: { usage?: TokenUsage | null }): React.JSX.Element {
  const settings = useSettingsStore((s) => s.settings)
  const providers = useProvidersStore((s) => s.providers)

  const selectedModel = useComposerPrefsStore((s) => s.selectedModel)
  const setSelectedModel = useComposerPrefsStore((s) => s.setSelectedModel)
  const selectedThinkingLevel = useComposerPrefsStore((s) => s.selectedThinkingLevel)
  const setSelectedThinkingLevel = useComposerPrefsStore((s) => s.setSelectedThinkingLevel)

  const [open, setOpen] = useState(false)
  const [activeSubmenuKey, setActiveSubmenuKey] = useState<string | null>(null)

  const mainContentRef = useRef<HTMLDivElement | null>(null)
  const thinkingContentRef = useRef<HTMLDivElement | null>(null)
  const closeTimerRef = useRef<number | null>(null)

  const cancelCloseSubmenu = (): void => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
  }

  const scheduleCloseSubmenu = (): void => {
    cancelCloseSubmenu()
    closeTimerRef.current = window.setTimeout(() => {
      setActiveSubmenuKey(null)
      closeTimerRef.current = null
    }, HOVER_CLOSE_DELAY_MS)
  }

  useEffect(() => cancelCloseSubmenu, [])

  const closeAll = (): void => {
    cancelCloseSubmenu()
    setActiveSubmenuKey(null)
    setOpen(false)
  }

  const handleOpenChange = (next: boolean): void => {
    if (!next) {
      closeAll()
      return
    }
    setOpen(true)
  }

  const activeEntry = useMemo(
    () => resolveActiveModel(providers, selectedModel, settings?.default_model),
    [providers, selectedModel, settings?.default_model]
  )

  const groups = useMemo(() => groupAvailableModelsByProvider(providers), [providers])

  const effectiveThinkingLevel: ThinkingLevel | null =
    activeEntry &&
    selectedThinkingLevel !== null &&
    activeEntry.model.variants.includes(selectedThinkingLevel)
      ? selectedThinkingLevel
      : null

  const effectiveThinkingLabel =
    effectiveThinkingLevel !== null ? formatVariantLabel(effectiveThinkingLevel) : null

  const triggerModelLabel = activeEntry
    ? activeEntry.model.name || activeEntry.model.id
    : '选择模型'

  const handleSelectModel = (providerId: string, model: ProviderModelInfo): void => {
    setSelectedModel({ provider_id: providerId, model_id: model.id })
    if (selectedThinkingLevel !== null && !model.variants.includes(selectedThinkingLevel)) {
      setSelectedThinkingLevel(null)
    }
    closeAll()
  }

  const handleSelectModelWithThinking = (
    providerId: string,
    modelId: string,
    level: ThinkingLevel | null
  ): void => {
    setSelectedModel({ provider_id: providerId, model_id: modelId })
    setSelectedThinkingLevel(level)
    closeAll()
  }

  return (
    <div className="flex min-w-0 items-center gap-1">
      <ContextUsageIndicator usage={usage} limit={activeEntry?.model.context_limit} />
      <Popover open={open} onOpenChange={handleOpenChange}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="inline-flex h-8 min-w-0 max-w-[280px] cursor-default items-center gap-1.5 rounded-nested px-2 text-ui font-[460] text-menu-ink transition-colors hover:bg-hover data-[state=open]:bg-hover"
          >
            <span className="truncate">{triggerModelLabel}</span>
            {effectiveThinkingLabel && (
              <span className="shrink-0 font-normal text-fg-muted">{effectiveThinkingLabel}</span>
            )}
          </button>
        </PopoverTrigger>

        <PopoverContent
          ref={mainContentRef}
          align="end"
          sideOffset={8}
          className="w-[248px] space-y-0 overflow-hidden p-0"
          onInteractOutside={(event) => {
            // 右侧思考等级浮层挂载在独立 Portal 中，点击其内部不应提前关闭主弹窗。
            if (thinkingContentRef.current?.contains(event.target as Node)) {
              event.preventDefault()
            }
          }}
        >
          <div
            onScroll={() => {
              if (activeSubmenuKey !== null) {
                cancelCloseSubmenu()
                setActiveSubmenuKey(null)
              }
            }}
            className="max-h-[320px] overflow-y-auto concentric-p-1.5"
          >
            {groups.length === 0 ? (
              <div className="px-2.5 py-5 text-center text-ui text-fg-muted">暂无可用模型</div>
            ) : (
              groups.map((group, groupIndex) => (
                <div key={group.provider.id} className={cn(groupIndex > 0 && 'mt-1.5')}>
                  <div className={cn(MENU_CLASSES.label, groupIndex === 0 && 'pt-1')}>
                    {group.provider.name}
                  </div>

                  <div className="space-y-0.5">
                    {group.models.map((model) => {
                      const rowKey = `${group.provider.id}:${model.id}`
                      const isSelected =
                        activeEntry?.provider.id === group.provider.id &&
                        activeEntry?.model.id === model.id
                      const hasVariants = model.variants.length > 0
                      const displayName = model.name || model.id

                      if (hasVariants) {
                        const submenuOpen = activeSubmenuKey === rowKey
                        const thinkingOptions: Array<{
                          value: ThinkingLevel | null
                          label: string
                        }> = [
                          { value: null, label: '默认' },
                          ...model.variants.map((v) => ({
                            value: v,
                            label: formatVariantLabel(v)
                          }))
                        ]

                        return (
                          <Popover
                            key={model.id}
                            open={submenuOpen}
                            onOpenChange={(next) => {
                              if (next) {
                                cancelCloseSubmenu()
                                setActiveSubmenuKey(rowKey)
                              } else if (activeSubmenuKey === rowKey) {
                                setActiveSubmenuKey(null)
                              }
                            }}
                          >
                            <PopoverAnchor asChild>
                              <button
                                type="button"
                                onMouseEnter={() => {
                                  cancelCloseSubmenu()
                                  setActiveSubmenuKey(rowKey)
                                }}
                                onMouseLeave={scheduleCloseSubmenu}
                                onClick={() => handleSelectModel(group.provider.id, model)}
                                className={cn(
                                  MENU_CLASSES.itemBase,
                                  MENU_CLASSES.itemDefault,
                                  'w-full text-left hover:bg-menu-hover',
                                  (isSelected || submenuOpen) && 'bg-menu-hover'
                                )}
                              >
                                <span className="truncate font-normal">{displayName}</span>
                                <span className="flex shrink-0 items-center gap-1.5">
                                  {isSelected && (
                                    <Check className={MENU_CLASSES.check} strokeWidth={1.85} />
                                  )}
                                  <ChevronRight
                                    className="h-3.5 w-3.5 shrink-0 text-fg-secondary"
                                    strokeWidth={1.75}
                                  />
                                </span>
                              </button>
                            </PopoverAnchor>

                            <PopoverContent
                              ref={thinkingContentRef}
                              side="right"
                              align="start"
                              sideOffset={8}
                              alignOffset={-6}
                              collisionPadding={8}
                              className="w-[144px] space-y-0"
                              onOpenAutoFocus={(e) => e.preventDefault()}
                              onMouseEnter={cancelCloseSubmenu}
                              onMouseLeave={scheduleCloseSubmenu}
                              onInteractOutside={(event) => {
                                if (mainContentRef.current?.contains(event.target as Node)) {
                                  event.preventDefault()
                                }
                              }}
                            >
                              <div className={cn(MENU_CLASSES.label, 'pt-1')}>思考等级</div>
                              <div className="space-y-0.5">
                                {thinkingOptions.map((opt) => {
                                  const levelSelected =
                                    isSelected && effectiveThinkingLevel === opt.value
                                  return (
                                    <button
                                      key={String(opt.value)}
                                      type="button"
                                      onClick={() =>
                                        handleSelectModelWithThinking(
                                          group.provider.id,
                                          model.id,
                                          opt.value
                                        )
                                      }
                                      className={cn(
                                        MENU_CLASSES.itemBase,
                                        MENU_CLASSES.itemDefault,
                                        'w-full text-left hover:bg-menu-hover',
                                        levelSelected && 'bg-menu-hover'
                                      )}
                                    >
                                      <span className="truncate font-normal">{opt.label}</span>
                                      {levelSelected && (
                                        <Check className={MENU_CLASSES.check} strokeWidth={1.85} />
                                      )}
                                    </button>
                                  )
                                })}
                              </div>
                            </PopoverContent>
                          </Popover>
                        )
                      }

                      return (
                        <button
                          key={model.id}
                          type="button"
                          onMouseEnter={() => {
                            if (activeSubmenuKey !== null) {
                              cancelCloseSubmenu()
                              setActiveSubmenuKey(null)
                            }
                          }}
                          onClick={() => handleSelectModel(group.provider.id, model)}
                          className={cn(
                            MENU_CLASSES.itemBase,
                            MENU_CLASSES.itemDefault,
                            'w-full text-left hover:bg-menu-hover',
                            isSelected && 'bg-menu-hover'
                          )}
                        >
                          <span className="truncate font-normal">{displayName}</span>
                          {isSelected && (
                            <Check className={MENU_CLASSES.check} strokeWidth={1.85} />
                          )}
                        </button>
                      )
                    })}
                  </div>
                </div>
              ))
            )}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  )
}
