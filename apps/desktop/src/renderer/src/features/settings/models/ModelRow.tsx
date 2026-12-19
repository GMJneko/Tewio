import { Check, Pencil, RotateCcw, Trash2 } from 'lucide-react'
import type { ProviderInfo, ProviderModelInfo } from '@renderer/sdk/runtime-types'
import { cn } from '@renderer/ui/cn'
import { CustomModelEditorCard } from './CustomModelEditorCard'
import {
  createEditCustomModelDraft,
  formatContextLimit,
  providerModelToCustomModel
} from './model-forms'
import { CustomModelMetaLine, ModelInputBadge } from './ModelDetails'
import type { ModelEditor } from './use-model-editor'

/** 内置和自定义供应商共用模型操作，只在指标展示和可删除性上区分。 */
export function ModelRow({
  model,
  provider,
  editor
}: {
  model: ProviderModelInfo
  provider: ProviderInfo
  editor: ModelEditor
}): React.JSX.Element {
  const {
    editingCustomModel,
    setEditingCustomModel,
    saving,
    activeDefaultModel,
    handleSelectDefaultModel,
    handleSaveCustomModel,
    handleDeleteCustomModel,
    closeEditor
  } = editor
  const custom = provider.source === 'custom'
  const spec = providerModelToCustomModel(model)
  const name = custom ? spec.name || spec.id : model.name
  if (
    editingCustomModel?.providerId === provider.id &&
    editingCustomModel.draft.originalId === model.id
  ) {
    return (
      <CustomModelEditorCard
        draft={editingCustomModel.draft}
        saving={saving}
        title={(custom ? '编辑模型 · ' : '编辑自定义模型 · ') + name}
        onChange={(draft) => setEditingCustomModel({ ...editingCustomModel, draft })}
        onCancel={() => setEditingCustomModel(null)}
        onSave={() => void handleSaveCustomModel()}
      />
    )
  }
  const isActive =
    activeDefaultModel?.provider_id === provider.id && activeDefaultModel?.model_id === model.id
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
        disabled={saving || isActive || !provider.connected}
        onClick={() => void handleSelectDefaultModel(provider.id, model.id, name)}
        className={cn('min-w-0 flex-1 text-left', !isActive && 'cursor-pointer')}
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="truncate text-ui font-medium text-fg">{name}</span>
          {isActive && (
            <span className="inline-flex shrink-0 items-center rounded-full bg-accent px-2 py-0.5 text-caption font-medium text-accent-fg">
              当前使用
            </span>
          )}

          {custom ? (
            <ModelInputBadge model={spec} />
          ) : (
            model.is_custom && (
              <span className="inline-flex shrink-0 items-center rounded-full bg-surface px-2 py-0.5 text-caption text-fg-secondary ring-1 ring-hairline">
                自定义
              </span>
            )
          )}
        </div>
        {custom ? (
          <CustomModelMetaLine model={spec} />
        ) : (
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-caption text-fg-secondary">
            <span className="truncate">{model.id}</span>
            {ctxLabel && (
              <>
                <span className="text-fg-muted">·</span>
                <span>{ctxLabel}</span>
              </>
            )}
          </div>
        )}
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
            onClick={() => void handleSelectDefaultModel(provider.id, model.id, name)}
            className="cursor-pointer rounded-control px-2 py-1 text-caption text-fg-secondary opacity-0 transition-all group-hover:opacity-100 hover:bg-hover hover:text-fg focus-visible:opacity-100"
          >
            设为默认
          </button>
        )}
        <button
          type="button"
          disabled={saving}
          onClick={() => {
            closeEditor()
            setEditingCustomModel({
              providerId: provider.id,
              draft: { ...createEditCustomModelDraft(spec), nativeVariants: model.native_variants }
            })
          }}
          title={custom ? '编辑模型选项' : '编辑模型配置'}
          className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-control text-fg-secondary transition-colors hover:bg-hover hover:text-fg"
        >
          <Pencil className="h-3.5 w-3.5" strokeWidth={1.75} />
        </button>
        {(custom || model.is_custom) && (
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleDeleteCustomModel(provider, model.id)}
            title={
              custom ? '删除模型' : model.native_variants ? '恢复 Pi 原生配置' : '移除自定义模型'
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
}
