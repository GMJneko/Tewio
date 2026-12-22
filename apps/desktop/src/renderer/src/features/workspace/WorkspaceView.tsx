import { useEffect, useLayoutEffect, useState } from 'react'
import { ChevronRight, Folder, FolderOpen, Loader2, RefreshCw } from 'lucide-react'
import type { WorkspaceFileEntry } from '@shared/ipc-contracts'
import type { SidebarViewProps } from '@renderer/shell/contracts'
import { desktop } from '@renderer/sdk/desktop-bridge'
import {
  openWorkspaceInApp,
  setWorkspaceMissing,
  useWorkspaceMissing
} from '@renderer/stores/workspace-store'
import { refreshGit } from '@renderer/stores/git-store'
import { openTab } from '@renderer/stores/sidebar-store'
import { fileName, type SidebarTab } from '@shared/inspector'
import { FileTypeIcon } from '@renderer/ui/FileTypeIcon'
import { InlineNotice } from '@renderer/ui/InlineNotice'
import { cn } from '@renderer/ui/cn'
import { toast } from '@renderer/ui/toast'

import { toolbarClass, actionClass } from './toolbar'
// 跟随标签存活，目录内容在重新打开时重新读取，不跨会话共享展开状态。
const expansion = new WeakMap<SidebarTab, ReadonlySet<string>>()
interface TreeProps {
  root: string
  expanded: ReadonlySet<string>
  toggle: (path: string) => void
}
/** 目录节点卸载后不再提交旧目录的枚举结果。 */
function useDirectory(root: string, path: string) {
  const [items, setItems] = useState<WorkspaceFileEntry[]>()
  const [error, setError] = useState('')
  useEffect(() => {
    let current = true
    void desktop()
      .listWorkspaceFiles(root, path)
      .then(
        (entries) => {
          if (!current) return
          if (entries === null) setWorkspaceMissing(root, true)
          else setItems(entries)
        },
        (err) => {
          if (current) setError(String(err))
        }
      )
    return () => {
      current = false
    }
  }, [root, path])
  return { items, error }
}

function Directory({
  root,
  path,
  level,
  expanded,
  toggle
}: TreeProps & { path: string; level: number }): React.JSX.Element {
  const { items, error } = useDirectory(root, path)
  if (error) return <InlineNotice message={error} />
  if (!items) return <Loader2 className="m-3 size-4 animate-spin" />
  if (!items.length)
    return (
      <div className="px-4 py-2 text-ui text-fg-muted" style={{ marginLeft: level * 14 }}>
        空目录
      </div>
    )
  return (
    <>
      {items.map((item) => {
        const open = item.isDirectory && expanded.has(item.relativePath)
        const Icon = open ? FolderOpen : Folder
        return (
          <div key={item.relativePath}>
            <button
              title={item.relativePath}
              className={cn(
                'flex w-full cursor-pointer items-center rounded-control py-1.5 pr-2.5 text-left font-mono text-code transition-colors hover:bg-hover',
                item.isDirectory ? 'gap-1.5 text-fg' : 'gap-2 text-fg-secondary hover:text-fg'
              )}
              style={{ paddingLeft: level * 14 + (item.isDirectory ? 10 : 28) }}
              aria-expanded={item.isDirectory ? open : undefined}
              onClick={() => {
                if (!item.isDirectory) {
                  openTab({ kind: 'file', path: item.relativePath, baseDir: root })
                  return
                }
                toggle(item.relativePath)
              }}
            >
              {item.isDirectory ? (
                <>
                  <ChevronRight
                    className={cn(
                      'tewio-chevron size-3.5 shrink-0 text-fg-muted',
                      open && 'rotate-90'
                    )}
                  />
                  <Icon className="size-4 shrink-0 text-directory-icon/85" strokeWidth={1.7} />
                </>
              ) : (
                <FileTypeIcon name={item.name} className="size-3.5" />
              )}
              <span className="truncate">{item.name}</span>
            </button>
            {open && (
              <Directory
                expanded={expanded}
                toggle={toggle}
                root={root}
                path={item.relativePath}
                level={level + 1}
              />
            )}
          </div>
        )
      })}
    </>
  )
}
export function WorkspaceView({ tab, workspaceDir }: SidebarViewProps): React.JSX.Element | null {
  const missing = useWorkspaceMissing(workspaceDir)
  const [epoch, setEpoch] = useState(0)
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(
    () => expansion.get(tab) ?? new Set()
  )
  useLayoutEffect(() => {
    expansion.set(tab, expanded)
  }, [expanded, tab])
  if (!workspaceDir) return null
  const toggle = (path: string): void => {
    const next = new Set(expanded)
    if (next.has(path)) next.delete(path)
    else next.add(path)
    setExpanded(next)
  }
  return (
    <>
      <div className={toolbarClass}>
        <div
          title={workspaceDir}
          className="flex min-w-0 flex-1 items-center gap-1.5 font-mono text-caption text-fg-secondary"
        >
          <FolderOpen className="size-3.5 shrink-0 text-directory-icon" strokeWidth={1.75} />
          <span className="max-w-1/2 shrink-0 truncate font-medium text-fg">
            {fileName(workspaceDir)}
          </span>
          <span className="truncate text-fg-muted">{workspaceDir}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            title="在系统文件管理器中打开"
            disabled={missing}
            className={actionClass}
            onClick={() => {
              void openWorkspaceInApp(workspaceDir, 'finder').catch(toast.error)
            }}
          >
            <FolderOpen className="size-3.5" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            title="刷新工作区目录"
            className={actionClass}
            onClick={() => {
              if (missing) refreshGit(workspaceDir)
              else setEpoch((n) => n + 1)
            }}
          >
            <RefreshCw className="size-3.5" strokeWidth={1.75} />
          </button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2 font-mono">
        {missing ? (
          <div className="p-4 text-ui text-fg-muted">项目目录不存在</div>
        ) : (
          <Directory
            key={epoch}
            root={workspaceDir}
            path=""
            level={0}
            expanded={expanded}
            toggle={toggle}
          />
        )}
      </div>
    </>
  )
}
