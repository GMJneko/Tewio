import { useComposerPrefsStore } from '@renderer/stores/composer-prefs-store'
import { useProvidersStore } from '@renderer/stores/providers-store'
import { useState } from 'react'
import { ChevronDown, ChevronUp, Pencil, Plus, Search, Trash2, X } from 'lucide-react'
import type { ProviderInfo } from '@renderer/sdk/runtime-types'
import { toast } from '@renderer/ui/toast'
import { CustomModelEditorCard } from './CustomModelEditorCard'
import { createEmptyCustomModelDraft } from './model-forms'
import { ModelRow } from './ModelRow'
import type { ModelEditor } from './use-model-editor'

const CONNECTION_TYPE_LABEL: Partial<Record<NonNullable<ProviderInfo['connection_type']>, string>> =
  {
    env: '环境变量',
    builtin: '内置可用',
    custom: '自定义端点'
  }

/** 单个内置供应商卡片默认折叠展示的最大模型条数。 */
const COLLAPSED_MODEL_LIMIT = 8

export function BuiltinProviderCard({
  provider,
  editor,
  openBuiltinKeyEditor
}: {
  provider: ProviderInfo
  editor: ModelEditor
  openBuiltinKeyEditor: (provider: ProviderInfo) => void
}): React.JSX.Element {
  const {
    saving,
    setSaving,
    activeDefaultModel,
    editingCustomModel,
    setEditingCustomModel,
    handleSaveCustomModel,
    closeEditor
  } = editor
  const [search, setSearch] = useState('')
  const [expanded, setExpanded] = useState(false)
  const [confirmingDisconnect, setConfirmDisconnect] = useState(false)
  const disconnectProvider = useProvidersStore((s) => s.disconnectProvider)
  const selectedModel = useComposerPrefsStore((s) => s.selectedModel)
  const setSelectedModel = useComposerPrefsStore((s) => s.setSelectedModel)
  const handleDisconnectBuiltin = async (provider: ProviderInfo): Promise<void> => {
    if (saving) return
    setSaving(true)
    try {
      await disconnectProvider(provider.id)
      if (selectedModel?.provider_id === provider.id) {
        setSelectedModel(null)
      }
      setConfirmDisconnect(false)
      toast.success(`已断开供应商 ${provider.name}`)
    } catch (err) {
      toast.error(err)
    } finally {
      setSaving(false)
    }
  }
  const query = search.trim().toLowerCase()
  const filteredModels = query
    ? provider.models.filter(
        (m) => m.name.toLowerCase().includes(query) || m.id.toLowerCase().includes(query)
      )
    : provider.models

  const orderedModels = !query
    ? [...filteredModels].sort((a, b) => {
        const aActive =
          activeDefaultModel?.provider_id === provider.id && activeDefaultModel?.model_id === a.id
        const bActive =
          activeDefaultModel?.provider_id === provider.id && activeDefaultModel?.model_id === b.id
        if (aActive !== bActive) return aActive ? -1 : 1
        return 0
      })
    : filteredModels

  const isExpanded = expanded || Boolean(query)
  const visibleModels = isExpanded ? orderedModels : orderedModels.slice(0, COLLAPSED_MODEL_LIMIT)
  const hasMore = !query && orderedModels.length > COLLAPSED_MODEL_LIMIT
  const connectionLabel =
    provider.connection_type && CONNECTION_TYPE_LABEL[provider.connection_type]
  const isAddingBuiltinModelHere =
    editingCustomModel?.providerId === provider.id && editingCustomModel.draft.originalId === null

  return (
    <section key={provider.id} className="rounded-card border border-card bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <h3 className="truncate text-ui font-semibold text-fg">{provider.name}</h3>
          <span className="shrink-0 rounded-chip bg-subtle px-2 py-0.5 font-mono text-caption text-fg-secondary">
            {provider.id}
          </span>
          {connectionLabel && (
            <span className="shrink-0 rounded-full bg-subtle/70 px-2 py-0.5 text-caption text-fg-muted">
              {connectionLabel}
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
                onClick={() => setConfirmDisconnect(false)}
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
                  closeEditor()
                  setEditingCustomModel({
                    providerId: provider.id,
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
                    provider.connection_type === 'credential' ? '更换 API Key' : '配置 API Key'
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
                  onClick={() => setConfirmDisconnect(true)}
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
            onChange={(draft) => setEditingCustomModel({ ...editingCustomModel, draft })}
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
            value={search}

            onChange={(e) => setSearch(e.target.value)}
            placeholder={`筛选 ${provider.models.length} 个模型...`}
            className="w-full bg-transparent text-caption text-fg placeholder:text-fg-muted focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setSearch('')}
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
          {visibleModels.map((model) => (
            <ModelRow key={model.id} model={model} provider={provider} editor={editor} />
          ))}
        </div>
      )}

      {hasMore && (
        <button
          type="button"

          onClick={() => setExpanded(!expanded)}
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
}
