import { toast } from '@renderer/ui/toast'
import { desktop } from '@renderer/sdk/desktop-bridge'
import { useNavigationStore } from '@renderer/stores/navigation-store'
import { useMissingWorkspaces, useWorkspaceStore } from '@renderer/stores/workspace-store'
import { useMemo, useState } from 'react'
import {
  Folder,
  FolderOpen,
  FolderPlus,
  SquarePen,
  AlertCircle,
  Loader2,
  Circle
} from 'lucide-react'
import type { SessionSummary } from '@renderer/sdk/runtime-types'
import { useSessionStore } from '@renderer/stores/session-store'
import { AnimatedTitle } from '@renderer/ui/AnimatedTitle'
import { cn } from '@renderer/ui/cn'
import { SessionActions } from './SessionActions'
function baseName(dirPath: string): string {
  const parts = dirPath.replace(/[\\/]+$/, '').split(/[\\/]/)
  return parts[parts.length - 1] || dirPath
}

/** 项目导航与最近任务共用同一组会话筛选结果。 */
export function ProjectList({
  searchQuery,
  unread
}: {
  searchQuery: string
  unread: Set<string>
}): React.JSX.Element {
  const activePageId = useNavigationStore((s) => s.activePageId)
  const missingDirs = useMissingWorkspaces()
  const savedWorkspaces = useWorkspaceStore((s) => s.savedWorkspaces)
  const addWorkspace = useWorkspaceStore((s) => s.addWorkspace)
  const selectedWorkspaceDir = useWorkspaceStore((s) => s.selectedWorkspaceDir)
  const setSelectedWorkspace = useWorkspaceStore((s) => s.setSelectedWorkspace)
  const sessions = useSessionStore((s) => s.sessions)
  const activeSessionId = useSessionStore((s) => s.activeSessionId)
  const openSession = useSessionStore((s) => s.openSession)
  const startNewTask = useSessionStore((s) => s.startNewTask)
  const [collapsedDirs, setCollapsedDirs] = useState<Record<string, boolean>>({})
  const filteredSessions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return sessions
    return sessions.filter(
      (s) => s.title.toLowerCase().includes(q) || s.workspace_dir.toLowerCase().includes(q)
    )
  }, [sessions, searchQuery])

  const groupedByWorkspace = useMemo(() => {
    const map = new Map<string, SessionSummary[]>()
    for (const dir of savedWorkspaces) {
      map.set(dir, [])
    }
    for (const s of filteredSessions) {
      if (!s.workspace_dir) continue
      const existing = map.get(s.workspace_dir) ?? []
      existing.push(s)
      map.set(s.workspace_dir, existing)
    }
    return Array.from(map.entries())
  }, [savedWorkspaces, filteredSessions])

  const handlePickProject = async (): Promise<void> => {
    const dir = await desktop().pickWorkspaceDirectory()
    if (dir) {
      addWorkspace(dir)
    }
  }

  const toggleProjectDir = (dir: string): void => {
    setCollapsedDirs((prev) => ({ ...prev, [dir]: !prev[dir] }))
  }
  return (
    <>
      {/* Projects section */}
      <div className="flex items-center justify-between px-2 pb-1 pt-0.5">
        <span className="text-label font-medium text-fg-muted">项目</span>
        <button
          type="button"
          onClick={() => void handlePickProject().catch(toast.error)}
          title="添加本地项目目录"
          aria-label="添加本地项目目录"
          className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-control text-fg-muted transition-colors hover:bg-hover hover:text-fg"
        >
          <FolderPlus size={14} strokeWidth={1.7} />
        </button>
      </div>

      <div className="space-y-1">
        {groupedByWorkspace.length === 0 ? (
          <button
            type="button"
            onClick={() => void handlePickProject().catch(toast.error)}
            className="flex w-full items-center gap-2 rounded-control px-2 py-1.5 text-ui text-fg-muted transition-colors hover:bg-hover hover:text-fg-secondary"
          >
            <FolderPlus className="h-4 w-4" />
            <span>添加项目目录...</span>
          </button>
        ) : (
          groupedByWorkspace.map(([dir, dirSessions]) => {
            const missing = missingDirs.has(dir)
            const isCollapsed = Boolean(collapsedDirs[dir])
            const isExpanded = !isCollapsed && dirSessions.length > 0
            const isSelectedDir = selectedWorkspaceDir === dir && activeSessionId === null
            const FolderIcon = isExpanded ? FolderOpen : Folder
            return (
              <div key={dir}>
                <div
                  className={cn(
                    'group/project flex items-center gap-1 rounded-control px-2 py-1.5 text-ui font-medium',
                    isSelectedDir ? 'bg-hover text-fg' : 'text-fg/85 hover:bg-hover hover:text-fg'
                  )}
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (dirSessions.length > 0) {
                        toggleProjectDir(dir)
                        return
                      }
                      setSelectedWorkspace(dir)
                      startNewTask()
                    }}
                    title={missing ? '项目目录不存在 · ' + dir : dir}
                    disabled={missing && !dirSessions.length}
                    className={cn(
                      'flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left disabled:cursor-default',
                      missing && 'text-fg-muted'
                    )}
                  >
                    <FolderIcon
                      className={cn('h-4 w-4 shrink-0', !missing && 'text-fg-secondary')}
                      strokeWidth={1.75}
                    />
                    <span className="truncate">{baseName(dir)}</span>
                  </button>
                  <button
                    type="button"
                    disabled={missing}
                    onClick={() => {
                      setCollapsedDirs((prev) => (prev[dir] ? { ...prev, [dir]: false } : prev))
                      setSelectedWorkspace(dir)
                      startNewTask()
                    }}
                    title={`在 ${baseName(dir)} 中新建会话`}
                    aria-label={`在 ${baseName(dir)} 中新建会话`}
                    className="inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-chip text-fg-muted opacity-0 transition-all disabled:invisible group-hover/project:opacity-100 hover:bg-black/[0.06] hover:text-fg focus-visible:opacity-100"
                  >
                    <SquarePen size={14} strokeWidth={1.7} />
                  </button>
                </div>

                {dirSessions.length > 0 && (
                  <div
                    data-state={isCollapsed ? 'closed' : 'open'}
                    inert={isCollapsed || undefined}
                    aria-hidden={isCollapsed}
                    className="tewio-tree-disclosure"
                  >
                    <div className="min-h-0 overflow-hidden">
                      <div className="tewio-tree-disclosure-inner ml-4 mt-0.5 space-y-0.5 border-l border-card pl-2">
                        {dirSessions.map((s) => (
                          <SessionRow
                            key={s.session_id}
                            session={s}
                            unread={unread.has(s.session_id)}
                            active={activePageId === 'chat' && activeSessionId === s.session_id}
                            onSelect={() => void openSession(s)}
                          />
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>

      {/* Recent tasks section */}
      {filteredSessions.length > 0 && (
        <div className="mt-5">
          <div className="px-2 pb-1 text-label font-medium text-fg-muted">最近任务</div>
          <div className="space-y-0.5">
            {filteredSessions.slice(0, 6).map((s) => (
              <SessionRow
                key={`recent-${s.session_id}`}
                session={s}
                unread={unread.has(s.session_id)}
                active={activePageId === 'chat' && activeSessionId === s.session_id}
                showBullet
                onSelect={() => void openSession(s)}
              />
            ))}
          </div>
        </div>
      )}
    </>
  )
}
function SessionRow({
  session,
  unread,
  active,
  showBullet = false,
  onSelect
}: {
  session: SessionSummary
  unread: boolean
  active: boolean
  showBullet?: boolean
  onSelect: () => void
}): React.JSX.Element {
  return (
    <SessionActions session={session}>
      <button
        type="button"
        onClick={onSelect}
        className={cn(
          'flex w-full items-center justify-between gap-2 rounded-control px-2 py-1.5 text-left text-ui data-[state=open]:bg-hover',
          active ? 'bg-active font-medium text-fg' : 'font-medium text-fg/90 hover:bg-hover'
        )}
      >
        <span className="flex min-w-0 flex-1 items-center gap-2">
          {showBullet && <Circle className="h-2.5 w-2.5 shrink-0 text-fg-muted" strokeWidth={2} />}
          <AnimatedTitle title={session.title} />
        </span>
        {session.status === 'running' && (
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-brand" />
        )}
        {session.status === 'waiting_interaction' && (
          <span title="等待你的确认或输入" className="h-2 w-2 shrink-0 rounded-full bg-warning" />
        )}
        {unread && session.status === 'failed' && (
          <AlertCircle aria-label="未读错误" className="h-3.5 w-3.5 shrink-0 text-danger" />
        )}
      </button>
    </SessionActions>
  )
}
