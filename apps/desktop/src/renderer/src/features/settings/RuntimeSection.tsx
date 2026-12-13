import { useCallback, useEffect, useState } from 'react'
import { Check, Copy, RefreshCw, Terminal } from 'lucide-react'
import type { SidecarStatus } from '@shared/ipc-contracts'
import { useRuntimeStore } from '@renderer/stores/runtime-store'
import { cn } from '@renderer/ui/cn'

const STATUS_META: Record<SidecarStatus, { label: string; dotClass: string }> = {
  ready: { label: '运行中', dotClass: 'bg-success' },
  attached: { label: '外部直连', dotClass: 'bg-success' },
  starting: { label: '启动中', dotClass: 'bg-warning' },
  stopped: { label: '已停止', dotClass: 'bg-fg-muted' },
  error: { label: '异常', dotClass: 'bg-danger' }
}

/** 设置页「运行时与诊断」分区：展示本地 Sidecar 连接状态、引擎信息、重启操作与最近 500 行诊断日志。 */
export function RuntimeSection(): React.JSX.Element {
  const connection = useRuntimeStore((s) => s.connection)
  const runtimeError = useRuntimeStore((s) => s.error)
  const initializing = useRuntimeStore((s) => s.initializing)
  const restartSidecar = useRuntimeStore((s) => s.restartSidecar)

  const [logs, setLogs] = useState<string[]>([])
  const [loadingLogs, setLoadingLogs] = useState(false)
  const [copiedKey, setCopiedKey] = useState<'url' | 'logs' | null>(null)

  useEffect(() => {
    let cancelled = false
    void window.tewioDesktop
      .getSidecarLogs()
      .then((lines) => {
        if (!cancelled) setLogs(lines)
      })
      .catch(() => {
        if (!cancelled) setLogs([])
      })
    return () => {
      cancelled = true
    }
  }, [])

  const handleRefreshLogs = useCallback(async () => {
    setLoadingLogs(true)
    try {
      const lines = await window.tewioDesktop.getSidecarLogs()
      setLogs(lines)
    } catch {
      setLogs([])
    } finally {
      setLoadingLogs(false)
    }
  }, [])

  const handleCopy = (key: 'url' | 'logs', text: string): void => {
    if (!text) return
    void navigator.clipboard.writeText(text).then(() => {
      setCopiedKey(key)
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev))
      }, 1500)
    })
  }

  const handleRestart = async (): Promise<void> => {
    await restartSidecar()
    await handleRefreshLogs()
  }

  const statusInfo = connection ? STATUS_META[connection.status] : STATUS_META.stopped
  const errorMessage = connection?.error || runtimeError

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-heading font-semibold text-fg">运行时与诊断</h2>
          <p className="mt-1 text-caption text-fg-secondary">
            查看本地 Agent Runtime Sidecar 状态、引擎信息与诊断日志。
          </p>
        </div>
        <button
          type="button"
          disabled={initializing}
          onClick={() => void handleRestart()}
          className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-control border border-card bg-surface px-3.5 text-ui font-medium text-fg transition-colors hover:bg-hover disabled:opacity-50"
        >
          <RefreshCw className={cn('h-3.5 w-3.5', initializing && 'animate-spin')} />
          <span>{initializing ? '重启中...' : '重启 Sidecar'}</span>
        </button>
      </div>

      {errorMessage && (
        <div className="rounded-panel border border-danger/25 bg-danger/6 px-3.5 py-2.5 text-ui text-danger select-text">
          {errorMessage}
        </div>
      )}

      {/* Runtime summary card */}
      <section className="overflow-hidden rounded-card border border-card bg-surface">
        <InfoRow label="运行状态">
          <span className="inline-flex items-center gap-2 text-ui font-medium text-fg">
            <span className={cn('h-2 w-2 rounded-full', statusInfo.dotClass)} />
            <span>{statusInfo.label}</span>
          </span>
        </InfoRow>
        <InfoRow label="连接模式">
          <span className="text-ui text-fg">
            {connection?.mode === 'attached' ? '外部直连 (attached)' : '托管 Sidecar (managed)'}
          </span>
        </InfoRow>
        <InfoRow label="服务地址">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate font-mono text-code text-fg select-text">
              {connection?.baseUrl || '未连接'}
            </span>
            {connection?.baseUrl && (
              <button
                type="button"
                onClick={() => handleCopy('url', connection.baseUrl)}
                title="复制服务地址"
                className="inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-chip text-fg-muted hover:bg-hover hover:text-fg"
              >
                {copiedKey === 'url' ? (
                  <Check className="h-3.5 w-3.5 text-success" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </button>
            )}
          </div>
        </InfoRow>
        <InfoRow label="运行时引擎">
          <span className="font-mono text-code text-fg-secondary">pi-coding-agent</span>
        </InfoRow>
        <InfoRow label="本地存储">
          <span className="font-mono text-code text-fg-secondary">
            ~/.tewio/ · tewio.db · models.json · auth.json · settings.json
          </span>
        </InfoRow>
      </section>

      {/* Diagnostic logs card */}
      <section className="rounded-card border border-card bg-surface p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-ui font-semibold text-fg">
            <Terminal className="h-4 w-4 text-fg-secondary" strokeWidth={1.7} />
            <span>Sidecar 诊断日志</span>
            <span className="font-normal text-caption text-fg-muted">
              （最近 {logs.length} / 500 行）
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={loadingLogs}
              onClick={() => void handleRefreshLogs()}
              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-control border border-card bg-surface px-2.5 text-caption font-medium text-fg-secondary transition-colors hover:bg-hover hover:text-fg disabled:opacity-50"
            >
              <RefreshCw className={cn('h-3 w-3', loadingLogs && 'animate-spin')} />
              <span>刷新</span>
            </button>
            <button
              type="button"
              disabled={logs.length === 0}
              onClick={() => handleCopy('logs', logs.join('\n'))}
              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-control border border-card bg-surface px-2.5 text-caption font-medium text-fg-secondary transition-colors hover:bg-hover hover:text-fg disabled:opacity-45"
            >
              {copiedKey === 'logs' ? (
                <>
                  <Check className="h-3 w-3 text-success" />
                  <span>已复制</span>
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" />
                  <span>复制</span>
                </>
              )}
            </button>
          </div>
        </div>

        <pre className="mt-3 max-h-[260px] overflow-auto rounded-panel border border-hairline bg-sidebar p-3 font-mono text-code text-fg-secondary whitespace-pre-wrap break-all select-text">
          {logs.length > 0 ? logs.join('\n') : '暂无日志输出'}
        </pre>
      </section>
    </div>
  )
}

function InfoRow({
  label,
  children
}: {
  label: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-hairline px-4 py-3 last:border-b-0">
      <span className="shrink-0 text-ui text-fg-secondary">{label}</span>
      <div className="min-w-0 text-right">{children}</div>
    </div>
  )
}
