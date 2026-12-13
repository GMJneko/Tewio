import { afterEach, describe, expect, it, vi } from 'vitest'

function dispatchCloseAutoFocus(handler: (event: Event) => void): boolean {
  const event = new Event('focusScope.autoFocusOnUnmount', { cancelable: true })
  handler(event)
  return event.defaultPrevented
}

describe('preventPointerCloseAutoFocus', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it('prevents focus restoration after pointer interaction and preserves it after keyboard input', async () => {
    const win = new EventTarget()
    vi.stubGlobal('window', win)

    const { preventPointerCloseAutoFocus } = await import('./focus')

    // Default (before any keyboard input): treated as pointer modality.
    expect(dispatchCloseAutoFocus(preventPointerCloseAutoFocus)).toBe(true)

    // Modifier chords (e.g. Cmd+,) do not switch modality to keyboard navigation.
    const shortcut = Object.assign(new Event('keydown'), {
      metaKey: true,
      ctrlKey: false,
      altKey: false
    })
    win.dispatchEvent(shortcut)
    expect(dispatchCloseAutoFocus(preventPointerCloseAutoFocus)).toBe(true)

    // Plain keyboard input (Tab / Enter / Escape) enables focus restoration.
    const tab = Object.assign(new Event('keydown'), {
      metaKey: false,
      ctrlKey: false,
      altKey: false
    })
    win.dispatchEvent(tab)
    expect(dispatchCloseAutoFocus(preventPointerCloseAutoFocus)).toBe(false)

    // Any subsequent pointerdown switches back to suppressing focus restoration.
    win.dispatchEvent(new Event('pointerdown'))
    expect(dispatchCloseAutoFocus(preventPointerCloseAutoFocus)).toBe(true)
  })
})
