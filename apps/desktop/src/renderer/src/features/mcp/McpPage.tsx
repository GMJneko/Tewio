import { Server } from 'lucide-react'
import { ScrollArea } from '@renderer/ui/ScrollArea'

export function McpPage(): React.JSX.Element {
  return (
    <ScrollArea className="flex-1 px-8 py-7" contentClassName="mx-auto max-w-[820px] space-y-6">
      <h1 className="text-heading font-semibold text-fg">MCP</h1>

      <div className="rounded-card border border-card bg-surface p-5">
        <div className="flex items-center gap-2 text-ui font-semibold text-fg">
          <Server className="h-4 w-4 text-fg-secondary" strokeWidth={1.7} />
          <span>MCP Servers</span>
        </div>
        <div className="mt-4 rounded-panel border border-dashed border-card bg-subtle/40 py-8 text-center text-ui text-fg-muted">
          后续将通过扩展桥接统一管理本地 stdio 与 Streamable HTTP MCP Server
        </div>
      </div>
    </ScrollArea>
  )
}
