/**
 * The page's side of "Record performance" (`server/page/perfRoutes.ts`): the recorder's state, starting and stopping
 * a window, waiting for its result without a poll (`?wait=`), and the words the Diagnostics row says.
 */

import { PRESS_SECONDS, type PerfState } from '@/shared/perf.ts'

export { PRESS_SECONDS, type PerfState }

/** What the page is told before it records, in plain words. */
export const PERF_PRIVACY =
  'For two minutes, Kehikot records which of its own functions use the computer’s time while you work as usual, and saves it in the logs folder. It records no file contents, issue titles, message text or names of spaces.'

const WAIT_MS = 20_000

const STATES = new Set(['idle', 'recording', 'saving', 'saved', 'failed'])

function read(body: unknown): PerfState | null {
  const one = body as { state?: unknown } | null
  return one && typeof one.state === 'string' && STATES.has(one.state) ? (one as PerfState) : null
}

const post = (path: string, body: unknown = {}) =>
  fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

/** The recorder's state now; null when the host did not answer. */
export async function fetchPerf(signal?: AbortSignal): Promise<PerfState | null> {
  return (await fetchPerfWithAuto(signal)).state
}

/** The recorder's state and "Record automatically when slow", in one read. */
export async function fetchPerfWithAuto(signal?: AbortSignal): Promise<{ state: PerfState | null; auto: boolean | null }> {
  const response = await fetch('/host/perf', { cache: 'no-store', signal }).catch(() => null)
  const body = await response?.json().catch(() => null)
  return { state: read(body), auto: autoOf(body) }
}

/** "Record automatically when slow", as the host keeps it (every answer of `/host/perf` carries it). */
export const autoOf = (body: unknown): boolean | null => {
  const auto = (body as { auto?: unknown } | null)?.auto
  return typeof auto === 'boolean' ? auto : null
}

export const PERF_AUTO = {
  label: 'Record automatically when slow',
  description:
    'When Kehikot has been slow for a few minutes, it records two minutes by itself, at most once a day, and says so in the Inbox. Off, the Inbox only offers a recording.',
} as const

/** Turn "Record automatically when slow" on or off; what it is now, or null when the host did not take it. */
export async function setPerfAuto(on: boolean): Promise<boolean | null> {
  const response = await post('/host/perf/auto', { on }).catch(() => null)
  return autoOf(await response?.json().catch(() => null))
}

/** The state once the recording is saved, or after about 20 s, whichever is first. */
export async function waitPerf(signal?: AbortSignal): Promise<PerfState | null> {
  const response = await fetch(`/host/perf?wait=${WAIT_MS}`, { cache: 'no-store', signal }).catch(() => null)
  return read(await response?.json().catch(() => null))
}

/** Start a window; the state it started in, or why not. */
export async function startPerf(seconds = PRESS_SECONDS): Promise<{ state: PerfState | null; why: string | null }> {
  const response = await post('/host/perf/record', { seconds }).catch(() => null)
  const body = (await response?.json().catch(() => null)) as { error?: string } | null
  if (!response) return { state: null, why: 'Kehikot did not answer. Nothing is recording.' }
  return { state: read(body), why: response.ok ? null : (body?.error ?? 'The recording did not start.') }
}

export async function stopPerf(): Promise<PerfState | null> {
  const response = await post('/host/perf/stop').catch(() => null)
  return read(await response?.json().catch(() => null))
}

/** Show the saved folder in the system's file browser; null when it was shown, else why not. */
export async function revealPerf(): Promise<string | null> {
  const response = await post('/host/perf/reveal').catch(() => null)
  const body = (await response?.json().catch(() => null)) as { ok?: boolean; error?: string } | null
  return body?.ok ? null : (body?.error ?? 'The folder could not be shown.')
}

/** `1:05 left`, from the time the window ends. */
export function leftSaid(endsAt: number, now: number): string {
  const s = Math.max(0, Math.ceil((endsAt - now) / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} left`
}

/** How far through the window, 0–100. */
export function doneShare(state: Extract<PerfState, { state: 'recording' }>, now: number): number {
  return Math.max(0, Math.min(100, ((now - (state.endsAt - state.ms)) / state.ms) * 100))
}

/** The press's words for the system's file browser. */
export const revealWords = (mac: boolean) => (mac ? 'Reveal in Finder' : 'Show folder')
