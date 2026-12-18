import { heapStats } from 'bun:jsc'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { TrafficCall } from 'kehikot-module-protocol'

import { PRESS_SECONDS, type PerfState } from '../../src/shared/perf.ts'

import { readProfile, tidyProfile, type CpuProfile } from './cpuProfile.ts'
import { tapKehikot } from './kehikotEvents.ts'
import type { Stall } from './loopStalls.ts'
import { summaryText, trafficTables, watchedFolder, type PerfSummary, type ProcessCpu, type StallSeen } from './perfSummary.ts'
import { runQuiet } from './processTable.ts'
import { projectSize } from './projectSize.ts'
import { startSelfProfile, type SelfProfiler } from './selfProfiler.ts'
import { because } from './trafficContext.ts'
import { storeReads } from './treeReading.ts'

/**
 * "Record performance": one press, a window of the host's life, and a folder in the logs directory that says which
 * functions burned the time (Jalez/kehikko#611). The folder holds the host's CPU profile (`host.cpuprofile`, which
 * Chrome DevTools or speedscope opens), `summary.json` and `summary.md` (`perfSummary.ts`), the text a person pastes
 * into an issue.
 *
 * ## What the window gathers
 *
 * - The host's own CPU profile, in process (`selfProfiler.ts`).
 * - Every stall over 100 ms the stall watcher heard (`loopStalls.ts`), with what the profile sampled while it lasted.
 * - Every request and call the traffic record kept (`traffic.ts`): per route, host → module, module → host, and
 *   outside this computer.
 * - Every event the watch of `.kehikot/` heard (`kehikotEvents.ts`), by folder, and how often the tree of spaces was
 *   read again whole or patched (`storeReads`).
 * - CPU time of the host and of each module process it started, and their children (`ps`).
 * - Memory each second; the heap's most common object types once, at the end.
 * - After the window, each watched project's size: spaces, epics, files and bytes by top-level folder.
 *
 * ## Costs nothing when nobody records
 *
 * Every tap is a null check until a recording sets it, and is cleared when it ends; the profiler is started and
 * stopped. One recording at a time; the last result is kept in memory for the page and the door to read.
 *
 * ## Privacy
 *
 * No file contents, issue titles, message text or names of spaces: see `perfSummary.ts`, `projectSize.ts` and
 * `tidyUrl` (`cpuProfile.ts`). The page says so before the press.
 */

/** The window a press records, unless asked for another. */
export const RECORD_MS = PRESS_SECONDS * 1000
export const RECORD_MS_LEAST = 5_000
export const RECORD_MS_MOST = 300_000

export type { PerfState }

export interface PerfDeps {
  /** The logs directory the folder is made in. */
  dir(): string
  /** This app's own source root, for frames said relative to it. */
  appRoot: string | null
  stalls: { listen(heard: (stall: Stall) => void): () => void; wake(): void }
  traffic: { listen(heard: (row: TrafficCall) => void): () => void }
  /** The projects whose `.kehikot/` is watched now. */
  roots(): string[]
  /** The module processes this host started. */
  modules(): { id: string; pid: number }[]
  /**
   * The modules run as Workers in the module host, each with its last beat (`SharedRuntime.stats`): their
   * pid is the module host's, so they are rows under it, told by their own thread's CPU and heap.
   */
  workers?(): Promise<WorkerBeat[]>
  /** The module host's id, which those rows are put under. */
  workersUnder?: string
  /** Which module a loopback address is, by its port; null when none. */
  moduleOf(host: string): string | null
  /** Versions and the machine, first in the summary. */
  facts(): Record<string, string | number | boolean | null>
  /** The traffic record's `by` for this host. */
  hostBy: string
  log?(line: string): void
}

interface Window {
  by: string
  ms: number
  startedAt: Date
  startPerf: number
  startCpu: NodeJS.CpuUsage
  startStore: Record<string, number>
  startPs: Map<number, PsRow> | null
  startWorkers: WorkerBeat[]
  profiler: SelfProfiler | null
  profileWhy: string | null
  /** When the profiler started, in `performance.now()`: the middle of the call that started it. */
  profileMid: number
  rows: TrafficCall[]
  stalls: (Stall & { objects?: number })[]
  /** Heap growth between answered requests, by route; and the heap at the last one. */
  alloc: Map<string, { bytes: number; count: number }>
  lastHeap: number
  events: number
  byFolder: Map<string, number>
  rss: number[]
  heap: number[]
  untap: (() => void)[]
  timer: ReturnType<typeof setTimeout>
  ticker: ReturnType<typeof setInterval>
  early: boolean
  done: Promise<PerfState>
  settle(state: PerfState): void
}

/** The most rows a window keeps: a busy host makes a few thousand a minute. */
const MOST_ROWS = 200_000

export class PerfRecorder {
  #deps: PerfDeps | null = null
  #window: Window | null = null
  #state: PerfState = { state: 'idle' }
  #saving: Promise<PerfState> | null = null

  configure(deps: PerfDeps): this {
    this.#deps = deps
    return this
  }

  state(): PerfState {
    return this.#state
  }

  /** Start a window of `ms` (clamped); a window already running is answered with its state, not a second one. */
  async start(ms: number = RECORD_MS, by = 'the page'): Promise<{ ok: true; state: PerfState } | { ok: false; why: string; state: PerfState }> {
    const deps = this.#deps
    if (!deps) return { ok: false, why: 'The recorder is not set up in this host.', state: this.#state }
    if (this.#window || this.#saving) return { ok: false, why: 'A recording is already running.', state: this.#state }
    const length = Math.round(Math.min(RECORD_MS_MOST, Math.max(RECORD_MS_LEAST, Number.isFinite(ms) ? ms : RECORD_MS)))
    const startPs = await psTable()
    const startWorkers = (await deps.workers?.()) ?? []
    const before = performance.now()
    const started = await startSelfProfile()
    const after = performance.now()
    let settle!: (state: PerfState) => void
    const done = new Promise<PerfState>((resolve) => (settle = resolve))
    const window: Window = {
      by,
      ms: length,
      startedAt: new Date(),
      startPerf: performance.now(),
      startCpu: process.cpuUsage(),
      startStore: { ...storeReads },
      startPs,
      startWorkers,
      profiler: started.ok ? started.profiler : null,
      profileWhy: started.ok ? null : started.why,
      profileMid: (before + after) / 2,
      rows: [],
      stalls: [],
      alloc: new Map(),
      lastHeap: process.memoryUsage().heapUsed,
      events: 0,
      byFolder: new Map(),
      rss: [],
      heap: [],
      untap: [],
      timer: setTimeout(() => void this.#finish(), length),
      // kehikot-polling: allow a recording’s memory and stall watch, once a second while the person records
      ticker: setInterval(() => because('performance: a recording’s memory and stall watch', () => this.#tick()), 1000),
      early: false,
      done,
      settle,
    }
    /* Each stall with the objects on the heap after it: a count of some milliseconds, taken only while recording, just
       after the stall watcher's tick so its cost is not booked to that timer. */
    window.untap.push(
      deps.stalls.listen((stall) => {
        const seen: Stall & { objects?: number } = { ...stall }
        window.stalls.push(seen)
        queueMicrotask(() => {
          seen.objects = objectCount()
        })
      }),
    )
    window.untap.push(
      deps.traffic.listen((row) => {
        if (window.rows.length < MOST_ROWS) window.rows.push(row)
        if (row.side === 'in') allocated(window, `${row.kind} ${row.reason ?? '(no reason given)'}`)
      }),
    )
    tapKehikot((name) => {
      window.events++
      const folder = watchedFolder(name)
      window.byFolder.set(folder, (window.byFolder.get(folder) ?? 0) + 1)
    })
    window.untap.push(() => tapKehikot(null))
    this.#window = window
    this.#tick()
    this.#state = { state: 'recording', startedAt: window.startedAt.toISOString(), endsAt: Date.now() + length, ms: length, by }
    deps.log?.(`kehikko: recording performance for ${Math.round(length / 1000)} s (${by})${started.ok ? '' : ` without a CPU profile: ${started.why}`}`)
    return { ok: true, state: this.#state }
  }

  /** End the running window now; its folder is written as at the end of a full one. */
  stop(): PerfState {
    if (this.#window) {
      this.#window.early = true
      void this.#finish()
    }
    return this.#state
  }

  /** Resolves with the state once the running window is saved (or at once when none runs). */
  finished(): Promise<PerfState> {
    if (this.#window) return this.#window.done
    if (this.#saving) return this.#saving
    return Promise.resolve(this.#state)
  }

  /** The state once the window is saved, or after `ms`, whichever is first: a page's wait without a poll. */
  async wait(ms: number): Promise<PerfState> {
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([this.finished(), new Promise((resolve) => (timer = setTimeout(resolve, Math.max(0, Math.min(ms, 25_000)))))])
    clearTimeout(timer)
    return this.#state
  }

  #tick(): void {
    const window = this.#window
    if (!window) return
    const used = process.memoryUsage()
    window.rss.push(used.rss)
    window.heap.push(used.heapUsed)
    /* The stall watcher sleeps when no work is given a reason; while recording it listens throughout. */
    this.#deps?.stalls.wake()
  }

  async #finish(): Promise<PerfState> {
    const window = this.#window
    const deps = this.#deps
    if (!window || !deps) return this.#state
    this.#window = null
    clearTimeout(window.timer)
    clearInterval(window.ticker)
    for (const untap of window.untap) untap()
    const endPerf = performance.now()
    const windowMs = Math.max(1, endPerf - window.startPerf)
    const cpu = process.cpuUsage(window.startCpu)
    this.#state = { state: 'saving', startedAt: window.startedAt.toISOString() }
    const saving = (async (): Promise<PerfState> => {
      try {
        let profile: CpuProfile | null = null
        let profileWhy = window.profileWhy
        if (window.profiler) {
          try {
            profile = await window.profiler.stop()
          } catch (error) {
            profileWhy = `the profile could not be read (${(error as Error).message})`
          }
        }
        const endPs = await psTable()
        const endWorkers = (await deps.workers?.()) ?? []
        const dir = join(deps.dir(), `performance-${stamp(window.startedAt)}`)
        await mkdir(dir, { recursive: true })
        let reading: ReturnType<typeof readProfile> | null = null
        if (profile) {
          const tidy = tidyProfile(profile, deps.appRoot)
          await writeFile(join(dir, 'host.cpuprofile'), JSON.stringify(tidy))
          reading = readProfile(tidy, deps.appRoot)
        }
        /* The profiler's clock against `performance.now()`: its start fell in the middle of the call that started it. */
        const offsetUs = profile ? profile.startTime - window.profileMid * 1000 : 0
        const stalls: StallSeen[] = window.stalls.map((one) => {
          const at = one.at
          const seen = reading ? reading.stackBetween((at - one.ms) * 1000 + offsetUs, at * 1000 + offsetUs) : null
          return {
            atMs: Math.round(at - window.startPerf),
            ms: one.ms,
            doing: one.doing,
            stack: seen?.stack ?? null,
            ...(seen ? { samples: seen.samples, share: seen.share } : {}),
            ...(one.heapMb ? { heapMb: one.heapMb } : {}),
            ...(one.ranMs !== undefined ? { ranMs: one.ranMs } : {}),
            ...(one.objects !== undefined ? { objects: one.objects } : {}),
          }
        })
        const tables = trafficTables(window.rows, deps.hostBy, deps.moduleOf)
        const storeNow: Record<string, number> = {}
        for (const [key, value] of Object.entries(storeReads)) storeNow[key] = value - (window.startStore[key] ?? 0)
        const processes: ProcessCpu[] = [
          { name: 'host', pid: process.pid, cpuS: round((cpu.user + cpu.system) / 1e6), treeCpuS: null, profile: profile ? 'host.cpuprofile' : null, ...(profile ? {} : { why: profileWhy ?? 'none' }) },
          ...deps.modules().map(({ id, pid }) => ({
            name: id,
            pid,
            cpuS: cpuOver(window.startPs, endPs, pid, false),
            treeCpuS: cpuOver(window.startPs, endPs, pid, true),
            profile: null,
            why: 'not profiled: this version profiles the host only',
          })),
        ]
        underModuleHost(processes, workerRows(window.startWorkers, endWorkers, windowMs, deps.workersUnder ?? 'the module host'))
        const projects: PerfSummary['projects'] = []
        for (const [n, root] of deps.roots().entries()) {
          const size = await projectSize(root)
          if (size) projects.push({ name: `project ${n + 1}`, ...size })
        }
        const summary: PerfSummary = {
          version: 1,
          startedAt: window.startedAt.toISOString(),
          windowMs: Math.round(windowMs),
          stoppedEarly: window.early,
          facts: { ...deps.facts(), 'started by': window.by },
          host: {
            cpuMs: Math.round((cpu.user + cpu.system) / 1000),
            core: round((cpu.user + cpu.system) / 1000 / windowMs, 3),
            profile: reading ? { busyMs: reading.busyMs, samples: reading.samples, intervalUs: reading.intervalUs, bySelf: reading.bySelf.slice(0, 100), byTotal: reading.byTotal.slice(0, 100), syncFs: reading.syncFs.slice(0, 100) } : null,
            ...(reading ? {} : { profileWhy: profileWhy ?? 'none' }),
          },
          processes,
          routes: tables.routes,
          stalls,
          watcher: { events: window.events, byFolder: Object.fromEntries(window.byFolder), storeReads: storeNow },
          calls: { hostToModule: tables.hostToModule, moduleToHost: tables.moduleToHost, outside: tables.outside },
          memory: { rssMb: span(window.rss), heapUsedMb: span(window.heap), heapTypes: await heapTypes() },
          allocation: Object.fromEntries(
            [...window.alloc].sort((a, b) => b[1].bytes - a[1].bytes).map(([key, one]) => [key, { mb: round(one.bytes / 1024 / 1024), count: one.count }] as const),
          ),
          projects,
        }
        const text = summaryText(summary)
        await writeFile(join(dir, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`)
        await writeFile(join(dir, 'summary.md'), text)
        deps.log?.(`kehikko: performance recording saved in ${dir}`)
        return { state: 'saved', dir, at: new Date().toISOString(), stoppedEarly: window.early, summary: text }
      } catch (error) {
        deps.log?.(`kehikko: the performance recording could not be saved: ${(error as Error).message}`)
        return { state: 'failed', why: `The recording could not be saved (${(error as Error).message}).` }
      }
    })()
    this.#saving = saving
    const state = await saving
    this.#saving = null
    this.#state = state
    window.settle(state)
    return state
  }
}

/** A module run as a Worker as the module host last sampled it (`WorkerStat` in `server/moduleHost/wire.ts`, said again here: base imports no module host). */
export interface WorkerBeat {
  id: string
  /** The module host's pid. */
  pid: number
  heapBytes: number
  /** Its thread's CPU since it started, ms. */
  cpuMs: number | null
  elu: number | null
  eluFrom: 'loop' | 'cpu' | null
  uptimeS: number
}

/**
 * One row per module run as a Worker (H5), from the module host's beats at the window's two ends. Its CPU
 * is its own thread's over the window: the difference of the two beats when it ran through the window,
 * all of it when it started inside the window, and unknown when it was started again in between or a
 * beat did not say. A beat is at most one watchdog round old (10 s), at either end.
 */
export function workerRows(start: readonly WorkerBeat[], end: readonly WorkerBeat[], windowMs: number, under: string): ProcessCpu[] {
  return end.map((last) => {
    const first = start.find((one) => one.id === last.id)
    const sameRun = first !== undefined && last.uptimeS >= first.uptimeS
    let cpuMs: number | null = null
    if (last.cpuMs !== null && sameRun && first.cpuMs !== null) cpuMs = Math.max(0, last.cpuMs - first.cpuMs)
    else if (last.cpuMs !== null && first === undefined && last.uptimeS * 1000 <= windowMs) cpuMs = last.cpuMs
    const heapMb = round(last.heapBytes / 1024 / 1024)
    const busy = last.elu === null ? 'its loop’s use unknown' : `loop ${Math.round(last.elu * 100)}% busy${last.eluFrom === 'cpu' ? ' (by its thread’s CPU)' : ''}`
    return {
      name: last.id,
      pid: last.pid,
      cpuS: cpuMs === null ? null : round(cpuMs / 1000),
      treeCpuS: null,
      profile: null,
      why: `a Worker in ${under}: heap ${heapMb} MB, ${busy}, up ${Math.round(last.uptimeS)} s`,
      under,
      heapMb,
      elu: last.elu,
      uptimeS: Math.round(last.uptimeS),
    }
  })
}

/** Put the Worker rows right after the module host's own row, or last when it has none. */
export function underModuleHost(processes: ProcessCpu[], rows: ProcessCpu[]): void {
  if (rows.length === 0) return
  const at = processes.findIndex((one) => one.name === rows[0]!.under)
  processes.splice(at === -1 ? processes.length : at + 1, 0, ...rows)
}

interface PsRow {
  pid: number
  ppid: number
  cpuS: number
}

/** `ps` CPU time: `[[hh:]mm:]ss[.ff]`, in seconds. */
export function psSeconds(said: string): number | null {
  const parts = said.trim().split(':')
  if (!parts.length || parts.some((one) => !/^\d+(?:\.\d+)?$/.test(one))) return null
  return parts.reduce((sum, one) => sum * 60 + Number(one), 0)
}

/** Every process's parent and CPU time so far, or null when `ps` could not be read. */
export function parsePsTimes(text: string): Map<number, PsRow> {
  const out = new Map<number, PsRow>()
  for (const line of text.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\S+)\s*$/.exec(line)
    if (!match) continue
    const cpuS = psSeconds(match[3]!)
    if (cpuS !== null) out.set(Number(match[1]), { pid: Number(match[1]), ppid: Number(match[2]), cpuS })
  }
  return out
}

async function psTable(): Promise<Map<number, PsRow> | null> {
  if (process.platform === 'win32') return null
  const text = await runQuiet(['ps', '-A', '-o', 'pid=,ppid=,time='])
  return text === null ? null : parsePsTimes(text)
}

/** CPU seconds `pid` used between two readings, alone or with every process under it (as the end reading has them). */
export function cpuOver(start: Map<number, PsRow> | null, end: Map<number, PsRow> | null, pid: number, tree: boolean): number | null {
  if (!start || !end || !end.has(pid)) return null
  const pids = new Set([pid])
  if (tree) {
    for (let before = 0; before !== pids.size; ) {
      before = pids.size
      for (const row of end.values()) if (pids.has(row.ppid)) pids.add(row.pid)
    }
  }
  let sum = 0
  for (const one of pids) sum += (end.get(one)?.cpuS ?? 0) - (start.get(one)?.cpuS ?? 0)
  return round(Math.max(0, sum))
}

/** Objects on the JS heap now; undefined where it cannot be read. Some milliseconds on a large heap: only while recording. */
function objectCount(): number | undefined {
  try {
    return heapStats().objectCount
  } catch {
    return undefined
  }
}

/** The heap's growth since the last answered request, filed under this one's route. */
function allocated(window: Window, key: string): void {
  const heap = process.memoryUsage().heapUsed
  const grew = heap - window.lastHeap
  window.lastHeap = heap
  const kept = window.alloc.get(key) ?? { bytes: 0, count: 0 }
  kept.count++
  if (grew > 0) kept.bytes += grew
  window.alloc.set(key, kept)
}

async function heapTypes(): Promise<{ type: string; count: number }[]> {
  try {
    const jsc = (await import('bun:jsc')) as { heapStats?: () => { objectTypeCounts?: Record<string, number> } }
    const counts = jsc.heapStats?.().objectTypeCounts ?? {}
    return Object.entries(counts)
      .map(([type, count]) => ({ type, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 20)
  } catch {
    return []
  }
}

function span(values: readonly number[]): { start: number; max: number; end: number } {
  const mb = (bytes: number) => Math.round(bytes / 1024 / 1024)
  if (!values.length) return { start: 0, max: 0, end: 0 }
  return { start: mb(values[0]!), max: mb(Math.max(...values)), end: mb(values.at(-1)!) }
}

function round(value: number, places = 1): number {
  const scale = 10 ** places
  return Math.round(value * scale) / scale
}

/** `2026-12-09-1530-12`, local time: a folder name a person can sort and read. */
export function stamp(at: Date): string {
  const two = (n: number) => String(n).padStart(2, '0')
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}-${two(at.getHours())}${two(at.getMinutes())}-${two(at.getSeconds())}`
}

/** This host's recorder: the page's routes and the door's tool both use it. */
export const perfRecorder = new PerfRecorder()
