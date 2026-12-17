import { appendFileSync, chmodSync, existsSync, mkdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { connect, createServer, type Server, type Socket } from 'node:net'
import type { Readable, Writable } from 'node:stream'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { Worker } from 'node:worker_threads'

import { WORKER_LEAVING, WORKER_LISTENING, WORKER_STOP, WORKER_STOPPED } from 'kehikot-module-protocol/run'

import { openRun } from '../base/moduleLog.ts'
import {
  HELLO_MAX,
  HELLO_MS,
  LINE_MAX,
  Lines,
  SAMPLE,
  SAMPLED,
  STOP_GRACE_MS,
  WATCH_DEFAULTS,
  line,
  parseLine,
  sameToken,
  sampledFrom,
  type Answer,
  type Event,
  type Leaving,
  type StartModule,
  type Stopped,
  type Watch,
  type WorkerState,
} from './wire.ts'

/**
 * The module host: one process that runs modules as Workers (hybrid B, H1).
 *
 * The host starts it as an ordinary child (`launch.ts` `start()`), and asks it
 * over its control socket (`wire.ts`) to start, stop and tell about the
 * modules it holds, one `Worker` each. A throw, a rejection, a
 * `process.exit` or a blocked loop in one Worker ends or stalls that Worker
 * only; the others keep answering.
 *
 * - **start** makes `new Worker(entry, { env: { ...env, PORT } })`. The
 *   Worker's `env` is its own (Bun isolates it when it is given), so a module
 *   sees exactly the environment the host gave it — a launch secret too, which
 *   therefore never passes through this process's `process.env`.
 * - **stop** posts `kehikot.stop`. A module on protocol 2.177.0 or later runs
 *   its own `stop()` (`onStop` flushes) and answers `kehikot.stopped`; then, or
 *   after the grace when it does not answer, the Worker is `terminate()`d.
 * - It stops only ids it started, and answers nothing that names a pid, a port
 *   or a path to stop.
 * - Each Worker's stdout and stderr are appended to the log file it was started
 *   with (the same file `moduleLog.ts` keeps for a module process), after a
 *   run header, so `tail` and `installing` read it as they read a process's.
 *
 * - **The watchdog** (H4, `Watch` in `wire.ts`): a preload in every Worker answers `SAMPLE` with its
 *   heap from its own event loop, and (H5) its thread's CPU, how busy its loop was since the last beat
 *   and its uptime: what the host shows per module beside its per-pid numbers (`workerStats`). Past the heap ceiling, or no answer for `hungMs`, and the Worker is
 *   terminated; its `exit` event says why (`killed`), with a code that is never 0.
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
const processCpuMs = (): number => {
  const used = process.cpuUsage()
  return (used.user + used.system) / 1000
}

interface Held {
  state: WorkerState
  worker: Worker
  log: string
  exited: Promise<number | null>
  /** Resolved when the module answers `kehikot.stopped`. */
  stoppedSaid: Promise<void>
  sayStopped: () => void
  stopping: Promise<Stopped> | null
  /** When the watchdog's unanswered sample was asked (performance.now()), or null. */
  asked: number | null
}

export interface ModuleHostOptions {
  /**
   * The host's channel: the module host's stdin and stdout (`main.ts`). An idle socket in a Bun loop
   * costs ~75 wakes a minute at each end; a pipe costs none (measured, Bun 1.4.4).
   */
  stdio?: { input: Readable; output: Writable }
  /** Or a control socket (`moduleHostSocket`), for tests and diagnostics. Its folder is made 0700. */
  socket?: string
  /** The token a socket client must say in hello (`moduleHostToken`). */
  token?: string
  /** The folder 0700 the watchdog's preload is written in: the socket's, or this. */
  dir?: string
  now?: () => Date
  /** The watchdog's ceilings (`WATCH_DEFAULTS`). */
  watch?: Partial<Watch>
  /** The process's CPU so far, in ms (`roundAsks`); tests give their own. */
  cpuMs?: () => number
  /**
   * After a `quit` has stopped every Worker and closed the socket: `main.ts` ends the process. `quit` is how
   * the host stops the module host, because a process holding Workers with a PTY may never get SIGTERM
   * (Bun 1.4.4); the SIGTERM handler is only a fallback.
   */
  quitted?: () => void
}

export interface ModuleHost {
  socket: string | null
  workers(): WorkerState[]
  /** Stop every Worker it holds, at once, each with its grace. */
  stopAll(graceMs?: number): Promise<void>
  /** Stop listening and remove the socket. Workers are left as they are. */
  close(): Promise<void>
}

/** Whether an entry is a file inside the folder said for it. */
function inside(entry: string, dir: string): boolean {
  return isAbsolute(entry) && isAbsolute(dir) && resolve(entry).startsWith(resolve(dir) + sep)
}

/** What is wrong with a start request, or null. */
export function startProblem(asked: Record<string, unknown>): string | null {
  const { id, entry, dir, port, env, log } = asked
  if (typeof id !== 'string' || id.length === 0) return 'start needs an id'
  if (typeof entry !== 'string' || typeof dir !== 'string' || !inside(entry, dir)) return 'start needs an absolute entry inside its dir'
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 0 || port > 65535) return 'start needs a port (0 for any)'
  if (env === null || typeof env !== 'object' || Object.values(env).some((value) => typeof value !== 'string')) return 'start needs env as strings'
  if (typeof log !== 'string' || !isAbsolute(log)) return 'start needs an absolute log file'
  return null
}

/** Is something answering at this socket path already? */
async function answering(path: string): Promise<boolean> {
  return await new Promise((done) => {
    const probe = connect(path)
    probe.once('connect', () => {
      probe.destroy()
      done(true)
    })
    probe.once('error', () => done(false))
  })
}

/** The socket's folder, made 0700 and this user's own. */
function readyFolder(folder: string): void {
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  chmodSync(folder, 0o700)
  const owner = statSync(folder).uid
  if (typeof process.getuid === 'function' && owner !== process.getuid()) {
    throw new Error(`The module host's socket folder ${folder} belongs to another user.`)
  }
}

/** Append to a log; a log that cannot be written is never a reason to stop a module. */
function append(log: string, chunk: Buffer | string): void {
  try {
    appendFileSync(log, chunk)
  } catch {
    /* Dropped. */
  }
}

const note = (log: string, text: string) => append(log, `[module host] ${text}\n`)

/** The Workers this module host started, by id: start, stop, tell. */
class Workers {
  readonly held = new Map<string, Held>()
  readonly #now: () => Date
  readonly #tell: (event: Event) => void
  readonly #sampler: string
  readonly #watch: Watch
  readonly #timer: ReturnType<typeof setInterval>
  readonly #cpuMs: () => number
  /** The process's CPU at the last round, the beats' own left out (read again as each is answered). */
  #cpuAt: number
  #beatAt = -Infinity
  #readAt = -Infinity

  constructor(now: () => Date, tell: (event: Event) => void, sampler: string, watch: Watch, cpuMs: () => number = processCpuMs) {
    this.#cpuMs = cpuMs
    this.#cpuAt = cpuMs()
    this.#now = now
    this.#tell = tell
    this.#sampler = sampler
    this.#watch = watch
    this.#timer = setInterval(() => this.#rounds(), watch.everyMs)
    this.#timer.unref()
  }

  close(): void {
    clearInterval(this.#timer)
  }

  /** One round of the watchdog: a Worker that has not answered the last one for `hungMs` is ended; the rest are asked, when there is something to find. */
  #rounds(): void {
    const now = performance.now()
    for (const one of this.#watched()) {
      if (one.asked === null) continue
      one.state.suspect = true
      if (now - one.asked >= this.#watch.hungMs) this.#kill(one, `its event loop did not answer for ${Math.round((now - one.asked) / 1000)} s`)
    }
    const cpu = this.#cpuMs()
    const spentMs = cpu - this.#cpuAt
    this.#cpuAt = cpu
    const { everyMs, restMs } = this.#watch
    const sampled = this.#watched().every((one) => one.state.sample !== null)
    if (roundAsks({ now, everyMs, restMs, spentMs, sampled, beatAt: this.#beatAt, readAt: this.#readAt })) this.#ask(now)
  }

  #watched(): Held[] {
    return [...this.held.values()].filter((one) => one.state.alive && !one.stopping && !one.state.killed)
  }

  /** Every Worker that owes no answer is asked for a sample. */
  #ask(now: number): void {
    this.#beatAt = now
    for (const one of this.#watched()) {
      if (one.asked !== null) continue
      one.asked = now
      one.worker.postMessage({ type: SAMPLE })
    }
  }

  /** The stats as somebody reads them: the next rounds keep them fresh, and samples left to age are taken again now. */
  read(): WorkerState[] {
    const now = performance.now()
    this.#readAt = now
    if (now - this.#beatAt > this.#watch.everyMs * 1.5) this.#ask(now)
    return this.states()
  }

  #sampled(one: Held, measured: NonNullable<ReturnType<typeof sampledFrom>>): void {
    const answeredMs = one.asked === null ? 0 : Math.round(performance.now() - one.asked)
    one.asked = null
    this.#cpuAt = this.#cpuMs()
    one.state.suspect = false
    one.state.sample = { ...measured, at: this.#now().toISOString(), answeredMs }
    const { heapBytes } = measured
    if (heapBytes > this.#watch.heapBytes) {
      const mb = (bytes: number) => Math.round(bytes / 1024 / 1024)
      this.#kill(one, `its heap reached ${mb(heapBytes)} MB, past its ${mb(this.#watch.heapBytes)} MB ceiling`)
    }
  }

  /** Over a ceiling: terminated at once, and its exit says why. */
  #kill(one: Held, why: string): void {
    if (one.state.killed || !one.state.alive) return
    one.state.killed = why
    note(one.log, `the watchdog stopped it: ${why}`)
    void one.worker.terminate()
  }

  states(): WorkerState[] {
    return [...this.held.values()].map((one) => ({ ...one.state }))
  }

  start(asked: StartModule): { ok: true; worker: WorkerState } | { ok: false; why: string } {
    if (this.held.get(asked.id)?.state.alive) return { ok: false, why: `${asked.id} is already running here` }
    openRun(asked.log, this.#now())
    let worker: Worker
    try {
      worker = new Worker(asked.entry, {
        env: { ...asked.env, PORT: String(asked.port) },
        stdout: true,
        stderr: true,
        preload: [this.#sampler],
      } as ConstructorParameters<typeof Worker>[1])
    } catch (error) {
      note(asked.log, `could not start: ${(error as Error).message}`)
      return { ok: false, why: `could not start ${asked.id}: ${(error as Error).message}` }
    }
    const one = this.#hold(asked, worker)
    return { ok: true, worker: { ...one.state } }
  }

  #hold(asked: StartModule, worker: Worker): Held {
    let sayStopped = () => {}
    const stoppedSaid = new Promise<void>((done) => (sayStopped = done))
    const state: WorkerState = {
      id: asked.id,
      alive: true,
      startedAt: this.#now().toISOString(),
      entry: asked.entry,
      dir: asked.dir,
      port: asked.port,
      listening: null,
      exitCode: null,
      exitedAt: null,
      leaving: null,
      sample: null,
      suspect: false,
      killed: null,
    }
    worker.stdout?.on('data', (chunk: Buffer) => append(asked.log, chunk))
    worker.stderr?.on('data', (chunk: Buffer) => append(asked.log, chunk))
    const one: Held = { state, worker, log: asked.log, exited: null as unknown as Promise<number | null>, stoppedSaid, sayStopped, stopping: null, asked: null }
    worker.on('message', (message: unknown) => {
      const said = message as Record<string, unknown> | null
      const measured = said?.type === SAMPLED ? sampledFrom(said) : null
      if (measured) this.#sampled(one, measured)
      else this.#heard(asked.id, state, message, sayStopped)
    })
    let threw = false
    worker.on('error', (error: Error) => {
      threw = true
      note(asked.log, `uncaught: ${error.stack ?? error.message}`)
    })
    one.exited = new Promise<number | null>((done) => {
      worker.on('exit', (code: number) => {
        state.alive = false
        /* Bun 1.4.4 can end a Worker that threw with code 0 (one that serves, say): an
           uncaught error is a failure whatever code the runtime gives, so it is 1. So is one
           the watchdog ended, so the host starts it again as after a crash. */
        state.exitCode = (threw || state.killed) && !code ? 1 : typeof code === 'number' ? code : null
        state.exitedAt = this.#now().toISOString()
        note(asked.log, `exited with code ${state.exitCode}`)
        this.#tell({ event: 'exit', id: asked.id, code: state.exitCode, ...(state.killed ? { killed: state.killed } : {}) })
        done(state.exitCode)
      })
    })
    this.held.set(asked.id, one)
    return one
  }

  /** What a module posted: `kehikot.listening`, `kehikot.stopped`, `kehikot.leaving` (protocol 2.177.0). */
  #heard(id: string, state: WorkerState, message: unknown, sayStopped: () => void): void {
    if (message === null || typeof message !== 'object') return
    const said = message as Record<string, unknown>
    if (said.type === WORKER_LISTENING && typeof said.port === 'number') {
      state.listening = said.port
      this.#tell({ event: 'listening', id, port: said.port })
    } else if (said.type === WORKER_STOPPED) {
      sayStopped()
    } else if (said.type === WORKER_LEAVING) {
      const leaving: Leaving = { status: said.status as Leaving['status'], why: String(said.why ?? ''), code: Number(said.code ?? 1) }
      state.leaving = leaving
      this.#tell({ event: 'leaving', id, ...leaving })
    }
  }

  /** Stop one it started: null when it did not start that id. A second stop while one runs is the same stop. */
  stop(id: string, graceMs: number): Promise<Stopped> | null {
    const one = this.held.get(id)
    if (!one) return null
    one.stopping ??= stopOne(one, graceMs).finally(() => {
      one.stopping = null
    })
    return one.stopping
  }
}

/** `kehikot.stop`, then `terminate()` once it answers or once the grace is over. */
async function stopOne(one: Held, graceMs: number): Promise<Stopped> {
  if (!one.state.alive) return { stopped: false, terminated: false, exitCode: one.state.exitCode }
  one.worker.postMessage({ type: WORKER_STOP })
  let timer: ReturnType<typeof setTimeout> | undefined
  const outcome = await Promise.race([
    one.stoppedSaid.then(() => 'stopped' as const),
    one.exited.then(() => 'exited' as const),
    new Promise<'grace'>((done) => (timer = setTimeout(() => done('grace'), graceMs))),
  ])
  clearTimeout(timer)
  if (outcome === 'grace') note(one.log, `did not answer a stop within ${graceMs} ms; terminated`)
  if (outcome !== 'exited') await one.worker.terminate()
  const exitCode = await one.exited
  return { stopped: outcome === 'stopped', terminated: outcome === 'grace', exitCode }
}

/** One request answered. */
async function answer(workers: Workers, asked: Record<string, unknown>, quit: (graceMs: number) => void): Promise<Answer> {
  const ask = typeof asked.ask === 'number' ? asked.ask : -1
  const graceOf = () => (typeof asked.graceMs === 'number' && asked.graceMs >= 0 ? asked.graceMs : STOP_GRACE_MS)
  if (asked.op === 'quit') {
    /* After the answer is written: every Worker stopped, the socket removed, the process ended. */
    setTimeout(() => quit(graceOf()), 0)
    return { answer: ask, ok: true }
  }
  if (asked.op === 'start') {
    const problem = startProblem(asked)
    return problem ? { answer: ask, ok: false, why: problem } : { answer: ask, ...workers.start(asked as unknown as StartModule) }
  }
  if (asked.op === 'stop') {
    const id = typeof asked.id === 'string' ? asked.id : ''
    const stopping = workers.stop(id, graceOf())
    if (!stopping) return { answer: ask, ok: false, why: `${id || 'that id'} was not started here` }
    return { answer: ask, ok: true, ...(await stopping) }
  }
  if (asked.op === 'status') return { answer: ask, ok: true, workers: workers.read() }
  return { answer: ask, ok: false, why: `no such op: ${String(asked.op)}` }
}

/** The connections to the socket: hello first, then requests; events to all who said hello. */
/** Where lines go: a socket, or the module host's own stdout. */
interface Out {
  write(text: string): unknown
  readonly destroyed?: boolean
  destroy(): void
}

class Connections {
  /* Those that said hello (told every event), and every connection (closed by `close`). */
  readonly clients = new Set<Out>()
  readonly all = new Set<Out>()
  readonly #token: string
  readonly #workers: () => Workers
  readonly #quit: (graceMs: number) => void

  constructor(token: string, workers: () => Workers, quit: (graceMs: number) => void) {
    this.#token = token
    this.#workers = workers
    this.#quit = quit
  }

  tell(event: Event): void {
    const said = line(event)
    for (const client of this.clients) client.write(said)
  }

  /**
   * The host's own channel: the module host's stdin and stdout, which only the process that started it
   * holds. No hello: the pipe is the proof. Its end (the host gone) is a quit.
   */
  trusted(input: Readable, output: Writable): void {
    const out: Out = { write: (text) => output.write(text), destroy: () => {} }
    this.all.add(out)
    this.clients.add(out)
    input.setEncoding('utf8')
    const lines = new Lines(LINE_MAX)
    input.on('data', (chunk: string) => {
      for (const text of lines.push(chunk) ?? []) this.#asked(out, parseLine(text))
    })
    input.once('end', () => this.#quit(STOP_GRACE_MS))
  }

  welcome(client: Socket): void {
    this.all.add(client)
    client.setEncoding('utf8')
    const lines = new Lines(HELLO_MAX)
    let hello = false
    const refuse = (why: string) => {
      client.end(line({ refused: why }))
      setTimeout(() => client.destroy(), 200).unref()
    }
    const late = setTimeout(() => refuse('no hello'), HELLO_MS)
    client.on('data', (chunk: string) => {
      const got = lines.push(chunk)
      if (got === null) return refuse('line too long')
      for (const text of got) {
        const said = parseLine(text)
        if (hello) {
          this.#asked(client, said)
          continue
        }
        clearTimeout(late)
        if (said?.op !== 'hello' || !sameToken(said.token, this.#token)) return refuse('token')
        hello = true
        lines.max = LINE_MAX
        this.clients.add(client)
        client.write(line({ hello: 'ok' }))
      }
    })
    const gone = () => {
      clearTimeout(late)
      this.clients.delete(client)
      this.all.delete(client)
    }
    client.on('close', gone)
    client.on('error', gone)
  }

  #asked(client: Out, said: Record<string, unknown> | null): void {
    if (!said) {
      client.write(line({ answer: -1, ok: false, why: 'not JSON' }))
      return
    }
    void answer(this.#workers(), said, this.#quit).then((answered) => {
      if (!client.destroyed) client.write(line(answered))
    })
  }

  closeAll(): void {
    for (const client of this.all) client.destroy()
    this.clients.clear()
    this.all.clear()
  }
}

export async function openModuleHost(options: ModuleHostOptions): Promise<ModuleHost> {
  const path = options.socket ?? null
  const folder = path ? dirname(path) : options.dir
  if (!folder || (path && !options.token) || (!path && !options.stdio)) throw new Error('A module host needs its stdio, or a socket and a token, and a folder.')
  readyFolder(folder)
  if (path && existsSync(path)) {
    if (await answering(path)) throw new Error(`Another module host already listens at ${path}.`)
    unlinkSync(path)
  }
  let quitting: Promise<void> | null = null
  const quit = (graceMs: number) => {
    quitting ??= (async () => {
      await host.stopAll(graceMs)
      await host.close()
      options.quitted?.()
    })()
  }
  const connections: Connections = new Connections(options.token ?? '', () => workers, quit)
  /* In the folder only this user may enter. */
  const sampler = join(folder, `module-host-sampler-${process.pid}.js`)
  writeFileSync(sampler, SAMPLER, { mode: 0o600 })
  const workers = new Workers(options.now ?? (() => new Date()), (event) => connections.tell(event), sampler, { ...WATCH_DEFAULTS, ...options.watch }, options.cpuMs)
  const server: Server | null = path ? createServer((client) => connections.welcome(client)) : null
  if (server && path) {
    await new Promise<void>((done, fail) => {
      server.once('error', fail)
      server.listen(path, () => {
        server.off('error', fail)
        done()
      })
    })
    chmodSync(path, 0o600)
  }
  if (options.stdio) connections.trusted(options.stdio.input, options.stdio.output)

  const host: ModuleHost = {
    socket: path,
    workers: () => workers.states(),
    async stopAll(graceMs = STOP_GRACE_MS) {
      await Promise.all([...workers.held.keys()].map((id) => workers.stop(id, graceMs)))
    },
    async close() {
      workers.close()
      try {
        unlinkSync(sampler)
      } catch {
        /* Already gone. */
      }
      connections.closeAll()
      if (!server || !path) return
      await new Promise<void>((done) => server.close(() => done()))
      try {
        unlinkSync(path)
      } catch {
        /* Already gone. */
      }
    },
  }
  return host
}
