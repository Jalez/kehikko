/**
 * The window event that does what the "Next that needs me" chord does: the desktop shell's way in. A key
 * pressed while a module's frame has the keyboard never reaches this page, but a menu item of the app's
 * does, and the shell then `eval`s `window.dispatchEvent(new Event('kehikot:next'))` into the page. It
 * carries nothing, and a module's frame has no way to raise it here.
 */
export const NEXT_EVENT = 'kehikot:next'

/** Listen for it. Returns the unlisten. */
export function onNextEvent(then: () => void): () => void {
  window.addEventListener(NEXT_EVENT, then)
  return () => window.removeEventListener(NEXT_EVENT, then)
}
