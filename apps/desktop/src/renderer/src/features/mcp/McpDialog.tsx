import { useState } from 'react'
import { Dialog } from 'radix-ui'
import { Activity, Globe, LoaderCircle, Plus, Terminal, X } from 'lucide-react'
import type { RuntimeClient } from '@renderer/sdk/runtime-client'
import { fileName } from '@shared/inspector'
import type { McpServer } from '@renderer/sdk/runtime-types'
import { useWorkspaceStore } from '@renderer/stores/workspace-store'
import { InlineNotice } from '@renderer/ui/InlineNotice'
import { preventPointerCloseAutoFocus } from '@renderer/ui/focus'
import { MultiSelect } from '@renderer/ui/primitives/MultiSelect'
import { BrowseProject, TestResult } from './McpTest'
import { encodeDraft, initialDraft, type Field } from './mcp-draft'
import { useMcpTest } from './useMcpTest'

const input =
  'block min-w-0 w-full rounded-control border border-card bg-canvas px-3 py-2 text-ui font-normal focus:border-accent focus:outline-none'
const segment =
  'flex flex-1 items-center justify-center gap-2 rounded-nested py-1.5 text-fg-secondary hover:text-fg aria-pressed:bg-surface aria-pressed:font-medium aria-pressed:text-fg aria-pressed:shadow-sm'
const segmented = 'flex rounded-panel bg-subtle concentric-p-1'

function Credentials({
  label,
  rows,
  change
}: {
  label: '环境变量' | '请求头'
  rows: Field[]
  change: (rows: Field[]) => void
}): React.JSX.Element {
  function update(row: Field, patch: Partial<Field>): void {
    change(rows.map((item) => (item === row ? { ...row, ...patch } : item)))
  }
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <p className="flex flex-wrap items-baseline gap-x-2">
          {label}
          {label === '请求头' && <span className="text-caption text-fg-muted">无需认证时留空</span>}
        </p>
        <button
          type="button"
          className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-control bg-subtle px-2.5 text-caption font-medium text-fg transition-colors hover:bg-hover disabled:cursor-default disabled:opacity-50"
          onClick={() => change([...rows, { id: crypto.randomUUID(), name: '', value: '' }])}
        >
          <Plus className="size-3.5" />
          添加{label}
        </button>
      </div>
      {rows.map((row) => (
        <div key={row.id} className="grid grid-cols-[2fr_3fr_auto] items-center gap-2">
          <input
            className={input}
            aria-label={label + '名称'}
            value={row.name}
            placeholder={label === '请求头' ? 'Authorization' : 'API_KEY'}
            onChange={(e) => update(row, { name: e.target.value })}
          />
          <input
            className={input}
            aria-label={label + '值'}
            value={row.value}
            type="password"
            autoComplete="new-password"
            placeholder={
              row.savedName === row.name.trim()
                ? '已保存，留空保留'
                : label === '请求头'
                  ? 'Bearer … 或其他值'
                  : '值'
            }
            onChange={(e) => update(row, { value: e.target.value })}
          />
          <button
            type="button"
            className="rounded-control p-1 text-fg-muted hover:bg-hover hover:text-danger"
            aria-label={'移除' + label}
            onClick={() => change(rows.filter((item) => item !== row))}
          >
            <X className="size-4" />
          </button>
        </div>
      ))}
    </div>
  )
}

interface McpDialogProps {
  client: RuntimeClient
  server?: McpServer
  saved: (server: McpServer) => void
  close: () => void
}

/** 添加、编辑共用草稿。测试与保存读取同一份输入，切换连接方式保留尚未提交的字段。 */
export function McpDialog({ client, server, saved, close }: McpDialogProps): React.JSX.Element {
  const [draft, setDraft] = useState(() => initialDraft(server?.config))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const savedDirs = useWorkspaceStore((s) => s.savedWorkspaces)
  const { type, limited, projects } = draft
  const scope = limited ? projects : null
  const probe = useMcpTest(client, scope)

  function change(patch: Partial<typeof draft>): void {
    probe.reset()
    setError('')
    setDraft((current) => ({ ...current, ...patch }))
  }

  async function submit(action: 'test' | 'save'): Promise<void> {
    setError('')
    try {
      const config = encodeDraft(draft)
      if (action === 'test') {
        await probe.test({ config, id: server?.id })
        return
      }
      setSaving(true)
      saved(await client.saveMcpServer(config, server?.id))
      close()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setSaving(false)
    }
  }

  return (
    <Dialog.Root open onOpenChange={(open) => !open && !saving && close()}>
      <Dialog.Portal>
        <Dialog.Overlay className="tewio-overlay" />
        <Dialog.Content
          className="tewio-dialog flex h-fit max-h-[90vh] w-[486px] flex-col bg-surface text-ui text-fg"
          onCloseAutoFocus={preventPointerCloseAutoFocus}
        >
          <form
            className="flex min-h-0 flex-col"
            autoComplete="off"
            spellCheck={false}
            onSubmit={(event) => {
              event.preventDefault()
              if (!saving) void submit('save')
            }}
          >
            <div className="px-5 pt-5 pb-3">
              <div className="flex items-center justify-between">
                <Dialog.Title className="text-heading font-semibold">
                  {server ? '编辑 MCP' : '添加 MCP'}
                </Dialog.Title>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    className="size-4 accent-accent"
                    disabled={saving}
                    checked={draft.enabled}
                    onChange={(e) => change({ enabled: e.target.checked })}
                  />
                  启用服务
                </label>
              </div>
              <Dialog.Description className="mt-1 text-caption text-fg-muted">
                保存后从下一次执行开始生效。
              </Dialog.Description>
            </div>
            <div className="min-h-0 overflow-y-auto px-5 py-1">
              <fieldset className="flex min-w-0 flex-col gap-3.5" disabled={saving}>
                <label className="flex flex-col gap-1.5">
                  <span>服务名称</span>
                  <input
                    className={input}
                    value={draft.name}
                    placeholder="project-docs"
                    onChange={(e) => change({ name: e.target.value })}
                  />
                </label>
                <div role="group" aria-label="连接方式" className={segmented}>
                  <button
                    type="button"
                    className={segment}
                    aria-pressed={type === 'stdio'}
                    onClick={() => change({ type: 'stdio' })}
                  >
                    <Terminal className="size-4" />
                    本地 stdio
                  </button>
                  <button
                    type="button"
                    className={segment}
                    aria-pressed={type === 'http'}
                    onClick={() => change({ type: 'http' })}
                  >
                    <Globe className="size-4" />
                    远程 HTTP
                  </button>
                </div>
                {type === 'stdio' ? (
                  <>
                    <label className="flex flex-col gap-1.5">
                      <span>启动命令</span>
                      <input
                        className={input}
                        value={draft.command}
                        placeholder="node"
                        onChange={(e) => change({ command: e.target.value })}
                      />
                    </label>
                    <label className="flex flex-col gap-1.5">
                      <span>
                        参数 <span className="text-caption text-fg-muted">每行一个，可选</span>
                      </span>
                      <textarea
                        rows={2}
                        className={input}
                        value={draft.args}
                        placeholder="tools/docs-server.js"
                        onChange={(e) => change({ args: e.target.value })}
                      />
                    </label>
                    <details className="space-y-3">
                      <summary className="cursor-pointer text-fg-secondary">
                        工作目录与环境变量
                      </summary>
                      <label className="block space-y-1.5">
                        <span className="block">工作目录</span>
                        <input
                          className={input}
                          value={draft.cwd}
                          placeholder="默认使用会话项目目录"
                          onChange={(e) => change({ cwd: e.target.value })}
                        />
                      </label>
                      <Credentials
                        label="环境变量"
                        rows={draft.env}
                        change={(env) => change({ env })}
                      />
                    </details>
                  </>
                ) : (
                  <>
                    <label className="flex flex-col gap-1.5">
                      <span>服务地址</span>
                      <input
                        className={input}
                        value={draft.url}
                        placeholder="https://example.com/mcp"
                        onChange={(e) => change({ url: e.target.value })}
                      />
                    </label>
                    <Credentials
                      label="请求头"
                      rows={draft.headers}
                      change={(headers) => change({ headers })}
                    />
                  </>
                )}
                <div className="space-y-2">
                  <p>生效范围</p>
                  <div role="group" aria-label="生效范围" className={segmented}>
                    <button
                      type="button"
                      className={segment}
                      aria-pressed={!limited}
                      onClick={() => change({ limited: false })}
                    >
                      所有项目
                    </button>
                    <button
                      type="button"
                      className={segment}
                      aria-pressed={limited}
                      onClick={() => change({ limited: true })}
                    >
                      指定项目
                    </button>
                  </div>
                  {limited && (
                    <div className="flex min-w-0 items-center gap-2">
                      <MultiSelect
                        aria-label="选择项目"
                        className="min-w-0"
                        selected={projects}
                        summary={
                          projects.length ? (
                            <span title={projects.join('\n')}>
                              {projects.map(fileName).join('、')}
                            </span>
                          ) : (
                            '选择项目'
                          )
                        }
                        options={[...new Set([...savedDirs, ...projects])].map((dir) => ({
                          value: dir,
                          label: fileName(dir),
                          hint: <span title={dir}>{dir}</span>
                        }))}
                        onToggle={(dir) =>
                          change({
                            projects: projects.includes(dir)
                              ? projects.filter((item) => item !== dir)
                              : [...projects, dir]
                          })
                        }
                      />
                      <BrowseProject
                        choose={(dir) => change({ projects: [...new Set([...projects, dir])] })}
                      />
                    </div>
                  )}
                </div>
                {type === 'stdio' && probe.picker}
                <p className="text-caption text-fg-muted">
                  {type === 'stdio'
                    ? '测试会启动本地命令，请确认程序可信。'
                    : '测试仅连接服务并获取工具列表。'}
                </p>
              </fieldset>
            </div>
            <div className="mt-2 space-y-3 px-5 pt-1 pb-5">
              {probe.result && (
                <div className="max-h-[25vh] overflow-y-auto">
                  <TestResult result={probe.result} />
                </div>
              )}
              <InlineNotice message={error || probe.error} />
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={saving || probe.testing}
                  onClick={() => void submit('test')}
                  className="mr-auto inline-flex items-center gap-1.5 rounded-control border border-card px-3 py-2 hover:bg-hover disabled:opacity-50"
                >
                  {probe.testing ? (
                    <LoaderCircle className="size-4 animate-spin" />
                  ) : (
                    <Activity className="size-4" />
                  )}
                  {probe.testing ? '测试中' : '测试连接'}
                </button>
                <Dialog.Close
                  disabled={saving}
                  className="rounded-control px-3 py-2 hover:bg-hover"
                >
                  取消
                </Dialog.Close>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-control bg-accent px-4 py-2 text-accent-fg disabled:opacity-50"
                >
                  保存
                </button>
              </div>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
