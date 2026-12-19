import { useConnectionStore } from '@renderer/stores/connection-store'
import { useSessionStore } from '@renderer/stores/session-store'
import { useProvidersStore } from '@renderer/stores/providers-store'
import { useSettingsStore } from '@renderer/stores/settings-store'
import { useSkillsStore } from '@renderer/stores/skills-store'
import { useWorkbenchStore } from '@renderer/stores/workbench-store'
import { chatPageContribution } from '@renderer/features/chat'
import { defaultInspectorWidgets } from '@renderer/features/inspector-widgets'
import { mcpPageContribution } from '@renderer/features/mcp'
import { pluginsPageContribution } from '@renderer/features/plugins'
import { skillsPageContribution } from '@renderer/features/skills'
import { BrowserView } from '@renderer/features/browser/BrowserView'
import { WorkspaceView, DiffView } from '@renderer/features/workspace/WorkspaceView'
import { FileView } from '@renderer/features/file-preview/FileView'
import { Globe, FolderOpen, FileDiff, FileText } from 'lucide-react'
import { desktop } from '@renderer/sdk/desktop-bridge'
import { trackSessionNotifications } from '@renderer/stores/notification-store'
import { browserState, prepareClose } from '@renderer/stores/sidebar-store'
import { sidebarRegistry, inspectorWidgetRegistry, pageRegistry } from '@renderer/shell/registries'

const SCROLL_IDLE_HIDE_MS = 900

function installAutoHideScrollbars(signal: AbortSignal): void {
  const timers = new WeakMap<HTMLElement, number>()

  window.addEventListener(
    'scroll',
    (event) => {
      const target = event.target
      if (!(target instanceof HTMLElement)) return
      if (target.dataset.noOverflow === 'true') return

      target.dataset.scrolling = 'true'
      const prev = timers.get(target)
      if (prev !== undefined) window.clearTimeout(prev)

      const timer = window.setTimeout(() => {
        target.dataset.scrolling = 'false'
        timers.delete(target)
      }, SCROLL_IDLE_HIDE_MS)
      timers.set(target, timer)
    },
    { capture: true, passive: true, signal }
  )
}

/** 注册工作台页面、Inspector Widget 和滚动监听器，返回用于 HMR 的清理函数。 */
export function bootstrapWorkbench(): () => void {
  const controller = new AbortController()
  installAutoHideScrollbars(controller.signal)

  pageRegistry.register(chatPageContribution)
  pageRegistry.register(skillsPageContribution)
  pageRegistry.register(mcpPageContribution)
  pageRegistry.register(pluginsPageContribution)

  for (const widget of defaultInspectorWidgets) {
    inspectorWidgetRegistry.register(widget)
  }

  sidebarRegistry.register({
    id: 'browser',
    order: 10,
    label: '打开浏览器',
    icon: Globe,
    iconClass: 'text-browser-icon/85',
    Component: BrowserView
  })
  sidebarRegistry.register({
    id: 'workspace',
    order: 20,
    label: '打开当前工作区',
    icon: FolderOpen,
    iconClass: 'text-directory-icon/85',
    Component: WorkspaceView
  })
  sidebarRegistry.register({
    id: 'diff',
    order: 30,
    label: '查看 Diff',
    icon: FileDiff,
    iconClass: 'text-diff-icon/85',
    Component: DiffView
  })
  sidebarRegistry.register({
    id: 'file',
    order: 40,
    label: '文件',
    icon: FileText,
    Component: FileView
  })
  const unsubscribeNotifications = trackSessionNotifications()
  const onConnection = (): void => {
    useSessionStore.getState().connectionChanged()
    if (useConnectionStore.getState().client) {
      void useSettingsStore.getState().refreshSettings()
      void useProvidersStore.getState().refreshProviders()
      void useSkillsStore.getState().refreshSkills()
    }
  }
  const unsubscribeConnection = useConnectionStore.subscribe((next, prev) => {
    if (next.client !== prev.client) onConnection()
  })
  if (useConnectionStore.getState().client) onConnection()
  const unsubscribeWorkspace = useWorkbenchStore.subscribe((next, prev) => {
    if (next.selectedWorkspaceDir !== prev.selectedWorkspaceDir)
      void useSkillsStore.getState().refreshSkills()
  })
  const unsubscribeBrowser = desktop().onBrowserState(browserState)
  const unsubscribeClose = desktop().onPrepareClose(prepareClose)
  return () => {
    unsubscribeWorkspace()
    unsubscribeConnection()
    unsubscribeNotifications()
    unsubscribeBrowser()
    unsubscribeClose()
    sidebarRegistry.clear()
    controller.abort()
    pageRegistry.clear()
    inspectorWidgetRegistry.clear()
  }
}
