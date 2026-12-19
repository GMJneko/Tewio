import { Check, X } from 'lucide-react'
import { cn } from '@renderer/ui/cn'
import {
  formatExtraInputModalitiesSummary,
  type CustomModelFormDraft,
  INPUT_MODALITY_OPTIONS,
  formatThinkingLevelsSummary,
  normalizeInputModalities,
  toggleInputModality,
  toggleThinkingLevel
} from './model-forms'
import { MultiSelect, MultiSelectDone } from '@renderer/ui/primitives/MultiSelect'
import type { InputModality, ThinkingLevel } from '@renderer/sdk/runtime-types'
import { THINKING_LEVEL_OPTIONS } from '@renderer/sdk/model-format'
import { Field } from './Field'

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
