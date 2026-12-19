import { useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, Search } from 'lucide-react'
import type { ProviderInfo } from '@renderer/sdk/runtime-types'
import { cn } from '@renderer/ui/cn'
import { MENU_CLASSES } from '@renderer/ui/menu-styles'
import { Popover, PopoverAnchor, PopoverContent } from '@renderer/ui/primitives/Popover'
import { filterAndRankProviders } from './model-forms'

/** 供应商下拉菜单单次渲染的最大候选数，避免 330+ 项全量挂载造成卡顿。 */
const DROPDOWN_MAX_ITEMS = 60

/** 「添加供应商」面板当前的选中态：未选 / 内置供应商 / 自定义兼容服务。 */
export type AddPanelSelection =
  { kind: 'none' } | { kind: 'builtin'; provider: ProviderInfo } | { kind: 'custom' }
/**
 * 可搜索供应商下拉：输入框作为 Popover 锚点，弹出层复用 `.tewio-menu` 动画；
 * 点击外部 / Esc 关闭交给 Radix，焦点始终保留在输入框。
 */
export function ProviderCombobox({
  providers,
  selection,
  onSelect
}: {
  providers: readonly ProviderInfo[]
  selection: AddPanelSelection
  onSelect: (next: AddPanelSelection) => void
}): React.JSX.Element {
  const anchorRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  const [open, setOpenState] = useState(false)
  const [query, setQuery] = useState('')
  const [highlightedIdx, setHighlightedIdx] = useState(0)

  const ranked = useMemo(() => filterAndRankProviders(providers, query), [providers, query])
  const visible = useMemo(() => ranked.slice(0, DROPDOWN_MAX_ITEMS), [ranked])

  const setOpen = (next: boolean): void => {
    setOpenState(next)
    if (next) {
      setHighlightedIdx(0)
    } else {
      setQuery('')
      if (document.activeElement === inputRef.current) {
        inputRef.current?.blur()
      }
    }
  }

  const selectedDisplayText =
    selection.kind === 'builtin'
      ? selection.provider.name
      : selection.kind === 'custom'
        ? '自定义 / OpenAI 兼容服务'
        : ''

  const pick = (next: AddPanelSelection): void => {
    setOpen(false)
    onSelect(next)
  }

  const clampedHighlight = visible.length > 0 ? Math.min(highlightedIdx, visible.length - 1) : -1

  const scrollOptionIntoView = (idx: number): void => {
    const item = listRef.current?.querySelector<HTMLElement>(`[data-option-idx="${idx}"]`)
    item?.scrollIntoView({ block: 'nearest' })
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        setOpen(true)
      }
      return
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (visible.length === 0) return
      const nextIdx = (clampedHighlight + 1) % visible.length
      setHighlightedIdx(nextIdx)
      scrollOptionIntoView(nextIdx)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      if (visible.length === 0) return
      const nextIdx = (clampedHighlight - 1 + visible.length) % visible.length
      setHighlightedIdx(nextIdx)
      scrollOptionIntoView(nextIdx)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const target = clampedHighlight >= 0 ? visible[clampedHighlight] : undefined
      if (target) pick({ kind: 'builtin', provider: target })
    }
  }

  const itemClass = (active: boolean, highlighted = false): string =>
    cn(
      MENU_CLASSES.itemBase,
      'w-full gap-3 text-left',
      active
        ? 'bg-menu-hover font-medium text-fg'
        : highlighted
          ? 'bg-menu-hover text-fg'
          : 'text-menu-ink hover:bg-menu-hover'
    )

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <div className="space-y-1.5">
        <div className="text-caption font-medium text-fg-secondary">供应商</div>
        <PopoverAnchor asChild>
          <div
            ref={anchorRef}
            onClick={() => {
              if (!open) setOpen(true)
              inputRef.current?.focus()
            }}
            className={cn(
              'flex h-10 items-center gap-2 rounded-control border bg-canvas px-3 transition-colors',
              open
                ? 'cursor-text border-accent/45 ring-2 ring-accent/8'
                : 'cursor-pointer border-card hover:border-accent/25'
            )}
          >
            <Search className="h-4 w-4 shrink-0 text-fg-muted" strokeWidth={1.75} />
            <input
              ref={inputRef}
              type="text"
              role="combobox"
              aria-expanded={open}
              readOnly={!open}
              value={open ? query : selectedDisplayText}
              placeholder={
                selectedDisplayText || '请选择或搜索内置供应商（如 DeepSeek、OpenAI）...'
              }
              onChange={(e) => {
                setQuery(e.target.value)
                setHighlightedIdx(0)
                if (!open) setOpenState(true)
              }}
              onKeyDown={handleKeyDown}
              className={cn(
                'w-full bg-transparent text-ui text-fg placeholder:text-fg-muted focus:outline-none',
                open ? 'cursor-text' : 'cursor-pointer select-none'
              )}
            />
            <button
              type="button"
              tabIndex={-1}
              aria-label={open ? '收起供应商列表' : '展开供应商列表'}
              onClick={(e) => {
                if (!open) return
                e.stopPropagation()
                setOpen(false)
              }}
              className="inline-flex shrink-0 cursor-pointer items-center justify-center text-fg-muted hover:text-fg"
            >
              <ChevronDown
                className={cn('tewio-chevron h-4 w-4', open && 'rotate-180')}
                strokeWidth={1.75}
              />
            </button>
          </div>
        </PopoverAnchor>
      </div>

      <PopoverContent
        align="start"
        className="w-[var(--radix-popover-trigger-width)] p-0"
        onOpenAutoFocus={(e) => e.preventDefault()}
        onInteractOutside={(e) => {
          if (anchorRef.current?.contains(e.target as Node)) e.preventDefault()
        }}
      >
        <div ref={listRef} className="max-h-[248px] overflow-y-auto concentric-p-1.5">
          {visible.length === 0 ? (
            <div className="px-3 py-5 text-center text-ui text-fg-muted">
              未找到匹配的内置供应商
            </div>
          ) : (
            visible.map((provider, idx) => {
              const isSelected =
                selection.kind === 'builtin' && selection.provider.id === provider.id
              const showSlug = provider.id.toLowerCase() !== provider.name.toLowerCase()
              return (
                <button
                  key={provider.id}
                  type="button"
                  data-option-idx={idx}
                  onMouseEnter={() => setHighlightedIdx(idx)}
                  onClick={() => pick({ kind: 'builtin', provider })}
                  className={itemClass(isSelected, idx === clampedHighlight)}
                >
                  <span className="flex min-w-0 items-baseline gap-2">
                    <span className="truncate">{provider.name}</span>
                    {showSlug && (
                      <span className="truncate font-mono text-caption text-fg-muted">
                        {provider.id}
                      </span>
                    )}
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    {provider.connected && (
                      <span className="rounded-full bg-surface px-2 py-0.5 text-caption text-fg-secondary ring-1 ring-hairline">
                        已连接
                      </span>
                    )}
                    {isSelected && <Check className="h-4 w-4 text-fg" strokeWidth={2} />}
                  </span>
                </button>
              )
            })
          )}
        </div>
        <div className="border-t border-hairline concentric-p-1.5">
          <button
            type="button"
            onClick={() => pick({ kind: 'custom' })}
            className={itemClass(selection.kind === 'custom')}
          >
            <span className="flex min-w-0 items-baseline gap-2">
              <span className="truncate">自定义 / OpenAI 兼容服务</span>
              <span className="truncate font-mono text-caption text-fg-muted">
                OpenAI / vLLM / Ollama
              </span>
            </span>
            {selection.kind === 'custom' && (
              <Check className="h-4 w-4 shrink-0 text-fg" strokeWidth={2} />
            )}
          </button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
