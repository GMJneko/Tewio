import { useProvidersStore } from '@renderer/stores/providers-store'
import { useState } from 'react'
import { Check, Eye, EyeOff, X } from 'lucide-react'
import { toast } from '@renderer/ui/toast'
import { ProviderCombobox, type AddPanelSelection } from './ProviderCombobox'
import { NewCustomProviderForm } from './NewCustomProviderForm'

export function AddProviderPanel({
  initial,
  saving,
  setSaving,
  closeAddPanel
}: {
  initial: AddPanelSelection
  saving: boolean
  setSaving: (value: boolean) => void
  closeAddPanel: () => void
}): React.JSX.Element {
  const providers = useProvidersStore((s) => s.providers)
  const connectProvider = useProvidersStore((s) => s.connectProvider)
  const [addSelection, setAddSelection] = useState<AddPanelSelection>(initial)
  const [providerApiKey, setProviderApiKey] = useState('')
  const [showProviderKey, setShowProviderKey] = useState(false)

  const handleSelectFromCombobox = (next: AddPanelSelection): void => {
    setAddSelection(next)
    setProviderApiKey('')
    setShowProviderKey(false)
  }
  const handleConnectBuiltin = async (): Promise<void> => {
    if (addSelection.kind !== 'builtin') return
    const key = providerApiKey.trim()
    if (!key) {
      toast.error('请输入 API Key')
      return
    }
    setSaving(true)
    try {
      const updated = await connectProvider(addSelection.provider.id, key)
      closeAddPanel()
      toast.success(`已连接 ${updated.name}（共 ${updated.models.length} 个可用模型）`)
    } catch (err) {
      toast.error(err)
    } finally {
      setSaving(false)
    }
  }
  return (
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
                {saving ? '连接中...' : addSelection.provider.connected ? '更新密钥' : '连接供应商'}
              </span>
            </button>
          </div>
        </form>
      )}

      {addSelection.kind === 'custom' && (
        <NewCustomProviderForm
          saving={saving}
          setSaving={setSaving}
          closeAddPanel={closeAddPanel}
        />
      )}
    </section>
  )
}
