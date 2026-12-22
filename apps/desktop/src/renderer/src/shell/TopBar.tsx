import { desktop } from '@renderer/sdk/desktop-bridge'
import { useNavigationStore } from '@renderer/stores/navigation-store'
import { useLayoutStore } from '@renderer/stores/layout-store'
import {
  openWorkspaceInApp,
  useWorkspaceMissing,
  useWorkspaceStore
} from '@renderer/stores/workspace-store'
import { DropdownMenu } from 'radix-ui'
import {
  ChevronDown,
  Code2,
  FolderOpen,
  Laptop,
  PanelLeft,
  PanelRight,
  Terminal
} from 'lucide-react'
import type { ExternalAppKind } from '@shared/ipc-contracts'
import { AnimatedTitle } from '@renderer/ui/AnimatedTitle'
import { cn } from '@renderer/ui/cn'
import { MenuContent, MenuItem } from '@renderer/ui/Menu'
import { toast } from '@renderer/ui/toast'
import { useSessionStore } from '@renderer/stores/session-store'
import { pageRegistry } from './registries'

const EXTERNAL_APPS: Array<{ id: ExternalAppKind; label: string }> = [
  { id: 'vscode', label: '在 VS Code 中打开' },
  { id: 'cursor', label: '在 Cursor 中打开' },
  { id: 'idea', label: '在 IntelliJ IDEA 中打开' },
  { id: 'terminal', label: '在终端中打开' },
  { id: 'finder', label: '在访达中显示' }
]

function FloatingCardIcon({ className }: { className?: string }): React.JSX.Element {
  return (
    <svg
      viewBox="0 0 18 18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <rect x="3.25" y="2.25" width="11.5" height="13.5" rx="3" />
      <line x1="6.5" y1="7" x2="11.5" y2="7" />
      <line x1="6.5" y1="10.75" x2="9.75" y2="10.75" />
    </svg>
  )
}

export function TopBar(): React.JSX.Element {
  const sidebarOpen = useLayoutStore((s) => s.sidebarOpen)
  const toggleSidebar = useLayoutStore((s) => s.toggleSidebar)
  const inspectorMode = useLayoutStore((s) => s.inspectorMode)
  const toggleFloatingInspector = useLayoutStore((s) => s.toggleFloatingInspector)
  const toggleRightPanel = useLayoutStore((s) => s.toggleRightPanel)
  const activePageId = useNavigationStore((s) => s.activePageId)
  const selectedWorkspaceDir = useWorkspaceStore((s) => s.selectedWorkspaceDir)

  const activeSessionId = useSessionStore((s) => s.activeSessionId)
  const activeWorkspaceDir = useSessionStore((s) => s.activeWorkspaceDir)
  const sessions = useSessionStore((s) => s.sessions)

  const activeSession = sessions.find((s) => s.session_id === activeSessionId) ?? null
  const activePage = pageRegistry.get(activePageId)
  const workspaceDir = activeWorkspaceDir || selectedWorkspaceDir
  const missing = useWorkspaceMissing(workspaceDir)
  const isMac = desktop().platform === 'darwin'
  const showChatHeader = activePageId === 'chat' && Boolean(activeSessionId)

  const handleOpenExternal = (app: ExternalAppKind): void => {
    if (!workspaceDir) return
    void openWorkspaceInApp(workspaceDir, app).catch(toast.error)
  }

  return (
    <header
      className={cn(
        'app-drag flex h-[52px] shrink-0 items-center justify-between border-b border-transparent px-4 select-none',
        !sidebarOpen && isMac ? 'pl-[84px]' : 'pl-4',
        showChatHeader && 'border-hairline/70'
      )}
    >
      {/* Left: sidebar toggle when collapsed + active title */}
      <div className="flex min-w-0 items-center gap-2">
        {!sidebarOpen && (
          <button
            type="button"
            onClick={toggleSidebar}
            title="展开侧边栏"
            className="app-no-drag inline-flex h-8 w-8 items-center justify-center rounded-control text-fg-secondary transition-colors hover:bg-hover hover:text-fg"
          >
            <PanelLeft className="h-[17px] w-[17px]" strokeWidth={1.65} />
          </button>
        )}

        {showChatHeader ? (
          <div className="flex min-w-0 items-center gap-2">
            <AnimatedTitle
              key={activeSessionId}
              title={activeSession?.title || '新任务'}
              className="text-ui font-medium text-fg"
            />
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-subtle px-2 py-0.5 text-caption text-fg-secondary">
              <Laptop className="h-3 w-3" strokeWidth={1.7} />
              本地
            </span>
          </div>
        ) : activePageId !== 'chat' && activePage ? (
          <div className="flex items-center gap-2 text-ui font-medium text-fg">
            <activePage.icon className="h-4 w-4 text-fg-secondary" strokeWidth={1.7} />
            <span>{activePage.title}</span>
          </div>
        ) : null}
      </div>

      {/* Right: Open external app + Inspector drawer toggle */}
      <div className="app-no-drag flex items-center gap-1.5">
        {showChatHeader && workspaceDir && (
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild disabled={missing}>
              <button
                type="button"
                title={missing ? '项目目录不存在' : undefined}
                className="group inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-control border border-hairline bg-surface px-2.5 text-ui text-fg transition-colors enabled:hover:bg-hover disabled:cursor-default disabled:text-fg-muted data-[state=open]:bg-hover"
              >
                <FolderOpen
                  className="h-4 w-4 text-fg-secondary group-disabled:text-fg-muted"
                  strokeWidth={1.7}
                />
                <span>打开位置</span>
                <ChevronDown className="tewio-chevron h-3.5 w-3.5 text-fg-muted group-data-[state=open]:rotate-180" />
              </button>
            </DropdownMenu.Trigger>
            <MenuContent align="end" className="min-w-[200px]">
              {EXTERNAL_APPS.map((item) => (
                <MenuItem
                  key={item.id}
                  onSelect={() => handleOpenExternal(item.id)}
                  icon={
                    item.id === 'terminal' ? (
                      <Terminal className="h-4 w-4" strokeWidth={1.65} />
                    ) : item.id === 'finder' ? (
                      <FolderOpen className="h-4 w-4" strokeWidth={1.65} />
                    ) : (
                      <Code2 className="h-4 w-4" strokeWidth={1.65} />
                    )
                  }
                  label={item.label}
                />
              ))}
            </MenuContent>
          </DropdownMenu.Root>
        )}

        {activePageId === 'chat' && Boolean(activeSessionId) && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={toggleFloatingInspector}
              title={inspectorMode === 'floating' ? '隐藏悬浮概览卡' : '显示悬浮概览卡'}
              className={cn(
                'inline-flex h-8 w-8 items-center justify-center rounded-control transition-all active:scale-95',
                inspectorMode === 'floating'
                  ? 'bg-hover text-fg'
                  : 'text-fg-secondary hover:bg-hover hover:text-fg'
              )}
            >
              <FloatingCardIcon className="h-[17px] w-[17px]" />
            </button>
            <button
              type="button"
              onClick={toggleRightPanel}
              title={inspectorMode === 'panel' ? '收起右侧详情边栏' : '展开右侧详情边栏'}
              className={cn(
                'inline-flex h-8 w-8 items-center justify-center rounded-control transition-all active:scale-95',
                inspectorMode === 'panel'
                  ? 'bg-hover text-fg'
                  : 'text-fg-secondary hover:bg-hover hover:text-fg'
              )}
            >
              <PanelRight className="h-4 w-4" strokeWidth={1.7} />
            </button>
          </div>
        )}
      </div>
    </header>
  )
}
