import { frameOriginOf, machineBaseFor, type ModuleRoute } from '../../src/shared/moduleAddress.ts'

/**
 * The headers the module proxy (`moduleProxy.ts`) sends a module and sends back from it: what describes one
 * connection dropped, the module's own `Host`, `Origin` and `Referer`, and a `Location` put back on the address the
 * request came by.
 */

/** Never forwarded: they describe one connection, not the request. */
const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
])

/** Set on a WebSocket handshake by the browser for the connection, never relayed as headers. */
const HANDSHAKE = new Set(['sec-websocket-key', 'sec-websocket-version', 'sec-websocket-extensions', 'sec-websocket-protocol', 'sec-websocket-accept'])

/** The address the request came by, as an origin plus base path, for putting a `Location` back. */
function cameBy(route: ModuleRoute, port: number): { origin: string | null; base: string } {
  if (route.kind === 'frame') return { origin: frameOriginOf(route, port), base: '' }
  return { origin: `http://127.0.0.1:${port}`, base: new URL(machineBaseFor(route.id, port, route.version)).pathname }
}

/**
 * The headers the module is sent: the client's, without hop-by-hop ones, with `Host` the module's
 * own, and `Origin` and `Referer` the module's own when they named the module's frame address.
 */
export function forwardHeaders(incoming: Headers, route: ModuleRoute, real: URL, port: number, socket = false): Headers {
  const out = new Headers()
  const named = (incoming.get('connection') ?? '').split(',').map((one) => one.trim().toLowerCase()).filter(Boolean)
  for (const [name, value] of incoming) {
    const key = name.toLowerCase()
    if (HOP_BY_HOP.has(key) || named.includes(key)) continue
    if (socket && HANDSHAKE.has(key)) continue
    out.set(key, value)
  }
  out.set('host', real.host)
  const own = frameOriginOf(route, port)
  const origin = incoming.get('origin')
  if (origin !== null && own !== null && route.kind === 'frame' && origin === own) out.set('origin', real.origin)
  const referer = incoming.get('referer')
  if (referer !== null && own !== null && route.kind === 'frame' && referer.startsWith(`${own}/`)) out.set('referer', real.origin + referer.slice(own.length))
  return out
}

/** The module's answer as this host sends it on: hop-by-hop headers gone, a `Location` put back on the address it came by. */
export function backHeaders(answer: Headers, route: ModuleRoute, real: URL, port: number): Headers {
  const out = new Headers()
  const named = (answer.get('connection') ?? '').split(',').map((one) => one.trim().toLowerCase()).filter(Boolean)
  for (const [name, value] of answer) {
    const key = name.toLowerCase()
    if (HOP_BY_HOP.has(key) || named.includes(key)) continue
    /* `Headers` folds repeated headers into one; a cookie each is what a browser reads. */
    if (key === 'set-cookie') continue
    out.set(key, value)
  }
  for (const cookie of answer.getSetCookie?.() ?? []) out.append('set-cookie', cookie)
  const location = answer.get('location')
  if (location && location.startsWith(real.origin) && (location.length === real.origin.length || '/?#'.includes(location[real.origin.length]!))) {
    const by = cameBy(route, port)
    if (by.origin) out.set('location', by.origin + by.base + location.slice(real.origin.length))
  }
  if (route.kind === 'machine') out.append('content-security-policy', 'sandbox')
  return out
}
