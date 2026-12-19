import { useEffect } from 'react'
import { useGitStore, refreshGit } from '@renderer/stores/git-store'
import { useSessionStore } from '@renderer/stores/session-store'
import { openTab } from '@renderer/stores/sidebar-store'
import { ChevronRight, FileDiff, GitBranch, Globe, Laptop, Package, RefreshCw } from 'lucide-react'

import type { InspectorWidgetProps } from '@renderer/shell/contracts'

import { cn } from '@renderer/ui/cn'
import { InlineNotice } from '@renderer/ui/InlineNotice'

export function EnvironmentWidget({ workspaceDir }: InspectorWidgetProps): React.JSX.Element {
  const { dir, summary: loaded, refreshing, error } = useGitStore()
  const summary = dir === workspaceDir ? loaded : undefined
  const streaming = useSessionStore((state) => state.isStreaming)
  useEffect(() => {
    refreshGit(workspaceDir)
  }, [workspaceDir, streaming])
  const handleManualRefresh = (): void => refreshGit(workspaceDir)
  const handleOpenDiff = (): void => openTab({ kind: 'diff' })
  return (
    <div className="space-y-1.5 text-ui text-fg-secondary">
      {error && (
        <button className="max-w-full cursor-pointer text-left" onClick={handleManualRefresh}>
          <InlineNotice message={`${error} · 重试`} />
        </button>
      )}
      <button
        type="button"
        disabled={!summary?.isGitRepo}
        onClick={handleOpenDiff}
        className="flex w-full items-center justify-between rounded-nested px-1.5 py-1 transition-colors hover:bg-hover disabled:cursor-default disabled:hover:bg-transparent"
      >
        <span className="inline-flex items-center gap-2 text-fg">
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
            <span className="text-fg-muted">非 Git 仓库</span>
          )}
        </span>
      </button>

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
          <button
            type="button"
            onClick={handleManualRefresh}
            title="刷新 Git 状态"
            className="rounded-chip p-0.5 text-fg-muted hover:bg-hover hover:text-fg"
          >
            <RefreshCw className={cn('h-3.5 w-3.5', refreshing && 'animate-spin')} />
          </button>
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
