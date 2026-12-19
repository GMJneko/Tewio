import { useEffect, useRef, useState } from 'react'
import type { RuntimeClient } from '@renderer/sdk/runtime-client'
import { fileName } from '@shared/inspector'
import type { McpServerSummary, McpTestRequest } from '@renderer/sdk/runtime-types'
import { useWorkspaceStore } from '@renderer/stores/workspace-store'
import { Select } from '@renderer/ui/primitives/Select'
import { BrowseProject } from './McpTest'

/** 草稿与服务行各自持有请求，修改输入、切换项目和关闭时取消仍在等待的探测。 */
export function useMcpTest(
  client: RuntimeClient,
  scope: string[] | null,
  server?: McpServerSummary
) {
  const saved = useWorkspaceStore((s) => s.savedWorkspaces)
  const [project, setProject] = useState(
    () => server?.last_test?.workspace_dir ?? useWorkspaceStore.getState().selectedWorkspaceDir
  )
  const projects = scope ?? [...new Set(project ? [project, ...saved] : saved)]
  const workspace = project && projects.includes(project) ? project : projects[0]
  const [result, setResult] = useState(server?.last_test)
  const [error, setError] = useState('')
  const [testing, setTesting] = useState(false)
  const pending = useRef<AbortController | null>(null)

  function reset(): void {
    pending.current?.abort()
    setTesting(false)
    setResult(undefined)
    setError('')
  }
  useEffect(() => () => pending.current?.abort(), [])

  async function test(request: McpTestRequest): Promise<void> {
    reset()
    const local = (request.config ?? server?.config)?.type === 'stdio'
    if (local && !workspace) {
      setError('请先选择测试项目')
      return
    }
    const controller = new AbortController()
    pending.current = controller
    setTesting(true)
    try {
      const next = await client.testMcpServer(
        { ...request, workspace_dir: local ? workspace : undefined },
        controller.signal
      )
      if (!controller.signal.aborted) setResult(next)
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (!controller.signal.aborted) setTesting(false)
    }
  }

  function select(dir: string): void {
    reset()
    setProject(dir)
  }
  const picker =
    scope?.length === 1 ? null : (
      <div className="flex min-w-0 items-center gap-2">
        <span className="shrink-0 text-caption text-fg-secondary">测试项目</span>
        <Select
          aria-label="测试项目"
          className="min-w-0"
          value={workspace ?? ''}
          placeholder="选择目录"
          options={projects.map((dir) => ({
            value: dir,
            label: <span title={dir}>{fileName(dir)}</span>,
            hint: dir
          }))}
          onChange={select}
        />
        {!scope && <BrowseProject choose={select} />}
      </div>
    )
  return { result, testing, error, test, reset, picker }
}
