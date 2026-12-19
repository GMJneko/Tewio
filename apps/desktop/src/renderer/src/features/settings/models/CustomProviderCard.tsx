import { useComposerPrefsStore } from '@renderer/stores/composer-prefs-store'
import { useProvidersStore } from '@renderer/stores/providers-store'
import { useState } from 'react'
import { Check, Download, Pencil, Plus, Trash2 } from 'lucide-react'
import type { ProviderInfo } from '@renderer/sdk/runtime-types'
import { toast } from '@renderer/ui/toast'
import { CustomModelEditorCard } from './CustomModelEditorCard'
import { CustomProviderConnectionFields } from './CustomProviderConnectionFields'
import { ModelDiscoveryPanel } from './ModelDiscoveryPanel'
import { createEditCustomProviderDraft, createEmptyCustomModelDraft } from './model-forms'
import { ModelRow } from './ModelRow'
import type { ModelEditor } from './use-model-editor'

export function CustomProviderCard({
  provider,
  editor
}: {
  provider: ProviderInfo
  editor: ModelEditor
}): React.JSX.Element {
  const {
    saving,
    setSaving,
    handleSaveEditedCustomProvider,
    editingCustomProvider,
    setEditingCustomProvider,
    editingCustomModel,
    setEditingCustomModel,
    discovery,
    closeDiscovery,
    discover,
    handleSaveCustomModel,
    handleAppendSavedCustomModels
  } = editor
  const [confirmingDelete, setConfirmDelete] = useState(false)
  const deleteCustomProvider = useProvidersStore((s) => s.deleteCustomProvider)

  const selectedModel = useComposerPrefsStore((s) => s.selectedModel)
  const setSelectedModel = useComposerPrefsStore((s) => s.setSelectedModel)

  const handleDiscoverForSavedCustom = (id: string): void => {
    setEditingCustomModel(null)
    setEditingCustomProvider(null)
    void discover(id, { custom_provider_id: id })
  }
  const handleDeleteCustomProvider = async (providerId: string): Promise<void> => {
    if (saving) return
    setSaving(true)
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
        closeDiscovery()
      }
      setConfirmDelete(false)
      toast.success('已删除自定义供应商')
    } catch (err) {
      toast.error(err)
    } finally {
      setSaving(false)
    }
  }

  const providerId = provider.id
  const isEditingProvider = editingCustomProvider?.originalId === providerId
  const isDiscoveringHere = discovery?.target === providerId
  const isAddingModelHere =
    editingCustomModel?.providerId === providerId && editingCustomModel.draft.originalId === null

  return (
    <section key={providerId} className="space-y-3 rounded-card border border-card bg-surface p-4">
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
                onClick={() => setConfirmDelete(false)}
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
                  closeDiscovery()
                  setEditingCustomProvider(null)
                  setEditingCustomModel({
                    providerId,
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
                  closeDiscovery()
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
                onClick={() => setConfirmDelete(true)}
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
          onClose={closeDiscovery}
          onAddSelected={(picked) => void handleAppendSavedCustomModels(providerId, picked)}
        />
      )}

      {/* Inline Add New Model Form */}
      {isAddingModelHere && editingCustomModel && (
        <CustomModelEditorCard
          draft={editingCustomModel.draft}
          saving={saving}
          title={`为 ${provider.name} 添加模型`}
          onChange={(draft) => setEditingCustomModel({ ...editingCustomModel, draft })}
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
          {provider.models.map((model) => (
            <ModelRow key={model.id} model={model} provider={provider} editor={editor} />
          ))}
        </div>
      )}
    </section>
  )
}
