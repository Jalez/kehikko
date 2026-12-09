import { recordThisProcess, TrafficRecord, type Unnumbered } from '../base/traffic.ts'
import { moduleSocketHandlers, type ProxyTarget, type SocketData } from './moduleProxy.ts'
import { ASK_MS, RelayFront, TRAFFIC_EVERY_MS, type FromRelay, type RelayReceived, type ToRelay } from './relayFront.ts'

/**
 * The module relay's thread (`relayFront.ts` says what it answers and why it is a thread of its
 * own). Started by `relay.ts` on the main thread, told the host's port, its names, the self-check,
 * this start's secret and the routing table; it says `listening` once it holds `::1` at that port,
 * or `failed` with the reason, and the main thread then listens there itself as before.
 *
 * It never waits on the main thread for a frame: a socket, once open, is this thread's alone. What
 * it calls and answers is told to the main thread's record of traffic in batches (`TRAFFIC_EVERY_MS`).
 */

/* This thread's side of the channel to the main thread. */
const channel = globalThis as unknown as { postMessage(message: FromRelay): void; onmessage: ((event: MessageEvent<ToRelay>) => void) | null }

const say = (message: FromRelay) => channel.postMessage(message)

/* Its own record of the calls it makes (the manifest it asks, the requests it forwards to modules), handed to the main thread's. */
const record = new TrafficRecord()
recordThisProcess(record)
let calls: Unnumbered[] = []
let received: RelayReceived[] = []
let flushing: ReturnType<typeof setTimeout> | null = null
function soon(): void {
  flushing ??= setTimeout(() => {
    flushing = null
    if (!calls.length && !received.length) return
    say({ type: 'traffic', calls, received })
    calls = []
    received = []
  }, TRAFFIC_EVERY_MS)
}
record.listen((row) => {
  const { seq: _seq, ...unnumbered } = row
  calls.push(unnumbered)
  soon()
})

/* Lookups asked of the main thread, by number. */
let asked = 0
const waiting = new Map<number, (target: ProxyTarget | null) => void>()

let front: RelayFront | null = null

channel.onmessage = (event) => {
  const message = event.data
  if (message.type === 'routes') front?.routes(message.table)
  else if (message.type === 'target') {
    waiting.get(message.n)?.(message.target)
    waiting.delete(message.n)
  } else if (message.type === 'init' && !front) {
    front = new RelayFront(
      {
        port: message.port,
        check: message.check,
        own: message.own,
        secret: message.secret,
        ask: (wanted, fresh) =>
          new Promise((done) => {
            const n = ++asked
            const timer = setTimeout(() => {
              waiting.delete(n)
              done(undefined)
            }, ASK_MS)
            waiting.set(n, (target) => {
              clearTimeout(timer)
              done(target)
            })
            say({ type: 'target', n, wanted, fresh })
          }),
        heard: (one) => {
          received.push(one)
          soon()
        },
        log: { write: (level, area, line) => say({ type: 'log', level, area, line }) },
      },
      message.table,
    )
    const answering = front
    try {
      Bun.serve<SocketData>({
        hostname: '::1',
        port: message.port,
        /* As the main thread's: long enough for a slow manifest, short enough that a quiet connection does not hold a socket. */
        idleTimeout: 30,
        websocket: moduleSocketHandlers,
        fetch: (request, server) => answering.fetch(request, server),
      })
      say({ type: 'listening' })
    } catch (error) {
      say({ type: 'failed', why: (error as Error)?.message ?? String(error) })
    }
  }
}
