import { ChevronRight, FolderOpen } from 'lucide-react'
import { desktop } from '@renderer/sdk/desktop-bridge'
import { fileName } from '@shared/inspector'
import type { McpTestResult } from '@renderer/sdk/runtime-types'
import { toast } from '@renderer/ui/toast'

/** 目录选择只更新当前表单或测试项目，不切换主会话的工作区。 */
export function BrowseProject({ choose }: { choose: (dir: string) => void }): React.JSX.Element {
  async function browse(): Promise<void> {
    try {
      const dir = await desktop().pickWorkspaceDirectory()
      if (dir) choose(dir)
    } catch (error) {
      toast.error(error)
    }
  }
  return (
    <button
      type="button"
      aria-label="浏览项目目录"
      title="浏览项目目录"
      onClick={() => void browse()}
      className="shrink-0 rounded-control p-2 text-fg-secondary hover:bg-hover"
    >
      <FolderOpen className="size-4" />
    </button>
  )
}

/** 只读工具列表，每次检测仅呈现同一份结果。 */
export function TestResult({ result }: { result: McpTestResult }): React.JSX.Element {
  const { tools, status, workspace_dir, checked_at, message } = result
  return (
    <div className="space-y-1.5 text-caption text-fg-secondary" role="status">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {status === 'connected' ? (
          <span className="font-medium text-success">
            {tools.length ? '已连接' : '已连接，未发现工具'}
          </span>
        ) : (
          <span className="font-medium text-danger">
            {status === 'unauthorized' ? '需要凭据' : '连接失败'}
          </span>
        )}
        <time dateTime={checked_at}>{new Date(checked_at).toLocaleString()}</time>
        {workspace_dir && (
          <span className="min-w-0 truncate" title={workspace_dir}>
            测试项目 · {fileName(workspace_dir)}
          </span>
        )}
      </div>
      {message && <p className="select-text">{message}</p>}
      {tools.length > 0 && (
        <details className="group rounded-panel bg-subtle/60 text-ui">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 px-3 py-2">
            <ChevronRight className="size-3.5 transition-transform group-open:rotate-90" />
            {tools.length} 个工具
          </summary>
          <dl className="max-h-56 space-y-2 overflow-y-auto px-4 pb-3 pl-8 wrap-anywhere select-text">
            {tools.map((tool) => (
              <div key={tool.name}>
                <dt className="font-mono text-code text-fg">{tool.name}</dt>
                {tool.description && <dd className="whitespace-pre-wrap">{tool.description}</dd>}
              </div>
            ))}
          </dl>
        </details>
      )}
    </div>
  )
}
