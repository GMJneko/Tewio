import { InlineNotice } from '@renderer/ui/InlineNotice'
import { useMemo, useState } from 'react'
import { Check, Search, X, Loader2, Sparkles } from 'lucide-react'
import type { CustomProviderModel, DiscoveredModel } from '@renderer/sdk/runtime-types'
import { cn } from '@renderer/ui/cn'
import { formatContextLimit, discoveredToCustomModel } from './model-forms'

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
        <InlineNotice message={error} />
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
