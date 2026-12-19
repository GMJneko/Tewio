import { useProvidersStore } from '@renderer/stores/providers-store'
import { useMemo, useState } from 'react'
import { Check, Download, Pencil, Plus, Trash2 } from 'lucide-react'
import type { CustomProviderModel } from '@renderer/sdk/runtime-types'
import { toast } from '@renderer/ui/toast'
import { CustomModelEditorCard } from './CustomModelEditorCard'
import { CustomProviderConnectionFields } from './CustomProviderConnectionFields'
import { ModelDiscoveryPanel } from './ModelDiscoveryPanel'
import {
  appendModels,
  buildCustomProviderUpsertPayload,
  createEditCustomModelDraft,
  createEmptyCustomModelDraft,
  createEmptyCustomProviderDraft,
  parseCustomModelDraft,
  type CustomModelFormDraft
} from './model-forms'
import { CustomModelMetaLine, ModelInputBadge } from './ModelDetails'
import { useModelDiscovery } from './use-model-discovery'

/** 新建时在本地暂存模型，确认后一次写入整个供应商。 */
export function NewCustomProviderForm({
  saving,
  setSaving,
  closeAddPanel
}: {
  saving: boolean
  setSaving: (value: boolean) => void
  closeAddPanel: () => void
}): React.JSX.Element {
  const [newCustomDraft, setNewCustomDraft] = useState(createEmptyCustomProviderDraft)
  const { discovery, discover, closeDiscovery } = useModelDiscovery()
  const providers = useProvidersStore((s) => s.providers)
  const upsertCustomProvider = useProvidersStore((s) => s.upsertCustomProvider)
  const [stagedModelDraft, setStagedModelDraft] = useState<CustomModelFormDraft | null>(null)
  const allProviderIdSet = useMemo(() => new Set(providers.map((p) => p.id)), [providers])
  const handleDiscoverForNewCustom = (): void => {
    const baseUrl = newCustomDraft.baseUrl.trim()
    if (!baseUrl || (!baseUrl.startsWith('http://') && !baseUrl.startsWith('https://'))) {
      toast.error('请先填写正确的 Base URL（以 http:// 或 https:// 开头）')
      return
    }
    setStagedModelDraft(null)

    void discover('new-custom', {
      base_url: baseUrl,
      api_protocol: newCustomDraft.apiProtocol,
      api_key: newCustomDraft.apiKeyInput.trim() || null
    })
  }
  const handleSaveStagedModel = (): void => {
    if (!stagedModelDraft) return
    try {
      const parsed = parseCustomModelDraft(stagedModelDraft)
      const duplicate = newCustomDraft.models.some(
        (m) => m.id === parsed.id && m.id !== stagedModelDraft.originalId
      )
      if (duplicate) {
        toast.error(`模型 ID「${parsed.id}」已在列表中`)
        return
      }
      const nextModels =
        stagedModelDraft.originalId !== null
          ? newCustomDraft.models.map((m) => (m.id === stagedModelDraft.originalId ? parsed : m))
          : [...newCustomDraft.models, parsed]
      setNewCustomDraft({ ...newCustomDraft, models: nextModels })
      setStagedModelDraft(null)
    } catch (err) {
      toast.error(err)
    }
  }

  const handleAppendStagedModels = (incoming: CustomProviderModel[]): void => {
    const merged = appendModels(newCustomDraft.models, incoming)
    setNewCustomDraft({ ...newCustomDraft, models: merged })
    closeDiscovery()
    toast.success(`已添加 ${incoming.length} 个模型到列表`)
  }

  const handleSaveNewCustomProvider = async (): Promise<void> => {
    setSaving(true)
    try {
      const { providerId, payload } = buildCustomProviderUpsertPayload(
        newCustomDraft,
        allProviderIdSet
      )
      await upsertCustomProvider(providerId, payload)
      closeAddPanel()
      toast.success(`已保存自定义供应商「${newCustomDraft.name.trim()}」`)
    } catch (err) {
      toast.error(err)
    } finally {
      setSaving(false)
    }
  }

  return (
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
              disabled={discovery?.loading}
              onClick={handleDiscoverForNewCustom}
              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-control border border-card bg-surface px-2.5 text-caption font-medium text-fg transition-colors hover:bg-hover disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5 text-fg-secondary" />
              <span>自动获取模型</span>
            </button>
            <button
              type="button"
              onClick={() => {
                closeDiscovery()
                setStagedModelDraft(createEmptyCustomModelDraft())
              }}
              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-control border border-card bg-surface px-2.5 text-caption font-medium text-fg transition-colors hover:bg-hover"
            >
              <Plus className="h-3.5 w-3.5 text-fg-secondary" />
              <span>手动添加</span>
            </button>
          </div>
        </div>

        {discovery && (
          <ModelDiscoveryPanel
            loading={discovery.loading}
            error={discovery.error}
            discovered={discovery.models}
            existingModelIds={new Set(newCustomDraft.models.map((m) => m.id))}
            onClose={closeDiscovery}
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

        {newCustomDraft.models.length === 0 && !stagedModelDraft && !discovery ? (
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
                    <span className="truncate text-ui font-medium text-fg">{m.name || m.id}</span>
                    <ModelInputBadge model={m} />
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
  )
}
