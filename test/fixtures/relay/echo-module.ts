/**
 * A stand-in module on a thread of its own (a real one is its own process): its manifest at
 * `WELL_KNOWN` names `id`, and `/pty` echoes every message back at once, as a terminal echoes a
 * keystroke. Says `{ origin }` once it listens.
 */
import { WELL_KNOWN } from 'kehikot-module-protocol'

const channel = globalThis as unknown as { postMessage(message: unknown): void; onmessage: ((event: MessageEvent<{ id: string }>) => void) | null }

channel.onmessage = (event) => {
  const { id } = event.data
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request, srv) {
      const path = new URL(request.url).pathname
      if (path === WELL_KNOWN) return Response.json({ id })
      if (path === '/pty' && srv.upgrade(request)) return undefined
      if (path === '/api/echo') return Response.json({ ok: true })
      return new Response('Not found', { status: 404 })
    },
    websocket: {
      message(socket, message) {
        socket.send(message)
      },
    },
  })
  channel.postMessage({ origin: `http://127.0.0.1:${server.port}` })
}
