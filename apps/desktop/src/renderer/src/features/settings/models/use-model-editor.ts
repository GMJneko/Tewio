import { useComposerPrefsStore } from '@renderer/stores/composer-prefs-store'
import { useSettingsStore } from '@renderer/stores/settings-store'
import { useProvidersStore } from '@renderer/stores/providers-store'
import { useState } from 'react'
import type { CustomProviderModel, ModelRef, ProviderInfo } from '@renderer/sdk/runtime-types'
import { toast } from '@renderer/ui/toast'
import {
  appendModels,
  buildCustomProviderUpsertPayload,
  buildCustomProviderPayloadWithModels,
  parseCustomModelDraft,
  providerModelToCustomModel,
  type CustomModelFormDraft,
  type CustomProviderFormDraft
} from './model-forms'
import { useModelDiscovery } from './use-model-discovery'

/** 统一已有供应商的模型增删、默认模型和当前编辑目标。 */
export function useModelEditor() {
  const settings = useSettingsStore((s) => s.settings)
  const providers = useProvidersStore((s) => s.providers)
  const deleteCustomProvider = useProvidersStore((s) => s.deleteCustomProvider)
  const upsertCustomProvider = useProvidersStore((s) => s.upsertCustomProvider)
  const upsertProviderCustomModel = useProvidersStore((s) => s.upsertProviderCustomModel)
  const deleteProviderCustomModel = useProvidersStore((s) => s.deleteProviderCustomModel)
  const saveSettings = useSettingsStore((s) => s.saveSettings)

  const selectedModel = useComposerPrefsStore((s) => s.selectedModel)
  const setSelectedModel = useComposerPrefsStore((s) => s.setSelectedModel)
  // Editing an existing custom provider's connection settings
  const [editingCustomProvider, setEditingCustomProvider] =
    useState<CustomProviderFormDraft | null>(null)

  // Adding/editing a single model under a built-in or custom provider
  const [editingCustomModel, setEditingCustomModel] = useState<{
    providerId: string
    draft: CustomModelFormDraft
  } | null>(null)
  const [saving, setSaving] = useState(false)
  const activeDefaultModel: ModelRef | null = settings?.default_model ?? null

  const { discovery, discover, closeDiscovery } = useModelDiscovery()
  const closeEditor = (): void => {
    setEditingCustomProvider(null)
    setEditingCustomModel(null)
    closeDiscovery()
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
    try {
      const default_model = {
        provider_id: providerId,
        model_id: modelId
      }
      await saveSettings({ default_model })
      setSelectedModel(null)
      toast.success(`已将「${displayName}」设为当前使用模型`)
    } catch (err) {
      toast.error(err)
    } finally {
      setSaving(false)
    }
  }
  const handleSaveEditedCustomProvider = async (): Promise<void> => {
    if (!editingCustomProvider) return
    setSaving(true)
    try {
      const { providerId, isRenaming, payload } = buildCustomProviderUpsertPayload(
        editingCustomProvider,
        new Set(providers.map((p) => p.id))
      )
      const oldId = editingCustomProvider.originalId
      await upsertCustomProvider(providerId, payload)

      if (isRenaming && oldId) {
        try {
          if (activeDefaultModel?.provider_id === oldId) {
            const stillHasModel = payload.models?.some((m) => m.id === activeDefaultModel.model_id)
            await saveSettings({
              default_model: stillHasModel
                ? { provider_id: providerId, model_id: activeDefaultModel.model_id }
                : null
            })
          }
          await deleteCustomProvider(oldId)
        } catch (cause) {
          throw new Error(
            '新供应商已保存，原供应商迁移未完成。请检查默认模型及旧配置。' + String(cause),
            { cause }
          )
        }
      }

      if (oldId && selectedModel?.provider_id === oldId) {
        setSelectedModel({ provider_id: providerId, model_id: selectedModel.model_id })
      }
      setEditingCustomProvider(null)
      toast.success('供应商配置已更新')
    } catch (err) {
      toast.error(err)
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
    try {
      const parsed = parseCustomModelDraft(editingCustomModel.draft)
      const originalId = editingCustomModel.draft.originalId

      if (targetProvider.models.some((m) => m.id === parsed.id && m.id !== originalId))
        throw Error('模型 ID「' + parsed.id + '」已存在')
      if (targetProvider.source === 'builtin') {
        await upsertProviderCustomModel(targetProvider.id, parsed)
        if (originalId && originalId !== parsed.id) {
          await deleteProviderCustomModel(targetProvider.id, originalId)
        }
      } else {
        const existingModels = targetProvider.models.map(providerModelToCustomModel)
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
        await saveSettings({
          default_model: { provider_id: targetProvider.id, model_id: parsed.id }
        })
      }
      if (
        originalId &&
        selectedModel?.provider_id === targetProvider.id &&
        selectedModel?.model_id === originalId
      ) {
        setSelectedModel({ provider_id: targetProvider.id, model_id: parsed.id })
      }
      setEditingCustomModel(null)
      toast.success('模型配置已保存')
    } catch (err) {
      toast.error(err)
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
    try {
      const existingModels = targetProvider.models.map(providerModelToCustomModel)
      const merged = appendModels(existingModels, incoming)
      const payload = buildCustomProviderPayloadWithModels(targetProvider, merged)
      await upsertCustomProvider(providerId, payload)
      closeDiscovery()
      toast.success(`已批量添加 ${incoming.length} 个模型`)
    } catch (err) {
      toast.error(err)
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
      toast.success(`已移除模型「${modelId}」`)
    } catch (err) {
      toast.error(err)
    } finally {
      setSaving(false)
    }
  }

  return {
    saving,
    setSaving,
    editingCustomModel,
    setEditingCustomModel,
    editingCustomProvider,
    setEditingCustomProvider,
    activeDefaultModel,
    handleSaveEditedCustomProvider,
    handleSelectDefaultModel,
    handleSaveCustomModel,
    handleAppendSavedCustomModels,
    handleDeleteCustomModel,
    discovery,
    discover,
    closeDiscovery,
    closeEditor
  }
}
export type ModelEditor = ReturnType<typeof useModelEditor>
