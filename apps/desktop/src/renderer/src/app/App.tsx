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
import { useRuntimeStore } from '@renderer/stores/runtime-store'
import { useSessionStore } from '@renderer/stores/session-store'
import { bootstrapWorkbench } from './bootstrap'

const disposeWorkbench = bootstrapWorkbench()
import.meta.hot?.dispose(disposeWorkbench)

const listToolRenderers = (): ReturnType<typeof toolRendererRegistry.list> =>
  toolRendererRegistry.list()

export function App(): React.JSX.Element {
  const initialize = useRuntimeStore((s) => s.initialize)
  const client = useRuntimeStore((s) => s.client)
  const refreshSessions = useSessionStore((s) => s.refreshSessions)

  useEffect(() => {
    void initialize()
  }, [initialize])

  useEffect(() => {
    if (client) {
      void refreshSessions()
    }
  }, [client, refreshSessions])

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
