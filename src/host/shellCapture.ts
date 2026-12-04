/**
 * A picture of one module's container, taken by the desktop shell of its own window, for feedback.
 *
 * A page cannot take it: a module is a frame from another origin, and nothing in a browser lets the
 * page that holds it read its pixels. The shell can — it owns the window — so this asks the shell,
 * through the same internals `theme.ts` uses (`__TAURI_INTERNALS__`, present on this page inside
 * the shell and absent in module frames and in a browser tab).
 *
 * ## What the shell has to have
 *
 * Two commands, each named in a permission file and granted to the host's own origins only, as
 * `remember_theme` is (`src-tauri/permissions/`, `src-tauri/capabilities/`):
 *
 *  - `capture_available` → `{ version: 1 }`. Nothing else; it is how this page knows the shell has
 *    the other one. A shell without it rejects ("Command not found" / not allowed), and the
 *    feedback dialog says the screenshot is not available in this version of the app.
 *  - `capture_region({ x, y, width, height })` → `{ png: <base64> }`. The rect is in CSS pixels of
 *    the main window's web view, from `getBoundingClientRect`; the shell multiplies by the window's
 *    scale factor and crops. Taken with `WKWebView.takeSnapshot(with:)` (its `rect` set to that
 *    region): it draws what WebKit composited, frames from other origins included, and needs no
 *    Screen Recording permission because it reads the app's own web view, not the screen. The
 *    image goes back to this page only: the shell writes no file and sends it nowhere.
 *
 * Until a shell has both, everything here answers "not available", and nothing else changes.
 */

export const CAPTURE_VERSION = 1

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

type Internals = { invoke?: (cmd: string, payload?: unknown) => Promise<unknown> }

function internals(): Internals | null {
  try {
    const found = (window as unknown as { __TAURI_INTERNALS__?: Internals }).__TAURI_INTERNALS__
    return found && typeof found.invoke === 'function' ? found : null
  } catch {
    return null
  }
}

/** Whether a screenshot can be taken here, and the sentence when it cannot. */
export type Capture = { ok: true } | { ok: false; why: string }

export const NOT_IN_BROWSER = 'Not available in a browser: a page cannot take a picture of a module, which is another site’s frame. It works in the Kehikot app once the app can take one.'
export const NOT_IN_THIS_APP = 'Not available in this version of the Kehikot app: it cannot take a picture of a module yet.'

/** Asks the shell once whether it has `capture_region`. Never throws. */
export async function captureAvailable(): Promise<Capture> {
  const shell = internals()
  if (!shell) return { ok: false, why: NOT_IN_BROWSER }
  try {
    const said = (await shell.invoke!('capture_available')) as { version?: unknown } | null
    return said && typeof said.version === 'number' && said.version >= CAPTURE_VERSION ? { ok: true } : { ok: false, why: NOT_IN_THIS_APP }
  } catch {
    return { ok: false, why: NOT_IN_THIS_APP }
  }
}

/** The region as a PNG, from the shell; throws with a sentence when it could not be taken. */
export async function captureRegion(rect: Rect): Promise<Blob> {
  const shell = internals()
  if (!shell) throw new Error(NOT_IN_BROWSER)
  const region = {
    x: Math.max(0, Math.round(rect.x)),
    y: Math.max(0, Math.round(rect.y)),
    width: Math.max(1, Math.round(rect.width)),
    height: Math.max(1, Math.round(rect.height)),
  }
  let said: unknown
  try {
    said = await shell.invoke!('capture_region', region)
  } catch (error) {
    throw new Error(`The app could not take the picture: ${error instanceof Error ? error.message : String(error)}`)
  }
  const png = (said as { png?: unknown } | null)?.png
  if (typeof png !== 'string' || !png) throw new Error('The app answered without a picture.')
  const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0))
  return new Blob([bytes], { type: 'image/png' })
}
