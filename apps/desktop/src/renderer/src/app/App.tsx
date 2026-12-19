import { useConnectionStore } from '@renderer/stores/connection-store'
import { FileReferenceContext } from '@renderer/ui/markdown/file-references'
import { FileReference } from '@renderer/features/file-preview/FileReference'
import { useEffect } from 'react'
import { Tooltip } from 'radix-ui'
import { Toaster } from '@renderer/ui/Toaster'
import { NotificationsDialog } from '@renderer/features/notifications/NotificationsDialog'
import { SettingsDialog } from '@renderer/features/settings/SettingsDialog'
import { ToolRendererContext } from '@renderer/shell/contracts'
import { toolRendererRegistry } from '@renderer/shell/registries'
import { WorkbenchShell } from '@renderer/shell/WorkbenchShell'
import { bootstrapWorkbench } from './bootstrap'

const disposeWorkbench = bootstrapWorkbench()
import.meta.hot?.dispose(disposeWorkbench)

const listToolRenderers = (): ReturnType<typeof toolRendererRegistry.list> =>
  toolRendererRegistry.list()

export function App(): React.JSX.Element {
  const initialize = useConnectionStore((s) => s.initialize)
  useEffect(() => {
    void initialize()
  }, [initialize])

  return (
    <FileReferenceContext.Provider value={FileReference}>
      <ToolRendererContext.Provider value={listToolRenderers}>
        <Tooltip.Provider delayDuration={300}>
          <Toaster />
          <WorkbenchShell
            overlays={
              <>
                <SettingsDialog />
                <NotificationsDialog />
              </>
            }
          />
        </Tooltip.Provider>
      </ToolRendererContext.Provider>
    </FileReferenceContext.Provider>
  )
}
