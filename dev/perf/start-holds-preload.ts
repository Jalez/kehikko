/*
 * Loaded into the host before its own code (`bun --preload`), for `dev/perf/start-holds.ts` only.
 *
 * It sends every GitHub request to the bench's stand-in, and listens to the event loop with a timer of its own from
 * the first moment, so a hold is recorded whatever `server/base/loopStalls.ts` does in the checkout being measured.
 * On SIGUSR2 it writes what it heard to `START_HOLDS_OUT`; with `START_HOLDS_PROFILE=1`, the CPU profile too.
 */
import { writeFileSync } from 'node:fs'

import { startSelfProfile } from '../../server/base/selfProfiler.ts'

const out = process.env.START_HOLDS_OUT!
const github = process.env.START_HOLDS_GITHUB!
const EVERY_MS = 10
const OVER_MS = 40

const cpuMs = (): number => {
  const used = process.threadCpuUsage()
  return (used.user + used.system) / 1000
}

const inner = globalThis.fetch.bind(globalThis)
globalThis.fetch = Object.assign(
  (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    if (!/(^|\.)github(usercontent)?\.(com|io)$/.test(url.hostname)) return inner(input, init)
    return inner(`${github}/${url.hostname}${url.pathname}${url.search}`, init)
  },
  { preconnect: () => {} },
) as typeof fetch

/** Programs this process started: when, for how long the start itself held the thread, and which. */
const spawns: { at: number; ms: number; argv: string }[] = []
const spawn = Bun.spawn
;(Bun as { spawn: unknown }).spawn = (...args: unknown[]) => {
  const at = performance.now()
  const child = (spawn as (...a: unknown[]) => unknown)(...args)
  const first = args[0] as string[] | { cmd: string[] }
  spawns.push({ at, ms: performance.now() - at, argv: (Array.isArray(first) ? first : first.cmd).slice(0, 5).join(' ').slice(0, 120) })
  return child
}

const holds: { from: number; to: number; ms: number; ranMs: number }[] = []
let last = performance.now()
let ran = cpuMs()
setInterval(() => {
  const now = performance.now()
  const late = now - last - EVERY_MS
  const cpu = cpuMs()
  if (late > OVER_MS) holds.push({ from: last, to: now, ms: late, ranMs: cpu - ran })
  last = now
  ran = cpu
}, EVERY_MS)

const profiling = process.env.START_HOLDS_PROFILE === '1' ? await startSelfProfile(500) : null
const profileFrom = performance.now()

process.on('SIGUSR2', () => {
  void (async () => {
    const profile = profiling?.ok ? await profiling.profiler.stop() : null
    if (profile) writeFileSync(`${out}.cpuprofile`, JSON.stringify(profile))
    writeFileSync(out, JSON.stringify({ holds, spawns, profileFrom }))
  })()
})
