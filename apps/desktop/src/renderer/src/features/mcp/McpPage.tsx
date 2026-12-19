import { useEffect, useState } from 'react'
import {
  Activity,
  Globe,
  LoaderCircle,
  Pencil,
  Plus,
  RefreshCw,
  Server,
  Terminal,
  Trash2
} from 'lucide-react'
import { AlertDialog, Switch } from 'radix-ui'
import type { RuntimeClient } from '@renderer/sdk/runtime-client'
import { fileName } from '@shared/inspector'
import type { McpServer, McpServerSummary } from '@renderer/sdk/runtime-types'
import { useConnectionStore } from '@renderer/stores/connection-store'
import { InlineNotice, NoticeAction } from '@renderer/ui/InlineNotice'
import { ScrollArea } from '@renderer/ui/ScrollArea'
import { preventPointerCloseAutoFocus } from '@renderer/ui/focus'
import { toast } from '@renderer/ui/toast'
import { McpDialog } from './McpDialog'
import { TestResult } from './McpTest'
import { useMcpTest } from './useMcpTest'

interface ServerRowProps {
  client: RuntimeClient
  server: McpServerSummary
  saved: (server: McpServer) => void
  removed: () => void
}

function ServerRow({ client, server, saved, removed }: ServerRowProps): React.JSX.Element {
  const { id, config } = server
  const { name, enabled, workspace_dirs: dirs } = config
  const local = config.type === 'stdio'
  const Icon = local ? Terminal : Globe
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const probe = useMcpTest(client, dirs, server)
  const refresh = probe.result?.status === 'connected'
  const TestIcon = probe.testing ? LoaderCircle : refresh ? RefreshCw : Activity

  function update(next: McpServer): void {
    probe.reset()
    saved(next)
  }

  async function toggle(): Promise<void> {
    setBusy(true)
    try {
      update(await client.saveMcpServer({ ...config, enabled: !enabled }, id))
    } catch (error) {
      toast.error(error)
    } finally {
      setBusy(false)
    }
  }

  async function remove(): Promise<void> {
    setBusy(true)
    try {
      await client.removeMcpServer(id)
      removed()
    } catch (error) {
      toast.error(error)
      setBusy(false)
    }
  }

  return (
    <article className="space-y-3 p-4">
      <div className="flex items-center gap-2">
        <Icon className="size-4 shrink-0 text-fg-secondary" />
        <h2 className="truncate font-semibold select-text" title={name}>
          {name}
        </h2>
        <span className="rounded-chip bg-subtle px-1.5 py-0.5 text-caption text-fg-secondary">
          {local ? 'stdio' : 'HTTP'}
        </span>
        <span className="ml-auto shrink-0 text-caption text-fg-secondary">
          {enabled ? '已启用' : '已停用'}
        </span>
        <Switch.Root
          disabled={busy}
          aria-label={'启用 ' + name}
          checked={enabled}
          onCheckedChange={() => void toggle()}
          className="mr-1 h-5 w-9 shrink-0 rounded-full bg-fg-muted/50 p-0.5 disabled:opacity-50 data-[state=checked]:bg-accent"
        >
          <Switch.Thumb className="block size-4 rounded-full bg-accent-fg shadow-sm transition-transform data-[state=checked]:translate-x-4" />
        </Switch.Root>
        <button
          disabled={busy}
          aria-label={'编辑 ' + name}
          title="编辑"
          onClick={() => setEditing(true)}
          className="rounded-control p-1 text-fg-secondary hover:bg-hover"
        >
          <Pencil className="size-4" />
        </button>
        <AlertDialog.Root>
          <AlertDialog.Trigger
            disabled={busy}
            aria-label={'删除 ' + name}
            title="删除"
            className="rounded-control p-1 text-fg-secondary hover:bg-hover hover:text-danger"
          >
            <Trash2 className="size-4" />
          </AlertDialog.Trigger>
          <AlertDialog.Portal>
            <AlertDialog.Overlay className="tewio-overlay" />
            <AlertDialog.Content
              onCloseAutoFocus={preventPointerCloseAutoFocus}
              className="tewio-dialog h-fit w-[400px] bg-surface p-5 text-ui text-fg"
            >
              <AlertDialog.Title className="text-heading font-semibold">
                删除 MCP 服务？
              </AlertDialog.Title>
              <AlertDialog.Description className="mt-2 wrap-anywhere text-fg-secondary">
                将删除「{name}」的配置和凭据。已开始的执行不受影响。
              </AlertDialog.Description>
              <div className="mt-5 flex justify-end gap-2">
                <AlertDialog.Cancel className="rounded-control px-3 py-1.5 hover:bg-hover">
                  取消
                </AlertDialog.Cancel>
                <AlertDialog.Action
                  className="rounded-control bg-danger px-3 py-1.5 text-accent-fg"
                  onClick={() => void remove()}
                >
                  删除服务
                </AlertDialog.Action>
              </div>
            </AlertDialog.Content>
          </AlertDialog.Portal>
        </AlertDialog.Root>
      </div>
      <p className="truncate text-caption text-fg-secondary select-text" title={dirs?.join('\n')}>
        {dirs ? '指定项目 · ' + dirs.map(fileName).join('、') : '所有项目'}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <button
          disabled={busy || probe.testing}
          onClick={() => void probe.test({ id })}
          className="inline-flex items-center gap-1.5 rounded-control border border-card px-3 py-1.5 hover:bg-hover disabled:opacity-50"
        >
          <TestIcon className={probe.testing ? 'size-3.5 animate-spin' : 'size-3.5'} />
          {probe.testing ? '测试中' : refresh ? '刷新工具' : '测试连接'}
        </button>
        {!probe.testing && !probe.result && !probe.error && (
          <span className="text-caption text-fg-muted">未测试</span>
        )}
        {local && probe.picker && (
          <div className="ml-auto max-w-full min-w-0 sm:max-w-80">{probe.picker}</div>
        )}
      </div>
      <InlineNotice message={probe.error} />
      {probe.result && <TestResult result={probe.result} />}
      {editing && (
        <McpDialog server={server} client={client} saved={update} close={() => setEditing(false)} />
      )}
    </article>
  )
}

/** 进入页面只读取配置及已有的手动检测结果。 */
export function McpPage(): React.JSX.Element {
  const client = useConnectionStore((state) => state.client)
  const connectionError = useConnectionStore((state) => state.error)
  if (!client) return <InlineNotice className="m-6" message={connectionError} />
  return <McpCatalog client={client} />
}

function McpCatalog({ client }: { client: RuntimeClient }): React.JSX.Element {
  const connection = useConnectionStore((state) => state.connection)
  const [servers, setServers] = useState<McpServerSummary[]>()
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    let current = true
    async function load(): Promise<void> {
      try {
        if (connection?.mode === 'attached' && (await client.healthz()).mode !== 'local') {
          throw Error('MCP 管理仅在本地运行时可用')
        }
        const list = await client.listMcpServers()
        if (current) setServers(list)
      } catch (err) {
        if (current) setError(err instanceof Error ? err.message : String(err))
      }
    }
    void load()
    return () => {
      current = false
    }
  }, [client, connection, retry])

  function saved(next: McpServer): void {
    setServers((current) =>
      current?.some((s) => s.id === next.id)
        ? current.map((s) => (s.id === next.id ? next : s))
        : [...(current ?? []), next]
    )
  }

  return (
    <ScrollArea
      className="flex-1 px-8 py-7"
      contentClassName="mx-auto max-w-[820px] space-y-6 text-ui text-fg"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-heading font-semibold">MCP 服务</h1>
          <p className="mt-1 text-fg-secondary">
            配置从下一次执行开始生效。工具列表仅在手动测试或刷新时更新。
          </p>
        </div>
        <button
          disabled={!servers}
          onClick={() => setAdding(true)}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-control bg-accent px-3 py-1.5 text-accent-fg disabled:opacity-50"
        >
          <Plus className="size-4" />
          添加 MCP
        </button>
      </div>
      <InlineNotice message={error}>
        <NoticeAction
          onClick={() => {
            setError('')
            setRetry((n) => n + 1)
          }}
        >
          重试
        </NoticeAction>
      </InlineNotice>
      {servers && (
        <div className="divide-y divide-hairline rounded-card border border-card bg-surface">
          {!servers.length && (
            <div className="flex flex-col items-center gap-2 px-4 py-12 text-fg-secondary">
              <Server className="mb-1 size-6 text-fg-muted" strokeWidth={1.6} />
              <h2 className="font-medium text-fg">还没有 MCP 服务</h2>
              <p>添加本地 stdio 或远程 HTTP 服务，让 Agent 在对话中使用它的工具。</p>
            </div>
          )}
          {servers.map((server) => (
            <ServerRow
              key={server.id}
              server={server}
              client={client}
              saved={saved}
              removed={() => setServers((current) => current?.filter((s) => s.id !== server.id))}
            />
          ))}
        </div>
      )}
      {adding && <McpDialog client={client} saved={saved} close={() => setAdding(false)} />}
    </ScrollArea>
  )
}
