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
      if (
        event.sender === win.webContents &&
        event.senderFrame === win.webContents.mainFrame &&
        reply === id
      )
        finish(ok === true)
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

// 桥接能力仅供唯一工作台的主框架使用。
export function handleWorkbench<Args extends unknown[]>(
  channel: string,
  handle: (...args: Args) => unknown
): void {
  ipcMain.handle(channel, (event, ...args: Args) => {
    assertWorkbench(event)
    return handle(...args)
  })
}
function assertWorkbench(event: IpcMainInvokeEvent): void {
  if (
    !browser ||
    event.sender !== workbench?.webContents ||
    event.senderFrame !== event.sender.mainFrame
  )
    throw Error('无效的工作台请求')
}
export function registerWorkbenchIpc(): void {
  // 独立来源，只提供当前预览的一次性文档，不能按 URL 访问本地文件。
  let preview: { url: string; source: string } | undefined
  handleWorkbench(IPC.HTML_PREVIEW, (source: unknown) => {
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
  handleWorkbench(IPC.FILE_RESOLVE, (...args: Parameters<typeof resolveFile>) =>
    fileResult(() => resolveFile(...args))
  )
  handleWorkbench(IPC.FILE_READ, (key: string) => fileResult(() => loadText(key)))
  handleWorkbench(IPC.FILE_SAVE, (...args: Parameters<typeof saveText>) =>
    fileResult(() => saveText(...args))
  )
  // handleWorkbench 已检查当前窗口及其浏览器实例。
  handleWorkbench(IPC.BROWSER_COMMAND, (...args: Parameters<BrowserTabs['command']>) =>
    browser!.command(...args)
  )
  handleWorkbench(IPC.BROWSER_SHOW, (...args: Parameters<BrowserTabs['show']>) =>
    browser!.show(...args)
  )
}
