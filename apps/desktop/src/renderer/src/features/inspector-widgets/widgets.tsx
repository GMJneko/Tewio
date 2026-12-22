import { useGitStore, refreshGit } from '@renderer/stores/git-store'
import { useWorkspaceMissing } from '@renderer/stores/workspace-store'
import { openTab } from '@renderer/stores/sidebar-store'
import { ChevronRight, FileDiff, GitBranch, Globe, Laptop, Package, RefreshCw } from 'lucide-react'

import type { InspectorWidgetProps } from '@renderer/shell/contracts'

import { cn } from '@renderer/ui/cn'
import { InlineNotice } from '@renderer/ui/InlineNotice'

export function EnvironmentWidget({ workspaceDir }: InspectorWidgetProps): React.JSX.Element {
  const missing = useWorkspaceMissing(workspaceDir)
  const summary = useGitStore((s) => (s.dir === workspaceDir && !missing ? s.summary : undefined))
  const refreshing = useGitStore((s) => s.refreshing)
  const error = useGitStore((s) => (s.dir === workspaceDir ? s.error : undefined))
  const handleManualRefresh = (): void => refreshGit(workspaceDir)
  const refreshButton = (
    <button
      type="button"
      onClick={handleManualRefresh}
      title="刷新 Git 状态"
      disabled={refreshing}
      className="rounded-chip p-0.5 text-fg-muted hover:bg-hover hover:text-fg"
    >
      <RefreshCw className={cn('h-3.5 w-3.5', refreshing && 'animate-spin')} />
    </button>
  )
  const handleOpenDiff = (): void => openTab({ kind: 'diff' })
  return (
    <div className="space-y-1.5 text-ui text-fg-secondary">
      {error && (
        <button className="max-w-full cursor-pointer text-left" onClick={handleManualRefresh}>
          <InlineNotice message={`${error} · 重试`} />
        </button>
      )}
      <div className="flex items-center gap-1">
        <button
          type="button"
          disabled={!summary?.isGitRepo}
          onClick={handleOpenDiff}
          className="flex flex-1 items-center justify-between rounded-nested px-1.5 py-1 text-fg transition-colors enabled:hover:bg-hover disabled:cursor-default disabled:text-fg-muted"
        >
          <span className="inline-flex items-center gap-2">
            <FileDiff className="h-4 w-4 text-fg-muted" strokeWidth={1.7} />
            <span>变更</span>
          </span>
          <span className="inline-flex items-center gap-1.5 font-mono text-caption">
            {summary?.isGitRepo ? (
              summary.files.length > 0 ? (
                <>
                  <span className="text-success">+{summary.totalAdditions}</span>
                  <span className="text-danger">-{summary.totalDeletions}</span>
                  <ChevronRight className="h-3.5 w-3.5 text-fg-muted" />
                </>
              ) : (
                <span className="text-fg-muted">无变更</span>
              )
            ) : (
              <span className="text-fg-muted">
                {missing
                  ? '项目目录不存在'
                  : summary
                    ? '非 Git 仓库'
                    : refreshing
                      ? '检查中…'
                      : '—'}
              </span>
            )}
          </span>
        </button>
        {workspaceDir && !summary?.isGitRepo && !error && refreshButton}
      </div>

      <div className="flex items-center justify-between px-1.5 py-1">
        <span className="inline-flex items-center gap-2 text-fg">
          <Laptop className="h-4 w-4 text-fg-muted" strokeWidth={1.7} />
          <span>本地</span>
        </span>
        <span className="text-caption text-fg-muted">pi-coding-agent</span>
      </div>

      {summary?.isGitRepo && (
        <div className="flex items-center justify-between px-1.5 py-1">
          <span className="inline-flex min-w-0 items-center gap-2 text-fg">
            <GitBranch className="h-4 w-4 shrink-0 text-fg-muted" strokeWidth={1.7} />
            <span className="truncate font-mono text-code select-text">
              {summary.branch || 'HEAD'}
            </span>
          </span>
          {refreshButton}
        </div>
      )}
    </div>
  )
}

export function ArtifactsWidget(): React.JSX.Element {
  return (
    <div className="flex items-center gap-2 px-1.5 py-1 text-ui text-fg-muted">
      <Package className="h-4 w-4" strokeWidth={1.6} />
      <span>暂无产物</span>
    </div>
  )
}

export function ReferencesWidget(): React.JSX.Element {
  return (
    <div className="flex items-center gap-2 px-1.5 py-1 text-ui text-fg-muted">
      <Globe className="h-4 w-4" strokeWidth={1.6} />
      <span>暂无参考</span>
    </div>
  )
}
