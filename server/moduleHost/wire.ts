import { timingSafeEqual } from 'node:crypto'
import { join } from 'node:path'

import type { LeavingStatus } from 'kehikot-module-protocol/run'

import { launchDerived } from '../base/launchSecret.ts'
import { runDir } from '../base/machineDirs.ts'

/**
 * What the module host (`supervisor.ts`) and the host (`client.ts`) say to
 * each other over its control socket. Pure, shared by both ends.
 *
 * ## The socket
 *
 * A Unix socket, `<runDir()>/module-host-<port>.sock`, where `port` is the
 * host's PUBLIC port (the one its launch secret is kept for), in a folder only
 * this user may enter (0700). One per host, so two hosts on one machine never
 * share a supervisor.
 *
 * ## The token
 *
 * The first line a client sends is `{ op: 'hello', token }`. The token is not a
 * secret of its own: it is derived from the host's launch secret
 * (`launchSecretFile(port)`, held in memory by `launchSecret.ts`) as `HMAC-SHA256(secret, 'kehikot supervisor')`,
 * base64url, the way the page cookie and the launch code are. Anything else as
 * the first line, a wrong token, or no line within `HELLO_MS`, and the socket
 * is closed with `{ refused }`.
 *
 * ## Lines
 *
 * One JSON object per line. A request carries `ask` (the client's number) and is
 * answered by one `{ answer: ask, ok, … }`. Events carry `event` and come
 * whenever something happens to a Worker, to every client that said hello.
 */

/** `stdio` in the module host's env: the host talks to it over its stdin and stdout (`main.ts`). */
export const MODULE_HOST_ENV = 'KEHIKOT_MODULE_HOST'

/** The HMAC label the supervisor's token is derived under. Never changes: a host and a supervisor of different builds must agree. */
export const TOKEN_USE = 'kehikot supervisor'

/** How long a client has to say hello before it is closed. */
export const HELLO_MS = 2000

/** The longest line read before hello (a wrong client cannot make the supervisor hold more). */
export const HELLO_MAX = 4096

/** The longest line read after it. */
export const LINE_MAX = 1024 * 1024

/** How long a stop waits for `kehikot.stopped` before `terminate()`, unless asked otherwise. */
export const STOP_GRACE_MS = 2500

/**
 * The watchdog (H4). Bun ignores a Worker's `resourceLimits`, so the module host asks each Worker
 * every `everyMs`, over its message port, for its heap (`heapStats()` inside it, by a preload) — an
 * answer that is also a keepalive from its event loop. A round that finds the last one unanswered is a
 * miss and marks it `suspect`; unanswered for `hungMs` (two missed rounds by default, so a blocked loop
 * is ended within 30 s), or past `heapBytes`, it is terminated and its exit says why, so the host starts
 * it again as after a crash. Its cost is one message each way per Worker per round.
 */
export interface Watch {
  everyMs: number
  heapBytes: number
  hungMs: number
}

export const WATCH_DEFAULTS: Watch = { everyMs: 10_000, heapBytes: 512 * 1024 * 1024, hungMs: 20_000 }

/** The watchdog's ceilings from the module host's env: `KEHIKOT_WORKER_HEAP_MB`, `KEHIKOT_WORKER_HUNG_S`, `KEHIKOT_WORKER_SAMPLE_S`. */
export function watchFrom(env: Record<string, string | undefined>): Watch {
  const positive = (value: string | undefined, scale: number, otherwise: number) => {
    const n = Number(value)
    return value && Number.isFinite(n) && n > 0 ? n * scale : otherwise
  }
  return {
    everyMs: positive(env.KEHIKOT_WORKER_SAMPLE_S, 1000, WATCH_DEFAULTS.everyMs),
    heapBytes: positive(env.KEHIKOT_WORKER_HEAP_MB, 1024 * 1024, WATCH_DEFAULTS.heapBytes),
    hungMs: positive(env.KEHIKOT_WORKER_HUNG_S, 1000, WATCH_DEFAULTS.hungMs),
  }
}

/** Asked of a Worker's preload, and its answer. */
export const SAMPLE = 'kehikot.module-host.sample'
export const SAMPLED = 'kehikot.module-host.sampled'

/** What the watchdog last heard from a Worker: what the Worker stats space (H5) will show. */
export interface WorkerSample {
  /** Its heap, `heapStats().heapSize` inside it (ArrayBuffers included). */
  heapBytes: number
  /** When it answered, ISO. */
  at: string
  /** How long the answer took: its event loop's delay. */
  answeredMs: number
}

/** macOS refuses a socket path longer than 103 bytes (`sun_path` is 104 with its NUL). */
export const SOCKET_PATH_MAX = 103

/**
 * The module host's token: for a given launch secret, or for the one this host start holds
 * (`launchDerived`, `server/base/launchSecret.ts`); null when the host holds none yet.
 */
export function moduleHostToken(secret: string): string
export function moduleHostToken(): string | null
export function moduleHostToken(secret?: string): string | null {
  return launchDerived(TOKEN_USE, secret)
}

/** Whether a token said in hello is the expected one, in constant time. */
export function sameToken(said: unknown, expected: string): boolean {
  if (typeof said !== 'string') return false
  const a = Buffer.from(said)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

/** Where the supervisor of the host at this public port listens. */
export function moduleHostSocket(port: number, dir: string = runDir()): string {
  const path = join(dir, `module-host-${port}.sock`)
  if (Buffer.byteLength(path) > SOCKET_PATH_MAX) {
    throw new Error(`The supervisor's socket path is ${Buffer.byteLength(path)} bytes, past the ${SOCKET_PATH_MAX} a Unix socket may have: ${path}`)
  }
  return path
}

/** What `start` is given: one module, as `launch.ts` would spawn it. */
export interface StartModule {
  id: string
  /** The module's server entry (`serve.ts` of its bundle), absolute, inside `dir`. */
  entry: string
  /** The module's folder. A Worker cannot `chdir`, so this is said, not entered. */
  dir: string
  /** Its `PORT`; 0 for any free one. */
  port: number
  /** Its whole environment. Nothing of the supervisor's own is added but `PORT`. */
  env: Record<string, string>
  /** The file its output is appended to (`moduleLog.ts` `logFile`). */
  log: string
}

export type Request =
  | ({ op: 'start' } & StartModule)
  | { op: 'stop'; id: string; graceMs?: number }
  | { op: 'status' }
  /** Stop every Worker (`kehikot.stop`, `terminate()` after `graceMs`), remove the socket, end the process. */
  | { op: 'quit'; graceMs?: number }

export type Asked = Request & { ask: number }

export interface Leaving {
  status: LeavingStatus
  why: string
  code: number
}

/** One Worker as `status` tells it. */
export interface WorkerState {
  id: string
  alive: boolean
  /** ISO time it was started. */
  startedAt: string
  entry: string
  dir: string
  /** The port it was asked for, and the one it said it bound (`kehikot.listening`), when it has. */
  port: number
  listening: number | null
  /** Its exit code once it has ended. */
  exitCode: number | null
  exitedAt: string | null
  /** What it said just before it left (`kehikot.leaving`), when it did. */
  leaving: Leaving | null
  /** The watchdog's last sample of it, once it has answered one. */
  sample: WorkerSample | null
  /** It missed the watchdog's last round: its event loop has not answered since. */
  suspect: boolean
  /** Why the watchdog terminated it, when it did. */
  killed: string | null
}

export interface Stopped {
  /** Whether it answered `kehikot.stopped`: its `onStop` ran. */
  stopped: boolean
  /** Whether it had to be terminated after the grace. */
  terminated: boolean
  exitCode: number | null
}

export type Answer =
  | { answer: number; ok: true; worker: WorkerState }
  | ({ answer: number; ok: true } & Stopped)
  | { answer: number; ok: true; workers: WorkerState[] }
  | { answer: number; ok: true }
  | { answer: number; ok: false; why: string }

export type Event =
  | { event: 'listening'; id: string; port: number }
  | ({ event: 'leaving'; id: string } & Leaving)
  | { event: 'exit'; id: string; code: number | null; killed?: string }

/**
 * Lines out of a stream of chunks. `push` returns the complete lines; a line
 * past `max` makes it return `null`, and the caller closes the stream.
 */
export class Lines {
  #rest = ''
  max: number

  constructor(max: number) {
    this.max = max
  }

  push(chunk: string): string[] | null {
    this.#rest += chunk
    const lines = this.#rest.split('\n')
    this.#rest = lines.pop() ?? ''
    if (this.#rest.length > this.max || lines.some((line) => line.length > this.max)) return null
    return lines.filter((line) => line.trim().length > 0)
  }
}

/** One line of JSON, or null when it is not an object. */
export function parseLine(line: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(line)
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

export const line = (value: unknown): string => `${JSON.stringify(value)}\n`
