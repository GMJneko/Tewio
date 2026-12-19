import { useComposerPrefsStore } from '@renderer/stores/composer-prefs-store'
import { useSettingsStore } from '@renderer/stores/settings-store'
import { useProvidersStore } from '@renderer/stores/providers-store'
import { InlineNotice } from '@renderer/ui/InlineNotice'
import { useMemo, useState } from 'react'
import { Plus, RefreshCw } from 'lucide-react'
import type { ProviderInfo } from '@renderer/sdk/runtime-types'
import { toast } from '@renderer/ui/toast'
import { CustomProviderCard } from './CustomProviderCard'
import { BuiltinProviderCard } from './BuiltinProviderCard'
import { AddProviderPanel } from './AddProviderPanel'
import type { AddPanelSelection } from './ProviderCombobox'
import { useModelEditor } from './use-model-editor'

/**
 * 设置页「模型与供应商」分区：
 * - 统一消费内置供应商目录与自定义兼容服务；
 * - 支持为内置或自定义供应商新增/编辑模型参数与自动拉取 /models。
 */
export function ModelsSection(): React.JSX.Element {
  const providers = useProvidersStore((s) => s.providers)
  const providersError = useProvidersStore((s) => s.providersError)
  const settingsError = useSettingsStore((s) => s.settingsError)
  const reloadProviders = useProvidersStore((s) => s.reloadProviders)
  const selectedModel = useComposerPrefsStore((s) => s.selectedModel)
  const setSelectedModel = useComposerPrefsStore((s) => s.setSelectedModel)
  const connectedBuiltinProviders = useMemo(
    () => providers.filter((p) => p.source === 'builtin' && p.connected),
    [providers]
  )
  const customProviders = useMemo(() => providers.filter((p) => p.source === 'custom'), [providers])

  const editor = useModelEditor()
  const {
    saving,
    setSaving,
    editingCustomModel,
    editingCustomProvider,
    closeDiscovery,
    closeEditor
  } = editor
  const [panel, setPanel] = useState<AddPanelSelection | null>(null)
  const addPanelOpen = !!panel
  const openAddProvider = (): void => {
    closeEditor()
    setPanel({ kind: 'none' })
  }
  const openBuiltinKeyEditor = (provider: ProviderInfo): void => {
    closeEditor()
    setPanel({ kind: 'builtin', provider })
  }
  const handleReload = async (): Promise<void> => {
    setSaving(true)
    try {
      await reloadProviders()
      const available = useProvidersStore.getState().providers
      if (
        selectedModel &&
        !available.some(
          (provider) =>
            provider.connected &&
            provider.id === selectedModel.provider_id &&
            provider.models.some((model) => model.id === selectedModel.model_id)
        )
      )
        setSelectedModel(null)
      closeDiscovery()
      toast.success('已重新加载模型配置和凭据')
    } catch (error) {
      toast.error(error)
    } finally {
      setSaving(false)
    }
  }
  return (
    <div className="space-y-5">
      <InlineNotice message={providersError} />
      <InlineNotice message={settingsError} />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-heading font-semibold text-fg">模型与供应商</h2>
          <p className="mt-1 text-caption text-fg-secondary">
            直连 Pi 内置供应商，也支持接入自定义 OpenAI / Anthropic / Google
            兼容服务并配置多模型参数。
          </p>
        </div>
        <button
          type="button"
          title="重新加载 models.json 和 auth.json"
          disabled={saving || addPanelOpen || !!editingCustomModel || !!editingCustomProvider}
          onClick={() => void handleReload()}
          className="ml-auto inline-flex h-8 shrink-0 items-center gap-1.5 rounded-control px-2 text-ui text-fg-secondary hover:bg-hover disabled:opacity-50"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          重新加载
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={openAddProvider}
          className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-control bg-accent px-3.5 text-ui font-medium text-accent-fg transition-opacity hover:opacity-90"
        >
          <Plus className="h-3.5 w-3.5" strokeWidth={2} />
          <span>添加供应商</span>
        </button>
      </div>

      {panel && (
        <AddProviderPanel
          key={panel.kind === 'builtin' ? panel.provider.id : panel.kind}
          initial={panel}
          saving={saving}
          setSaving={setSaving}
          closeAddPanel={() => setPanel(null)}
        />
      )}
      {connectedBuiltinProviders.length > 0 && (
        <div className="space-y-4">
          {connectedBuiltinProviders.map((provider) => (
            <BuiltinProviderCard
              key={provider.id}
              provider={provider}
              editor={editor}
              openBuiltinKeyEditor={openBuiltinKeyEditor}
            />
          ))}
        </div>
      )}
      {customProviders.length > 0 && (
        <div className="space-y-4">
          {customProviders.map((provider) => (
            <CustomProviderCard key={provider.id} provider={provider} editor={editor} />
          ))}
        </div>
      )}
      {/* Empty state */}
      {connectedBuiltinProviders.length === 0 && customProviders.length === 0 && !addPanelOpen && (
        <div className="rounded-card border border-dashed border-card bg-sidebar/60 px-6 py-12 text-center">
          <div className="text-ui font-medium text-fg">暂未连接任何模型供应商</div>
          <p className="mt-1 text-caption text-fg-muted">
            点击上方「添加供应商」连接内置提供商或自定义兼容服务。
          </p>
        </div>
      )}
    </div>
  )
}
