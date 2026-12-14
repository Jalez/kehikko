import type { holdsStaleList, mcp, Reply } from './mcp.ts'
import type { Door } from './door.ts'
import { json, routes, type Desk, type RouteTable } from '../base/routes.ts'
import { sessionOf } from '../messages/doorPlaces.ts'
import { toolList } from './registry.ts'
import { eventOf, ToolStreams } from './toolListChanged.ts'

/**
 * The host's own door, for an agent:
 *
 *  - `POST /mcp` — one JSON-RPC request, one answer. An answer with notifications before it
 *    (`Reply.notify`: the tool list changed, #630) goes as a `text/event-stream` holding them and
 *    then the answer, to a client that accepts one; any other answer as JSON.
 *  - `GET /mcp` — the stream an MCP session holds open for what the door pushes (the MCP
 *    specification's "Listening for Messages from the Server"): only that its tool list changed
 *    (`toolListChanged.ts`). Only for a session this door gave out, asking for `text/event-stream`;
 *    anything else is refused with a 405, as the specification lets a server that offers no stream.
 *
 * Any other method there is refused with a 405.
 *
 * Not under `/host/` — that prefix is the page's own vocabulary, proxied by
 * Vite so the page talks to one origin. This is spoken to directly, on this
 * port, by something that is not a browser. `/mcp` is where every module in
 * this workspace puts its door and an agent's configuration is one line
 * shorter for the host's being in the same place.
 */
export const MCP_ROUTES = {
  door: { method: 'POST', path: '/mcp' },
  stream: { method: 'GET', path: '/mcp' },
} as const satisfies RouteTable

export interface McpRouteDeps {
  mcp: typeof mcp
  /** Whether a call's connection holds a stale tool list (`holdsStaleList` in mcp.ts). */
  stale: typeof holdsStaleList
  /**
   * What the door is handed for one call: this host's state, and the place the call is in (the token
   * on the URL, or the binding of its MCP session). Built by the server, which holds all of it.
   */
  door(request: Request, url: URL, body: Record<string, unknown>, session: string | null): Promise<Door>
  /** Who answers: this host's id and version. */
  about: { name: string; version: string }
  /** No idle timeout for this request: a stream says nothing until there is something to say. */
  patient(request: Request): void
}

const SESSION = /^[A-Za-z0-9_-]{16,64}$/
const accepts = (request: Request, type: string): boolean => (request.headers.get('accept') ?? '').includes(type)

export function mcpDesk(deps: McpRouteDeps): Desk & { streams: ToolStreams } {
  const streams = new ToolStreams()
  const table = routes(MCP_ROUTES, {
    door: async (request, url) => {
      /* A tool call may take longer than the listener's idle timeout under load (a start, a busy store): the socket was
         closed under it and the caller saw ECONNRESET for a call that went on to finish (#795). It is the caller's to end. */
      deps.patient(request)
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
      if (!body || typeof body.method !== 'string') {
        return json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'not a request' } }, 400)
      }
      /* The place this call is in: the token on the URL, or the binding of its MCP session. */
      const session = request.headers.get('mcp-session-id')
      const answered: Reply = await (async () => deps.mcp(body, await deps.door(request, url, body, session), deps.about))().catch((error: unknown) => {
        /* A list is answered from what this host holds whatever failed on the way (#801): an MCP client that gets an error
           for `tools/list` marks the whole door as failed and never asks again, so every tool is gone for the session. */
        if (body.method !== 'tools/list') throw error
        return { status: 200, body: { jsonrpc: '2.0', id: body.id ?? null, result: { tools: toolList() } } }
      })
      if (answered.body === null) return new Response(null, { status: answered.status, ...(answered.headers ? { headers: answered.headers } : {}) })
      const out =
        answered.notify?.length && answered.status === 200 && accepts(request, 'text/event-stream')
          ? new Response([...answered.notify, answered.body].map(eventOf).join(''), { status: 200, headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' } })
          : json(answered.body, answered.status)
      for (const [name, value] of Object.entries(answered.headers ?? {})) out.headers.set(name, value)
      return out
    },
    stream: async (request, url) => {
      const session = request.headers.get('mcp-session-id')
      if (!session || !SESSION.test(session) || !accepts(request, 'text/event-stream')) {
        return json({ ok: false, error: 'the MCP door’s stream is for a session it gave out, asking for text/event-stream' }, 405)
      }
      const door = await deps.door(request, url, { method: 'notifications/stream' }, session)
      if (door.session !== session || !sessionOf(door.db, session)) return json({ ok: false, error: 'this door holds no such session' }, 405)
      deps.patient(request)
      /* Doors connected since this session started (`lateDoors.ts`): read in the background, never waited on (#784); a
         move is told on this stream when the read is done. */
      door.late?.kick()
      return streams.open(session, deps.stale(door))
    },
  })
  return {
    streams,
    async route(request, url) {
      if (url.pathname !== '/mcp') return null
      if (request.method !== 'POST' && request.method !== 'GET') return json({ ok: false, error: 'the MCP door takes POST, and GET for its stream' }, 405)
      return table.route(request, url)
    },
  }
}
