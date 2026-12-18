/**
 * An agent's door answers on a connection that ends with the answer (#801).
 *
 * ## The failure
 *
 * Every door an agent session has on this host — the host's own (`/mcp`) and each module's (`/m/<id>/mcp`) — is
 * one origin to the agent's HTTP client, so they share one pool of kept-alive sockets. When the host restarts,
 * the desktop shell's front (`base/front.ts`) keeps the public port, but every socket it had passed on to the old
 * host is half-closed when that host goes. Claude Code runs on Bun, whose `fetch` takes a pooled socket without
 * noticing it was closed: its next request goes out on it and fails with ECONNRESET. A session reconnecting after
 * the restart got its `initialize` answered on a fresh socket and then sent `tools/list` on one dead socket after
 * another; after three of those Claude Code gives up for good and lists the door as "connected, but listing their
 * tools failed" until the person types `/mcp reconnect` (the Claude Code logs of 2026-12-14 08:58, four sessions).
 *
 * ## The rule
 *
 * Every answer on a door path says `Connection: close`, so no agent's pool holds an idle socket to this host that
 * a restart can kill under it: each request opens its own connection, which on loopback costs well under a
 * millisecond. A request that names its caller (a place token, a module's pass) is never looked up by its process,
 * so a connection per request adds no lookup for those (`callers.ts`, `tokenCaller.ts`). One that names nobody waits
 * for a lookup on every call, not once per connection: name the caller wherever a door can. Everything else — the page, a module's
 * page, its event streams and sockets — keeps its connections.
 *
 * It holds from the restart after the one that brought it: a host that did not say it left sockets in the pool.
 */

/** Whether a path is an agent's MCP door: the host's own, or a module's through the host. Pure. */
export function isDoorPath(pathname: string): boolean {
  return pathname === '/mcp' || /^\/m\/[^/]+\/mcp$/.test(pathname)
}

/** The answer, saying the connection ends with it when it answers an agent's door. */
export function closingAfter(pathname: string, response: Response): Response {
  if (!isDoorPath(pathname) || response.status === 101) return response
  try {
    response.headers.set('connection', 'close')
    return response
  } catch {
    /* A response whose headers cannot be changed (one relayed from a module as it came): the same answer, with the header. */
    const headers = new Headers(response.headers)
    headers.set('connection', 'close')
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
  }
}
