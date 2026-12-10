import { readBuild, START_HEADER, startVerdict, WELL_KNOWN } from 'kehikot-module-protocol'

import { downSaid, silenceOf, slowSaid } from './liveness.ts'
import { ownConnection, Unanswered } from './ownConnection.ts'

/**
 * The check of who answers at a module's address before the host forwards anything there (`identify`
 * in `moduleProxy.ts`): its manifest, asked over a connection of its own (`ownConnection.ts`), so it
 * never waits behind the streams the host relays, with what the check saw — how long it took, and
 * whether the connection or the answer did not come in time.
 */

/** What reaching a module's manifest found: this module, or why not. `slow`: it took the connection and did not answer in time (`liveness.ts`). */
export type Identity = { ok: true } | { ok: false; status: 502 | 503; why: string; slow?: true }

/** What one check saw, for the log: how long it took, and where it stopped when it got no answer. */
export interface Saw {
  tookMs: number
  /** Null: it got an answer. `connect`: no connection in time, or none taken. `response`: connected, and the answer did not come. */
  phase: 'connect' | 'response' | null
  connectedMs: number | null
}

/** A fetch-shaped client, with the two deadlines `ownConnection` keeps (a plain `fetch` ignores them). */
export type Asker = (url: string, init: RequestInit & { connectMs?: number; headMs?: number }) => Promise<Response>

/**
 * The one line a check that got no answer in time is logged with: how long it took, and whether the
 * connection or the answer was what did not come. A check that was answered or refused is not logged:
 * its sentence is the refusal itself.
 */
export function sawLine(id: string, origin: string, saw: Saw): string {
  const where = saw.phase === 'response' ? `connected in ${saw.connectedMs ?? '?'} ms, then no answer within ${saw.tookMs} ms` : `no connection within ${saw.tookMs} ms`
  return `kehikko: the check of ${id} at ${origin} timed out: ${where}`
}

/** Ask a module's manifest whether it is `id`, and whether it is the process this host started. Never throws. */
export async function askManifest(ask: Asker, name: string, id: string, target: { origin: string; token: string | null }, patienceMs: number, signal?: AbortSignal): Promise<{ identity: Identity; saw: Saw }> {
  const control = new AbortController()
  const timer = setTimeout(() => control.abort(), patienceMs)
  const stop = () => control.abort()
  signal?.addEventListener('abort', stop, { once: true })
  const began = performance.now()
  const took = () => Math.round(performance.now() - began)
  let response: Response
  try {
    response = await ask(`${target.origin}${WELL_KNOWN}`, { signal: control.signal, redirect: 'manual', connectMs: patienceMs, headMs: patienceMs })
  } catch (error) {
    clearTimeout(timer)
    signal?.removeEventListener('abort', stop)
    const saw: Saw = error instanceof Unanswered ? { tookMs: Math.round(error.tookMs), phase: error.phase, connectedMs: error.connectedMs } : { tookMs: took(), phase: 'connect', connectedMs: null }
    /* Slow or not running, by the one rule. */
    if (silenceOf(error) === 'slow') return { identity: { ok: false, status: 503, why: slowSaid(name, target.origin, patienceMs), slow: true }, saw }
    return { identity: { ok: false, status: 503, why: downSaid(name, target.origin) }, saw }
  }
  signal?.removeEventListener('abort', stop)
  try {
    const saw: Saw = { tookMs: took(), phase: null, connectedMs: null }
    const stranger = `Something else is answering at ${target.origin}, where ${name} is registered, so nothing was sent there. ${name} is not running, or moved to another port.`
    if (!response.ok) return { identity: { ok: false, status: 502, why: stranger }, saw }
    const body = (await response.json().catch(() => null)) as { id?: unknown; build?: unknown } | null
    if (!body || typeof body.id !== 'string' || body.id !== id) return { identity: { ok: false, status: 502, why: stranger }, saw }
    const said = readBuild(body.build)?.start ?? response.headers.get(START_HEADER)
    if (startVerdict(target.token, said) === 'other') {
      return {
        identity: {
          ok: false,
          status: 502,
          why: `The ${name} answering at ${target.origin} is not the process this host started there, so nothing was sent to it. It may be an older copy that is still running.`,
        },
        saw,
      }
    }
    return { identity: { ok: true }, saw }
  } finally {
    clearTimeout(timer)
  }
}

/** The client a check uses unless told another: a connection of its own. */
export const ownAsker: Asker = (url, init) =>
  ownConnection(url, {
    method: init.method ?? 'GET',
    ...(init.headers ? { headers: init.headers } : {}),
    /* Only what the host sends over its own connection: a check and a stream's `GET`, neither with a body. */
    body: typeof init.body === 'string' ? init.body : null,
    signal: init.signal ?? null,
    connectMs: init.connectMs,
    headMs: init.headMs,
  })
