import { timingSafeEqual } from 'node:crypto'

import type { Unnumbered } from '../base/traffic.ts'
import type { RouteLog } from '../routeFailure.ts'
import type { ProxyTarget, Wanted } from './moduleProxy.ts'
import { isLoopback } from './registrations.ts'
import { PEER_HEADER, RELAY_HEADER, type FromRelay, type RelayReceived, type RoutingTable, type ToRelay } from './relayFront.ts'

/**
 * The main thread's side of the module relay (`relayFront.ts` says what it is and why): it starts the
 * relay's thread (`relayWorker.ts`), tells it the routing table, answers the lookups it asks, files
 * what it reports in the record of traffic, and says when the thread is gone so the main thread can
 * hold `::1` itself again.
 */

/** How long the relay's thread gets to start and hold `::1` before the main thread holds it as before. */
export const RELAY_READY_MS = 5_000

/** Where the relay's thread starts from: this file's neighbour, or what a compiled host was built with (`relayWorkerAt`). */
let workerAt = new URL('./relayWorker.ts', import.meta.url).href

/** The compiled host's own copy of `relayWorker.ts` (`dev/build-sidecar.ts`), said before `server.ts` starts. */
export function relayWorkerAt(url: string): void {
  workerAt = url
}

export interface RelayDeps {
  port: number
  check: string
  own: Iterable<string>
  table: RoutingTable
  /** Where a module answers, as the main thread's proxy reads it (`ProxyDeps.target`). */
  target(wanted: Wanted, fresh: boolean): ProxyTarget | null | Promise<ProxyTarget | null>
  /** What the relay's thread called and answered, for the record of traffic. */
  heard(calls: Unnumbered[], received: RelayReceived[]): void
  log: RouteLog
  /** The relay's thread ended without being asked to: the main thread holds `::1` itself from now. */
  lost(why: string): void
  readyMs?: number
  /** The thread's entry; `relayWorkerAt`'s by default. */
  workerUrl?: string
}

export class ModuleRelay {
  readonly secret: string
  readonly #worker: Worker
  #sent: string
  #stopping = false

  constructor(worker: Worker, secret: string, table: RoutingTable) {
    this.#worker = worker
    this.secret = secret
    this.#sent = JSON.stringify(table)
  }

  /** The routing table as it is now; posted only when it changed. */
  routes(table: RoutingTable): void {
    const said = JSON.stringify(table)
    if (said === this.#sent) return
    this.#sent = said
    this.#post({ type: 'routes', table })
  }

  #post(message: ToRelay): void {
    this.#worker.postMessage(message)
  }

  /** End the thread (and its listener). Not a loss. */
  stop(): void {
    this.#stopping = true
    this.#worker.terminate()
  }

  get stopping(): boolean {
    return this.#stopping
  }
}

/**
 * Start the relay's thread and wait until it holds `::1` at the host's port. `{ ok: false, why }` when
 * it could not (another program holds the address, the thread failed to start, it took longer than
 * `RELAY_READY_MS`): the main thread then holds the address itself, as before.
 */
export async function startRelay(deps: RelayDeps): Promise<{ ok: true; relay: ModuleRelay } | { ok: false; why: string }> {
  let worker: Worker
  try {
    worker = new Worker(deps.workerUrl ?? workerAt)
  } catch (error) {
    return { ok: false, why: `the relay's thread could not be started: ${(error as Error)?.message ?? String(error)}` }
  }
  /* The main thread's own listener keeps the process; the relay's thread never keeps it alone. */
  ;(worker as Worker & { unref(): void }).unref()
  const secret = crypto.randomUUID()
  const relay = new ModuleRelay(worker, secret, deps.table)
  let ready: ((outcome: { ok: true } | { ok: false; why: string }) => void) | null = null
  const settled = new Promise<{ ok: true } | { ok: false; why: string }>((done) => {
    ready = done
  })
  const settle = (outcome: { ok: true } | { ok: false; why: string }) => {
    const done = ready
    ready = null
    done?.(outcome)
  }
  worker.addEventListener('message', (event: MessageEvent<FromRelay>) => {
    const message = event.data
    if (message.type === 'listening') settle({ ok: true })
    else if (message.type === 'failed') settle({ ok: false, why: message.why })
    else if (message.type === 'traffic') deps.heard(message.calls, message.received)
    else if (message.type === 'log') deps.log.write(message.level, message.area, message.line)
    else if (message.type === 'target') {
      void (async () => {
        let target: ProxyTarget | null = null
        try {
          target = await deps.target(message.wanted, message.fresh)
        } catch {
          target = null
        }
        worker.postMessage({ type: 'target', n: message.n, target } satisfies ToRelay)
      })()
    }
  })
  let ended = false
  const end = (why: string) => {
    if (ended) return
    ended = true
    if (ready) settle({ ok: false, why })
    else if (!relay.stopping) deps.lost(why)
  }
  worker.addEventListener('error', (event) => end(`the relay's thread failed: ${(event as ErrorEvent).message ?? 'no reason given'}`))
  worker.addEventListener('close', () => end('the relay’s thread ended'))
  worker.postMessage({ type: 'init', port: deps.port, check: deps.check, own: [...deps.own], secret, table: deps.table } satisfies ToRelay)
  const timer = setTimeout(() => settle({ ok: false, why: `the relay's thread did not start within ${Math.round((deps.readyMs ?? RELAY_READY_MS) / 1000)} seconds` }), deps.readyMs ?? RELAY_READY_MS)
  const outcome = await settled
  clearTimeout(timer)
  if (!outcome.ok) {
    ended = true
    worker.terminate()
    return outcome
  }
  return { ok: true, relay }
}

/** Two strings equal, in time that does not say how much of them matched. */
function same(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

/**
 * Who is at the other end of a request: the connection's own client, or, for a request the relay
 * forwarded (it came from this machine and carries this start's secret), the client the relay
 * accepted it from. Both relay headers are removed here, whoever sent them, so no route and no
 * module ever sees them.
 */
export function peerOf(
  request: Request,
  srv: { requestIP(request: Request): { address: string; port: number; family?: string } | null },
  secret: string | null,
): { address: string; port: number; family?: string } | null {
  const said = request.headers.get(RELAY_HEADER)
  const peer = request.headers.get(PEER_HEADER)
  if (said !== null) request.headers.delete(RELAY_HEADER)
  if (peer !== null) request.headers.delete(PEER_HEADER)
  const direct = srv.requestIP(request)
  if (said === null || secret === null || !direct || !isLoopback(direct.address) || !same(said, secret)) return direct
  if (peer === null) return null
  const [address, port] = peer.split(' ')
  const number = Number(port)
  if (!address || !Number.isInteger(number) || number <= 0 || number > 65_535) return null
  return { address, port: number, family: address.includes(':') ? 'IPv6' : 'IPv4' }
}
