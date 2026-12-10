/**
 * A fresh frame code (protocol 2.151.0) for a frame the page is opening or reloading NOW: asked of
 * `POST /host/frame-code` (`server/modules/moduleRoutes.ts`), which is the page's alone and, like every
 * write of this page, carries its session cookie and nonce (`launchSession.ts`). A code is good once,
 * for at most a minute, so it is asked per frame and never taken from a reading of the modules: a frame
 * mounted long after that reading, or reloaded after its module restarted, would hold a dead one.
 *
 * Null when nothing usable came back (a host older than this, a refusal, no answer): the frame then
 * opens without a code, and the module serves its page without its ticket, which says so.
 */

export const FRAME_CODE_PATH = '/host/frame-code'

type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

export async function freshFrameCode(module: string, fetcher: Fetch = fetch): Promise<string | null> {
  try {
    const response = await fetcher(FRAME_CODE_PATH, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ module }),
    })
    if (!response.ok) return null
    const body = (await response.json()) as { code?: unknown }
    return typeof body.code === 'string' ? body.code : null
  } catch {
    return null
  }
}
