/** 已保存的工作目录与下一次新建任务使用的目录。历史列表刷新只补充目录。 */
import type { ExternalAppKind } from '@shared/ipc-contracts'
import { desktop } from '@renderer/sdk/desktop-bridge'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { preferences } from './persist'

// 目录可用性只在当前进程有效。保留失效项目及其会话，供用户查看历史。
export const useMissingWorkspaces = create<ReadonlySet<string>>(() => new Set<string>())

export function setWorkspaceMissing(dir: string, missing: boolean): void {
  const current = useMissingWorkspaces.getState()
  if (current.has(dir) === missing) return
  const next = new Set(current)
  if (missing) next.add(dir)
  else next.delete(dir)
  useMissingWorkspaces.setState(next, true)
}

export function useWorkspaceMissing(dir: string | null): boolean {
  return useMissingWorkspaces((dirs) => !!dir && dirs.has(dir))
}

export async function openWorkspaceInApp(dir: string, app: ExternalAppKind): Promise<void> {
  if ((await desktop().openInExternalApp(dir, app)) === null) setWorkspaceMissing(dir, true)
}

interface Workspaces {
  savedWorkspaces: string[]
  selectedWorkspaceDir: string | null
}
interface WorkspaceState extends Workspaces {
  addWorkspace: (dir: string) => void
  removeWorkspace: (dir: string) => void
  registerWorkspaces: (dirs: readonly string[]) => void
  setSelectedWorkspace: (dir: string | null) => void
}

export const useWorkspaceStore = create<WorkspaceState>()(
  persist(
    (set, get) => ({
      savedWorkspaces: [],
      selectedWorkspaceDir: null,
      addWorkspace: (dir) => {
        const clean = dir.trim()
        if (!clean) return
        set(({ savedWorkspaces }) => ({
          savedWorkspaces: savedWorkspaces.includes(clean)
            ? savedWorkspaces
            : [clean, ...savedWorkspaces],
          selectedWorkspaceDir: clean
        }))
      },
      removeWorkspace: (dir) =>
        set((state) => {
          const savedWorkspaces = state.savedWorkspaces.filter((d) => d !== dir)
          return {
            savedWorkspaces,
            selectedWorkspaceDir:
              state.selectedWorkspaceDir === dir
                ? (savedWorkspaces[0] ?? null)
                : state.selectedWorkspaceDir
          }
        }),
      registerWorkspaces: (dirs) => {
        const current = get().savedWorkspaces
        const seen = new Set(current)
        const added = [...new Set(dirs.map((d) => d.trim()))].filter((d) => d && !seen.has(d))
        if (added.length) set({ savedWorkspaces: [...added, ...current] })
      },
      setSelectedWorkspace: (selectedWorkspaceDir) => set({ selectedWorkspaceDir })
    }),
    preferences<Workspaces>('workspace', (read) => {
      const dirs: unknown = JSON.parse(read('saved_workspaces') ?? '[]')
      return {
        savedWorkspaces: Array.isArray(dirs)
          ? dirs.filter((d): d is string => typeof d === 'string')
          : [],
        selectedWorkspaceDir: read('selected_workspace') || null
      }
    })
  )
)
