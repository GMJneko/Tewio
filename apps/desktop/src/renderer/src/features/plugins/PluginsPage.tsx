import { useEffect, useState } from 'react'
import { DropdownMenu, Switch } from 'radix-ui'
import { ChevronRight, Ellipsis, ExternalLink, Plus, Puzzle, RefreshCw, Trash2 } from 'lucide-react'
import type { InstalledPlugin, PluginCatalog } from '@renderer/sdk/runtime-types'
import { useRuntimeStore } from '@renderer/stores/runtime-store'
import { useWorkbenchStore } from '@renderer/stores/workbench-store'
import { ScrollArea } from '@renderer/ui/ScrollArea'
import { MenuContent, MenuItem } from '@renderer/ui/Menu'
import { AddPluginDialog } from './AddPluginDialog'

interface PluginRowProps {
  plugin: InstalledPlugin
  busy: boolean
  update: (disabled: string[]) => void
  remove: () => void
}

/** 展示单个 Plugin 的 Extension、Skill 和 Prompt Template，支持逐项启停、整包启停和移除。 */
function PluginRow({ plugin, busy, update, remove }: PluginRowProps): React.JSX.Element {
  const { name, version, source, resources, error } = plugin
  // 整包状态由资源推导。单项切换也要提交完整的停用列表，保留其他资源的选择。
  const disabled = resources.filter((item) => !item.enabled).map((item) => item.id)
  const groups = [
    { label: '扩展', items: resources.filter((item) => item.kind === 'extension') },
    { label: '技能', items: resources.filter((item) => item.kind === 'skill') },
    { label: '提示词模板', items: resources.filter((item) => item.kind === 'prompt') }
  ]
  const status = !disabled.length
    ? '已启用'
    : disabled.length === resources.length
      ? '已停用'
      : '部分启用'

  return (
    <article className="space-y-2 p-4">
      <div className="flex items-center gap-2">
        <Puzzle className="size-4 shrink-0 text-fg-secondary" />
        <h3 className="truncate font-semibold select-text" title={name}>
          {name}
        </h3>
        <span className="rounded-chip bg-subtle px-1.5 py-0.5 text-caption text-fg-secondary">
          {plugin.kind === 'npm' ? 'npm' : '本地'}
        </span>
        {version && <span className="font-mono text-caption text-fg-muted">v{version}</span>}
        <span className="ml-auto shrink-0 text-caption text-fg-secondary">
          {error ? '资源异常' : status}
        </span>
        <DropdownMenu.Root>
          <DropdownMenu.Trigger
            disabled={busy}
            aria-label={`管理 ${name}`}
            className="rounded-control p-1 hover:bg-hover"
          >
            <Ellipsis className="size-4" />
          </DropdownMenu.Trigger>
          <MenuContent align="end">
            {disabled.length > 0 && <MenuItem label="全部启用" onSelect={() => update([])} />}
            {disabled.length < resources.length && (
              <MenuItem
                label="全部停用"
                onSelect={() => update(resources.map((item) => item.id))}
              />
            )}
            <MenuItem
              danger
              label="移除插件"
              icon={<Trash2 className="size-4" strokeWidth={1.65} />}
              onSelect={remove}
            />
          </MenuContent>
        </DropdownMenu.Root>
      </div>
      {plugin.description && <p className="text-fg-secondary">{plugin.description}</p>}
      <p className="truncate font-mono text-caption text-fg-muted select-text" title={source}>
        {source}
      </p>
      {error && (
        <p role="alert" className="text-danger break-all select-text">
          {error}
        </p>
      )}
      {groups.map(
        ({ label, items }) =>
          items.length > 0 && (
            <details key={label} className="group rounded-panel bg-subtle/50">
              <summary className="flex cursor-pointer list-none items-center gap-1.5 px-3 py-2 text-fg-secondary">
                <ChevronRight className="size-3.5 transition-transform group-open:rotate-90" />
                {label}（{items.length}）
              </summary>
              {items.map((item) => (
                <label
                  key={item.id}
                  className="flex items-center justify-between gap-3 px-4 py-2 pl-8"
                >
                  <span className="truncate" title={item.id}>
                    {item.name}
                  </span>
                  <Switch.Root
                    disabled={busy}
                    aria-label={`${label} ${item.name}`}
                    checked={item.enabled}
                    onCheckedChange={(enabled) =>
                      update(
                        enabled ? disabled.filter((id) => id !== item.id) : [...disabled, item.id]
                      )
                    }
                    className="h-5 w-9 shrink-0 rounded-full bg-fg-muted/50 p-0.5 disabled:opacity-50 data-[state=checked]:bg-accent"
                  >
                    <Switch.Thumb className="block size-4 rounded-full bg-accent-fg shadow-sm transition-transform data-[state=checked]:translate-x-4" />
                  </Switch.Root>
                </label>
              ))}
            </details>
          )
      )}
    </article>
  )
}

/** 本地 Plugin 管理页。分组展示内置和用户安装的 Plugin，变更后同步刷新当前工作区的可用 Skill。 */
export function PluginsPage(): React.JSX.Element {
  const client = useRuntimeStore((state) => state.client)
  const connection = useRuntimeStore((state) => state.connection)
  const refreshSkills = useRuntimeStore((state) => state.refreshSkills)
  const [catalog, setCatalog] = useState<PluginCatalog>()
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    let current = true
    async function load(): Promise<void> {
      if (!client) return
      setBusy(true)
      setError('')
      try {
        if (connection?.mode === 'attached' && (await client.healthz()).mode !== 'local') {
          throw new Error('插件仅在本地运行时可用')
        }
        const result = await client.listPlugins()
        if (current) setCatalog(result)
      } catch (err) {
        if (current) {
          setCatalog(undefined)
          setError(String(err))
        }
      } finally {
        if (current) setBusy(false)
      }
    }
    void load()
    return () => {
      current = false
    }
  }, [client, connection, revision])

  function refresh(): void {
    setRevision((value) => value + 1)
    // 安装期间用户可能已切换工作区，完成后再读取当前选择。
    void refreshSkills(useWorkbenchStore.getState().selectedWorkspaceDir)
  }

  async function change(action: () => Promise<void>): Promise<void> {
    setBusy(true)
    setError('')
    try {
      await action()
      refresh()
    } catch (err) {
      setError(String(err))
      setBusy(false)
    }
  }

  const readOnly = !connection?.authToken
  return (
    <ScrollArea
      className="flex-1 px-8 py-7"
      contentClassName="mx-auto max-w-[820px] space-y-6 text-ui text-fg"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto text-heading font-semibold">插件</h1>
        <button
          type="button"
          disabled={busy}
          aria-label="刷新插件"
          onClick={refresh}
          className="rounded-control p-2 hover:bg-hover"
        >
          <RefreshCw className={busy ? 'size-4 animate-spin' : 'size-4'} />
        </button>
        <a
          href="https://pi.dev/packages"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 rounded-control border border-card bg-surface px-3 py-1.5 hover:bg-hover"
        >
          浏览插件市场 <ExternalLink className="size-3.5" />
        </a>
        <button
          type="button"
          disabled={!catalog || busy || readOnly}
          onClick={() => setAdding(true)}
          className="inline-flex items-center gap-1.5 rounded-control bg-accent px-3 py-1.5 text-accent-fg disabled:opacity-50"
        >
          <Plus className="size-4" />
          添加插件
        </button>
      </div>
      <p className="text-fg-secondary">插件在本机所有工作区共享，变更从下一轮对话生效。</p>
      {!client && <p>本地运行时未连接</p>}
      {error && (
        <p role="alert" className="text-danger break-all select-text">
          {error}
        </p>
      )}
      {client && catalog && (
        <>
          {readOnly && <p>未配置运行时鉴权令牌，插件仅可查看。</p>}
          <section className="space-y-3">
            <h2 className="font-semibold">内置插件（{catalog.builtin.length}）</h2>
            <div className="divide-y divide-hairline rounded-card border border-card bg-surface">
              {!catalog.builtin.length && (
                <p className="py-7 text-center text-fg-muted">暂无内置插件</p>
              )}
              {catalog.builtin.map((item) => (
                <article key={item.id} className="p-4">
                  <h3 className="font-medium">{item.name}</h3>
                  {item.description && <p className="mt-1 text-fg-secondary">{item.description}</p>}
                </article>
              ))}
            </div>
          </section>
          <section className="space-y-3">
            <h2 className="font-semibold">用户安装（{catalog.installed.length}）</h2>
            <div className="divide-y divide-hairline rounded-card border border-card bg-surface">
              {!catalog.installed.length && (
                <p className="py-7 text-center text-fg-muted">
                  尚未添加插件，可安装 npm 包或选择本地插件。
                </p>
              )}
              {catalog.installed.map((plugin) => (
                <PluginRow
                  key={plugin.id}
                  plugin={plugin}
                  busy={busy || readOnly}
                  update={(disabled) =>
                    void change(() => client.updatePlugin(plugin.id, { disabled }))
                  }
                  remove={() => {
                    if (window.confirm(`确认移除插件「${plugin.name}」及其全部资源？`)) {
                      void change(() => client.removePlugin(plugin.id))
                    }
                  }}
                />
              ))}
            </div>
          </section>
          <AddPluginDialog
            open={adding}
            close={() => setAdding(false)}
            install={async (input) => {
              await client.installPlugin(input)
              refresh()
            }}
          />
        </>
      )}
    </ScrollArea>
  )
}
