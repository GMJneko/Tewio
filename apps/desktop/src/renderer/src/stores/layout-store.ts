/** 两侧栏的可见模式和尺寸。只有宽度需要跨启动保留。 */
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { preferences } from './persist'
export const DEFAULT_SIDEBAR_WIDTH = 248
export const MIN_SIDEBAR_WIDTH = 200
export const MAX_SIDEBAR_WIDTH = 380

export const DEFAULT_RIGHT_PANEL_WIDTH = 480
export const MIN_RIGHT_PANEL_WIDTH = 300
export const MAX_RIGHT_PANEL_WIDTH = 760
export type InspectorMode = 'closed' | 'floating' | 'panel'
interface LayoutState {
  sidebarOpen: boolean
  sidebarWidth: number
  inspectorMode: InspectorMode
  rightPanelWidth: number
  toggleSidebar: () => void
  setSidebarWidth: (width: number) => void
  toggleFloatingInspector: () => void
  toggleRightPanel: () => void
  setRightPanelWidth: (width: number) => void
  setInspectorMode: (mode: InspectorMode) => void
}
function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(value)))
}
export const useLayoutStore = create<LayoutState>()(
  persist(
    (set) => ({
      sidebarOpen: true,
      inspectorMode: 'floating',
      sidebarWidth: DEFAULT_SIDEBAR_WIDTH,
      rightPanelWidth: DEFAULT_RIGHT_PANEL_WIDTH,
      toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
      setSidebarWidth: (width) =>
        set({ sidebarWidth: clamp(width, MIN_SIDEBAR_WIDTH, MAX_SIDEBAR_WIDTH) }),
      toggleFloatingInspector: () =>
        set((s) => ({
          inspectorMode: s.inspectorMode === 'floating' ? 'closed' : 'floating'
        })),
      toggleRightPanel: () =>
        set((s) => ({
          inspectorMode: s.inspectorMode === 'panel' ? 'closed' : 'panel'
        })),
      setRightPanelWidth: (width) =>
        set({ rightPanelWidth: clamp(width, MIN_RIGHT_PANEL_WIDTH, MAX_RIGHT_PANEL_WIDTH) }),
      setInspectorMode: (inspectorMode) => set({ inspectorMode })
    }),
    {
      ...preferences('layout', (read) => ({
        sidebarWidth: clamp(
          Number(read('sidebar_width')) || DEFAULT_SIDEBAR_WIDTH,
          MIN_SIDEBAR_WIDTH,
          MAX_SIDEBAR_WIDTH
        ),
        rightPanelWidth: clamp(
          Number(read('right_panel_width')) || DEFAULT_RIGHT_PANEL_WIDTH,
          MIN_RIGHT_PANEL_WIDTH,
          MAX_RIGHT_PANEL_WIDTH
        )
      })),
      partialize: ({ sidebarWidth, rightPanelWidth }) => ({ sidebarWidth, rightPanelWidth })
    }
  )
)
