import { useWorkspaceStore } from '@renderer/stores/workspace-store'
/** 每次请求以当前选择的工作区为准，避免插件安装结束后覆盖新目录。 */
import { create } from 'zustand'
import type { SkillInfo } from '@renderer/sdk/runtime-types'
import { isConnected, useConnectionStore } from './connection-store'

interface SkillsState {
  skills: SkillInfo[]
  skillsError: string | null
  refreshSkills: () => Promise<void>
}
export const useSkillsStore = create<SkillsState>((set) => {
  let sequence = 0
  let directory: string | null = null
  return {
    skills: [],
    skillsError: null,
    refreshSkills: async () => {
      const client = useConnectionStore.getState().client
      if (!client) return
      const workspace = useWorkspaceStore.getState().selectedWorkspaceDir
      if (directory !== workspace) set({ skills: [], skillsError: null })
      directory = workspace
      const request = ++sequence
      const current = (): boolean =>
        isConnected(client) &&
        request === sequence &&
        workspace === useWorkspaceStore.getState().selectedWorkspaceDir
      try {
        const skills = await client.listSkills(workspace)
        if (current()) set({ skills, skillsError: null })
      } catch (error) {
        if (current()) set({ skillsError: String(error) })
      }
    }
  }
})
