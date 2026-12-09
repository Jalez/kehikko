/**
 * Typing into a module's terminal while the host's main thread is blocked, measured: what the relay
 * test (`test/module-relay.test.ts`) asserts and what `dev/bench-relay.ts` prints.
 *
 * A stand-in module that echoes (`echo-module.ts`) and a person typing every `everyMs`
 * (`typist.ts`) each run on a thread of their own, as the module's process and the page do. The
 * typist reaches the module at its frame address (`<label>.kehikot.localhost:<port>`), so through
 * whatever holds `::1` at the host's port:
 *
 *  - `thread`: the relay's own thread (`startRelay`), as the host does now;
 *  - `main`: this thread, with the same proxy and socket relay, as the host did before.
 *
 * After a moment of ordinary typing this thread busy-loops for `blockMs`, as a stalled host does.
 * The answer is every keystroke's echo time, and those sent while the thread was blocked.
 */
import { frameOriginFor } from '../../../src/shared/moduleAddress.ts'
import { ownHosts } from '../../../server/guard.ts'
import { ModuleProxy, moduleSocketHandlers, type SocketData } from '../../../server/modules/moduleProxy.ts'
import { startRelay } from '../../../server/modules/relay.ts'
import type { RoutingTable } from '../../../server/modules/relayFront.ts'

export const ECHO_ID = 'kehikot.terminal-standin'

export interface Typed {
  /** Every keystroke's echo time, ms. */
  all: number[]
  /** Those sent while the main thread was blocked. */
  during: number[]
}

const now = () => performance.timeOrigin + performance.now()

function nextMessage<T>(worker: Worker, test: (data: T) => boolean = () => true): Promise<T> {
  return new Promise((done, fail) => {
    const listen = (event: MessageEvent<T & { error?: string }>) => {
      if (event.data?.error) {
        worker.removeEventListener('message', listen)
        fail(new Error(event.data.error))
      } else if (test(event.data)) {
        worker.removeEventListener('message', listen)
        done(event.data)
      }
    }
    worker.addEventListener('message', listen)
  })
}

/** The quantile `q` (0..1) of `values`, nearest rank. */
export function quantile(values: readonly number[], q: number): number {
  if (!values.length) return NaN
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))]!
}

export async function typingWhileBlocked(mode: 'thread' | 'main', options: { blockMs?: number; everyMs?: number; settleMs?: number } = {}): Promise<Typed> {
  const blockMs = options.blockMs ?? 2_000
  const everyMs = options.everyMs ?? 10
  const settleMs = options.settleMs ?? 300
  const stops: Array<() => void> = []
  try {
    const module = new Worker(new URL('./echo-module.ts', import.meta.url).href)
    stops.push(() => module.terminate())
    const answered = nextMessage<{ origin: string }>(module)
    module.postMessage({ id: ECHO_ID })
    const { origin } = await answered

    /* The host's own listener on 127.0.0.1, where the page is. */
    const main = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('the main thread') })
    stops.push(() => main.stop(true))
    const port = main.port!
    const table: RoutingTable = { modules: { [ECHO_ID]: { origin, token: null } }, versions: [] }
    const own = ownHosts(port, [])

    if (mode === 'thread') {
      const started = await startRelay({
        port,
        check: 'relay-bench',
        own,
        table,
        target: async () => null,
        heard: () => {},
        log: { write: () => {} },
        lost: () => {},
      })
      if (!started.ok) throw new Error(started.why)
      stops.push(() => started.relay.stop())
    } else {
      const proxy = new ModuleProxy({ port, check: 'relay-bench', target: (wanted) => table.modules[wanted.id] ?? null })
      const v6 = Bun.serve<SocketData>({
        hostname: '::1',
        port,
        websocket: moduleSocketHandlers,
        async fetch(request, srv) {
          const answer = await proxy.handle(request, srv, own)
          return answer === 'upgraded' ? undefined : (answer ?? new Response('not a module', { status: 404 }))
        },
      })
      stops.push(() => v6.stop(true))
    }

    const typist = new Worker(new URL('./typist.ts', import.meta.url).href)
    stops.push(() => typist.terminate())
    const ready = nextMessage<{ ready?: true }>(typist, (data) => data.ready === true)
    const done = nextMessage<{ typed?: Array<{ at: number; ms: number }> }>(typist, (data) => Array.isArray(data.typed))
    const url = frameOriginFor(ECHO_ID, port)!.replace(/^http:/, 'ws:') + '/pty'
    typist.postMessage({ url, everyMs, forMs: settleMs + blockMs + settleMs })
    await ready
    await Bun.sleep(settleMs)
    /* The stall: nothing on this thread runs until it ends. */
    const from = now()
    while (now() - from < blockMs) {
      /* busy */
    }
    const to = now()
    const typed = (await done).typed!
    return { all: typed.map((one) => one.ms), during: typed.filter((one) => one.at >= from && one.at <= to).map((one) => one.ms) }
  } finally {
    for (const stop of stops.reverse()) {
      try {
        stop()
      } catch {
        /* Already stopped. */
      }
    }
  }
}
