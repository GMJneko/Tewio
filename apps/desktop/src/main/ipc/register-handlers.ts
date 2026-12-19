import { handleWorkbench } from './workbench'
import { dialog } from 'electron'
import { IPC_CHANNELS } from '@shared/ipc-contracts'
import type { SidecarManager } from '../sidecar/sidecar-manager'
import { getGitFileDiff, getGitSummary } from '../workspace/git'
import { pickWorkspaceDirectory, listWorkspaceFiles } from '../workspace/files'
import { openInExternalApp } from '../workspace/external-open'

export function registerIpcHandlers(sidecar: SidecarManager): void {
  handleWorkbench(IPC_CHANNELS.RUNTIME_GET_CONNECTION, () => sidecar.ensureStarted())
  handleWorkbench(IPC_CHANNELS.RUNTIME_RESTART, () => sidecar.restart())
  handleWorkbench(IPC_CHANNELS.RUNTIME_GET_LOGS, () => sidecar.getLogs())
  handleWorkbench(IPC_CHANNELS.PLUGIN_PICK_SOURCE, async (kind: unknown) => {
    if (kind !== 'file' && kind !== 'directory') throw new Error('无效的插件来源')
    const result = await dialog.showOpenDialog({
      title: kind === 'file' ? '选择 Pi 扩展' : '选择 Pi 插件包目录',
      properties: [kind === 'file' ? 'openFile' : 'openDirectory'],
      filters: kind === 'file' ? [{ name: 'Pi 扩展', extensions: ['ts', 'js'] }] : undefined
    })
    return result.canceled ? null : result.filePaths[0]
  })

  handleWorkbench(IPC_CHANNELS.WORKSPACE_PICK_DIR, pickWorkspaceDirectory)
  handleWorkbench(IPC_CHANNELS.WORKSPACE_GIT_SUMMARY, getGitSummary)
  handleWorkbench(IPC_CHANNELS.WORKSPACE_GIT_DIFF, getGitFileDiff)
  handleWorkbench(IPC_CHANNELS.WORKSPACE_LIST_FILES, listWorkspaceFiles)
  handleWorkbench(IPC_CHANNELS.WORKSPACE_OPEN_EXTERNAL, openInExternalApp)
}
