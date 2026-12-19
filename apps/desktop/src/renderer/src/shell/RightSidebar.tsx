/** 会话标签和空状态共用注册入口。收起不会关闭标签。 */
import { ChevronRight, X } from 'lucide-react'
import type { SidebarTab } from '@shared/inspector'
import { emptyGroup, openTab, report, useSidebar } from '@renderer/stores/sidebar-store'
import { cn } from '@renderer/ui/cn'
import { SidebarTabBar } from './SidebarTabBar'
import { sidebarRegistry } from './registries'
export function RightSidebar({
  sessionId,
  workspaceDir
}: {
  sessionId: string
  workspaceDir: string | null
}): React.JSX.Element {
  const { tabs, activeId, error } = useSidebar((s) => s.get(sessionId) ?? emptyGroup)
  const active = tabs.find((t) => t.id === activeId)

  const entries = sidebarRegistry.list().filter((e) => e.id !== 'file')
  return (
    <>
      <SidebarTabBar
        sessionId={sessionId}
        workspaceDir={workspaceDir}
        tabs={tabs}
        activeId={activeId}
      />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-canvas">
        {error && (
          <div
            role="alert"
            className="flex items-center justify-between gap-2 break-all bg-subtle px-3 py-2 text-ui text-danger"
          >
            {error}
            <button
              className="inline-flex size-7 items-center justify-center rounded-control hover:bg-hover"
              title="隐藏错误"
              onClick={() => report(sessionId)}
            >
              <X className="size-4" />
            </button>
          </div>
        )}
        {active ? (
          <TabView key={active.id} tab={active} workspaceDir={workspaceDir} />
        ) : (
          <div className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto bg-canvas px-6 py-4">
            <div
              role="group"
              aria-label="侧栏启动页"
              className="my-auto w-full max-w-[340px] space-y-2.5"
            >
              {entries.map(
                ({ id, label, icon: Icon, iconClass }) =>
                  id !== 'file' && (
                    <button
                      key={id}
                      type="button"
                      disabled={!workspaceDir && id !== 'browser'}
                      className="group flex w-full cursor-pointer items-center gap-3 rounded-card border border-card/80 bg-surface px-4 py-4.5 text-left shadow-tab shadow-fg/3 transition-colors enabled:hover:border-card enabled:hover:bg-hover/40 enabled:active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-focus-ring disabled:cursor-not-allowed disabled:opacity-50"
                      onClick={() => openTab({ kind: id })}
                    >
                      <Icon className={cn('size-[17px] shrink-0', iconClass)} strokeWidth={1.75} />
                      <span className="min-w-0 flex-1 truncate text-nav font-medium text-fg">
                        {label}
                      </span>
                      <ChevronRight
                        className="size-4 shrink-0 text-fg-muted transition-transform group-enabled:group-hover:text-fg-secondary motion-safe:group-enabled:group-hover:translate-x-0.5"
                        strokeWidth={1.75}
                      />
                    </button>
                  )
              )}
            </div>
          </div>
        )}
      </div>
    </>
  )
}

function TabView({
  tab,
  workspaceDir
}: {
  tab: SidebarTab
  workspaceDir: string | null
}): React.JSX.Element {
  const View = sidebarRegistry.get(tab.kind)!.Component
  return <View tab={tab} workspaceDir={workspaceDir} />
}
