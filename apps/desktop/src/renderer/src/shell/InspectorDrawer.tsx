import { useMemo, useState } from 'react'
import { Collapsible } from 'radix-ui'
import { ArrowLeft, ChevronDown, PanelRight, X } from 'lucide-react'
import { useSessionStore } from '@renderer/stores/session-store'
import {
  DEFAULT_RIGHT_PANEL_WIDTH,
  MAX_RIGHT_PANEL_WIDTH,
  MIN_RIGHT_PANEL_WIDTH,
  useWorkbenchStore
} from '@renderer/stores/workbench-store'
import { cn } from '@renderer/ui/cn'
import { CrossfadeView } from '@renderer/ui/CrossfadeView'
import { ScrollArea } from '@renderer/ui/ScrollArea'
import type { WorkbenchContext } from './contracts'
import { getVisibleInspectorWidgets } from './registries'
import { ResizeHandle } from './ResizeHandle'

/**
 * Right-hand inspector with continuous layout-squeezing transitions:
 * - `'floating'`: nimble spring-popped floating card (~264px) whose layout track smoothly
 *   expands/collapses so the main conversation area squeezes continuously.
 * - `'panel'`: crisp, continuous sliding docked right side panel (~480px) with no fade/blur.
 */
export function InspectorDrawer(): React.JSX.Element | null {
  const inspectorMode = useWorkbenchStore((s) => s.inspectorMode)
  const rightPanelWidth = useWorkbenchStore((s) => s.rightPanelWidth)
  const setRightPanelWidth = useWorkbenchStore((s) => s.setRightPanelWidth)
  const inspectorDetail = useWorkbenchStore((s) => s.inspectorDetail)
  const openInspectorDetail = useWorkbenchStore((s) => s.openInspectorDetail)
  const closeInspectorDetail = useWorkbenchStore((s) => s.closeInspectorDetail)
  const setInspectorMode = useWorkbenchStore((s) => s.setInspectorMode)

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
                <WidgetComponent
                  sessionId={activeSessionId}
                  workspaceDir={activeWorkspaceDir}
                  openDetail={openInspectorDetail}
                  closeDetail={closeInspectorDetail}
                />
              </div>
            </Collapsible.Content>
          </Collapsible.Root>
        )
      })}
    </ScrollArea>
  )

  return (
    <>
      {/* Track 1: Floating overview card — continuous width squeeze + springy nimble card reveal */}
      <div
        aria-hidden={!isFloating}
        className={cn(
          'tewio-width-track flex h-full shrink-0 items-start justify-end',
          isFloating ? 'w-[288px] overflow-visible' : 'pointer-events-none w-0 overflow-hidden'
        )}
      >
        <aside
          className={cn(
            'tewio-floating-card my-3 mr-3.5 flex max-h-[calc(100%-24px)] w-[264px] shrink-0 origin-top-right flex-col',
            isFloating ? 'tewio-floating-card-open' : 'tewio-floating-card-closed'
          )}
        >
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
            <div className="flex items-center justify-between border-b border-hairline px-3.5 py-2.5">
              <div className="flex min-w-0 items-center gap-2">
                {inspectorDetail ? (
                  <>
                    <button
                      type="button"
                      onClick={closeInspectorDetail}
                      className="inline-flex items-center gap-1 rounded-control px-2 py-1 text-ui font-medium text-fg-secondary transition-colors hover:bg-hover hover:text-fg"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                      <span>返回概览</span>
                    </button>
                    <span className="h-3.5 w-px bg-hairline" />
                    <div className="min-w-0">
                      <div className="truncate text-ui font-medium text-fg">
                        {inspectorDetail.title}
                      </div>
                      {inspectorDetail.subtitle && (
                        <div className="truncate text-caption text-fg-muted">
                          {inspectorDetail.subtitle}
                        </div>
                      )}
                    </div>
                  </>
                ) : (
                  <span className="text-ui font-semibold text-fg">工作区详情</span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setInspectorMode('closed')}
                title="收起右侧边栏"
                className="inline-flex h-7 w-7 items-center justify-center rounded-control text-fg-muted hover:bg-hover hover:text-fg"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <CrossfadeView
              activeKey={inspectorDetail?.id ?? 'empty'}
              value={inspectorDetail}
              className="flex min-h-0 flex-1 flex-col overflow-hidden"
              surfaceClassName="bg-surface"
              render={(detail) =>
                detail ? (
                  <div className="flex-1 overflow-y-auto">{detail.render()}</div>
                ) : (
                  <div className="flex flex-1 flex-col items-center justify-center px-8 text-center">
                    <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-card border border-card bg-subtle/70 text-fg-muted">
                      <PanelRight className="h-5 w-5" strokeWidth={1.6} />
                    </div>
                    <div className="text-ui font-medium text-fg">右侧扩展工作区</div>
                    <p className="mt-1.5 max-w-[260px] text-caption text-fg-muted">
                      点击悬浮卡中的代码变更或项目文件将在此展开预览；后续也将承接终端与产物预览插件。
                    </p>
                  </div>
                )
              }
            />
          </aside>
        </div>
      </div>
    </>
  )
}
