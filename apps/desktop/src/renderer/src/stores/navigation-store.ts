/** 窗口级页面和弹窗状态。搜索和折叠状态由左侧栏自己持有。 */
import { create } from 'zustand'

export type SettingsTab = 'general' | 'models' | 'skills' | 'runtime'
interface NavigationState {
  activePageId: string
  settingsOpen: boolean
  settingsTab: SettingsTab
  notificationsOpen: boolean
  setActivePage: (pageId: string) => void
  setSettingsOpen: (open: boolean) => void
  setSettingsTab: (tab: SettingsTab) => void
  setNotificationsOpen: (open: boolean) => void
}

export const useNavigationStore = create<NavigationState>((set) => ({
  activePageId: 'chat',
  settingsOpen: false,
  settingsTab: 'models',
  notificationsOpen: false,
  setActivePage: (activePageId) => set({ activePageId }),
  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
  setSettingsTab: (settingsTab) => set({ settingsTab }),
  setNotificationsOpen: (notificationsOpen) => set({ notificationsOpen })
}))
