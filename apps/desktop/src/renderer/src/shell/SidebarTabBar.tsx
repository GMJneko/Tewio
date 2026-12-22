import { useLayoutStore } from '@renderer/stores/layout-store'
/** 标签过多时仅滚动标签区，保留新建与收起入口。 */
import { useLayoutEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Compass, Plus, X } from 'lucide-react'
import { DropdownMenu } from 'radix-ui'
import { fileName, type SidebarTab } from '@shared/inspector'
import { closeTab, openTab, selectTab } from '@renderer/stores/sidebar-store'
import { useWorkspaceMissing } from '@renderer/stores/workspace-store'
import { cn } from '@renderer/ui/cn'
import { FileTypeIcon } from '@renderer/ui/FileTypeIcon'
import { MenuContent, MenuItem } from '@renderer/ui/Menu'
import { sidebarLaunchers, sidebarRegistry } from './registries'

function labelFor(tab: SidebarTab, root: string | null): string {
  switch (tab.kind) {
    case 'file':
      return fileName(tab.fileKey)
    case 'side-chat':
      return 'Side Chat'
    case 'workspace':
      return root ? fileName(root) : '当前工作区'
    case 'diff':
      return '工作区变更'
    case 'browser':
      return tab.page?.title || tab.page?.url || '浏览器'
  }
}
const actionClass =
  'inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-control text-fg-secondary transition-colors hover:bg-hover hover:text-fg'
const tabClass =
  'group flex h-8 min-w-[144px] max-w-[220px] shrink-0 items-center gap-2 rounded-control border pr-2 pl-3 text-ui font-medium select-none'
const selectedClass = 'border-card/70 bg-active text-fg'
function behavior(): ScrollBehavior {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
}

export function SidebarTabBar({
  sessionId,
  workspaceDir,
  tabs,
  activeId
}: {
  sessionId: string
  workspaceDir: string | null
  tabs: SidebarTab[]
  activeId: string | null
}): React.JSX.Element {
  const missing = useWorkspaceMissing(workspaceDir)
  const strip = useRef<HTMLDivElement>(null)
  const [left, setLeft] = useState(false)
  const [right, setRight] = useState(false)
  useLayoutEffect(() => {
    const el = strip.current!
    const sync = (): void => {
      setLeft(el.scrollLeft > 2)
      setRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 2)
    }
    const observer = new ResizeObserver(sync)
    observer.observe(el)
    for (const item of el.children) observer.observe(item)
    el.addEventListener('scroll', sync)
    el.querySelector('[aria-selected=true]')?.parentElement?.scrollIntoView({
      behavior: behavior(),
      inline: 'nearest',
      block: 'nearest'
    })
    return () => {
      observer.disconnect()
      el.removeEventListener('scroll', sync)
    }
  }, [activeId, tabs.length])
  const arrow = (direction: -1 | 1): React.JSX.Element => {
    const Icon = direction === -1 ? ChevronLeft : ChevronRight
    const title = direction === -1 ? '向左滑动标签' : '向右滑动标签'
    return (
      <div
        className={cn(
          'pointer-events-none absolute inset-y-0 flex items-center from-surface via-surface/90 to-transparent',
          direction === -1
            ? 'left-0 bg-linear-to-r pr-3 pl-0.5'
            : 'right-0 bg-linear-to-l pr-0.5 pl-3'
        )}
      >
        <button
          type="button"
          title={title}
          aria-label={title}
          onClick={() => strip.current?.scrollBy({ left: direction * 200, behavior: behavior() })}
          className="pointer-events-auto inline-flex size-6 cursor-pointer items-center justify-center rounded-full border border-card/80 bg-surface text-fg-secondary shadow-tab transition-colors hover:bg-hover hover:text-fg"
        >
          <Icon className="size-3.5" strokeWidth={2} />
        </button>
      </div>
    )
  }
  return (
    <div className="flex h-[46px] shrink-0 items-center justify-between gap-1 border-b border-hairline px-2">
      <div className="flex min-w-0 flex-1 items-center gap-1">
        {!tabs.length && (
          <span className={cn(tabClass, selectedClass, 'gap-1.5')}>
            <Compass className="size-3.5 text-fg-secondary" strokeWidth={1.7} />
            新标签页
          </span>
        )}
        <div className="relative flex min-w-0 max-w-full flex-initial items-center">
          <div
            ref={strip}
            role="tablist"
            aria-label="侧边栏标签"
            onWheel={(event) => {
              const el = event.currentTarget
              if (
                Math.abs(event.deltaY) > Math.abs(event.deltaX) &&
                el.scrollWidth > el.clientWidth
              )
                el.scrollLeft += event.deltaY
            }}
            className="flex min-w-0 items-center gap-1 overflow-x-auto py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {tabs.map((tab) => {
              const { icon: Icon, iconClass } = sidebarRegistry.get(tab.kind)!
              const active = tab.id === activeId
              const label = labelFor(tab, workspaceDir)
              const close = (): void => {
                void closeTab(sessionId, tab.id)
              }
              return (
                <div
                  key={tab.id}
                  onAuxClick={(event) => {
                    if (event.button === 1) {
                      event.preventDefault()
                      close()
                    }
                  }}
                  className={cn(
                    tabClass,
                    active
                      ? selectedClass
                      : 'border-transparent text-fg-secondary hover:bg-subtle hover:text-fg'
                  )}
                >
                  <button
                    role="tab"
                    aria-selected={active}
                    type="button"
                    onClick={() => selectTab(sessionId, tab.id)}
                    title={
                      tab.kind === 'side-chat'
                        ? tab.excerpt
                        : tab.kind === 'file'
                          ? tab.fileKey
                          : tab.kind === 'browser'
                            ? tab.page?.url || label
                            : (workspaceDir ?? label)
                    }
                    className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left"
                  >
                    {tab.kind === 'file' ? (
                      <FileTypeIcon name={label} className="size-3.5" />
                    ) : (
                      <Icon className={cn('size-3.5 shrink-0', iconClass)} strokeWidth={1.8} />
                    )}
                    <span className="truncate">{label}</span>
                  </button>
                  <button
                    type="button"
                    title={'关闭 ' + label}
                    aria-label={'关闭 ' + label}
                    onClick={close}
                    className={cn(
                      'inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-chip text-fg-muted transition-colors hover:bg-active hover:text-fg',
                      !active && 'opacity-70 group-hover:opacity-100'
                    )}
                  >
                    <X className="size-3" strokeWidth={1.9} />
                  </button>
                </div>
              )
            })}
          </div>
          {left && arrow(-1)}
          {right && arrow(1)}
        </div>
        <DropdownMenu.Root>
          <DropdownMenu.Trigger title="新建标签页" aria-label="新建标签页" className={actionClass}>
            <Plus className="size-4" strokeWidth={1.75} />
          </DropdownMenu.Trigger>
          <MenuContent align="end">
            {sidebarLaunchers().map(({ id, label, icon: Icon, iconClass }) => (
              <MenuItem
                key={id}
                label={label}
                icon={<Icon className={cn('size-4', iconClass)} />}
                disabled={(!workspaceDir || missing) && id !== 'browser'}
                onSelect={() => openTab({ kind: id })}
              />
            ))}
          </MenuContent>
        </DropdownMenu.Root>
      </div>
      <button
        type="button"
        className={cn(actionClass, 'text-fg-muted')}
        title="收起右侧边栏"
        aria-label="收起右侧边栏"
        onClick={() => useLayoutStore.getState().setInspectorMode('closed')}
      >
        <X className="size-4" />
      </button>
    </div>
  )
}
