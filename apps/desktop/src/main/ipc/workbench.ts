/** 将编辑器和浏览器 IPC 绑定到唯一工作台。退出和关闭窗口共用一次保存检查。 */
import { randomUUID } from 'node:crypto'
import { protocol, ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { IPC_CHANNELS as IPC } from '@shared/ipc-contracts'
import { BrowserTabs } from '../browser/browser-tabs'
import { fileResult, loadText, resolveFile, saveText } from '../workspace/local-files'

let workbench: BrowserWindow | undefined
let browser: BrowserTabs | undefined
let requestId = 0
let pending: Promise<boolean> | undefined
export function attachWorkbench(win: BrowserWindow): void {
  workbench = win
  browser = new BrowserTabs(win)
  win.once('closed', () => {
    workbench = undefined
    browser = undefined
  })
  win.on('close', (event) => {
    event.preventDefault()
    void flushWindow().then((ok) => {
      if (ok && !win.isDestroyed()) win.destroy()
    })
  })
}
export function flushWindow(): Promise<boolean> {
  const win = workbench
  if (!win || win.isDestroyed() || win.webContents.isCrashed() || !win.webContents.getURL())
    return Promise.resolve(true)
  if (pending) return pending
  const id = ++requestId
  pending = new Promise<boolean>((resolve) => {
    const finish = (ok: boolean): void => {
      ipcMain.removeListener(IPC.CLOSE_RESULT, receive)
      win.removeListener('closed', gone)
      if (!win.isDestroyed()) win.webContents.removeListener('render-process-gone', gone)
      resolve(ok)
    }
    function gone(): void {
      finish(true)
    }
    const receive = (event: Electron.IpcMainEvent, reply: number, ok: boolean): void => {
      if (event.sender === win.webContents && reply === id) finish(ok === true)
    }
    ipcMain.on(IPC.CLOSE_RESULT, receive)
    win.once('closed', gone)
    win.webContents.once('render-process-gone', gone)
    win.webContents.send(IPC.PREPARE_CLOSE, id)
  }).finally(() => {
    pending = undefined
  })
  return pending
}

function sender(event: IpcMainInvokeEvent): BrowserTabs {
  if (
    !browser ||
    event.sender !== workbench?.webContents ||
    event.senderFrame !== event.sender.mainFrame
  )
    throw Error('无效的工作台请求')
  return browser
}
export function registerWorkbenchIpc(): void {
  // 独立来源，只提供当前预览的一次性文档，不能按 URL 访问本地文件。
  let preview: { url: string; source: string } | undefined
  ipcMain.handle(IPC.HTML_PREVIEW, (event, source) => {
    sender(event)
    if (typeof source !== 'string') throw Error('无效的 HTML')
    preview = { url: 'tewio-preview://document/' + randomUUID(), source }
    return preview.url
  })
  protocol.handle('tewio-preview', (request) => {
    if (!preview || request.url !== preview.url) return new Response(null, { status: 404 })
    const html = preview.source
    preview = undefined
    return new Response(html, {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Security-Policy':
          "sandbox allow-scripts; default-src 'none'; base-uri 'none'; form-action 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:"
      }
    })
  })
  ipcMain.handle(IPC.FILE_RESOLVE, (event, path, base) => {
    sender(event)
    return fileResult(() => resolveFile(path, base))
  })
  ipcMain.handle(IPC.FILE_READ, (event, key) => {
    sender(event)
    return fileResult(() => loadText(key))
  })
  ipcMain.handle(IPC.FILE_SAVE, (event, key, text, version) => {
    sender(event)
    return fileResult(() => saveText(key, text, version))
  })
  ipcMain.handle(IPC.BROWSER_COMMAND, (event, id, action) => sender(event).command(id, action))
  ipcMain.handle(IPC.BROWSER_SHOW, (event, view) => sender(event).show(view))
}
