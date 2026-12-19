/** 浏览器视图属于工作台窗口。只有第一次导航才分配原生页面，隐藏不销毁。 */
import { WebContentsView, session, type BrowserWindow } from 'electron'
import {
  IPC_CHANNELS,
  type BrowserAction,
  type BrowserPage,
  type BrowserViewport
} from '@shared/ipc-contracts'

function webUrl(raw: string): boolean {
  if (typeof raw !== 'string' || !URL.canParse(raw)) return false
  return ['http:', 'https:'].includes(new URL(raw).protocol)
}

export class BrowserTabs {
  private readonly views = new Map<string, WebContentsView>()
  private visible?: WebContentsView
  private readonly partition = session.fromPartition('tewio-browser')
  constructor(private readonly win: BrowserWindow) {
    this.partition.setPermissionRequestHandler((_wc, _permission, callback) => callback(false))
    this.partition.setPermissionCheckHandler(() => false)
    win.once('closed', () => this.clear())
    win.webContents.on('did-start-navigation', (_event, _url, inPlace, mainFrame) => {
      if (mainFrame && !inPlace) this.clear()
    })
    win.webContents.on('render-process-gone', () => this.clear())
  }
  private clear(): void {
    for (const id of this.views.keys()) this.close(id)
  }
  private close(id: string): void {
    const view = this.views.get(id)
    if (!view) return
    this.views.delete(id)
    if (this.visible === view) this.visible = undefined
    if (!this.win.isDestroyed()) this.win.contentView.removeChildView(view)
    if (!view.webContents.isDestroyed()) view.webContents.close()
  }
  private create(tabId: string): WebContentsView {
    const view = new WebContentsView({
      webPreferences: {
        session: this.partition,
        sandbox: true,
        nodeIntegration: false,
        contextIsolation: true
      }
    })
    this.views.set(tabId, view)
    view.setVisible(false)
    this.win.contentView.addChildView(view)
    const wc = view.webContents
    let error: string | undefined
    const publish = (): void => {
      if (this.views.get(tabId) !== view || this.win.isDestroyed() || wc.isDestroyed()) return
      const page: BrowserPage = {
        tabId,
        title: wc.getTitle(),
        url: wc.getURL(),
        loading: wc.isLoading(),
        back: wc.navigationHistory.canGoBack(),
        forward: wc.navigationHistory.canGoForward(),
        error
      }
      this.win.webContents.send(IPC_CHANNELS.BROWSER_STATE, page)
    }
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))
    wc.on('will-navigate', (event, url) => {
      if (!webUrl(url)) event.preventDefault()
    })
    wc.on('will-redirect', (event, url) => {
      if (!webUrl(url)) event.preventDefault()
    })
    wc.on('did-start-loading', () => {
      error = undefined
      publish()
    })
    wc.on('did-stop-loading', publish)
    wc.on('did-navigate', publish)
    wc.on('did-navigate-in-page', publish)
    wc.on('page-title-updated', publish)
    wc.on('did-fail-load', (_event, code, message, _url, main) => {
      if (main && code !== -3) {
        error = message
        publish()
      }
    })
    wc.on('render-process-gone', () => {
      error = '网页进程已退出，请重新加载'
      publish()
    })
    return view
  }
  command(id: string, action: BrowserAction): void {
    if (typeof id !== 'string' || !id || !action) throw Error('无效的网页标签')
    if (action.type === 'close') {
      this.close(id)
      return
    }
    if (action.type === 'navigate') {
      if (!webUrl(action.url)) throw Error('仅支持 HTTP 和 HTTPS 网址')
      const view = this.views.get(id) ?? this.create(id)
      // 加载失败由 did-fail-load 显示，取消导航不视为页面错误。
      void view.webContents.loadURL(action.url).catch((err: NodeJS.ErrnoException) => {
        if (err.code !== 'ERR_ABORTED' && !view.webContents.isDestroyed())
          console.error('网页加载失败', err.code)
      })
      return
    }
    const wc = this.views.get(id)?.webContents
    if (!wc) throw Error('网页未打开')
    switch (action.type) {
      case 'reload':
        wc.reload()
        break
      case 'stop':
        wc.stop()
        break
      case 'back':
        wc.navigationHistory.goBack()
        break
      case 'forward':
        wc.navigationHistory.goForward()
        break
      default:
        throw Error('无效的网页操作')
    }
  }
  show(target: BrowserViewport): void {
    const next = target ? this.views.get(target.tabId) : undefined
    if (this.visible && this.visible !== next) this.visible.setVisible(false)
    this.visible = next
    if (!next || !target) return
    const { x, y, width, height } = target
    const { width: w, height: h } = this.win.getContentBounds()
    if (
      ![x, y, width, height].every(Number.isSafeInteger) ||
      x < 0 ||
      y < 0 ||
      width <= 0 ||
      height <= 0 ||
      x + width > w + 1 ||
      y + height > h + 1
    ) {
      next.setVisible(false)
      return
    }
    next.setBounds({ x, y, width, height })
    next.setVisible(true)
  }
}
