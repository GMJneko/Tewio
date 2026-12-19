import { desktop } from '@renderer/sdk/desktop-bridge'
import { useNavigationStore } from '@renderer/stores/navigation-store'
import { useLayoutStore } from '@renderer/stores/layout-store'
import { ProjectList } from './ProjectList'
import { Bell, Cloud, Laptop, PanelLeft, Search, X } from 'lucide-react'
import { useConnectionStore } from '@renderer/stores/connection-store'
import { useMemo, useState } from 'react'
import { useSessionNotifications } from '@renderer/stores/notification-store'
import { useSessionStore } from '@renderer/stores/session-store'
import { cn } from '@renderer/ui/cn'
import { ScrollArea } from '@renderer/ui/ScrollArea'
import type { WorkbenchContext } from './contracts'
import { getVisiblePages } from './registries'
export function Sidebar({ width }: { width: number }): React.JSX.Element {
  const activePageId = useNavigationStore((s) => s.activePageId)
  const setActivePage = useNavigationStore((s) => s.setActivePage)
  const toggleSidebar = useLayoutStore((s) => s.toggleSidebar)
  const setSettingsOpen = useNavigationStore((s) => s.setSettingsOpen)
  const setNotificationsOpen = useNavigationStore((s) => s.setNotificationsOpen)
  const [searchQuery, setSearchQuery] = useState<string | null>(null)
  const searchOpen = searchQuery !== null
  const activeSessionId = useSessionStore((s) => s.activeSessionId)
  const activeWorkspaceDir = useSessionStore((s) => s.activeWorkspaceDir)
  const connection = useConnectionStore((s) => s.connection)

  const [hostTab, setHostTab] = useState<'local' | 'cloud'>('local')

  const isMac = desktop().platform === 'darwin'

  const ctx: WorkbenchContext = useMemo(
    () => ({
      mode: 'local',
      activeSessionId,
      activeWorkspaceDir
    }),
    [activeSessionId, activeWorkspaceDir]
  )

  const primaryPages = useMemo(() => getVisiblePages(ctx, 'sidebar-primary'), [ctx])

  const { unread } = useSessionNotifications()
  const statusColor =
    connection?.status === 'ready' || connection?.status === 'attached'
      ? 'bg-success'
      : connection?.status === 'error'
        ? 'bg-danger'
        : 'bg-warning'

  return (
    <aside
      style={{ width }}
      className="flex h-full shrink-0 flex-col border-r border-hairline bg-sidebar select-none"
    >
      {/* Top utility bar: traffic lights + sidebar toggle + search icon */}
      <div
        className={cn(
          'app-drag flex h-[52px] shrink-0 items-center gap-1 pr-3',
          isMac ? 'pl-[84px]' : 'pl-4'
        )}
      >
        <div className="app-no-drag flex items-center gap-1">
          <button
            type="button"
            onClick={toggleSidebar}
            title="收起侧边栏"
            className="inline-flex h-8 w-8 items-center justify-center rounded-control text-fg-secondary transition-colors hover:bg-hover hover:text-fg"
          >
            <PanelLeft className="h-[17px] w-[17px]" strokeWidth={1.65} />
          </button>
          <button
            type="button"
            onClick={() => setSearchQuery(searchOpen ? null : '')}
            title="搜索会话"
            className={cn(
              'inline-flex h-8 w-8 items-center justify-center rounded-control transition-colors',
              searchOpen ? 'bg-active text-fg' : 'text-fg-secondary hover:bg-hover hover:text-fg'
            )}
          >
            <Search className="h-[17px] w-[17px]" strokeWidth={1.65} />
          </button>
        </div>
      </div>

      {/* Inline search input when active */}
      {searchOpen && (
        <div className="tewio-fade-in-soft px-3 pb-2">
          <div className="flex items-center gap-1.5 rounded-control border border-card bg-surface px-2.5 py-1">
            <Search className="h-3.5 w-3.5 text-fg-muted" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜索任务或项目..."
              autoFocus
              className="w-full bg-transparent text-ui text-fg placeholder:text-fg-muted focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="text-fg-muted hover:text-fg"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      <nav className="space-y-0.5 px-2.5 pb-3 pt-0.5">
        {primaryPages.map((page) => {
          const Icon = page.icon
          const isSelected = page.id !== 'chat' && activePageId === page.id
          return (
            <button
              key={page.id}
              type="button"
              onClick={() => {
                if (page.onSelect) {
                  page.onSelect()
                } else {
                  setActivePage(page.id)
                }
              }}
              className={cn(
                'flex w-full items-center gap-2.5 rounded-control px-2.5 py-1.5 text-nav font-medium transition-colors',
                isSelected ? 'bg-active text-fg' : 'text-fg hover:bg-hover'
              )}
            >
              <Icon size={16.5} className="shrink-0 text-fg/80" strokeWidth={1.7} />
              <span className="truncate">{page.title}</span>
            </button>
          )
        })}
      </nav>

      {/* Dual-mode Local | Cloud segmented toggle (Tewio core identity) */}
      <div className="px-3 pb-3 pt-1">
        <div className="relative inline-grid grid-cols-2 rounded-full bg-hover p-0.5">
          <span
            aria-hidden="true"
            className={cn(
              'pointer-events-none absolute bottom-0.5 left-0.5 top-0.5 w-[calc(50%-2px)] rounded-full bg-surface shadow-2xs transition-transform duration-200 ease-out',
              hostTab === 'cloud' ? 'translate-x-full' : 'translate-x-0'
            )}
          />
          <button
            type="button"
            onClick={() => setHostTab('local')}
            className={cn(
              'relative z-10 inline-flex items-center justify-center gap-1.5 rounded-full px-3 py-1 text-caption font-medium transition-colors duration-150',
              hostTab === 'local' ? 'text-fg' : 'text-fg-secondary hover:text-fg'
            )}
          >
            <Laptop className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span>本地</span>
          </button>
          <button
            type="button"
            onClick={() => setHostTab('cloud')}
            className={cn(
              'relative z-10 inline-flex items-center justify-center gap-1.5 rounded-full px-3 py-1 text-caption font-medium transition-colors duration-150',
              hostTab === 'cloud' ? 'text-fg' : 'text-fg-secondary hover:text-fg'
            )}
          >
            <Cloud className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span>云端</span>
          </button>
        </div>
      </div>

      {/* Scrollable Projects & Recent sessions list */}
      <ScrollArea className="flex-1 px-2.5 pb-3">
        {hostTab === 'cloud' ? (
          <div className="tewio-fade-in-soft mx-1 rounded-panel border border-dashed border-card bg-surface/70 p-4 text-center">
            <Cloud className="mx-auto h-5 w-5 text-fg-muted" strokeWidth={1.6} />
            <div className="mt-2 text-ui font-medium text-fg">云端托管模式</div>
            <p className="mt-1 text-caption text-fg-muted">
              接入企业控制面（Phase 2）后，可在此查看云端沙箱任务、团队共享会话并一键拉回本地。
            </p>
          </div>
        ) : (
          <ProjectList searchQuery={searchQuery ?? ''} unread={unread} />
        )}
      </ScrollArea>

      {/* Bottom footer: User/Settings on left + Bell notification icon on right */}
      <div className="flex items-center justify-between gap-2 border-t border-hairline px-3 py-2.5">
        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          title="打开工作台设置"
          className="flex min-w-0 flex-1 items-center gap-2.5 rounded-panel concentric-p-1 pr-2 text-left transition-colors hover:bg-hover"
        >
          <div className="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-nested bg-accent text-caption font-semibold text-accent-fg">
            T
            <span
              className={cn(
                'absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-sidebar',
                statusColor
              )}
            />
          </div>
          <span className="truncate text-ui font-medium text-fg">Tewio 工作台</span>
        </button>

        <button
          type="button"
          onClick={() => setNotificationsOpen(true)}
          title="待办与提醒"
          aria-label={unread.size ? `待办与提醒，${unread.size} 条未读` : '待办与提醒'}
          className="relative inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-control text-fg-secondary transition-colors hover:bg-hover hover:text-fg"
        >
          <Bell className="h-4 w-4" strokeWidth={1.7} />
          {unread.size > 0 && (
            <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-danger" />
          )}
        </button>
      </div>
    </aside>
  )
}
