import { spawn } from 'node:child_process'
import { closeSync, openSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import type { Readable, Writable } from 'node:stream'

import { LIMITS, TRAFFIC_WORKERS_MAX, type TrafficWorker } from 'kehikot-module-protocol'
import { BUNDLE_FORMAT, readBundleInfo, runsOf, type BundleInfo } from 'kehikot-module-protocol/bundle'

import { compiled } from '../base/asBun.ts'
import { logFile } from '../base/moduleLog.ts'
import { moduleHostOver, type ModuleHostClient } from '../moduleHost/client.ts'
import { MODULE_HOST_ENV, STOP_GRACE_MS, workerStats, type Event, type WorkerStat, type WorkerState } from '../moduleHost/wire.ts'
import { allocatorEnv } from '../modules/allocatorEnv.ts'
import { mintStartToken, moduleEnv, type Child, type Nursery, type Runnable, type Started } from '../modules/launch.ts'

/**
 * Official modules as Workers in one module host (hybrid B: H2, H3, H6), behind `KEHIKOT_SHARED_RUNTIME`:
 * on by default since H6, and `off` is the rollback.
 *
 * - **Where a module runs** is `sharedEntry`: the switch on, an installed bundle whose `bundle.json`
 *   says `runs: "worker"`, and an id on the official list. Anything else — pinned versions, checkouts,
 *   third-party modules — is spawned as a process, as before.
 * - **The module host** is started lazily, by the first module placed in it, as a process in the
 *   Nursery under `MODULE_HOST_ID`. Its channel is its stdin and stdout. It is stopped by `quit`, then SIGKILL to its group
 *   after the grace: never by SIGTERM, which Bun 1.4.4 may not deliver to a process whose Workers
 *   hold PTYs. When it ends, every module it held counts as exited, and
 *   the next start waits out a backoff before starting a new one.
 * - **A Worker child** is a `Child` that is `shared` (its pid is the module host's, never signalled for
 *   one module), alive until the module host says its `exit`, and stopped through the module host.
 *   Its exit calls `exited(code)` exactly as a process's does, so failures, restarts and the Inbox
 *   behave as for a process. A Worker the watchdog ended (H4) is also said, once, through `killed`.
 */

export const MODULE_HOST_ID = 'kehikot.module-host'
export const SHARED_RUNTIME_ENV = 'KEHIKOT_SHARED_RUNTIME'

/**
 * The switch: on unless said off (`off`, `0`, `false`, `no`), the rollback (H6). A module whose bundle
 * says `runs: "process"` or that is not official is still spawned either way (`sharedEntry`).
 */
export function sharedRuntimeOn(env: Record<string, string | undefined> = process.env): boolean {
  return !['off', '0', 'false', 'no'].includes((env[SHARED_RUNTIME_ENV] ?? '').trim().toLowerCase())
}

export interface Placement {
  on: boolean
  official(id: string): boolean
  /** `bundle.json` of a folder (`readBundleInfo`); a seam for tests. */
  bundle?(dir: string): BundleInfo | null
}

/** The entry a module runs from as a Worker, or null when it is spawned as a process. */
export function sharedEntry(id: string, dir: string | undefined, placement: Placement): string | null {
  if (!placement.on || !dir || !placement.official(id)) return null
  const info = (placement.bundle ?? readBundleInfo)(dir)
  if (!info || info.format !== BUNDLE_FORMAT || runsOf(info) !== 'worker') return null
  const root = resolve(dir)
  const entry = resolve(root, info.entry)
  return entry.startsWith(root + sep) ? entry : null
}

/** How long the next module host waits after one ended, by how many ended in a row. */
export const BACKOFF_MS = [500, 2_000, 5_000, 15_000, 30_000]
/** A module host that ran this long before it ended starts the count again. */
const STEADY_MS = 60_000
/** Stats as `traffic.read` says them (protocol 2.180.0, `trafficWorkerSchema`): `at` in ms, at most `TRAFFIC_WORKERS_MAX`. */
export function trafficWorkers(stats: readonly WorkerStat[]): TrafficWorker[] {
  return stats.slice(0, TRAFFIC_WORKERS_MAX).map((one) => ({ ...one, id: one.id.slice(0, LIMITS.TRAFFIC_BY), at: Math.max(0, Date.parse(one.at) || 0) }))
}

/** How old the stats `latest` answers with may be before they are read again: half a beat. */
export const LATEST_MS = 5_000
/** What a stop of the module host leaves between its Workers' grace and the SIGKILL to its group. */
export const QUIT_MARGIN_MS = 2_000

/** The module host as started: its process, and the pipes the host talks to it over. */
export type Spawned = { ok: true; child: Child; input: Readable; output: Writable } | { ok: false; why: string }

/**
 * Start the module host: `run`'s script and args, in its own process group, its env as a module's
 * (`moduleEnv`) with `KEHIKOT_MODULE_HOST=stdio`, stdin and stdout piped to the host, stderr to its log.
 * Pipes, not a socket: an idle socket costs a Bun loop ~75 wakes a minute at each end, a pipe none
 * (upstream: https://github.com/oven-sh/bun/issues/50825).
 */
export function spawnModuleHost(run: Runnable, exited: (code: number | null) => void): Spawned {
  try {
    const log = openSync(run.log ?? '/dev/null', 'a')
    const child = spawn(run.script, run.args ?? [], {
      cwd: run.dir,
      env: { ...allocatorEnv(), ...moduleEnv(run, mintStartToken()), [MODULE_HOST_ENV]: 'stdio' },
      detached: true,
      stdio: ['pipe', 'pipe', log],
      shell: false,
    })
    closeSync(log)
    let gone = child.pid === undefined
    child.on('exit', (code) => {
      gone = true
      exited(code)
    })
    child.on('error', () => (gone = true))
    child.unref()
    if (child.pid === undefined || !child.stdin || !child.stdout) return { ok: false, why: 'no process' }
    return { ok: true, child: { pid: child.pid, alive: () => !gone && child.exitCode === null && child.signalCode === null }, input: child.stdout, output: child.stdin }
  } catch (error) {
    return { ok: false, why: (error as Error).message }
  }
}

export interface SharedDeps {
  nursery: Nursery
  /** The watchdog ended a module: said once, for its Inbox line. */
  killed?(id: string, why: string): void
  log?(line: string): void
  /* Seams, for tests. */
  spawn?: typeof spawnModuleHost
  signal?: (pid: number, signal: NodeJS.Signals) => void
  /** The module host's command: bun and `main.ts`, or a compiled host itself. */
  command?: { script: string; args: string[] }
}

interface Worker {
  child: Child
  ended(code: number | null): void
}

/** The module host's command: this binary, which runs `main.ts` when compiled (`build-sidecar.ts`), or bun with it. */
function moduleHostCommand(): { script: string; args: string[] } {
  return compiled() ? { script: process.execPath, args: [] } : { script: process.execPath, args: [join(import.meta.dir, '..', 'moduleHost', 'main.ts')] }
}

const sleep = (ms: number) => new Promise((wake) => setTimeout(wake, ms))

export class SharedRuntime {
  readonly #deps: SharedDeps
  readonly #log: (line: string) => void
  readonly #workers = new Map<string, Worker>()
  #client: Promise<ModuleHostClient> | null = null
  #pid = 0
  /** The last `stats()`, for a synchronous reader (`latest`), and the read under way. */
  #seen: { at: number; stats: WorkerStat[] } | null = null
  #reading: Promise<void> | null = null
  #deaths = 0
  #notBefore = 0

  constructor(deps: SharedDeps) {
    this.#deps = deps
    this.#log = deps.log ?? ((line) => console.log(line))
  }

  /** Start one module as a Worker. Synchronous like a spawn: the module host is reached after, and a refusal is an exit. */
  start(id: string, run: Runnable, entry: string, exited: (code: number | null) => void): Started {
    const token = mintStartToken()
    let gone = false
    const ended = (code: number | null) => {
      if (gone) return
      gone = true
      if (this.#workers.get(id)?.child === child) this.#workers.delete(id)
      exited(code)
    }
    const runtime = this
    const child: Child = {
      get pid() {
        return runtime.#pid
      },
      shared: true,
      alive: () => !gone,
      stop: (graceMs) => {
        void this.#ready()
          .then((client) => client.stop(id, graceMs))
          .catch(() => ended(null))
      },
    }
    this.#workers.set(id, { child, ended })
    const start = { id, entry, dir: run.dir, port: run.port ?? 0, env: moduleEnv(run, token), log: run.log ?? '/dev/null' }
    void this.#ready()
      .then((client) => client.start(start))
      .catch((error: Error) => {
        this.#log(`kehikko: ${id} did not start in the module host: ${error.message}`)
        ended(1)
      })
    return { ok: true, command: `${run.command} (in the module host)`, child, token }
  }

  /** Every Worker as the module host tells it, with the watchdog's samples; empty when none runs. */
  async status(): Promise<WorkerState[]> {
    if (!this.#client) return []
    return await (await this.#client).status()
  }

  /**
   * Each live module's last beat, under the module host's pid (H5): what a performance recording shows
   * per module where its pid says nothing. Empty when no module host runs or it does not answer.
   */
  async stats(): Promise<WorkerStat[]> {
    const pid = this.#pid
    if (!pid) return []
    try {
      return workerStats(await this.status(), pid)
    } catch {
      return []
    }
  }

  /**
   * The last stats without waiting: what `traffic.read` answers with (protocol 2.180.0), which is synchronous.
   * Read again in the background when older than `LATEST_MS`, so a reader asking every second costs one
   * question to the module host per `LATEST_MS`; empty while no module host runs.
   */
  latest(now: number = Date.now()): WorkerStat[] {
    if (!this.#pid) return []
    if (!this.#reading && (!this.#seen || now - this.#seen.at >= LATEST_MS)) {
      this.#reading = this.stats()
        .then((stats) => {
          this.#seen = { at: Date.now(), stats }
        })
        .finally(() => {
          this.#reading = null
        })
    }
    return this.#seen?.stats ?? []
  }

  #ready(): Promise<ModuleHostClient> {
    if (this.#client) return this.#client
    const client = this.#boot()
    this.#client = client
    client.catch(() => {
      if (this.#client === client) this.#client = null
    })
    return client
  }

  async #boot(): Promise<ModuleHostClient> {
    const wait = this.#notBefore - Date.now()
    if (wait > 0) await sleep(wait)
    const { script, args } = this.#deps.command ?? moduleHostCommand()
    const at = Date.now()
    const run: Runnable = { id: MODULE_HOST_ID, dir: dirname(script), script, args, port: null, url: '', command: [script, ...args].join(' '), log: logFile(MODULE_HOST_ID) }
    const ran = (this.#deps.spawn ?? spawnModuleHost)(run, (code) => this.#died(at, code))
    if (!ran.ok) throw new Error(`the module host did not start: ${ran.why}`)
    const spawned = ran.child
    const client = await moduleHostOver(ran.input, ran.output)
    const host: Child = { pid: spawned.pid, alive: () => spawned.alive(), stop: (graceMs) => this.#quit(spawned, client, graceMs) }
    this.#pid = host.pid
    this.#deps.nursery.keep(MODULE_HOST_ID, { child: host, at, url: '' })
    client.on((event) => this.#heard(event))
    /* Its stdout ended while it runs: its Workers go unheard, so it is stopped, and its end is the news. */
    void client.closed.then(() => {
      if (host.alive()) this.#deps.nursery.stop(MODULE_HOST_ID)
    })
    this.#log(`kehikko: the module host runs (pid ${host.pid}), on its stdio`)
    return client
  }

  /**
   * Stop the module host: `quit` (each Worker gets `kehikot.stop` and the grace left after
   * `QUIT_MARGIN_MS`), and SIGKILL to its group once `graceMs` is over if it is still there. With no
   * connection to ask on, or a `quit` refused, SIGKILL at once.
   */
  #quit(spawned: Child, client: ModuleHostClient | null, graceMs: number): void {
    let killed = false
    const kill = () => {
      if (killed || !spawned.alive()) return
      killed = true
      try {
        ;(this.#deps.signal ?? ((pid, sig) => process.kill(pid, sig)))(-spawned.pid, 'SIGKILL')
      } catch {
        /* Gone between the look and the signal. */
      }
    }
    if (!client) return kill()
    void client.quit(Math.max(0, Math.min(STOP_GRACE_MS, graceMs - QUIT_MARGIN_MS))).catch(kill)
    setTimeout(kill, graceMs).unref()
  }

  #heard(event: Event): void {
    if (event.event !== 'exit') return
    const worker = this.#workers.get(event.id)
    if (!worker) return
    if (event.killed) {
      this.#log(`kehikko: the watchdog stopped ${event.id}: ${event.killed}`)
      this.#deps.killed?.(event.id, event.killed)
    }
    worker.ended(event.code)
  }

  /** The module host ended: every module it held counts as exited, and the next one waits a while. */
  #died(at: number, code: number | null): void {
    this.#client = null
    this.#pid = 0
    this.#seen = null
    this.#deaths = Date.now() - at > STEADY_MS ? 1 : this.#deaths + 1
    const wait = BACKOFF_MS[Math.min(this.#deaths, BACKOFF_MS.length) - 1]!
    this.#notBefore = Date.now() + wait
    const held = [...this.#workers.values()]
    this.#log(`kehikko: the module host ended${code === null ? '' : ` (exit code ${code})`}; ${held.length} module(s) in it count as exited, and the next one starts in ${wait} ms at the earliest`)
    for (const worker of held) worker.ended(1)
  }
}

/**
 * Where a module the host started runs, as its start line says it: its own pid, or, for a Worker, the
 * module host's. The first Worker starts before the module host has booted, when that pid is not known
 * yet (it was logged as "pid 0"); the module host's own line, next, names it.
 */
export function whereItRuns(child: Pick<Child, 'pid' | 'shared'>): string {
  if (!child.shared) return `pid ${child.pid}`
  return child.pid ? `a Worker in the module host, pid ${child.pid}` : 'a Worker in the module host, which is starting'
}
