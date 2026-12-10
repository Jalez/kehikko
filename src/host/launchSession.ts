/**
 * The page's side of the launch (protocol 2.148.0, `server/base/launchSecret.ts`).
 *
 * The host gave this page an HttpOnly session cookie when it was opened at `/?kehikot-launch=…` (by
 * the desktop shell, or from the address a development host prints). The browser sends that cookie
 * on its own. What the page adds is a nonce on every write: asked once of `POST /host/session`, kept
 * in this module's memory only — never in storage — and sent as `x-kehikot-session` on every request
 * this page's script makes to its own host that may change something. A write refused for a nonce
 * the host no longer holds (it restarted) renews it and is sent again, once.
 *
 * Installed by wrapping `fetch` before any other module of the page runs (`main.tsx` imports this
 * first), so a write added later carries the nonce without anybody remembering to. Only this page's
 * own origin and `/host/` paths are touched; a module's address, another site, a GET are left alone.
 *
 * When the host refuses for want of the session itself (`refused: 'secret'`), the page was not opened
 * from Kehikot: one notice says how to open it, and nothing else is changed.
 */

/** The header the host reads the nonce from (`NONCE_HEADER` in `server/base/launchSecret.ts`). */
export const NONCE_HEADER = 'x-kehikot-session'

/** Where the page asks for its nonce (`SESSION_PATH`). */
export const SESSION_PATH = '/host/session'

/** What the person is told when this page has no session (`unopened`). */
export const UNOPENED_SAID =
  'This page was opened without the session Kehikot gives its own window, so Kehikot does not answer it. Open it from the Kehikot app, or from the address Kehikot printed when it started.'

const READS = new Set(['GET', 'HEAD', 'OPTIONS'])

type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

/** What a refusal for want of the launch says: `secret` (no session) or `nonce` (renew it), or null for any other answer. */
export async function refusedFor(response: Response): Promise<'secret' | 'nonce' | null> {
  if (response.status !== 401) return null
  try {
    const body = (await response.clone().json()) as { refused?: unknown }
    return body.refused === 'secret' || body.refused === 'nonce' ? body.refused : null
  } catch {
    return null
  }
}

/** Whether a request is a write to this page's own host: same origin, under `/host/`, not a read. */
export function ownWrite(input: RequestInfo | URL, init: RequestInit | undefined, origin: string): boolean {
  const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
  if (READS.has(method)) return false
  let url: URL
  try {
    url = new URL(input instanceof Request ? input.url : String(input), origin)
  } catch {
    return false
  }
  return url.origin === origin && url.pathname.startsWith('/host/') && url.pathname !== SESSION_PATH
}

/**
 * `fetch` that sends the page's nonce on every write to its own host. `inner` is the browser's own
 * `fetch`; `unopened` is told once when the host says the page has no session.
 */
export function sessionFetch(inner: Fetch, origin: string, unopened: () => void): Fetch {
  let nonce: Promise<string | null> | null = null
  let told = false
  const tell = () => {
    if (told) return
    told = true
    unopened()
  }
  const renew = (): Promise<string | null> => {
    nonce = inner(SESSION_PATH, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
      .then(async (response) => {
        if ((await refusedFor(response)) === 'secret') tell()
        if (!response.ok) return null
        const body = (await response.json()) as { nonce?: unknown }
        return typeof body.nonce === 'string' ? body.nonce : null
      })
      .catch(() => null)
    return nonce
  }
  const send = async (input: RequestInfo | URL, init: RequestInit | undefined, held: string | null): Promise<Response> => {
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
    if (held) headers.set(NONCE_HEADER, held)
    return inner(input instanceof Request ? input.clone() : input, { ...init, headers })
  }
  return async (input, init) => {
    if (!ownWrite(input, init, origin)) {
      const response = await inner(input, init)
      if ((await refusedFor(response)) === 'secret') tell()
      return response
    }
    const first = await send(input, init, await (nonce ?? renew()))
    const refused = await refusedFor(first)
    if (refused === 'secret') tell()
    if (refused !== 'nonce') return first
    /* The host restarted, or forgot this page's nonce: renew it and send again, once. */
    return send(input, init, await renew())
  }
}

/** One notice at the top of the page, read out by a screen reader, saying how to open the page with its session. */
function showUnopened(): void {
  const say = () => {
    if (document.getElementById('kehikot-unopened')) return
    const notice = document.createElement('div')
    notice.id = 'kehikot-unopened'
    notice.setAttribute('role', 'alert')
    notice.className = 'kehikot-unopened'
    notice.textContent = UNOPENED_SAID
    document.body.prepend(notice)
  }
  if (document.body) say()
  else document.addEventListener('DOMContentLoaded', say, { once: true })
}

/* Installed as this module is first evaluated, before any other module of the page can call `fetch`. */
if (typeof window !== 'undefined' && typeof window.fetch === 'function') {
  const own = window.fetch
  window.fetch = Object.assign(sessionFetch(own.bind(window), window.location.origin, showUnopened), own)
}
