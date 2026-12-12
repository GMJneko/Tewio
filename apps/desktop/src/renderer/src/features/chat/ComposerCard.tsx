import { useEffect, useRef } from 'react'
import { DropdownMenu } from 'radix-ui'
import { ArrowUp, ChevronDown, Settings2, Square } from 'lucide-react'
import type { ProjectedUsage } from '@renderer/sdk/event-projection'
import type { ModelRef, ThinkingLevel } from '@renderer/sdk/runtime-types'
import { formatVariantLabel } from '@renderer/sdk/model-format'
import { useRuntimeStore } from '@renderer/stores/runtime-store'
import { useSessionStore } from '@renderer/stores/session-store'
import { useWorkbenchStore } from '@renderer/stores/workbench-store'
import { cn } from '@renderer/ui/cn'
import {
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger
} from '@renderer/ui/Menu'

const DEFAULT_THINKING_OPTIONS: Array<{ value: ThinkingLevel | null; label: string }> = [
  { value: null, label: '默认推理' },
  { value: 'off', label: '关闭推理' },
  { value: 'minimal', label: '极低' },
  { value: 'low', label: '低' },
  { value: 'medium', label: '中' },
  { value: 'high', label: '高' },
  { value: 'xhigh', label: '极高' },
  { value: 'max', label: 'Max' }
]

interface ComposerCardProps {
  isRunning?: boolean
  latestUsage?: ProjectedUsage | null
  placeholder?: string
  className?: string
}

export function ComposerCard({
  isRunning = false,
  latestUsage = null,
  placeholder,
  className
}: ComposerCardProps): React.JSX.Element {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const text = useSessionStore((state) => state.drafts[state.activeSessionId ?? ''] ?? '')
  const setText = useSessionStore((state) => state.setDraft)
  const queue = useSessionStore((state) => state.queue)

  const settings = useRuntimeStore((s) => s.settings)
  const providers = useRuntimeStore((s) => s.providers)
  const connection = useRuntimeStore((s) => s.connection)

  const selectedModel = useWorkbenchStore((s) => s.selectedModel)
  const setSelectedModel = useWorkbenchStore((s) => s.setSelectedModel)
  const selectedThinkingLevel = useWorkbenchStore((s) => s.selectedThinkingLevel)
  const setSelectedThinkingLevel = useWorkbenchStore((s) => s.setSelectedThinkingLevel)
  const openSettings = useWorkbenchStore((s) => s.openSettings)

  const submitting = useSessionStore((s) =>
    Boolean(s.activeSessionId && s.submittingSessionIds[s.activeSessionId])
  )
  const submitPrompt = useSessionStore((s) => s.submitPrompt)
  const sendFollowUp = useSessionStore((s) => s.sendFollowUp)
  const sendSteer = useSessionStore((s) => s.sendSteer)
  const abortActiveTurn = useSessionStore((s) => s.abortActiveTurn)

  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`
  }, [text])

  const connectedBuiltinProviders = providers.filter(
    (p) => p.source === 'builtin' && p.connected && p.models.length > 0
  )
  const customProviders = providers.filter(
    (p) => p.source === 'custom' && p.connected && p.models.length > 0
  )

  const findModelDisplayName = (ref: ModelRef | null | undefined): string | null => {
    if (!ref) return null
    const provider = providers.find((p) => p.id === ref.provider_id)
    const model = provider?.models.find((m) => m.id === ref.model_id)
    return model?.name || ref.model_id
  }

  const activeModelRef = selectedModel ?? settings?.default_model ?? null
  const activeModelInfo = activeModelRef
    ? (providers
        .find((p) => p.id === activeModelRef.provider_id)
        ?.models.find((m) => m.id === activeModelRef.model_id) ?? null)
    : null

  const supportedThinkingOptions: Array<{ value: ThinkingLevel | null; label: string }> =
    activeModelInfo
      ? [
          { value: null, label: '默认推理' },
          ...activeModelInfo.variants.map((v) => ({
            value: v,
            label: v === 'off' ? '关闭推理' : formatVariantLabel(v)
          }))
        ]
      : DEFAULT_THINKING_OPTIONS

  const defaultModelLabel = findModelDisplayName(settings?.default_model)
  const effectiveModelLabel = selectedModel
    ? (findModelDisplayName(selectedModel) ?? selectedModel.model_id)
    : (defaultModelLabel ?? '默认模型')

  const isUsingDefault = selectedModel === null

  const selectedThinkingLabel =
    selectedThinkingLevel !== null
      ? selectedThinkingLevel === 'off'
        ? '关闭推理'
        : formatVariantLabel(selectedThinkingLevel)
      : null

  const selectModel = (ref: ModelRef | null, level?: ThinkingLevel | null): void => {
    setSelectedModel(ref)
    if (level !== undefined) {
      setSelectedThinkingLevel(level)
    }
  }

  const runtimeReady = connection?.status === 'ready' || connection?.status === 'attached'
  const canSubmit = runtimeReady && !submitting

  const effectivePlaceholder =
    placeholder ??
    (isRunning ? '执行中：Enter 排队，⌘/Ctrl+Enter 插话' : '描述任务，输入 / 调用技能')

  const handleSend = async (mode: 'normal' | 'steer' = 'normal'): Promise<void> => {
    const trimmed = text.trim()
    if (!trimmed || !canSubmit) return
    if (isRunning) {
      if (mode === 'steer') {
        await sendSteer(trimmed)
      } else {
        await sendFollowUp(trimmed)
      }
      return
    }
    await submitPrompt(trimmed)
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      void handleSend(isRunning ? 'steer' : 'normal')
      return
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      void handleSend('normal')
    }
  }

  const formatTokens = (n: number): string => {
    if (n >= 1000) return `${(n / 1000).toFixed(1)}k`
    return String(n)
  }

  return (
    <div
      className={cn(
        'rounded-[20px] bg-surface shadow-composer transition-shadow focus-within:shadow-composer-focus',
        className
      )}
    >
      {queue.length > 0 && (
        <ul
          className="max-h-28 space-y-1 overflow-y-auto border-b border-card px-4 py-2 text-ui"
          aria-label="待处理消息"
        >
          {queue.map((item) => (
            <li className="flex gap-3" key={item.id}>
              <span className="shrink-0 text-fg-muted">
                {item.delivery === 'steer' ? '插话' : '追加'}
              </span>
              <span className="truncate" title={item.text}>
                {item.text}
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="px-4 pb-1.5 pt-3.5">
        <textarea
          ref={textareaRef}
          rows={1}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={!runtimeReady || submitting}
          placeholder={runtimeReady ? effectivePlaceholder : '正在连接本地 Agent Runtime...'}
          className="max-h-[180px] min-h-[42px] w-full resize-none bg-transparent text-body text-black [-webkit-font-smoothing:auto] placeholder:text-fg-muted focus:outline-none disabled:opacity-60"
        />
      </div>

      {/* Bottom control bar inside floating composer */}
      <div className="flex items-center justify-end gap-2 px-3 pb-3 pt-1">
        <div className="flex items-center gap-1.5">
          {/* Compact token usage indicator */}
          {latestUsage && latestUsage.totalTokens > 0 && (
            <span
              title={`输入 ${latestUsage.input} · 输出 ${latestUsage.output} · 缓存 ${latestUsage.cacheRead + latestUsage.cacheWrite}`}
              className="hidden items-center gap-1 rounded-full bg-subtle px-2.5 py-0.5 text-caption text-fg-muted sm:inline-flex"
            >
              {formatTokens(latestUsage.totalTokens)} tok
            </span>
          )}

          {/* Model Profile selector with per-model thinking intensity submenu */}
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                className="group inline-flex h-8 max-w-[260px] cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-ui font-normal text-fg transition-colors hover:bg-hover data-[state=open]:bg-hover"
              >
                <span className="truncate">{effectiveModelLabel}</span>
                {selectedThinkingLabel && (
                  <span className="shrink-0 text-fg-secondary">· {selectedThinkingLabel}</span>
                )}
                <ChevronDown className="tewio-chevron h-3.5 w-3.5 shrink-0 text-fg group-data-[state=open]:rotate-180" />
              </button>
            </DropdownMenu.Trigger>
            <MenuContent align="end" className="min-w-[236px]">
              <MenuSub>
                <MenuSubTrigger
                  label={`使用默认配置${defaultModelLabel ? `（${defaultModelLabel}）` : ''}`}
                  selected={isUsingDefault}
                />
                <MenuSubContent>
                  <MenuLabel>推理强度</MenuLabel>
                  {supportedThinkingOptions.map((opt) => (
                    <MenuItem
                      key={String(opt.value)}
                      label={opt.label}
                      selected={isUsingDefault && selectedThinkingLevel === opt.value}
                      onSelect={() => selectModel(null, opt.value)}
                    />
                  ))}
                </MenuSubContent>
              </MenuSub>

              {connectedBuiltinProviders.length > 0 && (
                <>
                  <MenuSeparator />
                  <MenuLabel>内置供应商</MenuLabel>
                  {connectedBuiltinProviders.map((provider) => {
                    const isSelectedProvider = selectedModel?.provider_id === provider.id
                    const visibleModels = provider.models.slice(0, 24)
                    return (
                      <MenuSub key={provider.id}>
                        <MenuSubTrigger
                          label={provider.name}
                          description={`${provider.models.length} 个模型`}
                          selected={isSelectedProvider}
                        />
                        <MenuSubContent className="max-h-[320px] min-w-[240px] overflow-y-auto">
                          {visibleModels.map((model) => {
                            const selected =
                              selectedModel?.provider_id === provider.id &&
                              selectedModel?.model_id === model.id
                            return (
                              <MenuItem
                                key={model.id}
                                label={model.name}
                                description={model.id}
                                selected={selected}
                                onSelect={() =>
                                  selectModel({
                                    provider_id: provider.id,
                                    model_id: model.id
                                  })
                                }
                              />
                            )
                          })}
                          {provider.models.length > visibleModels.length && (
                            <>
                              <MenuSeparator />
                              <MenuItem
                                label={`在设置中查看全部 ${provider.models.length} 个模型...`}
                                muted
                                onSelect={() => openSettings('models')}
                              />
                            </>
                          )}
                        </MenuSubContent>
                      </MenuSub>
                    )
                  })}
                </>
              )}

              {customProviders.length > 0 && (
                <>
                  <MenuSeparator />
                  <MenuLabel>自定义兼容服务</MenuLabel>
                  {customProviders.map((provider) => {
                    const isSelectedProvider = selectedModel?.provider_id === provider.id
                    return (
                      <MenuSub key={provider.id}>
                        <MenuSubTrigger
                          label={provider.name}
                          description={`${provider.models.length} 个模型`}
                          selected={isSelectedProvider}
                        />
                        <MenuSubContent className="max-h-[320px] min-w-[240px] overflow-y-auto">
                          {provider.models.map((model) => {
                            const selected =
                              selectedModel?.provider_id === provider.id &&
                              selectedModel?.model_id === model.id
                            return (
                              <MenuItem
                                key={model.id}
                                label={model.name || model.id}
                                description={model.name !== model.id ? model.id : undefined}
                                selected={selected}
                                onSelect={() =>
                                  selectModel({
                                    provider_id: provider.id,
                                    model_id: model.id
                                  })
                                }
                              />
                            )
                          })}
                        </MenuSubContent>
                      </MenuSub>
                    )
                  })}
                </>
              )}

              <MenuSeparator />
              <MenuItem
                icon={<Settings2 className="h-4 w-4" strokeWidth={1.65} />}
                label="管理模型与供应商..."
                muted
                onSelect={() => openSettings('models')}
              />
            </MenuContent>
          </DropdownMenu.Root>

          {/* Running controls: Steer + Stop OR Idle Send button */}
          {isRunning ? (
            <div className="flex items-center gap-1">
              {text.trim() && (
                <button
                  type="button"
                  onClick={() => void handleSend('steer')}
                  title="立即插话纠偏 (⌘/Ctrl+Enter)"
                  className="inline-flex h-8 items-center rounded-full bg-subtle px-3 text-ui font-medium text-fg transition-colors hover:bg-active"
                >
                  插话
                </button>
              )}
              <button
                type="button"
                onClick={() => void abortActiveTurn()}
                title="中止当前执行"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-accent text-accent-fg transition-all hover:opacity-85 active:scale-95"
              >
                <Square className="h-3 w-3 fill-current" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => void handleSend('normal')}
              disabled={!canSubmit || !text.trim()}
              title="发送 (Enter)"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-accent text-accent-fg transition-all hover:opacity-85 active:scale-95 disabled:bg-disabled disabled:text-white disabled:active:scale-100"
            >
              <ArrowUp className="h-4 w-4" strokeWidth={2} />
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
