/** 已保存的工作目录与下一次新建任务使用的目录。历史列表刷新只补充目录。 */
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { preferences } from './persist'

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
