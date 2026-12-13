import { useCallback, useEffect, useState } from 'react'
import {
  ChevronRight,
  FileDiff,
  GitBranch,
  Globe,
  Laptop,
  Loader2,
  Package,
  RefreshCw
} from 'lucide-react'
import type { GitWorkspaceSummary } from '@shared/ipc-contracts'
import type { InspectorWidgetProps } from '@renderer/shell/contracts'
import { useSessionStore } from '@renderer/stores/session-store'
import { cn } from '@renderer/ui/cn'

function DiffDetailView({
  workspaceDir,
  summary
}: {
  workspaceDir: string
  summary: GitWorkspaceSummary
}): React.JSX.Element {
  const [selectedPath, setSelectedPath] = useState<string | null>(summary.files[0]?.path ?? null)
  const [diffState, setDiffState] = useState<{ path: string | null; text: string }>({
    path: null,
    text: ''
  })

  useEffect(() => {
    if (!selectedPath) return
    let cancelled = false
    void window.tewioDesktop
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
  }, [workspaceDir, selectedPath])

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
                'flex w-full items-center justify-between gap-2 rounded-control px-2.5 py-1.5 text-left text-ui transition-colors',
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

export function EnvironmentWidget({
  workspaceDir,
  openDetail
}: InspectorWidgetProps): React.JSX.Element {
  const [summaryState, setSummaryState] = useState<{
    dir: string | null
    data: GitWorkspaceSummary | null
  }>({ dir: null, data: null })
  const [refreshing, setRefreshing] = useState(false)
  const isStreaming = useSessionStore((s) => s.isStreaming)

  const fetchSummary = useCallback((dir: string) => {
    let cancelled = false
    void window.tewioDesktop
      .getGitSummary(dir)
      .then((res) => {
        if (!cancelled) setSummaryState({ dir, data: res })
      })
      .catch(() => {
        if (!cancelled) setSummaryState({ dir, data: null })
      })
      .finally(() => {
        if (!cancelled) setRefreshing(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!workspaceDir) return
    return fetchSummary(workspaceDir)
  }, [workspaceDir, isStreaming, fetchSummary])

  const summary = workspaceDir && summaryState.dir === workspaceDir ? summaryState.data : null

  const handleManualRefresh = (): void => {
    if (!workspaceDir) return
    setRefreshing(true)
    fetchSummary(workspaceDir)
  }

  const handleOpenDiff = (): void => {
    if (!workspaceDir || !summary) return
    openDetail({
      id: 'git-diff',
      title: '工作区变更',
      subtitle: `${summary.files.length} 个文件 · +${summary.totalAdditions} -${summary.totalDeletions}`,
      render: () => <DiffDetailView workspaceDir={workspaceDir} summary={summary} />
    })
  }

  return (
    <div className="space-y-1.5 text-ui text-fg-secondary">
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
