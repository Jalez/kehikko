import { SAMPLE, SAMPLED } from './wire.ts'

/*
 * The module host's watchdog, apart from the Workers it watches (`supervisor.ts`): the preload that answers it in each
 * Worker, and when a round is worth asking and a heap worth collecting.
 */

/**
 * The preload each Worker runs before its module: it answers the watchdog from the Worker's own
 * event loop. Plain JS written beside the socket at start, since a compiled host has no file of its own
 * to hand a Worker (and Bun takes no `blob:` preload).
 *
 * `heapSize` is the heap as of the last collection. With Bun's GC timer off (`BUN_GC_TIMER_DISABLE`,
 * which the host sets for every module) an idle Worker is never collected, so a leak stays under the
 * ceiling forever (measured, Bun 1.4.4: 64 MB held read as 48 MB for good). So it collects first, ~5 ms on
 * 64 MB and 300k objects, when its thread has run since it last collected (`ranSince`): a heap nobody
 * touched has nothing new to find, and each collection wakes every one of the GC's helper threads.
 */
export function ranSince(cpuMs: number | null, collectedMs: number | null): boolean {
  return cpuMs === null || collectedMs === null || cpuMs - collectedMs >= 5
}

export const SAMPLER = `import { parentPort } from 'node:worker_threads'
import { performance as perf } from 'node:perf_hooks'
import { heapStats } from 'bun:jsc'
const thread = () => {
  if (typeof process.threadCpuUsage !== 'function') return null
  const used = process.threadCpuUsage()
  return (used.user + used.system) / 1000
}
const loop = () => (typeof perf.eventLoopUtilization === 'function' ? perf.eventLoopUtilization() : null)
let last = { at: performance.now(), cpu: thread(), loop: loop() }
const ranSince = ${ranSince.toString()}
/* The thread's CPU when it last collected. */
let collected = null
parentPort?.on('message', (said) => {
  if (!said || said.type !== ${JSON.stringify(SAMPLE)}) return
  const now = { at: performance.now(), cpu: thread(), loop: loop() }
  const since = now.loop && last.loop ? perf.eventLoopUtilization(now.loop, last.loop) : null
  const wall = now.at - last.at
  let elu = null
  let eluFrom = null
  if (since && since.idle + since.active > 0) [elu, eluFrom] = [since.utilization, 'loop']
  else if (now.cpu !== null && last.cpu !== null && wall > 0) [elu, eluFrom] = [Math.min(1, (now.cpu - last.cpu) / wall), 'cpu']
  last = now
  if (ranSince(now.cpu, collected)) {
    Bun.gc(true)
    collected = thread()
  }
  parentPort.postMessage({ type: ${JSON.stringify(SAMPLED)}, heapBytes: heapStats().heapSize, cpuMs: now.cpu, elu, eluFrom, uptimeS: process.uptime() })
})
`

/** A round's question is worth asking when the process used this much CPU since the last one, in ms: a Worker in a loop uses a thousand times it. */
const RAN_MS = 10

/** What a round of the watchdog decides by: times in ms on one clock, `spentMs` the process's CPU since the last round. */
export interface Round {
  now: number
  everyMs: number
  restMs: number
  spentMs: number
  /** Whether every Worker has been sampled at least once. */
  sampled: boolean
  /** When the Workers were last asked. */
  beatAt: number
  /** When somebody last read their stats. */
  readAt: number
}

/**
 * Whether a round asks its Workers. Asked every round for nothing, and collecting each time, seven idle Workers were
 * ~500 wake-ups a minute of a module host nobody used (measured on Linux). A Worker that hangs in a loop, or grows
 * its heap, runs: the process's CPU says so, and the round after it asks, as before. One that blocks without running (a synchronous wait) is found within
 * `restMs` of it. While somebody reads the stats they are kept as fresh as they always were.
 */
export function roundAsks({ now, everyMs, restMs, spentMs, sampled, beatAt, readAt }: Round): boolean {
  return !sampled || spentMs >= RAN_MS || now - readAt <= 2 * everyMs || now - beatAt >= restMs
}

/** The process's CPU so far, every thread of it, in ms. */
export const processCpuMs = (): number => {
  const used = process.cpuUsage()
  return (used.user + used.system) / 1000
}
