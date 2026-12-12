import { Cpu, Puzzle, Server } from 'lucide-react'
import { useRuntimeStore } from '@renderer/stores/runtime-store'
import { ScrollArea } from '@renderer/ui/ScrollArea'

export function McpPage(): React.JSX.Element {
  const connection = useRuntimeStore((s) => s.connection)

  return (
    <ScrollArea className="flex-1 px-8 py-7" contentClassName="mx-auto max-w-[820px] space-y-6">
      <div>
        <h1 className="text-heading font-semibold text-fg">MCP 与 Pi 扩展</h1>
        <p className="mt-1 text-ui text-fg-secondary">
          运行时基于 TypeScript `@earendil-works/pi-coding-agent` 进程内宿主集成，支持自定义工具、
          Pi ExtensionFactory 钩子与 SQLite 会话存储。
        </p>
      </div>

      <div className="rounded-2xl border border-card bg-surface p-5">
        <div className="flex items-center gap-2 text-ui font-semibold text-fg">
          <Cpu className="h-4 w-4 text-fg-secondary" strokeWidth={1.7} />
          <span>运行时引擎</span>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-ui text-fg-secondary">
          <span className="rounded-full bg-subtle px-2.5 py-0.5 font-mono text-code text-fg">
            pi-coding-agent
          </span>
          <span>状态：{connection?.status ?? 'stopped'}</span>
          <span>· 存储：~/.tewio/tewio.db (SQLite WAL) + ~/.tewio/settings.json</span>
        </div>
      </div>

      <div className="rounded-2xl border border-card bg-surface p-5">
        <div className="flex items-center gap-2 text-ui font-semibold text-fg">
          <Puzzle className="h-4 w-4 text-fg-secondary" strokeWidth={1.7} />
          <span>Pi 扩展体系</span>
        </div>
        <div className="mt-4 rounded-xl border border-dashed border-card bg-subtle/40 py-6 text-center text-ui text-fg-muted">
          通过 `ToolDefinition` 与 `ExtensionFactory` 注册进程内扩展，内置 `ask_user_question`
          人机交互工具与会话级实例隔离
        </div>
      </div>

      <div className="rounded-2xl border border-card bg-surface p-5">
        <div className="flex items-center gap-2 text-ui font-semibold text-fg">
          <Server className="h-4 w-4 text-fg-secondary" strokeWidth={1.7} />
          <span>MCP Servers</span>
        </div>
        <div className="mt-4 rounded-xl border border-dashed border-card bg-subtle/40 py-8 text-center text-ui text-fg-muted">
          后续将通过扩展桥接统一管理本地 stdio 与 Streamable HTTP MCP Server
        </div>
      </div>
    </ScrollArea>
  )
}
