/** React 只管理地址栏和原生网页的可见区域。卸载时隐藏，标签关闭时才释放。 */
import { useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Globe, RefreshCw, ExternalLink, X } from 'lucide-react'
import type { BrowserAction } from '@shared/ipc-contracts'
import type { SidebarViewProps } from '@renderer/shell/contracts'
import { desktop } from '@renderer/sdk/desktop-bridge'
import { useSessionStore } from '@renderer/stores/session-store'
import { report } from '@renderer/stores/sidebar-store'

const QUICK_BOOKMARKS = [
  { label: 'localhost:3000', url: 'http://localhost:3000' },
  { label: 'localhost:5173', url: 'http://localhost:5173' },
  { label: 'GitHub', url: 'https://github.com' },
  { label: 'Bing', url: 'https://www.bing.com' }
] as const

function Viewport({ id, session }: { id: string; session: string }): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current!
    let frame = 0
    let last = ''
    const sync = (): void => {
      const rect = el.getBoundingClientRect()
      const blocked =
        document.hidden ||
        document.querySelector(
          '[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],[data-radix-popper-content-wrapper]'
        )
      const scale = window.devicePixelRatio
      const x = Math.round(rect.x),
        y = Math.round(rect.y)
      const width = Math.round(rect.right) - x,
        height = Math.round(rect.bottom) - y
      const view =
        blocked || rect.right > window.innerWidth + 1 || width <= 0 || height <= 0
          ? null
          : { tabId: id, x, y, width, height }
      const key = JSON.stringify([view, scale])
      if (key !== last) {
        last = key
        void desktop()
          .showBrowser(view)
          .catch((err) => report(session, err))
      }
    }
    const schedule = (): void => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(sync)
    }
    const resize = new ResizeObserver(schedule)
    resize.observe(el)
    const observer = new MutationObserver(schedule)
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-state']
    })
    window.addEventListener('resize', schedule)
    document.addEventListener('visibilitychange', sync)
    document.addEventListener('transitionend', schedule)
    sync()
    return () => {
      resize.disconnect()
      observer.disconnect()
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', schedule)
      document.removeEventListener('visibilitychange', sync)
      document.removeEventListener('transitionend', schedule)
      void desktop()
        .showBrowser(null)
        .catch((err) => report(session, err))
    }
  }, [id, session])
  return <div ref={ref} className="min-h-0 flex-1" />
}

export function BrowserView({ tab }: SidebarViewProps): React.JSX.Element {
  const [input, setInput] = useState<string | null>(null)
  const session = useSessionStore((s) => s.activeSessionId)!
  const page = tab.kind === 'browser' ? tab.page : undefined
  const command = (action: BrowserAction): void => {
    void desktop()
      .browserCommand(tab.id, action)
      .catch((error) => report(session, error))
  }
  const button =
    'inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-control text-fg-secondary transition-colors hover:bg-hover hover:text-fg disabled:cursor-default disabled:opacity-35'
  const navigate = (url: string): void => {
    command({ type: 'navigate', url })
    setInput(null)
  }
  const Load = page?.loading ? X : RefreshCw
  return (
    <>
      <form
        className="flex shrink-0 items-center gap-1 border-b border-hairline bg-surface px-2.5 py-1.5"
        onSubmit={(event) => {
          event.preventDefault()
          const raw = (input ?? page?.url ?? '').trim()
          if (!raw) return
          const url = /^https?:\/\//i.test(raw)
            ? raw
            : (/^(localhost|127\.0\.0\.1|\[::1\])([:/]|$)/.test(raw) ? 'http://' : 'https://') + raw
          navigate(url)
        }}
      >
        <button
          type="button"
          title="后退"
          disabled={!page?.back}
          className={button}
          onClick={() => command({ type: 'back' })}
        >
          <ArrowLeft className="size-3.5" strokeWidth={1.8} />
        </button>
        <button
          type="button"
          title="前进"
          disabled={!page?.forward}
          className={button}
          onClick={() => command({ type: 'forward' })}
        >
          <ArrowRight className="size-3.5" strokeWidth={1.8} />
        </button>
        <button
          type="button"
          title={page?.loading ? '停止' : '重新加载'}
          disabled={!page}
          className={button}
          onClick={() => command({ type: page?.loading ? 'stop' : 'reload' })}
        >
          <Load className="size-3.5" strokeWidth={1.8} />
        </button>
        <input
          aria-label="网址"
          placeholder="输入网址（如 localhost:3000）..."
          spellCheck={false}
          autoFocus={!page}
          className="h-7 min-w-0 flex-1 rounded-control border border-hairline bg-subtle/70 px-2.5 text-caption text-fg placeholder:text-fg-muted focus:border-card focus:bg-canvas focus:outline-none"
          value={input ?? page?.url ?? ''}
          onFocus={(e) => e.target.select()}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setInput(null)
          }}
        />
        {page?.url && (
          <button
            type="button"
            title="在外部浏览器中打开"
            className={button}
            onClick={() => window.open(page.url, '_blank', 'noopener,noreferrer')}
          >
            <ExternalLink className="size-3.5" strokeWidth={1.75} />
          </button>
        )}
      </form>
      {page?.error ? (
        <div
          role="alert"
          className="flex items-center justify-between border-b border-hairline px-3 py-2 text-caption text-danger"
        >
          {page.error}
          <button
            type="button"
            className="rounded-chip px-2 py-0.5 text-fg-secondary hover:bg-hover"
            onClick={() => command({ type: 'reload' })}
          >
            重试
          </button>
        </div>
      ) : page ? (
        <Viewport id={tab.id} session={session} />
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-4 px-8 text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-card border border-card bg-subtle/70 text-fg-muted">
            <Globe className="h-5 w-5" strokeWidth={1.6} />
          </div>
          <div>
            <div className="text-ui font-medium text-fg">内嵌浏览器</div>
            <p className="mt-1 text-caption text-fg-muted">
              在上方地址栏输入本地服务地址或网页链接即可预览
            </p>
          </div>
          <div className="flex flex-wrap justify-center gap-1.5">
            {QUICK_BOOKMARKS.map((item) => (
              <button
                key={item.url}
                type="button"
                onClick={() => navigate(item.url)}
                className="cursor-pointer rounded-control border border-hairline bg-surface px-2.5 py-1 text-caption text-fg-secondary transition-colors hover:bg-hover hover:text-fg"
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  )
}
