import { createContext } from 'react'
import type { ComponentType } from 'react'
import type { LucideIcon } from 'lucide-react'
import type { ProjectedToolCall } from '@renderer/sdk/event-projection'
import type { SidebarTab } from '@shared/inspector'

export interface WorkbenchContext {
  mode: 'local' | 'enterprise'
  activeSessionId: string | null
  activeWorkspaceDir: string | null
}

/**
 * Pluggable top-level workbench page registered into PageRegistry.
 */
export interface PageContribution {
  id: string
  title: string
  icon: LucideIcon
  placement: 'sidebar-primary' | 'sidebar-secondary'
  order: number
  /** Optional custom click handler (e.g. 'New Task' resets chat to empty welcome state). */
  onSelect?: () => void
  when?: (ctx: WorkbenchContext) => boolean
  badge?: () => number | null
  Component: ComponentType
}

export interface InspectorWidgetProps {
  sessionId: string | null
  workspaceDir: string | null
}

/**
 * Pluggable collapsible card stacked inside the right floating InspectorDrawer.
 */
export interface InspectorWidgetContribution {
  id: string
  title: string
  order: number
  defaultOpen?: boolean
  when?: (ctx: WorkbenchContext) => boolean
  headerBadge?: (
    props: Pick<InspectorWidgetProps, 'sessionId' | 'workspaceDir'>
  ) => string | number | null
  Component: ComponentType<InspectorWidgetProps>
}

/**
 * Optional specialized renderer for specific tool names inside the chat timeline.
 */
export interface ToolRendererContribution {
  id: string
  order: number
  matches: (toolCall: ProjectedToolCall) => boolean
  Component: ComponentType<{ toolCall: ProjectedToolCall }>
}

/** 由组装根注入的工具渲染器查找函数；features 通过 useContext 读取，不直接依赖注册表实例。 */
export const ToolRendererContext = createContext<() => ToolRendererContribution[]>(() => [])

export interface SidebarViewProps {
  tab: SidebarTab
  workspaceDir: string | null
}
export interface SidebarContribution {
  id: SidebarTab['kind']
  order: number
  label: string
  icon: LucideIcon
  iconClass?: string
  Component: ComponentType<SidebarViewProps>
}
