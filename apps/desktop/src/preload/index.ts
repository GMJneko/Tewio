import { contextBridge, ipcRenderer, webUtils } from 'electron'
import {
  IPC_CHANNELS,
  type TewioDesktopBridge,
  type BrowserPage,
  type ExternalAppKind
} from '@shared/ipc-contracts'

// 工作台尚未启动时没有编辑器。此时关闭窗口也需要回复主进程。
let saveBeforeClose: (() => Promise<boolean>) | undefined
ipcRenderer.on(IPC_CHANNELS.PREPARE_CLOSE, async (_event, id: number) => {
  let ok = false
  try {
    ok = saveBeforeClose ? await saveBeforeClose() : true
  } finally {
    ipcRenderer.send(IPC_CHANNELS.CLOSE_RESULT, id, ok)
  }
})

const bridge: TewioDesktopBridge = {
  previewHtml: (source) => ipcRenderer.invoke(IPC_CHANNELS.HTML_PREVIEW, source),
  resolveFile: (path, baseDir) => ipcRenderer.invoke(IPC_CHANNELS.FILE_RESOLVE, path, baseDir),
  readFile: (key) => ipcRenderer.invoke(IPC_CHANNELS.FILE_READ, key),
  saveFile: (key, text, version) => ipcRenderer.invoke(IPC_CHANNELS.FILE_SAVE, key, text, version),
  browserCommand: (id, action) => ipcRenderer.invoke(IPC_CHANNELS.BROWSER_COMMAND, id, action),
  showBrowser: (view) => ipcRenderer.invoke(IPC_CHANNELS.BROWSER_SHOW, view),
  onBrowserState(listener) {
    const receive = (_event: Electron.IpcRendererEvent, page: BrowserPage): void => listener(page)
    ipcRenderer.on(IPC_CHANNELS.BROWSER_STATE, receive)
    return () => {
      ipcRenderer.off(IPC_CHANNELS.BROWSER_STATE, receive)
    }
  },
  onPrepareClose(prepare) {
    saveBeforeClose = prepare
    return () => {
      saveBeforeClose = undefined
    }
  },
  platform: process.platform,
  getPathForFile: (file) => webUtils.getPathForFile(file),
  getRuntimeConnection: () => ipcRenderer.invoke(IPC_CHANNELS.RUNTIME_GET_CONNECTION),
  restartSidecar: () => ipcRenderer.invoke(IPC_CHANNELS.RUNTIME_RESTART),
  getSidecarLogs: () => ipcRenderer.invoke(IPC_CHANNELS.RUNTIME_GET_LOGS),
  pickPluginSource: (kind) => ipcRenderer.invoke(IPC_CHANNELS.PLUGIN_PICK_SOURCE, kind),
  pickWorkspaceDirectory: () => ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_PICK_DIR),
  getGitSummary: (workspaceDir: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_GIT_SUMMARY, workspaceDir),
  getGitFileDiff: (workspaceDir: string, filePath: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_GIT_DIFF, workspaceDir, filePath),
  listWorkspaceFiles: (workspaceDir: string, relativePath?: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_LIST_FILES, workspaceDir, relativePath),
  readWorkspaceFile: (workspaceDir: string, relativePath: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_READ_FILE, workspaceDir, relativePath),
  openInExternalApp: (workspaceDir: string, app: ExternalAppKind) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_OPEN_EXTERNAL, workspaceDir, app)
}

contextBridge.exposeInMainWorld('tewioDesktop', bridge)
