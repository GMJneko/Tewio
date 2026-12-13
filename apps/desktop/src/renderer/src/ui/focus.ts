/**
 * Tracks input modality (keyboard vs pointer) so Radix overlays skip programmatic
 * `onCloseAutoFocus` when dismissed via mouse/touch.
 *
 * Root cause: Radix FocusScope runs `trigger.focus()` inside `setTimeout(..., 0)` on unmount.
 * In Chromium/Electron that async programmatic focus sets `:focus-visible`, flashing a focus
 * ring around the trigger even after pure mouse interaction.
 */

let lastInputWasKeyboard = false

if (typeof window !== 'undefined') {
  window.addEventListener(
    'keydown',
    (event) => {
      if (!event.metaKey && !event.ctrlKey && !event.altKey) {
        lastInputWasKeyboard = true
      }
    },
    true
  )
  window.addEventListener(
    'pointerdown',
    () => {
      lastInputWasKeyboard = false
    },
    true
  )
}

/** Pass to Radix `onCloseAutoFocus` to avoid restoring trigger focus after pointer interaction. */
export function preventPointerCloseAutoFocus(event: Event): void {
  if (!lastInputWasKeyboard) {
    event.preventDefault()
  }
}
