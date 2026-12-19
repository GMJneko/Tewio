import { useMemo, useState } from 'react'
import { Collapsible } from 'radix-ui'
import { ChevronDown } from 'lucide-react'
import { useSessionStore } from '@renderer/stores/session-store'
import {
  DEFAULT_RIGHT_PANEL_WIDTH,
  MAX_RIGHT_PANEL_WIDTH,
  MIN_RIGHT_PANEL_WIDTH,
  useWorkbenchStore
} from '@renderer/stores/workbench-store'
import { cn } from '@renderer/ui/cn'
import { RightSidebar } from './RightSidebar'
import { ScrollArea } from '@renderer/ui/ScrollArea'
import type { WorkbenchContext } from './contracts'
import { getVisibleInspectorWidgets } from './registries'
import { ResizeHandle } from './ResizeHandle'

/**
 * Right-hand inspector with continuous layout-squeezing transitions:
 * - `'floating'`: the overview card slides with the edge of the conversation area.
 * - `'panel'`: crisp, continuous sliding docked right side panel (~480px) with no fade/blur.
 */
export function InspectorDrawer(): React.JSX.Element | null {
  const inspectorMode = useWorkbenchStore((s) => s.inspectorMode)
  const rightPanelWidth = useWorkbenchStore((s) => s.rightPanelWidth)
  const setRightPanelWidth = useWorkbenchStore((s) => s.setRightPanelWidth)
  const activeSessionId = useSessionStore((s) => s.activeSessionId)
  const activeWorkspaceDir = useSessionStore((s) => s.activeWorkspaceDir)

  const [openSections, setOpenSections] = useState<Record<string, boolean>>({})
  const [resizingPanel, setResizingPanel] = useState(false)

  const ctx: WorkbenchContext = useMemo(
    () => ({
      mode: 'local',
      activeSessionId,
      activeWorkspaceDir
    }),
    [activeSessionId, activeWorkspaceDir]
  )

  const widgets = useMemo(() => getVisibleInspectorWidgets(ctx), [ctx])

  if (!activeSessionId) {
    return null
  }

  const isFloating = inspectorMode === 'floating'
  const isPanel = inspectorMode === 'panel'

  const renderWidgetStack = (): React.JSX.Element => (
    <ScrollArea
      className="concentric-inset-2.5 flex-1 px-3.5 py-2"
      contentClassName="divide-y divide-hairline"
    >
      {widgets.map((widget) => {
        const isOpen = openSections[widget.id] ?? widget.defaultOpen ?? true
        const badge = widget.headerBadge?.({
          sessionId: activeSessionId,
          workspaceDir: activeWorkspaceDir
        })
        const WidgetComponent = widget.Component
        return (
          <Collapsible.Root
            key={widget.id}
            open={isOpen}
            onOpenChange={(next) => setOpenSections((prev) => ({ ...prev, [widget.id]: next }))}
            className="py-2.5 first:pt-1"
          >
            <Collapsible.Trigger className="flex w-full items-center justify-between py-1 text-left">
              <span className="inline-flex items-center gap-1.5 text-ui font-semibold text-fg">
                {widget.title}
                <ChevronDown
                  className={cn(
                    'tewio-chevron h-3.5 w-3.5 text-fg-muted',
                    !isOpen && '-rotate-90'
                  )}
                />
              </span>
              {badge !== null && badge !== undefined && (
                <span className="rounded-chip bg-subtle px-1.5 py-0.5 text-caption font-medium text-fg-secondary">
                  {badge}
                </span>
              )}
            </Collapsible.Trigger>
            <Collapsible.Content className="tewio-collapsible">
              <div className="pt-2">
                <WidgetComponent sessionId={activeSessionId} workspaceDir={activeWorkspaceDir} />
              </div>
            </Collapsible.Content>
          </Collapsible.Root>
        )
      })}
    </ScrollArea>
  )

  return (
    <>
      {/* Anchor the fixed-width card to the moving left edge of its track. */}
      <div
        aria-hidden={!isFloating}
        className={cn(
          'tewio-width-track flex h-full shrink-0 items-start justify-start',
          isFloating ? 'w-[288px] overflow-visible' : 'pointer-events-none w-0 overflow-hidden'
        )}
      >
        <aside className="my-3 mr-3.5 ml-2.5 flex max-h-[calc(100%-24px)] w-[264px] shrink-0 flex-col">
          <div className="flex max-h-full flex-col overflow-hidden rounded-dialog border border-card bg-surface shadow-floating">
            {renderWidgetStack()}
          </div>
        </aside>
      </div>

      {/* Track 2: Docked right side panel — crisp continuous push-in/out + manual edge resize */}
      <div
        aria-hidden={!isPanel}
        style={{ width: isPanel ? rightPanelWidth : 0 }}
        className={cn(
          'relative h-full max-w-[60vw] shrink-0',
          !resizingPanel && 'tewio-width-track',
          !isPanel && 'pointer-events-none'
        )}
      >
        {isPanel && (
          <ResizeHandle
            side="right"
            currentWidth={rightPanelWidth}
            minWidth={MIN_RIGHT_PANEL_WIDTH}
            maxWidth={MAX_RIGHT_PANEL_WIDTH}
            defaultWidth={DEFAULT_RIGHT_PANEL_WIDTH}
            onResize={setRightPanelWidth}
            onResizingChange={setResizingPanel}
          />
        )}
        <div className="h-full w-full overflow-hidden">
          <aside
            style={{ width: rightPanelWidth }}
            className="flex h-full max-w-[60vw] flex-col border-l border-hairline bg-surface"
          >
            {isPanel && (
              <RightSidebar
                key={activeSessionId}
                sessionId={activeSessionId}
                workspaceDir={activeWorkspaceDir}
              />
            )}
          </aside>
        </div>
      </div>
    </>
  )
}
