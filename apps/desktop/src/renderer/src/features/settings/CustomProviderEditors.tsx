import { useMemo, useState } from 'react'
import { Select } from '@renderer/ui/primitives/Select'
import { MultiSelect, MultiSelectDone } from '@renderer/ui/primitives/MultiSelect'
import { Check, Eye, EyeOff, Loader2, Search, Sparkles, X } from 'lucide-react'
import type {
  ApiProtocol,
  CustomProviderModel,
  DiscoveredModel,
  InputModality,
  ThinkingLevel
} from '@renderer/sdk/runtime-types'
import { cn } from '@renderer/ui/cn'
import {
  API_PROTOCOL_OPTIONS,
  INPUT_MODALITY_OPTIONS,
  THINKING_LEVEL_OPTIONS,
  discoveredToCustomModel,
  formatContextLimit,
  formatExtraInputModalitiesSummary,
  formatThinkingLevelsSummary,
  normalizeInputModalities,
  toggleInputModality,
  toggleThinkingLevel,
  type CustomModelFormDraft,
  type CustomProviderFormDraft
} from '@renderer/sdk/model-format'

/** 上下文窗口快捷预设选项。 */
const CONTEXT_PRESETS: Array<{ label: string; value: number }> = [
  { label: '32k', value: 32_768 },
  { label: '128k', value: 128_000 },
  { label: '200k', value: 200_000 },
  { label: '1M', value: 1_000_000 }
]

/** 最大输出 token 快捷预设选项。 */
const OUTPUT_PRESETS: Array<{ label: string; value: number }> = [
  { label: '8k', value: 8_192 },
  { label: '16k', value: 16_384 },
  { label: '32k', value: 32_768 },
  { label: '64k', value: 65_536 }
]

/**
 * 单个自定义模型参数编辑器：
 * 支持配置 Model ID、显示名称、思考等级（关闭到 Max）、多模态图片输入开关、上下文大小与最大输出上限。
 */
export function CustomModelEditorCard({
  draft,
  saving = false,
  title,
  onChange,
  onCancel,
  onSave
}: {
  draft: CustomModelFormDraft
  saving?: boolean
  title: string
  onChange: (next: CustomModelFormDraft) => void
  onCancel: () => void
  onSave: () => void
}): React.JSX.Element {
  const patch = (partial: Partial<CustomModelFormDraft>): void => {
    onChange({ ...draft, ...partial })
  }

  return (
    <div className="tewio-fade-in-soft space-y-3.5 rounded-panel border border-card bg-sidebar p-3.5">
      <div className="flex items-center justify-between gap-2">
        <div className="text-ui font-semibold text-fg">{title}</div>
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-chip text-fg-muted hover:bg-hover hover:text-fg"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Model ID" required>
          <input
            type="text"
            autoFocus
            placeholder="例如 deepseek-v3 / qwen2.5-coder:32b"
            value={draft.id}
            readOnly={!!draft.nativeVariants}
            onChange={(e) => patch({ id: e.target.value })}
            className="w-full rounded-control border border-card bg-surface px-3 py-1.5 font-mono text-code text-fg placeholder:font-sans placeholder:text-fg-muted focus:border-accent/40 focus:outline-none"
          />
        </Field>

        <Field label="显示名称（可选）">
          <input
            type="text"
            placeholder="留空则显示 Model ID"
            value={draft.name}
            onChange={(e) => patch({ name: e.target.value })}
            className="w-full rounded-control border border-card bg-surface px-3 py-1.5 text-ui text-fg placeholder:text-fg-muted focus:border-accent/40 focus:outline-none"
          />
        </Field>

        <Field label="推理能力">
          <select
            className="w-full rounded-control border border-card bg-surface px-3 py-1.5 text-ui text-fg"
            value={
              draft.reasoning === false
                ? 'off'
                : draft.reasoning || draft.thinkingLevels.length
                  ? 'on'
                  : 'default'
            }
            onChange={(event) => {
              const mode = event.target.value
              patch({ reasoning: mode === 'default' ? null : mode === 'on', thinkingLevels: [] })
            }}
          >
            <option value="default">使用 Pi 默认值</option>
            <option value="off">关闭</option>
            <option value="on" disabled={draft.nativeVariants?.length === 0}>
              开启
            </option>
          </select>
          {(draft.reasoning || draft.thinkingLevels.length > 0) && (
            <ThinkingLevelsMultiSelect
              selected={draft.thinkingLevels}
              onChange={(next) => patch({ reasoning: true, thinkingLevels: next })}
            />
          )}
        </Field>

        <Field label="输入模态（可多选）">
          <InputModalitiesMultiSelect
            selected={draft.inputModalities}
            onChange={(next) => patch({ inputModalities: next, explicitInput: true })}
          />
        </Field>

        <Field label="上下文大小（tokens）">
          <input
            type="number"
            min={1}
            step={1000}
            placeholder="使用 Pi 默认值"
            value={draft.contextLimit}
            onChange={(e) => patch({ contextLimit: e.target.value })}
            className="w-full rounded-control border border-card bg-surface px-3 py-1.5 font-mono text-code text-fg placeholder:font-sans placeholder:text-fg-muted focus:border-accent/40 focus:outline-none"
          />
          <div className="mt-1 flex flex-wrap gap-1">
            {CONTEXT_PRESETS.map((p) => (
              <button
                key={p.value}
                type="button"
                onClick={() => patch({ contextLimit: String(p.value) })}
                className={cn(
                  'cursor-pointer rounded-chip px-1.5 py-0.5 font-mono text-caption transition-colors',
                  draft.contextLimit === String(p.value)
                    ? 'bg-accent text-accent-fg'
                    : 'bg-surface text-fg-secondary ring-1 ring-hairline hover:bg-hover'
                )}
              >
                {p.label}
              </button>
            ))}
          </div>
        </Field>

        <Field label="最大输出（tokens）">
          <input
            type="number"
            min={1}
            step={1024}
            placeholder="默认 16384"
            value={draft.outputLimit}
            onChange={(e) => patch({ outputLimit: e.target.value })}
            className="w-full rounded-control border border-card bg-surface px-3 py-1.5 font-mono text-code text-fg placeholder:font-sans placeholder:text-fg-muted focus:border-accent/40 focus:outline-none"
          />
          <div className="mt-1 flex flex-wrap gap-1">
            {OUTPUT_PRESETS.map((p) => (
              <button
                key={p.value}
                type="button"
                onClick={() => patch({ outputLimit: String(p.value) })}
                className={cn(
                  'cursor-pointer rounded-chip px-1.5 py-0.5 font-mono text-caption transition-colors',
                  draft.outputLimit === String(p.value)
                    ? 'bg-accent text-accent-fg'
                    : 'bg-surface text-fg-secondary ring-1 ring-hairline hover:bg-hover'
                )}
              >
                {p.label}
              </button>
            ))}
          </div>
        </Field>
      </div>

      <div className="flex items-center justify-end gap-2 border-t border-hairline pt-2.5">
        <button
          type="button"
          disabled={saving}
          onClick={onCancel}
          className="h-7 cursor-pointer rounded-control border border-card bg-surface px-3 text-caption font-medium text-fg-secondary hover:bg-hover hover:text-fg"
        >
          取消
        </button>
        <button
          type="button"
          disabled={saving || !draft.id.trim()}
          onClick={onSave}
          className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-control bg-accent px-3 text-caption font-medium text-accent-fg hover:opacity-90 disabled:opacity-50"
        >
          <Check className="h-3.5 w-3.5" strokeWidth={2} />
          <span>{saving ? '保存中...' : '确定'}</span>
        </button>
      </div>
    </div>
  )
}

/**
 * 远端 `/models` 自动拉取结果面板：
 * 支持按关键词筛选、全选未添加项并一键批量导入到当前兼容服务下。
 */
export function ModelDiscoveryPanel({
  loading,
  error,
  discovered,
  existingModelIds,
  onClose,
  onAddSelected
}: {
  loading: boolean
  error: string | null
  discovered: readonly DiscoveredModel[]
  existingModelIds: ReadonlySet<string>
  onClose: () => void
  onAddSelected: (models: CustomProviderModel[]) => void
}): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return discovered
    return discovered.filter(
      (m) => m.id.toLowerCase().includes(q) || (m.name?.toLowerCase().includes(q) ?? false)
    )
  }, [discovered, query])

  const selectableFiltered = useMemo(
    () => filtered.filter((m) => !existingModelIds.has(m.id)),
    [filtered, existingModelIds]
  )

  const toggle = (id: string): void => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const selectAllFiltered = (): void => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      for (const m of selectableFiltered) next.add(m.id)
      return next
    })
  }

  const clearSelection = (): void => {
    setSelectedIds(new Set())
  }

  const handleConfirm = (): void => {
    const picked = discovered
      .filter((m) => selectedIds.has(m.id) && !existingModelIds.has(m.id))
      .map(discoveredToCustomModel)
    if (picked.length > 0) {
      onAddSelected(picked)
    }
  }

  return (
    <div className="tewio-fade-in-soft space-y-3 rounded-panel border border-card bg-sidebar p-3.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-ui font-semibold text-fg">
          <Sparkles className="h-3.5 w-3.5 text-fg-secondary" />
          <span>自动获取模型</span>
          {!loading && discovered.length > 0 && (
            <span className="font-normal text-caption text-fg-muted">
              （共 {discovered.length} 个）
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-chip text-fg-muted hover:bg-hover hover:text-fg"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-6 text-ui text-fg-secondary">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>正在请求远端 /models 接口...</span>
        </div>
      ) : error ? (
        <div className="rounded-control border border-danger/25 bg-danger/6 px-3 py-2 text-caption text-danger select-text">
          {error}
        </div>
      ) : discovered.length === 0 ? (
        <div className="py-5 text-center text-caption text-fg-muted">
          远端接口未返回可用模型，请手动添加 Model ID
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex min-w-[180px] flex-1 items-center gap-2 rounded-control border border-card bg-surface px-2.5 py-1">
              <Search className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
              <input
                type="text"
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="筛选模型 ID 或名称..."
                className="w-full bg-transparent text-caption text-fg placeholder:text-fg-muted focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="text-fg-muted hover:text-fg"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={selectAllFiltered}
              disabled={selectableFiltered.length === 0}
              className="cursor-pointer rounded-control border border-card bg-surface px-2.5 py-1 text-caption text-fg-secondary hover:bg-hover hover:text-fg disabled:opacity-45"
            >
              全选当前
            </button>
            {selectedIds.size > 0 && (
              <button
                type="button"
                onClick={clearSelection}
                className="cursor-pointer rounded-control px-2 py-1 text-caption text-fg-muted hover:text-fg"
              >
                清空
              </button>
            )}
          </div>

          <div className="max-h-[210px] space-y-1 overflow-y-auto pr-0.5">
            {filtered.map((m) => {
              const alreadyAdded = existingModelIds.has(m.id)
              const checked = selectedIds.has(m.id)
              const ctx = formatContextLimit(m.context_limit)
              return (
                <label
                  key={m.id}
                  className={cn(
                    'flex items-center justify-between gap-3 rounded-control border px-2.5 py-1.5 text-ui transition-colors',
                    alreadyAdded
                      ? 'cursor-default border-transparent bg-subtle/40 opacity-60'
                      : checked
                        ? 'cursor-pointer border-accent/30 bg-surface'
                        : 'cursor-pointer border-transparent hover:bg-surface'
                  )}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <input
                      type="checkbox"
                      disabled={alreadyAdded}
                      checked={alreadyAdded || checked}
                      onChange={() => toggle(m.id)}
                      className="h-3.5 w-3.5 shrink-0 accent-accent"
                    />
                    <span className="min-w-0">
                      <span className="block truncate font-mono text-code text-fg">{m.id}</span>
                      {(m.name || ctx) && (
                        <span className="block truncate text-caption text-fg-muted">
                          {[m.name, ctx ? `上下文 ${ctx}` : null].filter(Boolean).join(' · ')}
                        </span>
                      )}
                    </span>
                  </span>

                  {alreadyAdded && (
                    <span className="shrink-0 rounded-full bg-subtle px-2 py-0.5 text-caption text-fg-muted">
                      已添加
                    </span>
                  )}
                </label>
              )
            })}
          </div>

          <div className="flex items-center justify-between gap-2 border-t border-hairline pt-2.5">
            <span className="text-caption text-fg-muted">
              已选 {selectedIds.size} 个模型（添加后可单独微调各模型选项）
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="h-7 cursor-pointer rounded-control border border-card bg-surface px-3 text-caption font-medium text-fg-secondary hover:bg-hover"
              >
                关闭
              </button>
              <button
                type="button"
                disabled={selectedIds.size === 0}
                onClick={handleConfirm}
                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-control bg-accent px-3 text-caption font-medium text-accent-fg hover:opacity-90 disabled:opacity-45"
              >
                <Check className="h-3.5 w-3.5" strokeWidth={2} />
                <span>添加所选 ({selectedIds.size})</span>
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  )
}

/**
 * 自定义兼容服务的连接信息表单（名称、ID、Base URL、API 协议与三态共用 API Key）。
 * 新增与编辑已存自定义服务时共用此组件。
 */
export function CustomProviderConnectionFields({
  draft,
  onChange
}: {
  draft: CustomProviderFormDraft
  onChange: (next: CustomProviderFormDraft) => void
}): React.JSX.Element {
  const [showKey, setShowKey] = useState(false)
  const isEditing = draft.originalId !== null
  const isRenamingWithSavedKey =
    isEditing &&
    draft.id.trim() !== draft.originalId &&
    draft.hasApiKey &&
    draft.apiKeyAction === 'keep'

  const patch = (partial: Partial<CustomProviderFormDraft>): void => {
    onChange({ ...draft, ...partial })
  }

  return (
    <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
      <Field label="供应商名称" required>
        <input
          type="text"
          autoFocus
          placeholder="例如 公司网关 / 本地 Ollama"
          value={draft.name}
          onChange={(e) => patch({ name: e.target.value })}
          className="w-full rounded-control border border-card bg-surface px-3 py-1.5 text-ui text-fg placeholder:text-fg-muted focus:border-accent/40 focus:outline-none"
        />
      </Field>

      <Field label="供应商 ID（可选，自动生成）">
        <input
          type="text"
          placeholder="例如 company-gateway"
          value={draft.id}
          onChange={(e) => patch({ id: e.target.value })}
          className="w-full rounded-control border border-card bg-surface px-3 py-1.5 font-mono text-code text-fg placeholder:font-sans placeholder:text-fg-muted focus:border-accent/40 focus:outline-none"
        />
        {isRenamingWithSavedKey && (
          <p className="mt-1 text-caption text-warning">
            修改 ID 时不会自动迁移原 API Key，请在下方重新输入或选择清除。
          </p>
        )}
      </Field>

      <Field label="Base URL" required>
        <input
          type="text"
          placeholder="https://api.example.com/v1"
          value={draft.baseUrl}
          onChange={(e) => patch({ baseUrl: e.target.value })}
          className="w-full rounded-control border border-card bg-surface px-3 py-1.5 font-mono text-code text-fg placeholder:font-sans placeholder:text-fg-muted focus:border-accent/40 focus:outline-none"
        />
      </Field>

      <Field label="API 协议">
        <ProtocolSelectDropdown
          value={draft.apiProtocol}
          onChange={(next) => patch({ apiProtocol: next })}
        />
      </Field>

      <div className="sm:col-span-2">
        <Field
          label={
            draft.hasApiKey && draft.apiKeyAction === 'keep'
              ? 'API Key（已保存，留空保持不变）'
              : draft.apiKeyAction === 'clear'
                ? 'API Key（保存时将清除已存密钥）'
                : 'API Key（可选，供该服务下全部模型共用）'
          }
        >
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <input
                type={showKey ? 'text' : 'password'}
                placeholder={draft.hasApiKey ? '••••••••••••' : 'sk-...'}
                value={draft.apiKeyInput}
                onChange={(e) =>
                  patch({
                    apiKeyInput: e.target.value,
                    apiKeyAction: e.target.value ? 'set' : 'keep'
                  })
                }
                className="w-full rounded-control border border-card bg-surface py-1.5 pl-3 pr-9 font-mono text-code text-fg placeholder:font-sans placeholder:text-fg-muted focus:border-accent/40 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowKey((prev) => !prev)}
                title={showKey ? '隐藏密钥' : '显示输入'}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-chip p-1 text-fg-muted hover:text-fg"
              >
                {showKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
            </div>
            {draft.hasApiKey && (
              <button
                type="button"
                onClick={() =>
                  patch({
                    apiKeyInput: '',
                    apiKeyAction: draft.apiKeyAction === 'clear' ? 'keep' : 'clear'
                  })
                }
                className={cn(
                  'h-[34px] shrink-0 cursor-pointer rounded-control border px-3 text-caption font-medium transition-colors',
                  draft.apiKeyAction === 'clear'
                    ? 'border-danger/35 bg-danger/8 text-danger'
                    : 'border-card bg-surface text-fg-secondary hover:bg-hover'
                )}
              >
                {draft.apiKeyAction === 'clear' ? '撤销清除' : '清除密钥'}
              </button>
            )}
          </div>
        </Field>
      </div>
    </div>
  )
}

const FOOTER_BTN =
  'cursor-pointer rounded-nested px-2 py-1 text-caption text-fg-secondary transition-colors hover:bg-menu-hover hover:text-fg'

/** 思考等级多选：勾选不收起，底部提供全选 / 清空 / 完成。 */
function ThinkingLevelsMultiSelect({
  selected,
  onChange
}: {
  selected: readonly ThinkingLevel[]
  onChange: (next: ThinkingLevel[]) => void
}): React.JSX.Element {
  const summary = formatThinkingLevelsSummary(selected)
  const allSelected = selected.length === THINKING_LEVEL_OPTIONS.length
  return (
    <MultiSelect
      aria-label="思考等级"
      selected={selected}
      options={THINKING_LEVEL_OPTIONS.map((o) => ({
        value: o.value,
        label: o.label,
        hint: o.value
      }))}
      onToggle={(v) => onChange(toggleThinkingLevel(selected, v))}
      summary={
        <span className={summary ? 'text-fg' : 'text-fg-muted'}>
          {summary ?? '不支持思考（点击选择）'}
        </span>
      }
      footer={
        <>
          <button
            type="button"
            className={FOOTER_BTN}
            onClick={() => onChange(allSelected ? [] : THINKING_LEVEL_OPTIONS.map((o) => o.value))}
          >
            {allSelected ? '清空' : '全选'}
          </button>
          <MultiSelectDone />
        </>
      }
    />
  )
}

/** 输入模态多选：文本为必选项，其余可自由勾选。 */
function InputModalitiesMultiSelect({
  selected,
  onChange
}: {
  selected: readonly InputModality[]
  onChange: (next: InputModality[]) => void
}): React.JSX.Element {
  const normalized = normalizeInputModalities(selected)
  const extraSummary = formatExtraInputModalitiesSummary(normalized)
  const allSelected = normalized.length === INPUT_MODALITY_OPTIONS.length
  return (
    <MultiSelect
      aria-label="输入模态"
      selected={normalized}
      options={INPUT_MODALITY_OPTIONS.map((o) => ({
        value: o.value,
        label: o.required ? `${o.label}（必选）` : o.label,
        hint: o.value,
        disabled: o.required
      }))}
      onToggle={(v) => onChange(toggleInputModality(normalized, v))}
      summary={extraSummary ? `文本 / ${extraSummary}` : '仅文本'}
      footer={
        <>
          <button
            type="button"
            className={FOOTER_BTN}
            onClick={() =>
              onChange(allSelected ? ['text'] : INPUT_MODALITY_OPTIONS.map((o) => o.value))
            }
          >
            {allSelected ? '仅文本' : '全选'}
          </button>
          <MultiSelectDone />
        </>
      }
    />
  )
}

/** API 协议单选。 */
function ProtocolSelectDropdown({
  value,
  onChange
}: {
  value: ApiProtocol
  onChange: (next: ApiProtocol) => void
}): React.JSX.Element {
  return (
    <Select
      aria-label="API 协议"
      value={value}
      onChange={onChange}
      options={API_PROTOCOL_OPTIONS.map((o) => ({ value: o.value, label: o.label, hint: o.value }))}
    />
  )
}

function Field({
  label,
  required = false,
  children
}: {
  label: string
  required?: boolean
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="space-y-1">
      <div className="text-caption font-medium text-fg-secondary">
        {label}
        {required && <span className="ml-0.5 text-danger">*</span>}
      </div>
      {children}
    </div>
  )
}
