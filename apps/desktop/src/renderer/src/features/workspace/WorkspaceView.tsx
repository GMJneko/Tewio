import { useEffect, useLayoutEffect, useState } from 'react'
import {
  ChevronRight,
  GitBranch,
  ExternalLink,
  Folder,
  FolderOpen,
  Loader2,
  RefreshCw
} from 'lucide-react'
import type { GitWorkspaceSummary, WorkspaceFileEntry } from '@shared/ipc-contracts'
import type { SidebarViewProps } from '@renderer/shell/contracts'
import { desktop } from '@renderer/sdk/desktop-bridge'
import { openTab } from '@renderer/stores/sidebar-store'
import { useGitStore, refreshGit } from '@renderer/stores/git-store'
import { fileName, type SidebarTab } from '@shared/inspector'
import { FileTypeIcon } from '@renderer/ui/FileTypeIcon'
import { cn } from '@renderer/ui/cn'

function DiffDetailView({
  workspaceDir,
  selectedPath,
  setSelectedPath,
  summary
}: {
  workspaceDir: string
  selectedPath: string | null
  setSelectedPath: (path: string) => void
  summary: GitWorkspaceSummary
}): React.JSX.Element {
  const [diffState, setDiffState] = useState<{ path: string | null; text: string }>({
    path: null,
    text: ''
  })

  useEffect(() => {
    if (!selectedPath) return
    let cancelled = false
    void desktop()
      .getGitFileDiff(workspaceDir, selectedPath)
      .then((text) => {
        if (!cancelled) setDiffState({ path: selectedPath, text })
      })
      .catch((err) => {
        if (!cancelled) setDiffState({ path: selectedPath, text: `无法读取 Diff: ${String(err)}` })
      })
    return () => {
      cancelled = true
    }
  }, [workspaceDir, selectedPath, summary])

  if (summary.files.length === 0) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-ui text-fg-muted">
        当前工作区没有未提交的变更
      </div>
    )
  }

  const loading = selectedPath !== null && diffState.path !== selectedPath

  return (
    <div className="flex h-full flex-col">
      <div className="max-h-[168px] shrink-0 overflow-y-auto border-b border-hairline bg-subtle/40 p-2">
        <div className="space-y-0.5">
          {summary.files.map((file) => (
            <button
              key={file.path}
              type="button"
              onClick={() => setSelectedPath(file.path)}
              className={cn(
                'flex w-full cursor-pointer items-center justify-between gap-2 rounded-control px-2.5 py-1.5 text-left text-ui transition-colors',
                selectedPath === file.path
                  ? 'bg-active font-medium text-fg'
                  : 'text-fg-secondary hover:bg-hover'
              )}
            >
              <span className="flex min-w-0 items-center gap-2">
                <span className="w-4 shrink-0 font-mono text-caption text-fg-muted">
                  {file.status}
                </span>
                <span className="truncate font-mono text-code">{file.path}</span>
              </span>
              <span className="flex shrink-0 items-center gap-1.5 font-mono text-caption">
                {file.additions > 0 && <span className="text-success">+{file.additions}</span>}
                {file.deletions > 0 && <span className="text-danger">-{file.deletions}</span>}
              </span>
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-auto bg-surface p-3 font-mono text-code select-text">
        {loading ? (
          <div className="flex items-center gap-2 text-ui text-fg-muted">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            <span>正在加载变更内容...</span>
          </div>
        ) : (
          diffState.text.split('\n').map((line, i) => {
            const isAdd = line.startsWith('+') && !line.startsWith('+++')
            const isDel = line.startsWith('-') && !line.startsWith('---')
            const isHunk = line.startsWith('@@')
            return (
              <div
                key={i}
                className={cn(
                  'whitespace-pre px-2',
                  isAdd && 'bg-diff-add text-diff-add-fg',
                  isDel && 'bg-diff-del text-diff-del-fg',
                  isHunk && 'bg-subtle text-fg-muted'
                )}
              >
                {line || ' '}
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}

const actionClass =
  'inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-control text-fg-secondary transition-colors hover:bg-hover hover:text-fg disabled:opacity-40'
const toolbarClass =
  'flex shrink-0 items-center justify-between gap-2 border-b border-hairline bg-surface px-3 py-1.5'

export function DiffView({ workspaceDir }: SidebarViewProps): React.JSX.Element {
  const { dir, summary, error, refreshing } = useGitStore()
  const [selection, setSelectedPath] = useState<string | null>(null)
  const selectedPath =
    summary?.files.find((f) => f.path === selection)?.path ?? summary?.files[0]?.path ?? null
  useEffect(() => {
    refreshGit(workspaceDir)
  }, [workspaceDir])
  const ready = !!workspaceDir && dir === workspaceDir
  return (
    <>
      <div className={toolbarClass}>
        <div className="flex min-w-0 items-center gap-2 text-caption text-fg-secondary">
          {ready && summary?.isGitRepo ? (
            <>
              <span className="inline-flex min-w-0 items-center gap-1 font-mono text-fg">
                <GitBranch className="size-3.5 shrink-0 text-fg-muted" strokeWidth={1.7} />
                <span className="truncate">{summary.branch || 'HEAD'}</span>
              </span>
              <span className="shrink-0 font-mono">
                <span className="text-success">+{summary.totalAdditions}</span>{' '}
                <span className="text-danger">-{summary.totalDeletions}</span>
              </span>
            </>
          ) : (
            <span>Git 变更</span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {ready && selectedPath && (
            <button
              type="button"
              onClick={() => openTab({ kind: 'file', path: selectedPath, baseDir: workspaceDir })}
              title={'打开 ' + selectedPath}
              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-control px-2 text-caption text-fg-secondary transition-colors hover:bg-hover hover:text-fg"
            >
              <ExternalLink className="size-3.5" strokeWidth={1.75} />
              打开文件
            </button>
          )}
          <button
            type="button"
            title="刷新 Git 变更"
            disabled={refreshing}
            onClick={() => refreshGit(workspaceDir)}
            className={actionClass}
          >
            <RefreshCw
              className={cn('size-3.5', refreshing && 'animate-spin')}
              strokeWidth={1.75}
            />
          </button>
        </div>
      </div>
      <div className="min-h-0 flex-1">
        {!ready || (!summary && !error) ? (
          <div className="flex h-full items-center justify-center gap-2 text-ui text-fg-muted">
            <Loader2 className="size-3.5 animate-spin" />
            正在检查工作区变更…
          </div>
        ) : error ? (
          <p role="alert" className="p-4 text-ui text-danger">
            {error}
          </p>
        ) : summary?.isGitRepo ? (
          <DiffDetailView
            workspaceDir={workspaceDir}
            summary={summary}
            selectedPath={selectedPath}
            setSelectedPath={setSelectedPath}
          />
        ) : (
          <div className="flex h-full items-center justify-center p-6 text-ui text-fg-muted">
            当前工作区不是 Git 仓库
          </div>
        )}
      </div>
    </>
  )
}

// 跟随标签存活，目录内容在重新打开时重新读取，不跨会话共享展开状态。
const expansion = new WeakMap<SidebarTab, ReadonlySet<string>>()
interface TreeProps {
  root: string
  expanded: ReadonlySet<string>
  toggle: (path: string) => void
}
function Directory({
  root,
  path,
  level,
  expanded,
  toggle
}: TreeProps & { path: string; level: number }): React.JSX.Element {
  const [items, setItems] = useState<WorkspaceFileEntry[]>()
  const [error, setError] = useState('')
  useEffect(() => {
    let current = true
    void desktop()
      .listWorkspaceFiles(root, path)
      .then(
        (entries) => {
          if (current) setItems(entries)
        },
        (err) => {
          if (current) setError(String(err))
        }
      )
    return () => {
      current = false
    }
  }, [root, path])
  if (error)
    return (
      <p className="p-3 text-ui text-danger" role="alert">
        {error}
      </p>
    )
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
  const [epoch, setEpoch] = useState(0)
  const [error, setError] = useState('')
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
            className={actionClass}
            onClick={() => {
              setError('')
              void desktop()
                .openInExternalApp(workspaceDir, 'finder')
                .catch((err) => setError(String(err)))
            }}
          >
            <FolderOpen className="size-3.5" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            title="刷新工作区目录"
            className={actionClass}
            onClick={() => setEpoch((n) => n + 1)}
          >
            <RefreshCw className="size-3.5" strokeWidth={1.75} />
          </button>
        </div>
      </div>
      {error && (
        <p role="alert" className="p-3 text-ui text-danger">
          {error}
        </p>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto p-2 font-mono">
        <Directory
          key={epoch}
          root={workspaceDir}
          path=""
          level={0}
          expanded={expanded}
          toggle={toggle}
        />
      </div>
    </>
  )
}
