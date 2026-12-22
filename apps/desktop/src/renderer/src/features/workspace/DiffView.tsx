import { useEffect, useState } from 'react'
import { GitBranch, ExternalLink, Loader2, RefreshCw } from 'lucide-react'
import type { GitWorkspaceSummary } from '@shared/ipc-contracts'
import type { SidebarViewProps } from '@renderer/shell/contracts'
import { desktop } from '@renderer/sdk/desktop-bridge'
import { setWorkspaceMissing, useWorkspaceMissing } from '@renderer/stores/workspace-store'
import { openTab } from '@renderer/stores/sidebar-store'
import { useGitStore, refreshGit, refreshGitOnOpen } from '@renderer/stores/git-store'
import { InlineNotice } from '@renderer/ui/InlineNotice'
import { cn } from '@renderer/ui/cn'

import { toolbarClass, actionClass } from './toolbar'
/** 切换文件或摘要变化时丢弃上次未完成的读取。 */
function useFileDiff(
  workspaceDir: string,
  selectedPath: string | null,
  summary: GitWorkspaceSummary
) {
  const [diffState, setDiffState] = useState<{ path: string | null; text: string; error?: string }>(
    {
      path: null,
      text: ''
    }
  )

  useEffect(() => {
    if (!selectedPath) return
    let cancelled = false
    void desktop()
      .getGitFileDiff(workspaceDir, selectedPath)
      .then((text) => {
        if (cancelled) return
        if (text === null) setWorkspaceMissing(workspaceDir, true)
        else setDiffState({ path: selectedPath, text })
      })
      .catch((err) => {
        if (!cancelled)
          setDiffState({ path: selectedPath, text: '', error: `无法读取 Diff: ${String(err)}` })
      })
    return () => {
      cancelled = true
    }
  }, [workspaceDir, selectedPath, summary])

  return diffState
}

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
  const diffState = useFileDiff(workspaceDir, selectedPath, summary)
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
        ) : diffState.error ? (
          <InlineNotice message={diffState.error} />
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

export function DiffView({ workspaceDir }: SidebarViewProps): React.JSX.Element {
  const dir = useGitStore((s) => s.dir)
  const missing = useWorkspaceMissing(workspaceDir)
  const summary = useGitStore((s) => (missing ? undefined : s.summary))
  const error = useGitStore((s) => s.error)
  const refreshing = useGitStore((s) => s.refreshing)
  const [selection, setSelectedPath] = useState<string | null>(null)
  const selectedPath =
    summary?.files.find((f) => f.path === selection)?.path ?? summary?.files[0]?.path ?? null
  useEffect(() => {
    refreshGitOnOpen(workspaceDir)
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
        {missing ? (
          <div className="flex h-full items-center justify-center p-6 text-ui text-fg-muted">
            项目目录不存在
          </div>
        ) : !ready || (!summary && !error) ? (
          <div className="flex h-full items-center justify-center gap-2 text-ui text-fg-muted">
            <Loader2 className="size-3.5 animate-spin" />
            正在检查工作区变更…
          </div>
        ) : error ? (
          <InlineNotice message={error} className="m-2" />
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
