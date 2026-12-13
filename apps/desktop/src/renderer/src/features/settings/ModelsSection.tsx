import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  Eye,
  EyeOff,
  Image,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  X
} from 'lucide-react'
import type {
  CustomProviderModel,
  DiscoveredModel,
  ModelRef,
  ProviderInfo
} from '@renderer/sdk/runtime-types'
import { useRuntimeStore } from '@renderer/stores/runtime-store'
import { useWorkbenchStore } from '@renderer/stores/workbench-store'
import { cn } from '@renderer/ui/cn'
import { Popover, PopoverAnchor, PopoverContent } from '@renderer/ui/primitives/Popover'
import {
  CustomModelEditorCard,
  CustomProviderConnectionFields,
  ModelDiscoveryPanel
} from './CustomProviderEditors'
import {
  buildCustomProviderPayloadWithModels,
  buildCustomProviderUpsertPayload,
  buildSettingsUpdateWithDefaultModel,
  createEditCustomModelDraft,
  createEditCustomProviderDraft,
  createEmptyCustomModelDraft,
  createEmptyCustomProviderDraft,
  filterAndRankProviders,
  formatContextLimit,
  formatExtraInputModalitiesSummary,
  formatThinkingLevelsSummary,
  parseCustomModelDraft,
  providerModelToCustomModel,
  type CustomModelFormDraft,
  type CustomProviderFormDraft
} from '@renderer/sdk/model-format'

const CONNECTION_TYPE_LABEL: Record<NonNullable<ProviderInfo['connection_type']>, string> = {
  credential: '已配密钥',
  env: '环境变量',
  builtin: '内置可用',
  custom: '自定义端点'
}

/** 单个内置供应商卡片默认折叠展示的最大模型条数。 */
const COLLAPSED_MODEL_LIMIT = 8
/** 供应商下拉菜单单次渲染的最大候选数，避免 330+ 项全量挂载造成卡顿。 */
const DROPDOWN_MAX_ITEMS = 60

/** 「添加供应商」面板当前的选中态：未选 / 内置供应商 / 自定义兼容服务。 */
type AddPanelSelection =
  { kind: 'none' } | { kind: 'builtin'; provider: ProviderInfo } | { kind: 'custom' }

interface DiscoveryState {
  target: 'new-custom' | string
  loading: boolean
  error: string | null
  models: DiscoveredModel[]
}

/**
 * 设置页「模型与供应商」分区：
 * - 统一消费内置供应商目录与自定义兼容服务；
 * - 支持为内置或自定义供应商新增/编辑模型参数与自动拉取 /models。
 */
export function ModelsSection(): React.JSX.Element {
  const settings = useRuntimeStore((s) => s.settings)
  const providers = useRuntimeStore((s) => s.providers)
  const refreshProviders = useRuntimeStore((s) => s.refreshProviders)
  const reloadProviders = useRuntimeStore((s) => s.reloadProviders)
  const connectProvider = useRuntimeStore((s) => s.connectProvider)
  const disconnectProvider = useRuntimeStore((s) => s.disconnectProvider)
  const upsertCustomProvider = useRuntimeStore((s) => s.upsertCustomProvider)
  const deleteCustomProvider = useRuntimeStore((s) => s.deleteCustomProvider)
  const upsertProviderCustomModel = useRuntimeStore((s) => s.upsertProviderCustomModel)
  const deleteProviderCustomModel = useRuntimeStore((s) => s.deleteProviderCustomModel)
  const discoverModels = useRuntimeStore((s) => s.discoverModels)
  const saveSettings = useRuntimeStore((s) => s.saveSettings)

  const selectedModel = useWorkbenchStore((s) => s.selectedModel)
  const setSelectedModel = useWorkbenchStore((s) => s.setSelectedModel)

  // Unified Add Provider panel state (built-in combobox + custom compatible service)
  const [addPanelOpen, setAddPanelOpen] = useState(false)
  const [panelInstanceId, setPanelInstanceId] = useState(0)
  const [addSelection, setAddSelection] = useState<AddPanelSelection>({ kind: 'none' })
  const [providerApiKey, setProviderApiKey] = useState('')
  const [showProviderKey, setShowProviderKey] = useState(false)

  // New custom provider draft (inside Add panel) + staged inline model editor
  const [newCustomDraft, setNewCustomDraft] = useState<CustomProviderFormDraft | null>(null)
  const [stagedModelDraft, setStagedModelDraft] = useState<CustomModelFormDraft | null>(null)

  // Editing an existing custom provider's connection settings
  const [editingCustomProvider, setEditingCustomProvider] =
    useState<CustomProviderFormDraft | null>(null)

  // Adding/editing a single model under a built-in or custom provider
  const [editingCustomModel, setEditingCustomModel] = useState<{
    providerId: string
    providerSource: 'builtin' | 'custom'
    draft: CustomModelFormDraft
  } | null>(null)

  // Model auto-discovery state (works for both new custom provider and existing custom provider)
  const [discovery, setDiscovery] = useState<DiscoveryState | null>(null)

  // Confirmation & per-provider UI states
  const [confirmDisconnectId, setConfirmDisconnectId] = useState<string | null>(null)
  const [confirmDeleteCustomId, setConfirmDeleteCustomId] = useState<string | null>(null)
  const [modelQueries, setModelQueries] = useState<Record<string, string>>({})
  const [expandedProviders, setExpandedProviders] = useState<Record<string, boolean>>({})

  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)

  // 首次打开且尚未拉取供应商目录时自动触发加载
  useEffect(() => {
    if (providers.length === 0) {
      void refreshProviders()
    }
  }, [providers.length, refreshProviders])

  const connectedBuiltinProviders = useMemo(
    () => providers.filter((p) => p.source === 'builtin' && p.connected),
    [providers]
  )
  const customProviders = useMemo(() => providers.filter((p) => p.source === 'custom'), [providers])
  const allProviderIdSet = useMemo(() => new Set(providers.map((p) => p.id)), [providers])

  const activeDefaultModel: ModelRef | null = settings?.default_model ?? null

  const closeAddPanel = (): void => {
    setAddPanelOpen(false)
    setAddSelection({ kind: 'none' })
    setProviderApiKey('')
    setShowProviderKey(false)
    setNewCustomDraft(null)
    setStagedModelDraft(null)
    if (discovery?.target === 'new-custom') {
      setDiscovery(null)
    }
  }

  const openAddProvider = (): void => {
    setFeedback(null)
    setConfirmDisconnectId(null)
    setConfirmDeleteCustomId(null)
    setEditingCustomProvider(null)
    setEditingCustomModel(null)
    setDiscovery(null)
    setNewCustomDraft(null)
    setStagedModelDraft(null)
    setProviderApiKey('')
    setShowProviderKey(false)
    setAddSelection({ kind: 'none' })
    setPanelInstanceId((n) => n + 1)
    setAddPanelOpen(true)
  }

  const openBuiltinKeyEditor = (provider: ProviderInfo): void => {
    setFeedback(null)
    setConfirmDisconnectId(null)
    setEditingCustomProvider(null)
    setEditingCustomModel(null)
    setDiscovery(null)
    setNewCustomDraft(null)
    setStagedModelDraft(null)
    setProviderApiKey('')
    setShowProviderKey(false)
    setAddSelection({ kind: 'builtin', provider })
    setPanelInstanceId((n) => n + 1)
    setAddPanelOpen(true)
  }

  const handleSelectFromCombobox = (next: AddPanelSelection): void => {
    setFeedback(null)
    setAddSelection(next)
    setStagedModelDraft(null)
    setDiscovery(null)
    if (next.kind === 'custom') {
      setNewCustomDraft(createEmptyCustomProviderDraft())
    } else {
      setNewCustomDraft(null)
      setProviderApiKey('')
      setShowProviderKey(false)
    }
  }

  // --- 内置供应商连接与断开 ---
  const handleConnectBuiltin = async (): Promise<void> => {
    if (addSelection.kind !== 'builtin') return
    const key = providerApiKey.trim()
    if (!key) {
      setFeedback({ kind: 'err', text: '请输入 API Key' })
      return
    }
    setSaving(true)
    setFeedback(null)
    try {
      const updated = await connectProvider(addSelection.provider.id, key)
      closeAddPanel()
      setFeedback({
        kind: 'ok',
        text: `已连接 ${updated.name}（共 ${updated.models.length} 个可用模型）`
      })
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : String(err)
      })
    } finally {
      setSaving(false)
    }
  }

  const handleDisconnectBuiltin = async (provider: ProviderInfo): Promise<void> => {
    if (saving) return
    setSaving(true)
    setFeedback(null)
    try {
      await disconnectProvider(provider.id)
      if (selectedModel?.provider_id === provider.id) {
        setSelectedModel(null)
      }
      setConfirmDisconnectId(null)
      setFeedback({ kind: 'ok', text: `已断开供应商 ${provider.name}` })
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : String(err)
      })
    } finally {
      setSaving(false)
    }
  }

  // --- 统一切换默认模型（同时适用于内置供应商与本地自定义服务） ---
  const handleSelectDefaultModel = async (
    providerId: string,
    modelId: string,
    displayName: string
  ): Promise<void> => {
    if (
      saving ||
      (activeDefaultModel?.provider_id === providerId && activeDefaultModel?.model_id === modelId)
    ) {
      return
    }
    setSaving(true)
    setFeedback(null)
    try {
      const payload = buildSettingsUpdateWithDefaultModel(settings, {
        provider_id: providerId,
        model_id: modelId
      })
      await saveSettings(payload)
      setSelectedModel(null)
      setFeedback({ kind: 'ok', text: `已将「${displayName}」设为当前使用模型` })
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : String(err)
      })
    } finally {
      setSaving(false)
    }
  }

  // --- 自动获取模型（支持新增未保存前直传参数，或对已存自定义服务复用本机密钥） ---
  const handleDiscoverForNewCustom = async (): Promise<void> => {
    if (!newCustomDraft) return
    const baseUrl = newCustomDraft.baseUrl.trim()
    if (!baseUrl || (!baseUrl.startsWith('http://') && !baseUrl.startsWith('https://'))) {
      setFeedback({ kind: 'err', text: '请先填写正确的 Base URL（以 http:// 或 https:// 开头）' })
      return
    }
    setFeedback(null)
    setStagedModelDraft(null)
    setDiscovery({ target: 'new-custom', loading: true, error: null, models: [] })
    try {
      const models = await discoverModels({
        base_url: baseUrl,
        api_protocol: newCustomDraft.apiProtocol,
        api_key: newCustomDraft.apiKeyInput.trim() || null
      })
      setDiscovery({ target: 'new-custom', loading: false, error: null, models })
    } catch (err) {
      setDiscovery({
        target: 'new-custom',
        loading: false,
        error: err instanceof Error ? err.message : String(err),
        models: []
      })
    }
  }

  const handleDiscoverForSavedCustom = async (providerId: string): Promise<void> => {
    setFeedback(null)
    setEditingCustomModel(null)
    setEditingCustomProvider(null)
    setDiscovery({ target: providerId, loading: true, error: null, models: [] })
    try {
      const models = await discoverModels({ custom_provider_id: providerId })
      setDiscovery({ target: providerId, loading: false, error: null, models })
    } catch (err) {
      setDiscovery({
        target: providerId,
        loading: false,
        error: err instanceof Error ? err.message : String(err),
        models: []
      })
    }
  }

  // --- New custom provider staged model operations ---
  const handleSaveStagedModel = (): void => {
    if (!newCustomDraft || !stagedModelDraft) return
    try {
      const parsed = parseCustomModelDraft(stagedModelDraft)
      const duplicate = newCustomDraft.models.some(
        (m) => m.id === parsed.id && m.id !== stagedModelDraft.originalId
      )
      if (duplicate) {
        setFeedback({ kind: 'err', text: `模型 ID「${parsed.id}」已在列表中` })
        return
      }
      const nextModels =
        stagedModelDraft.originalId !== null
          ? newCustomDraft.models.map((m) => (m.id === stagedModelDraft.originalId ? parsed : m))
          : [...newCustomDraft.models, parsed]
      setNewCustomDraft({ ...newCustomDraft, models: nextModels })
      setStagedModelDraft(null)
      setFeedback(null)
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : String(err) })
    }
  }

  const handleAppendStagedModels = (incoming: CustomProviderModel[]): void => {
    if (!newCustomDraft) return
    const seen = new Set(newCustomDraft.models.map((m) => m.id))
    const merged = [...newCustomDraft.models]
    for (const m of incoming) {
      if (!seen.has(m.id)) {
        seen.add(m.id)
        merged.push(m)
      }
    }
    setNewCustomDraft({ ...newCustomDraft, models: merged })
    setDiscovery(null)
    setFeedback({ kind: 'ok', text: `已添加 ${incoming.length} 个模型到列表` })
  }

  const handleSaveNewCustomProvider = async (): Promise<void> => {
    if (!newCustomDraft) return
    setSaving(true)
    setFeedback(null)
    try {
      const { providerId, payload } = buildCustomProviderUpsertPayload(
        newCustomDraft,
        allProviderIdSet
      )
      await upsertCustomProvider(providerId, payload)
      closeAddPanel()
      setFeedback({ kind: 'ok', text: `已保存自定义供应商「${newCustomDraft.name.trim()}」` })
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setSaving(false)
    }
  }

  const handleReload = async (): Promise<void> => {
    setSaving(true)
    try {
      await reloadProviders()
      const available = useRuntimeStore.getState().providers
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
      setDiscovery(null)
      setFeedback({ kind: 'ok', text: '已重新加载模型配置和凭据' })
    } catch (error) {
      setFeedback({ kind: 'err', text: error instanceof Error ? error.message : String(error) })
    } finally {
      setSaving(false)
    }
  }
  const handleSaveEditedCustomProvider = async (): Promise<void> => {
    if (!editingCustomProvider) return
    setSaving(true)
    setFeedback(null)
    try {
      const { providerId, isRenaming, payload } = buildCustomProviderUpsertPayload(
        editingCustomProvider,
        allProviderIdSet
      )
      const oldId = editingCustomProvider.originalId
      await upsertCustomProvider(providerId, payload)

      if (isRenaming && oldId) {
        if (activeDefaultModel?.provider_id === oldId) {
          const stillHasModel = payload.models?.some((m) => m.id === activeDefaultModel.model_id)
          await saveSettings(
            buildSettingsUpdateWithDefaultModel(
              settings,
              stillHasModel
                ? { provider_id: providerId, model_id: activeDefaultModel.model_id }
                : null
            )
          )
        }
        await deleteCustomProvider(oldId)
      }

      if (oldId && selectedModel?.provider_id === oldId) {
        setSelectedModel({ provider_id: providerId, model_id: selectedModel.model_id })
      }
      setEditingCustomProvider(null)
      setFeedback({ kind: 'ok', text: '供应商配置已更新' })
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setSaving(false)
    }
  }

  const handleDeleteCustomProvider = async (providerId: string): Promise<void> => {
    if (saving) return
    setSaving(true)
    setFeedback(null)
    try {
      await deleteCustomProvider(providerId)
      if (selectedModel?.provider_id === providerId) {
        setSelectedModel(null)
      }
      if (editingCustomProvider?.originalId === providerId) {
        setEditingCustomProvider(null)
      }
      if (editingCustomModel?.providerId === providerId) {
        setEditingCustomModel(null)
      }
      if (discovery?.target === providerId) {
        setDiscovery(null)
      }
      setConfirmDeleteCustomId(null)
      setFeedback({ kind: 'ok', text: '已删除自定义供应商' })
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setSaving(false)
    }
  }

  // --- 单模型 CRUD（同时支持自定义兼容服务和内置供应商追加/覆盖自定义模型） ---
  const handleSaveCustomModel = async (): Promise<void> => {
    if (!editingCustomModel) return
    const targetProvider = providers.find((p) => p.id === editingCustomModel.providerId)
    if (!targetProvider) return

    setSaving(true)
    setFeedback(null)
    try {
      const parsed = parseCustomModelDraft(editingCustomModel.draft)
      const originalId = editingCustomModel.draft.originalId

      if (editingCustomModel.providerSource === 'builtin') {
        const duplicate = targetProvider.models.some(
          (m) => m.id === parsed.id && m.id !== originalId
        )
        if (duplicate) {
          throw new Error(`模型 ID「${parsed.id}」已存在`)
        }
        await upsertProviderCustomModel(targetProvider.id, parsed)
        if (originalId && originalId !== parsed.id) {
          await deleteProviderCustomModel(targetProvider.id, originalId)
        }
      } else {
        const existingModels = targetProvider.models.map(providerModelToCustomModel)
        const duplicate = existingModels.some((m) => m.id === parsed.id && m.id !== originalId)
        if (duplicate) {
          throw new Error(`模型 ID「${parsed.id}」已存在`)
        }
        const nextModels =
          originalId !== null
            ? existingModels.map((m) => (m.id === originalId ? parsed : m))
            : [...existingModels, parsed]
        const payload = buildCustomProviderPayloadWithModels(targetProvider, nextModels)
        await upsertCustomProvider(targetProvider.id, payload)
      }

      if (
        originalId &&
        originalId !== parsed.id &&
        activeDefaultModel?.provider_id === targetProvider.id &&
        activeDefaultModel?.model_id === originalId
      ) {
        await saveSettings(
          buildSettingsUpdateWithDefaultModel(settings, {
            provider_id: targetProvider.id,
            model_id: parsed.id
          })
        )
      }
      if (
        originalId &&
        selectedModel?.provider_id === targetProvider.id &&
        selectedModel?.model_id === originalId
      ) {
        setSelectedModel({ provider_id: targetProvider.id, model_id: parsed.id })
      }
      setEditingCustomModel(null)
      setFeedback({ kind: 'ok', text: '模型配置已保存' })
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setSaving(false)
    }
  }

  const handleAppendSavedCustomModels = async (
    providerId: string,
    incoming: CustomProviderModel[]
  ): Promise<void> => {
    const targetProvider = providers.find((p) => p.id === providerId)
    if (!targetProvider) return

    setSaving(true)
    setFeedback(null)
    try {
      const existingModels = targetProvider.models.map(providerModelToCustomModel)
      const seen = new Set(existingModels.map((m) => m.id))
      const merged = [...existingModels]
      for (const m of incoming) {
        if (!seen.has(m.id)) {
          seen.add(m.id)
          merged.push(m)
        }
      }
      const payload = buildCustomProviderPayloadWithModels(targetProvider, merged)
      await upsertCustomProvider(providerId, payload)
      setDiscovery(null)
      setFeedback({ kind: 'ok', text: `已批量添加 ${incoming.length} 个模型` })
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setSaving(false)
    }
  }

  const handleDeleteCustomModel = async (
    provider: ProviderInfo,
    modelId: string
  ): Promise<void> => {
    if (saving) return
    setSaving(true)
    setFeedback(null)
    try {
      if (provider.source === 'builtin') {
        await deleteProviderCustomModel(provider.id, modelId)
      } else {
        const nextModels = provider.models
          .filter((m) => m.id !== modelId)
          .map(providerModelToCustomModel)
        const payload = buildCustomProviderPayloadWithModels(provider, nextModels)
        await upsertCustomProvider(provider.id, payload)
      }
      if (selectedModel?.provider_id === provider.id && selectedModel?.model_id === modelId) {
        setSelectedModel(null)
      }
      if (
        editingCustomModel?.providerId === provider.id &&
        editingCustomModel.draft.originalId === modelId
      ) {
        setEditingCustomModel(null)
      }
      setFeedback({ kind: 'ok', text: `已移除模型「${modelId}」` })
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-5">
      {/* Header Row */}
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
          onClick={openAddProvider}
          className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-control bg-accent px-3.5 text-ui font-medium text-accent-fg transition-opacity hover:opacity-90"
        >
          <Plus className="h-3.5 w-3.5" strokeWidth={2} />
          <span>添加供应商</span>
        </button>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={cn(
            'tewio-fade-in-soft flex items-center justify-between gap-3 rounded-panel border px-3.5 py-2 text-ui',
            feedback.kind === 'ok'
              ? 'border-success/25 bg-success/6 text-success'
              : 'border-danger/25 bg-danger/6 text-danger'
          )}
        >
          <span className="select-text">{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="cursor-pointer text-caption opacity-70 hover:opacity-100"
          >
            关闭
          </button>
        </div>
      )}

      {/* Unified Add Provider Card */}
      {addPanelOpen && (
        <section className="tewio-fade-in-soft space-y-4 rounded-card border border-card bg-surface p-4 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <div className="text-ui font-semibold text-fg">
              {addSelection.kind === 'builtin' && addSelection.provider.connected
                ? `更新密钥 · ${addSelection.provider.name}`
                : '添加供应商'}
            </div>
            <button
              type="button"
              onClick={closeAddPanel}
              aria-label="关闭添加供应商面板"
              className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-control text-fg-muted hover:bg-hover hover:text-fg"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <ProviderCombobox
            key={panelInstanceId}
            providers={providers}
            selection={addSelection}
            onSelect={handleSelectFromCombobox}
          />

          {/* Built-in Provider Connect Form */}
          {addSelection.kind === 'builtin' && (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                void handleConnectBuiltin()
              }}
              className="space-y-4"
            >
              <div className="space-y-1.5">
                <div className="text-caption font-medium text-fg-secondary">
                  API Key<span className="ml-0.5 text-danger">*</span>
                </div>
                <div className="relative">
                  <input
                    key={addSelection.provider.id}
                    type={showProviderKey ? 'text' : 'password'}
                    autoFocus
                    placeholder={`输入 ${addSelection.provider.name} API Key`}
                    value={providerApiKey}
                    onChange={(e) => setProviderApiKey(e.target.value)}
                    className="w-full rounded-control border border-card bg-canvas py-2 pl-3 pr-9 font-mono text-code text-fg placeholder:font-sans placeholder:text-fg-muted focus:border-accent/40 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowProviderKey((prev) => !prev)}
                    title={showProviderKey ? '隐藏密钥' : '显示密钥'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded-chip p-1 text-fg-muted hover:text-fg"
                  >
                    {showProviderKey ? (
                      <EyeOff className="h-3.5 w-3.5" />
                    ) : (
                      <Eye className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-hairline pt-3">
                <button
                  type="button"
                  disabled={saving}
                  onClick={closeAddPanel}
                  className="h-8 cursor-pointer rounded-control border border-card bg-surface px-3.5 text-ui font-medium text-fg-secondary hover:bg-hover hover:text-fg"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={saving || !providerApiKey.trim()}
                  className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-control bg-accent px-4 text-ui font-medium text-accent-fg hover:opacity-90 disabled:opacity-50"
                >
                  <Check className="h-3.5 w-3.5" strokeWidth={2} />
                  <span>
                    {saving
                      ? '连接中...'
                      : addSelection.provider.connected
                        ? '更新密钥'
                        : '连接供应商'}
                  </span>
                </button>
              </div>
            </form>
          )}

          {/* New Custom Compatible Service Form (Provider + Multiple Models + Auto-Discovery) */}
          {addSelection.kind === 'custom' && newCustomDraft && (
            <div className="space-y-4">
              <CustomProviderConnectionFields draft={newCustomDraft} onChange={setNewCustomDraft} />

              {/* Staged models section */}
              <div className="space-y-2.5 border-t border-hairline pt-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-ui font-medium text-fg">
                    模型列表（{newCustomDraft.models.length}）
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={discovery?.target === 'new-custom' && discovery.loading}
                      onClick={() => void handleDiscoverForNewCustom()}
                      className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-control border border-card bg-surface px-2.5 text-caption font-medium text-fg transition-colors hover:bg-hover disabled:opacity-50"
                    >
                      <Download className="h-3.5 w-3.5 text-fg-secondary" />
                      <span>自动获取模型</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDiscovery(null)
                        setStagedModelDraft(createEmptyCustomModelDraft())
                      }}
                      className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-control border border-card bg-surface px-2.5 text-caption font-medium text-fg transition-colors hover:bg-hover"
                    >
                      <Plus className="h-3.5 w-3.5 text-fg-secondary" />
                      <span>手动添加</span>
                    </button>
                  </div>
                </div>

                {discovery?.target === 'new-custom' && (
                  <ModelDiscoveryPanel
                    loading={discovery.loading}
                    error={discovery.error}
                    discovered={discovery.models}
                    existingModelIds={new Set(newCustomDraft.models.map((m) => m.id))}
                    onClose={() => setDiscovery(null)}
                    onAddSelected={handleAppendStagedModels}
                  />
                )}

                {stagedModelDraft && (
                  <CustomModelEditorCard
                    draft={stagedModelDraft}
                    title={stagedModelDraft.originalId ? '编辑模型选项' : '添加模型'}
                    onChange={setStagedModelDraft}
                    onCancel={() => setStagedModelDraft(null)}
                    onSave={handleSaveStagedModel}
                  />
                )}

                {newCustomDraft.models.length === 0 &&
                !stagedModelDraft &&
                discovery?.target !== 'new-custom' ? (
                  <div className="rounded-panel border border-dashed border-card bg-sidebar/60 py-5 text-center text-caption text-fg-muted">
                    可点击上方「自动获取模型」拉取服务端模型列表，或点击「手动添加」（也可保存后再添加）
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {newCustomDraft.models.map((m) => (
                      <div
                        key={m.id}
                        className="flex items-center justify-between gap-3 rounded-panel border border-hairline bg-canvas px-3 py-2"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate text-ui font-medium text-fg">
                              {m.name || m.id}
                            </span>
                            <CustomModelMetaBadges model={m} />
                          </div>
                          <CustomModelMetaLine model={m} />
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setStagedModelDraft(createEditCustomModelDraft(m))}
                            title="编辑模型选项"
                            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-control text-fg-secondary hover:bg-hover hover:text-fg"
                          >
                            <Pencil className="h-3.5 w-3.5" strokeWidth={1.75} />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setNewCustomDraft({
                                ...newCustomDraft,
                                models: newCustomDraft.models.filter((item) => item.id !== m.id)
                              })
                            }
                            title="移除模型"
                            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-control text-fg-muted hover:bg-danger/10 hover:text-danger"
                          >
                            <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-hairline pt-3">
                <button
                  type="button"
                  disabled={saving}
                  onClick={closeAddPanel}
                  className="h-8 cursor-pointer rounded-control border border-card bg-surface px-3.5 text-ui font-medium text-fg-secondary hover:bg-hover hover:text-fg"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveNewCustomProvider()}
                  className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-control bg-accent px-4 text-ui font-medium text-accent-fg hover:opacity-90 disabled:opacity-50"
                >
                  <Check className="h-3.5 w-3.5" strokeWidth={2} />
                  <span>{saving ? '保存中...' : '保存供应商'}</span>
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Connected Built-in Provider Cards */}
      {connectedBuiltinProviders.length > 0 && (
        <div className="space-y-4">
          {connectedBuiltinProviders.map((provider) => {
            const query = (modelQueries[provider.id] ?? '').trim().toLowerCase()
            const filteredModels = query
              ? provider.models.filter(
                  (m) => m.name.toLowerCase().includes(query) || m.id.toLowerCase().includes(query)
                )
              : provider.models

            const orderedModels = !query
              ? [...filteredModels].sort((a, b) => {
                  const aActive =
                    activeDefaultModel?.provider_id === provider.id &&
                    activeDefaultModel?.model_id === a.id
                  const bActive =
                    activeDefaultModel?.provider_id === provider.id &&
                    activeDefaultModel?.model_id === b.id
                  if (aActive !== bActive) return aActive ? -1 : 1
                  return 0
                })
              : filteredModels

            const isExpanded = Boolean(expandedProviders[provider.id]) || Boolean(query)
            const visibleModels = isExpanded
              ? orderedModels
              : orderedModels.slice(0, COLLAPSED_MODEL_LIMIT)
            const hasMore = !query && orderedModels.length > COLLAPSED_MODEL_LIMIT
            const confirmingDisconnect = confirmDisconnectId === provider.id
            const isAddingBuiltinModelHere =
              editingCustomModel?.providerId === provider.id &&
              editingCustomModel.providerSource === 'builtin' &&
              editingCustomModel.draft.originalId === null

            return (
              <section key={provider.id} className="rounded-card border border-card bg-surface p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <h3 className="truncate text-ui font-semibold text-fg">{provider.name}</h3>
                    <span className="shrink-0 rounded-chip bg-subtle px-2 py-0.5 font-mono text-caption text-fg-secondary">
                      {provider.id}
                    </span>
                    {provider.connection_type && (
                      <span className="shrink-0 rounded-full bg-subtle/70 px-2 py-0.5 text-caption text-fg-muted">
                        {CONNECTION_TYPE_LABEL[provider.connection_type]}
                      </span>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {confirmingDisconnect ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleDisconnectBuiltin(provider)}
                          className="cursor-pointer rounded-control bg-danger px-2.5 py-1 text-caption font-medium text-white hover:opacity-90 disabled:opacity-50"
                        >
                          确认断开
                        </button>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => setConfirmDisconnectId(null)}
                          className="cursor-pointer rounded-control border border-card bg-surface px-2 py-1 text-caption text-fg-secondary hover:bg-hover"
                        >
                          取消
                        </button>
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => {
                            setFeedback(null)
                            setDiscovery(null)
                            setEditingCustomProvider(null)
                            setEditingCustomModel({
                              providerId: provider.id,
                              providerSource: 'builtin',
                              draft: createEmptyCustomModelDraft()
                            })
                          }}
                          title="向该内置供应商追加或覆盖自定义模型（写入 models.json）"
                          className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-control px-2 text-caption font-medium text-fg-secondary transition-colors hover:bg-hover hover:text-fg"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>添加模型</span>
                        </button>
                        {provider.supports_key && (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => openBuiltinKeyEditor(provider)}
                            title={
                              provider.connection_type === 'credential'
                                ? '更换 API Key'
                                : '配置 API Key'
                            }
                            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-control text-fg-secondary transition-colors hover:bg-hover hover:text-fg"
                          >
                            <Pencil className="h-3.5 w-3.5" strokeWidth={1.75} />
                          </button>
                        )}
                        {provider.connection_type === 'credential' && (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => setConfirmDisconnectId(provider.id)}
                            title="断开并移除密钥"
                            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-control text-fg-muted transition-colors hover:bg-danger/10 hover:text-danger"
                          >
                            <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>

                {isAddingBuiltinModelHere && editingCustomModel && (
                  <div className="mt-3">
                    <CustomModelEditorCard
                      draft={editingCustomModel.draft}
                      saving={saving}
                      title={`为 ${provider.name} 添加自定义模型`}
                      onChange={(next) =>
                        setEditingCustomModel({
                          providerId: provider.id,
                          providerSource: 'builtin',
                          draft: next
                        })
                      }
                      onCancel={() => setEditingCustomModel(null)}
                      onSave={() => void handleSaveCustomModel()}
                    />
                  </div>
                )}

                {provider.models.length > COLLAPSED_MODEL_LIMIT && (
                  <div className="mt-3 flex items-center gap-2 rounded-control border border-hairline bg-sidebar px-2.5 py-1">
                    <Search className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
                    <input
                      type="text"
                      value={modelQueries[provider.id] ?? ''}
                      onChange={(e) =>
                        setModelQueries((prev) => ({ ...prev, [provider.id]: e.target.value }))
                      }
                      placeholder={`筛选 ${provider.models.length} 个模型...`}
                      className="w-full bg-transparent text-caption text-fg placeholder:text-fg-muted focus:outline-none"
                    />
                    {query && (
                      <button
                        type="button"
                        onClick={() => setModelQueries((prev) => ({ ...prev, [provider.id]: '' }))}
                        className="text-fg-muted hover:text-fg"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                )}

                {visibleModels.length === 0 ? (
                  <div className="mt-3 rounded-panel border border-dashed border-hairline py-4 text-center text-caption text-fg-muted">
                    {query ? '无匹配模型' : '当前供应商下暂无可用聊天模型'}
                  </div>
                ) : (
                  <div className="mt-3 space-y-2">
                    {visibleModels.map((model) => {
                      const isEditingBuiltinModel =
                        editingCustomModel?.providerId === provider.id &&
                        editingCustomModel.providerSource === 'builtin' &&
                        editingCustomModel.draft.originalId === model.id

                      if (isEditingBuiltinModel && editingCustomModel) {
                        return (
                          <CustomModelEditorCard
                            key={model.id}
                            draft={editingCustomModel.draft}
                            saving={saving}
                            title={`编辑自定义模型 · ${model.name}`}
                            onChange={(next) =>
                              setEditingCustomModel({
                                providerId: provider.id,
                                providerSource: 'builtin',
                                draft: next
                              })
                            }
                            onCancel={() => setEditingCustomModel(null)}
                            onSave={() => void handleSaveCustomModel()}
                          />
                        )
                      }

                      const isActive =
                        activeDefaultModel?.provider_id === provider.id &&
                        activeDefaultModel?.model_id === model.id
                      const ctxLabel = formatContextLimit(model.context_limit)

                      return (
                        <div
                          key={model.id}
                          className={cn(
                            'group flex items-center justify-between gap-3 rounded-panel border px-3.5 py-2.5 transition-colors',
                            isActive
                              ? 'border-accent/30 bg-subtle/75'
                              : 'border-hairline bg-canvas hover:border-card hover:bg-subtle/35'
                          )}
                        >
                          <button
                            type="button"
                            disabled={saving || isActive}
                            onClick={() =>
                              void handleSelectDefaultModel(provider.id, model.id, model.name)
                            }
                            className={cn(
                              'min-w-0 flex-1 text-left',
                              !isActive && 'cursor-pointer'
                            )}
                          >
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="truncate text-ui font-medium text-fg">
                                {model.name}
                              </span>
                              {isActive && (
                                <span className="inline-flex shrink-0 items-center rounded-full bg-accent px-2 py-0.5 text-caption font-medium text-accent-fg">
                                  当前使用
                                </span>
                              )}
                              {model.is_custom && (
                                <span className="inline-flex shrink-0 items-center rounded-full bg-surface px-2 py-0.5 text-caption text-fg-secondary ring-1 ring-hairline">
                                  自定义
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-caption text-fg-secondary">
                              <span className="truncate">{model.id}</span>
                              {ctxLabel && (
                                <>
                                  <span className="text-fg-muted">·</span>
                                  <span>{ctxLabel}</span>
                                </>
                              )}
                            </div>
                          </button>

                          <div className="flex shrink-0 items-center gap-1">
                            {isActive ? (
                              <span
                                title="当前默认模型"
                                className="inline-flex h-7 w-7 items-center justify-center text-fg"
                              >
                                <Check className="h-4 w-4" strokeWidth={2} />
                              </span>
                            ) : (
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() =>
                                  void handleSelectDefaultModel(provider.id, model.id, model.name)
                                }
                                className="cursor-pointer rounded-control px-2 py-1 text-caption text-fg-secondary opacity-0 transition-all group-hover:opacity-100 hover:bg-hover hover:text-fg focus-visible:opacity-100"
                              >
                                设为默认
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => {
                                setFeedback(null)
                                setDiscovery(null)
                                setEditingCustomProvider(null)
                                setEditingCustomModel({
                                  providerId: provider.id,
                                  providerSource: 'builtin',
                                  draft: {
                                    ...createEditCustomModelDraft(
                                      providerModelToCustomModel(model)
                                    ),
                                    nativeVariants: model.native_variants
                                  }
                                })
                              }}
                              title="编辑模型配置"
                              className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-control text-fg-secondary transition-colors hover:bg-hover hover:text-fg"
                            >
                              <Pencil className="h-3.5 w-3.5" strokeWidth={1.75} />
                            </button>
                            {model.is_custom && (
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() => void handleDeleteCustomModel(provider, model.id)}
                                title={
                                  model.native_variants ? '恢复 Pi 原生配置' : '移除自定义模型'
                                }
                                className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-control text-fg-muted transition-colors hover:bg-danger/10 hover:text-danger"
                              >
                                {model.native_variants ? (
                                  <RotateCcw className="h-3.5 w-3.5" />
                                ) : (
                                  <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                                )}
                              </button>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}

                {hasMore && (
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedProviders((prev) => ({
                        ...prev,
                        [provider.id]: !prev[provider.id]
                      }))
                    }
                    className="mt-2.5 inline-flex cursor-pointer items-center gap-1 rounded-control px-2 py-1 text-caption font-medium text-fg-secondary transition-colors hover:bg-hover hover:text-fg"
                  >
                    {isExpanded ? (
                      <>
                        <ChevronUp className="h-3.5 w-3.5" />
                        <span>收起模型列表</span>
                      </>
                    ) : (
                      <>
                        <ChevronDown className="h-3.5 w-3.5" />
                        <span>展开全部 {orderedModels.length} 个模型</span>
                      </>
                    )}
                  </button>
                )}
              </section>
            )
          })}
        </div>
      )}

      {customProviders.length > 0 && (
        <div className="space-y-4">
          {customProviders.map((provider) => {
            const providerId = provider.id
            const isEditingProvider = editingCustomProvider?.originalId === providerId
            const confirmingDelete = confirmDeleteCustomId === providerId
            const isDiscoveringHere = discovery?.target === providerId
            const isAddingModelHere =
              editingCustomModel?.providerId === providerId &&
              editingCustomModel.providerSource === 'custom' &&
              editingCustomModel.draft.originalId === null

            return (
              <section
                key={providerId}
                className="space-y-3 rounded-card border border-card bg-surface p-4"
              >
                {/* Custom Provider Header */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="truncate text-ui font-semibold text-fg">{provider.name}</h3>
                      <span className="shrink-0 rounded-chip bg-subtle px-2 py-0.5 font-mono text-caption text-fg-secondary">
                        {providerId}
                      </span>
                      {provider.api_protocol && (
                        <span className="shrink-0 rounded-full bg-subtle/70 px-2 py-0.5 font-mono text-caption text-fg-muted">
                          {provider.api_protocol}
                        </span>
                      )}
                      {!provider.connected && (
                        <span className="text-caption text-fg-muted">未连接，请配置 API Key</span>
                      )}
                      {provider.has_api_key && (
                        <span
                          title="已保存在 ~/.tewio/auth.json"
                          className="inline-flex shrink-0 items-center gap-1 text-caption text-fg-muted"
                        >
                          <KeyRound className="h-3 w-3" strokeWidth={1.7} />
                          <span>已配密钥</span>
                        </span>
                      )}
                    </div>
                    {provider.base_url && (
                      <div className="mt-0.5 truncate font-mono text-caption text-fg-muted">
                        {provider.base_url}
                      </div>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {confirmingDelete ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleDeleteCustomProvider(providerId)}
                          className="cursor-pointer rounded-control bg-danger px-2.5 py-1 text-caption font-medium text-white hover:opacity-90 disabled:opacity-50"
                        >
                          确认删除
                        </button>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => setConfirmDeleteCustomId(null)}
                          className="cursor-pointer rounded-control border border-card bg-surface px-2 py-1 text-caption text-fg-secondary hover:bg-hover"
                        >
                          取消
                        </button>
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          disabled={saving || (isDiscoveringHere && discovery.loading)}
                          onClick={() => void handleDiscoverForSavedCustom(providerId)}
                          title="自动从 /models 获取可用模型"
                          className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-control px-2 text-caption font-medium text-fg-secondary transition-colors hover:bg-hover hover:text-fg disabled:opacity-50"
                        >
                          <Download className="h-3.5 w-3.5" />
                          <span>自动获取</span>
                        </button>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => {
                            setFeedback(null)
                            setDiscovery(null)
                            setEditingCustomProvider(null)
                            setEditingCustomModel({
                              providerId,
                              providerSource: 'custom',
                              draft: createEmptyCustomModelDraft()
                            })
                          }}
                          className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-control px-2 text-caption font-medium text-fg-secondary transition-colors hover:bg-hover hover:text-fg"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>添加模型</span>
                        </button>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => {
                            setFeedback(null)
                            setDiscovery(null)
                            setEditingCustomModel(null)
                            setEditingCustomProvider(
                              isEditingProvider ? null : createEditCustomProviderDraft(provider)
                            )
                          }}
                          title="编辑供应商配置"
                          className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-control text-fg-secondary transition-colors hover:bg-hover hover:text-fg"
                        >
                          <Pencil className="h-3.5 w-3.5" strokeWidth={1.75} />
                        </button>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => setConfirmDeleteCustomId(providerId)}
                          title="删除供应商"
                          className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-control text-fg-muted transition-colors hover:bg-danger/10 hover:text-danger"
                        >
                          <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Inline Provider Settings Editor */}
                {isEditingProvider && editingCustomProvider && (
                  <div className="tewio-fade-in-soft space-y-3 rounded-panel border border-card bg-sidebar p-3.5">
                    <CustomProviderConnectionFields
                      draft={editingCustomProvider}
                      onChange={setEditingCustomProvider}
                    />
                    <div className="flex items-center justify-end gap-2 border-t border-hairline pt-2.5">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => setEditingCustomProvider(null)}
                        className="h-7 cursor-pointer rounded-control border border-card bg-surface px-3 text-caption font-medium text-fg-secondary hover:bg-hover"
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleSaveEditedCustomProvider()}
                        className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-control bg-accent px-3 text-caption font-medium text-accent-fg hover:opacity-90 disabled:opacity-50"
                      >
                        <Check className="h-3.5 w-3.5" strokeWidth={2} />
                        <span>{saving ? '保存中...' : '保存供应商'}</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Inline Auto-Discovery Panel */}
                {isDiscoveringHere && discovery && (
                  <ModelDiscoveryPanel
                    loading={discovery.loading}
                    error={discovery.error}
                    discovered={discovery.models}
                    existingModelIds={new Set(provider.models.map((m) => m.id))}
                    onClose={() => setDiscovery(null)}
                    onAddSelected={(picked) =>
                      void handleAppendSavedCustomModels(providerId, picked)
                    }
                  />
                )}

                {/* Inline Add New Model Form */}
                {isAddingModelHere && editingCustomModel && (
                  <CustomModelEditorCard
                    draft={editingCustomModel.draft}
                    saving={saving}
                    title={`为 ${provider.name} 添加模型`}
                    onChange={(next) =>
                      setEditingCustomModel({
                        providerId,
                        providerSource: 'custom',
                        draft: next
                      })
                    }
                    onCancel={() => setEditingCustomModel(null)}
                    onSave={() => void handleSaveCustomModel()}
                  />
                )}

                {/* Models List */}
                {provider.models.length === 0 && !isAddingModelHere && !isDiscoveringHere ? (
                  <div className="rounded-panel border border-dashed border-hairline py-4 text-center text-caption text-fg-muted">
                    暂无模型，点击右上角「自动获取」或「添加模型」
                  </div>
                ) : (
                  <div className="space-y-2">
                    {provider.models.map((modelInfo) => {
                      const model = providerModelToCustomModel(modelInfo)
                      const isEditingThisModel =
                        editingCustomModel?.providerId === providerId &&
                        editingCustomModel.providerSource === 'custom' &&
                        editingCustomModel.draft.originalId === model.id

                      if (isEditingThisModel && editingCustomModel) {
                        return (
                          <CustomModelEditorCard
                            key={model.id}
                            draft={editingCustomModel.draft}
                            saving={saving}
                            title={`编辑模型 · ${model.name || model.id}`}
                            onChange={(next) =>
                              setEditingCustomModel({
                                providerId,
                                providerSource: 'custom',
                                draft: next
                              })
                            }
                            onCancel={() => setEditingCustomModel(null)}
                            onSave={() => void handleSaveCustomModel()}
                          />
                        )
                      }

                      const isActive =
                        activeDefaultModel?.provider_id === providerId &&
                        activeDefaultModel?.model_id === model.id

                      return (
                        <div
                          key={model.id}
                          className={cn(
                            'group flex items-center justify-between gap-3 rounded-panel border px-3.5 py-2.5 transition-colors',
                            isActive
                              ? 'border-accent/30 bg-subtle/75'
                              : 'border-hairline bg-canvas hover:border-card hover:bg-subtle/35'
                          )}
                        >
                          <button
                            type="button"
                            disabled={saving || isActive || !provider.connected}
                            onClick={() =>
                              void handleSelectDefaultModel(
                                providerId,
                                model.id,
                                model.name || model.id
                              )
                            }
                            className={cn(
                              'min-w-0 flex-1 text-left',
                              !isActive && 'cursor-pointer'
                            )}
                          >
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="truncate text-ui font-medium text-fg">
                                {model.name || model.id}
                              </span>
                              {isActive && (
                                <span className="inline-flex shrink-0 items-center rounded-full bg-accent px-2 py-0.5 text-caption font-medium text-accent-fg">
                                  当前使用
                                </span>
                              )}
                              <CustomModelMetaBadges model={model} />
                            </div>
                            <CustomModelMetaLine model={model} />
                          </button>

                          <div className="flex shrink-0 items-center gap-1">
                            {isActive ? (
                              <span
                                title="当前默认模型"
                                className="inline-flex h-7 w-7 items-center justify-center text-fg"
                              >
                                <Check className="h-4 w-4" strokeWidth={2} />
                              </span>
                            ) : (
                              <button
                                type="button"
                                disabled={saving || !provider.connected}
                                onClick={() =>
                                  void handleSelectDefaultModel(
                                    providerId,
                                    model.id,
                                    model.name || model.id
                                  )
                                }
                                className="cursor-pointer rounded-control px-2 py-1 text-caption text-fg-secondary opacity-0 transition-all group-hover:opacity-100 hover:bg-hover hover:text-fg focus-visible:opacity-100"
                              >
                                设为默认
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => {
                                setFeedback(null)
                                setDiscovery(null)
                                setEditingCustomProvider(null)
                                setEditingCustomModel({
                                  providerId,
                                  providerSource: 'custom',
                                  draft: createEditCustomModelDraft(model)
                                })
                              }}
                              title="编辑模型选项"
                              className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-control text-fg-secondary transition-colors hover:bg-hover hover:text-fg"
                            >
                              <Pencil className="h-3.5 w-3.5" strokeWidth={1.75} />
                            </button>
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => void handleDeleteCustomModel(provider, model.id)}
                              title="删除模型"
                              className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-control text-fg-muted transition-colors hover:bg-danger/10 hover:text-danger"
                            >
                              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                            </button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </section>
            )
          })}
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

function CustomModelMetaBadges({ model }: { model: CustomProviderModel }): React.JSX.Element {
  const thinkingSummary = formatThinkingLevelsSummary(model.thinking_levels)
  const extraModalities = formatExtraInputModalitiesSummary(model.input_modalities)
  return (
    <>
      {thinkingSummary && (
        <span
          title={`支持的思考等级：${thinkingSummary}`}
          className="inline-flex shrink-0 items-center rounded-full bg-surface px-2 py-0.5 text-caption text-fg-secondary ring-1 ring-hairline"
        >
          思考: {thinkingSummary}
        </span>
      )}
      {extraModalities ? (
        <span
          title={`支持的输入模态：文本 / ${extraModalities}`}
          className="inline-flex shrink-0 items-center gap-1 rounded-full bg-surface px-2 py-0.5 text-caption text-fg-secondary ring-1 ring-hairline"
        >
          <Image className="h-3 w-3" strokeWidth={1.7} />
          <span>{extraModalities}</span>
        </span>
      ) : (
        <span className="inline-flex shrink-0 items-center rounded-full bg-surface px-2 py-0.5 text-caption text-fg-muted ring-1 ring-hairline">
          纯文本
        </span>
      )}
    </>
  )
}

function CustomModelMetaLine({ model }: { model: CustomProviderModel }): React.JSX.Element {
  const ctxLabel = formatContextLimit(model.context_limit)
  const outLabel = formatContextLimit(model.output_limit)
  return (
    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-caption text-fg-secondary">
      <span className="truncate">{model.id}</span>
      {ctxLabel && (
        <>
          <span className="text-fg-muted">·</span>
          <span>上下文 {ctxLabel}</span>
        </>
      )}
      {outLabel && (
        <>
          <span className="text-fg-muted">·</span>
          <span>输出 {outLabel}</span>
        </>
      )}
    </div>
  )
}

/**
 * 可搜索供应商下拉：输入框作为 Popover 锚点，弹出层复用 `.tewio-menu` 动画；
 * 点击外部 / Esc 关闭交给 Radix，焦点始终保留在输入框。
 */
function ProviderCombobox({
  providers,
  selection,
  onSelect
}: {
  providers: readonly ProviderInfo[]
  selection: AddPanelSelection
  onSelect: (next: AddPanelSelection) => void
}): React.JSX.Element {
  const anchorRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  const [open, setOpenState] = useState(false)
  const [query, setQuery] = useState('')
  const [highlightedIdx, setHighlightedIdx] = useState(0)

  const ranked = useMemo(() => filterAndRankProviders(providers, query), [providers, query])
  const visible = useMemo(() => ranked.slice(0, DROPDOWN_MAX_ITEMS), [ranked])

  const setOpen = (next: boolean): void => {
    setOpenState(next)
    if (next) {
      setHighlightedIdx(0)
    } else {
      setQuery('')
      if (document.activeElement === inputRef.current) {
        inputRef.current?.blur()
      }
    }
  }

  const selectedDisplayText =
    selection.kind === 'builtin'
      ? selection.provider.name
      : selection.kind === 'custom'
        ? '自定义 / OpenAI 兼容服务'
        : ''

  const pick = (next: AddPanelSelection): void => {
    setOpen(false)
    onSelect(next)
  }

  const clampedHighlight = visible.length > 0 ? Math.min(highlightedIdx, visible.length - 1) : -1

  const scrollOptionIntoView = (idx: number): void => {
    const item = listRef.current?.querySelector<HTMLElement>(`[data-option-idx="${idx}"]`)
    item?.scrollIntoView({ block: 'nearest' })
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        setOpen(true)
      }
      return
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (visible.length === 0) return
      const nextIdx = (clampedHighlight + 1) % visible.length
      setHighlightedIdx(nextIdx)
      scrollOptionIntoView(nextIdx)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      if (visible.length === 0) return
      const nextIdx = (clampedHighlight - 1 + visible.length) % visible.length
      setHighlightedIdx(nextIdx)
      scrollOptionIntoView(nextIdx)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const target = clampedHighlight >= 0 ? visible[clampedHighlight] : undefined
      if (target) pick({ kind: 'builtin', provider: target })
    }
  }

  const itemClass = (active: boolean, highlighted = false): string =>
    cn(
      'flex w-full cursor-pointer items-center justify-between gap-3 rounded-nested px-2.5 py-[7px] text-left text-ui transition-colors duration-100',
      active
        ? 'bg-subtle font-medium text-fg'
        : highlighted
          ? 'bg-menu-hover text-fg'
          : 'text-menu-ink hover:bg-menu-hover'
    )

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <div className="space-y-1.5">
        <div className="text-caption font-medium text-fg-secondary">供应商</div>
        <PopoverAnchor asChild>
          <div
            ref={anchorRef}
            onClick={() => {
              if (!open) setOpen(true)
              inputRef.current?.focus()
            }}
            className={cn(
              'flex h-10 items-center gap-2 rounded-control border bg-canvas px-3 transition-colors',
              open
                ? 'cursor-text border-accent/45 ring-2 ring-accent/8'
                : 'cursor-pointer border-card hover:border-accent/25'
            )}
          >
            <Search className="h-4 w-4 shrink-0 text-fg-muted" strokeWidth={1.75} />
            <input
              ref={inputRef}
              type="text"
              role="combobox"
              aria-expanded={open}
              readOnly={!open}
              value={open ? query : selectedDisplayText}
              placeholder={
                selectedDisplayText || '请选择或搜索内置供应商（如 DeepSeek、OpenAI）...'
              }
              onChange={(e) => {
                setQuery(e.target.value)
                setHighlightedIdx(0)
                if (!open) setOpenState(true)
              }}
              onKeyDown={handleKeyDown}
              className={cn(
                'w-full bg-transparent text-ui text-fg placeholder:text-fg-muted focus:outline-none',
                open ? 'cursor-text' : 'cursor-pointer select-none'
              )}
            />
            <button
              type="button"
              tabIndex={-1}
              aria-label={open ? '收起供应商列表' : '展开供应商列表'}
              onClick={(e) => {
                if (!open) return
                e.stopPropagation()
                setOpen(false)
              }}
              className="inline-flex shrink-0 cursor-pointer items-center justify-center text-fg-muted hover:text-fg"
            >
              <ChevronDown
                className={cn('tewio-chevron h-4 w-4', open && 'rotate-180')}
                strokeWidth={1.75}
              />
            </button>
          </div>
        </PopoverAnchor>
      </div>

      <PopoverContent
        align="start"
        className="w-[var(--radix-popover-trigger-width)] p-0"
        onOpenAutoFocus={(e) => e.preventDefault()}
        onInteractOutside={(e) => {
          if (anchorRef.current?.contains(e.target as Node)) e.preventDefault()
        }}
      >
        <div ref={listRef} className="max-h-[248px] overflow-y-auto concentric-p-1.5">
          {visible.length === 0 ? (
            <div className="px-3 py-5 text-center text-ui text-fg-muted">
              未找到匹配的内置供应商
            </div>
          ) : (
            visible.map((provider, idx) => {
              const isSelected =
                selection.kind === 'builtin' && selection.provider.id === provider.id
              const showSlug = provider.id.toLowerCase() !== provider.name.toLowerCase()
              return (
                <button
                  key={provider.id}
                  type="button"
                  data-option-idx={idx}
                  onMouseEnter={() => setHighlightedIdx(idx)}
                  onClick={() => pick({ kind: 'builtin', provider })}
                  className={itemClass(isSelected, idx === clampedHighlight)}
                >
                  <span className="flex min-w-0 items-baseline gap-2">
                    <span className="truncate">{provider.name}</span>
                    {showSlug && (
                      <span className="truncate font-mono text-caption text-fg-muted">
                        {provider.id}
                      </span>
                    )}
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    {provider.connected && (
                      <span className="rounded-full bg-surface px-2 py-0.5 text-caption text-fg-secondary ring-1 ring-hairline">
                        已连接
                      </span>
                    )}
                    {isSelected && <Check className="h-4 w-4 text-fg" strokeWidth={2} />}
                  </span>
                </button>
              )
            })
          )}
        </div>
        <div className="border-t border-hairline concentric-p-1.5">
          <button
            type="button"
            onClick={() => pick({ kind: 'custom' })}
            className={itemClass(selection.kind === 'custom')}
          >
            <span className="flex min-w-0 items-baseline gap-2">
              <span className="truncate">自定义 / OpenAI 兼容服务</span>
              <span className="truncate font-mono text-caption text-fg-muted">
                OpenAI / vLLM / Ollama
              </span>
            </span>
            {selection.kind === 'custom' && (
              <Check className="h-4 w-4 shrink-0 text-fg" strokeWidth={2} />
            )}
          </button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
