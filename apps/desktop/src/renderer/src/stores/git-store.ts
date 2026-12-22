/** 概览与 Diff 消费同一份摘要，旧目录或旧请求的响应不可覆盖新结果。 */
import { create } from 'zustand'
import type { GitWorkspaceSummary } from '@shared/ipc-contracts'
import { desktop } from '@renderer/sdk/desktop-bridge'
import { setWorkspaceMissing } from './workspace-store'

interface GitState {
  dir: string | null
  summary?: GitWorkspaceSummary
  error?: string
  refreshing: boolean
}
export const useGitStore = create<GitState>(() => ({ dir: null, refreshing: false }))
let sequence = 0
export function refreshGitOnOpen(dir: string | null): void {
  const current = useGitStore.getState()
  if (current.dir !== dir || !current.refreshing) refreshGit(dir)
}

export function refreshGit(dir: string | null): void {
  const token = ++sequence
  const current = useGitStore.getState()
  useGitStore.setState({
    dir,
    summary: current.dir === dir ? current.summary : undefined,
    error: undefined,
    refreshing: !!dir
  })
  if (!dir) return
  void desktop()
    .getGitSummary(dir)
    .then(
      (summary) => {
        if (sequence !== token) return
        setWorkspaceMissing(dir, summary === null)
        useGitStore.setState({ summary: summary ?? undefined, refreshing: false })
      },
      (error) => {
        if (sequence !== token) return
        setWorkspaceMissing(dir, false)
        useGitStore.setState({ summary: undefined, refreshing: false, error: String(error) })
      }
    )
}
