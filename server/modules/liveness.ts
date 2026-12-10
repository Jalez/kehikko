/**
 * Whether a module that did not answer is slow or is not running: the one rule, used everywhere
 * the host asks a module something and gets nothing back — the manifest a sweep reads
 * (`fetchManifest` in `discover.ts`, and so the modules menu and the containers), the health door
 * (`probe` in `manifests.ts`), and the check before a call is passed through a module's door
 * (`identify` in `moduleProxy.ts`).
 *
 * ## The rule
 *
 * A module's address is on this computer. A connection to a port nothing listens on is refused at
 * once, by the system, whatever the load. A port a process holds takes the connection, even when
 * the process is too busy to read it: the system accepts on its behalf. So a question that was cut
 * off because the answer took too long was asked of a process that is there — it is SLOW. Any other
 * failure (refused, reset, no such address) means nothing is there to answer — it is DOWN.
 *
 * "Not running" is said only of a module that is down. A slow one is running, and is said to be:
 * with how long it was given. Before this rule the door said "not running" for both, on a loaded
 * machine, of a module a person was typing to at that moment, and dropped the call.
 *
 * There is no per-module timeout and no exemption here: every module is judged by the same rule.
 *
 * Every such question is asked by the same client too, `ownFetch`: a connection of its own, so an
 * answer never waits behind the streams the host relays and a queue is never read as a slow module (#685).
 */

export { ownFetch } from './ownConnection.ts'

/** What an unanswered question says about a module: it is there and slow, or nothing is there. */
export type Silence = 'slow' | 'down'

/** The one rule. `error` is what a fetch of the module's own address threw. */
export function silenceOf(error: unknown): Silence {
  const name = (error as { name?: unknown } | null)?.name
  return name === 'AbortError' || name === 'TimeoutError' ? 'slow' : 'down'
}

/** Seconds, as said in a sentence: at least one, whole. */
function seconds(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000))
  return s === 1 ? '1 second' : `${s} seconds`
}

/** Said of a module that is down: nothing takes a connection at its address. */
export function downSaid(name: string, origin: string): string {
  return `${name} is not running: nothing answers at ${origin}.`
}

/** Said of a module that is slow: it is there and did not answer in the time it was given. */
export function slowSaid(name: string, origin: string, waitedMs: number): string {
  return `${name} is running at ${origin} but did not answer within ${seconds(waitedMs)}. It is busy, not stopped.`
}

/** Said when a door call waited for a slow module as long as a call is held, and the module still did not answer. Nothing was sent. */
export function stillWaitingSaid(name: string, origin: string, waitedMs: number): string {
  return `Still waiting for ${name}: it is running at ${origin} but has not answered for ${seconds(waitedMs)}, so the call was not sent. Try again in a moment.`
}
