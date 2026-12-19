import { useState } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { cn } from '@renderer/ui/cn'
import { type CustomProviderFormDraft, API_PROTOCOL_OPTIONS } from './model-forms'
import { Select } from '@renderer/ui/primitives/Select'
import type { ApiProtocol } from '@renderer/sdk/runtime-types'
import { Field } from './Field'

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
