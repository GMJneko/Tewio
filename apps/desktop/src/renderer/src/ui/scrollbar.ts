const SCROLL_IDLE_HIDE_MS = 900

export function installAutoHideScrollbars(signal: AbortSignal): void {
  const timers = new WeakMap<HTMLElement, number>()

  window.addEventListener(
    'scroll',
    (event) => {
      const target = event.target
      if (!(target instanceof HTMLElement)) return
      if (target.dataset.noOverflow === 'true') return

      target.dataset.scrolling = 'true'
      const prev = timers.get(target)
      if (prev !== undefined) window.clearTimeout(prev)

      const timer = window.setTimeout(() => {
        target.dataset.scrolling = 'false'
        timers.delete(target)
      }, SCROLL_IDLE_HIDE_MS)
      timers.set(target, timer)
    },
    { capture: true, passive: true, signal }
  )
}
