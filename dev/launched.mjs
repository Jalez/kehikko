/**
 * Carrying the launch (protocol 2.148.0, `server/base/launchSecret.ts`) the way the person's own
 * programs and window do, for a process that talks to a host it started — the test suite
 * (`test/launched.ts`) and the drives (`dev/scratch-host.mjs`). Plain JavaScript: drives run on node.
 *
 *  - a request to a loopback port with no `Origin` (a program's) carries the secret the host on that
 *    port kept (`secretOf(port)`) as its bearer;
 *  - a request that says an `Origin` (standing in for the page) carries the session cookie and the
 *    page's nonce, asked of that host's `POST /host/session` once per page origin and secret.
 *
 * Nothing is added when the request already says `authorization` or `cookie`, when no host on that
 * port kept a secret, or when it says `x-test-unlaunched: 1` (removed before sending): that is how a
 * test of the launch itself sends what a stranger would.
 */
import { sessionCookie } from 'kehikot-module-protocol/serve'

/** The header a test sends to have nothing of the launch added. */
export const UNLAUNCHED = 'x-test-unlaunched'

const LOOPBACK = new Set(['127.0.0.1', 'localhost'])
const READS = new Set(['GET', 'HEAD', 'OPTIONS'])

/** `name=value` of the session cookie for `secret`, as a browser sends it. */
export function cookieFor(secret) {
  return sessionCookie(secret).split(';')[0]
}

/** Wrap this process's `fetch`; `secretOf(port)` is the secret the host on that port kept, or null. */
export function carryLaunch(secretOf) {
  const inner = globalThis.fetch.bind(globalThis)
  const nonces = new Map()
  const nonceOf = (origin, page, secret) => {
    /* Per page origin too: a test standing in for another site is refused its nonce, and must not spoil the page's. */
    const key = `${origin} ${page} ${secret}`
    let held = nonces.get(key)
    if (!held) {
      held = inner(`${origin}/host/session`, {
        method: 'POST',
        headers: { origin: page, cookie: cookieFor(secret), 'content-type': 'application/json' },
        body: '{}',
      })
        .then(async (response) => (response.ok ? ((await response.json()).nonce ?? null) : null))
        .catch(() => null)
      nonces.set(key, held)
    }
    return held
  }
  const carrying = async (input, init) => {
    let url
    try {
      url = new URL(input instanceof Request ? input.url : String(input))
    } catch {
      return inner(input, init)
    }
    if (!LOOPBACK.has(url.hostname) || url.protocol !== 'http:') return inner(input, init)
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
    if (headers.has(UNLAUNCHED)) {
      headers.delete(UNLAUNCHED)
      return inner(input, { ...init, headers })
    }
    if (headers.has('authorization') || headers.has('cookie')) return inner(input, init)
    const secret = secretOf(Number(url.port || 80))
    if (!secret) return inner(input, init)
    const page = headers.get('origin')
    if (page === null) {
      headers.set('authorization', `Bearer ${secret}`)
      return inner(input, { ...init, headers })
    }
    headers.set('cookie', cookieFor(secret))
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
    if (READS.has(method) || headers.has('x-kehikot-session')) return inner(input, { ...init, headers })
    const send = async () => {
      const nonce = await nonceOf(url.origin, page, secret)
      if (nonce) headers.set('x-kehikot-session', nonce)
      return inner(input instanceof Request ? input.clone() : input, { ...init, headers })
    }
    const first = await send()
    if (first.status !== 401 || (await first.clone().json().catch(() => ({}))).refused !== 'nonce') return first
    /* The host restarted (the secret is stable per port, its nonces are not): renew, as the page does, once. */
    nonces.delete(`${url.origin} ${page} ${secret}`)
    return send()
  }
  globalThis.fetch = Object.assign(carrying, inner)
}
