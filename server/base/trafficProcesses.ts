import { reverse } from 'node:dns/promises'

import { LIMITS, type TrafficConnection, type TrafficProcesses } from 'kehikot-module-protocol'

import { owners, type Root } from './callers.ts'
import { parseListeners, parsePs, runQuiet } from './processTable.ts'
import type { TrafficRecord } from './traffic.ts'
import { because, spawnedFor } from './trafficContext.ts'

/**
 * What the sampler's looks are filed under in the CPU books (#611). Its timer is first set inside a reader's
 * `traffic.read`, so without a reason of its own every later look was booked to "a module asks traffic.read".
 */
export const SAMPLE_REASON = 'the host looks at its processes’ connections'

/**
 * Connections nobody reported (protocol 2.20.0): what is open on this host's own processes and on each
 * module's process group, sampled with macOS's own tools — no privileges, nothing installed.
 *
 * ## What it can see, and what it cannot
 *
 * `lsof -nP -i -a -p <pid>,…` lists every socket of the named processes, as a person (not root).
 * `ps` gives the process tree, so a module's group is everything under the pid this host started it
 * as — its dev server, a browser or an agent session the module started — and a module somebody
 * started by hand is found by the port it listens on (`lsof … -sTCP:LISTEN`). What it cannot see: a
 * connection that opened and closed between two looks (a short `fetch` usually is one), what a
 * connection carried (it is encrypted), how many bytes it carried, and DNS, which macOS resolves in
 * its own `mDNSResponder` on everybody's behalf.
 *
 * Bytes are not counted. `nettop` counts them, but one `nettop -L 1` costs most of a second of CPU
 * however few processes it is given, and it refuses more than 20 (`-p`), which a host with its
 * modules running always has — so it failed on every look and `lsof` answered anyway.
 *
 * ## Only while somebody looks, and only as often as it pays
 *
 * A `traffic.read` with `sample: true` asks for it; the sampler stops `WANTED_MS` after the last such
 * read. Nothing runs while no Monitor is open. While one is, it looks every `EVERY_MS`, and each look
 * that finds the same connections to other computers as the one before waits twice as long for the next, up to
 * `QUIET_MS`; a look that finds a change goes back to `EVERY_MS`. The process tree is read at most
 * every `TREE_MS` (and at once when a module's root is new): a program a module starts meanwhile is
 * looked at from the next reading.
 */

export const EVERY_MS = 3000
/** The longest wait between two looks that keep finding the same connections. */
export const QUIET_MS = 12_000
/** How long a reading of the process tree is used for. */
export const TREE_MS = 30_000
export const WANTED_MS = 10_000
/** How many processes one look names. */
const PIDS_MAX = 200
/** How many addresses are looked up by name in one look; the rest stay numbers until a later one. */
const NAMES_PER_LOOK = 6

export interface Socket {
  pid: number
  process: string
  proto: 'tcp' | 'udp'
  localHost: string
  localPort: number
  remoteHost: string
  remotePort: number
}

/** `lsof -nP -i -a -p <pids> -F pcPn`: each connection of the named processes, listeners included. */
export function parseLsof(text: string): Socket[] {
  const out: Socket[] = []
  let pid = 0
  let process = ''
  let proto: 'tcp' | 'udp' = 'tcp'
  for (const line of text.split('\n')) {
    const field = line[0]
    const value = line.slice(1)
    if (field === 'p') pid = Number(value)
    else if (field === 'c') process = value.slice(0, LIMITS.TRAFFIC_KIND)
    else if (field === 'P') proto = value.toLowerCase() === 'udp' ? 'udp' : 'tcp'
    else if (field === 'n') {
      /* A listener (`*:8021`) has no other end: kept, so a connection to it is known for the other side's. */
      const [local, remote] = (value.includes('->') ? value.split('->') : [value, '*:0']) as [string, string]
      const split = (text: string) => {
        const at = text.lastIndexOf(':')
        return { host: text.slice(0, at).replace(/^\[|\]$/g, ''), port: Number(text.slice(at + 1)) || 0 }
      }
      const l = split(local)
      const r = split(remote)
      out.push({ pid, process, proto, localHost: l.host, localPort: l.port, remoteHost: r.host, remotePort: r.port })
    }
  }
  return out
}

/** How long which process listens on which port is believed: a module started by hand keeps its port for longer than this. */
export const LISTENERS_MS = 30_000

/**
 * Which pid listens on each TCP port (`lsof … -sTCP:LISTEN`), for the modules somebody started by
 * hand: asked at most once per `LISTENERS_MS` and once for looks that want it together, so a
 * sampler looking every few seconds and the caller lookup do not each start an `lsof` for the
 * answer they had a moment ago (Jalez/kehikko#384). A module started meanwhile is named from the
 * next reading.
 */
export class ListenerTable {
  #run: (argv: string[]) => Promise<string | null>
  #now: () => number
  #held: { at: number; table: Map<number, number> } | null = null
  #reading: Promise<Map<number, number>> | null = null

  constructor(deps: { run?: (argv: string[]) => Promise<string | null>; now?: () => number } = {}) {
    this.#run = deps.run ?? runQuiet
    this.#now = deps.now ?? Date.now
  }

  read(): Promise<Map<number, number>> {
    if (this.#held && this.#now() - this.#held.at < LISTENERS_MS) return Promise.resolve(this.#held.table)
    this.#reading ??= (async () => {
      const table = parseListeners((await this.#run(['lsof', '-nP', '-iTCP', '-sTCP:LISTEN', '-F', 'pn'])) ?? '')
      this.#held = { at: this.#now(), table }
      return table
    })().finally(() => {
      this.#reading = null
    })
    return this.#reading
  }
}

const LOOPBACK = (host: string) => host === '127.0.0.1' || host === '::1' || host === 'localhost' || host.startsWith('127.')
const UNKNOWN = (host: string) => host === '*' || host === '' || host === '0.0.0.0' || host === '::'

export interface SamplerDeps {
  record: TrafficRecord
  /**
   * A process of each module: the pid this host started it as (its whole group, and everything
   * under it, is the module's), or the process listening on its registered port (what is under it).
   */
  roots(): Promise<Root[]>
  /** Run a program and get what it printed, or null; with `printed`, what it printed even when it exited with an error. */
  run?(argv: string[], how?: { printed?: boolean }): Promise<string | null>
  /** This host's own pid. */
  self?: number
  now?(): number
  /** Look an address up by name: cheap, cached, and allowed to fail. */
  name?(address: string): Promise<string | null>
}

async function nameOf(address: string): Promise<string | null> {
  try {
    const names = await Promise.race([reverse(address), new Promise<string[]>((done) => setTimeout(() => done([]), 1000))])
    return names[0]?.slice(0, LIMITS.TRAFFIC_HOST) ?? null
  } catch {
    return null
  }
}

/**
 * The sockets a look reports: a call a module's (or this host's) process made, to an address it names.
 * Not a listener, not a connection somebody made TO a process (its own server's port: the other
 * side's call), and not this host's own calls on this computer, which the record has from `fetch`.
 */
function outgoing(sockets: readonly Socket[], owner: ReadonlyMap<number, string>, self: number): { socket: Socket; by: string; local: boolean }[] {
  const listening = new Set(sockets.filter((s) => UNKNOWN(s.remoteHost) && s.proto === 'tcp').map((s) => `${s.pid}:${s.localPort}`))
  const out: { socket: Socket; by: string; local: boolean }[] = []
  for (const socket of sockets) {
    const by = owner.get(socket.pid)
    if (by === undefined || UNKNOWN(socket.remoteHost) || listening.has(`${socket.pid}:${socket.localPort}`)) continue
    const local = LOOPBACK(socket.remoteHost)
    if (local && socket.pid === self) continue
    out.push({ socket, by, local })
  }
  return out
}

/** What a look says about bytes, since it never counts them (see the top of this file). */
export const NO_BYTES = 'Connections are listed without the bytes they carried: counting them costs too much CPU to do every few seconds.'

/** The sampler: asked for while somebody reads with `sample: true`, quiet otherwise. */
export class ProcessSampler {
  #deps: SamplerDeps
  #wantedUntil = 0
  #timer: ReturnType<typeof setTimeout> | null = null
  #looking = false
  #last: TrafficProcesses = { on: false, bytes: false, at: null, why: '', connections: [] }
  /** Connections already seen, by a key of process and both ends, with when they were first seen. */
  #seen = new Map<string, number>()
  #names = new Map<string, string | null>()
  /** Which module owns each pid, from the last reading of the process tree, for the roots it was read with. */
  #tree: { at: number; roots: string; owner: Map<number, string> } | null = null
  /** The connections the last look found, to tell whether the next one found anything new. */
  #found: string | null = null
  /** How long until the next look: `EVERY_MS`, doubled by each look that changed nothing, up to `QUIET_MS`. */
  #next = EVERY_MS

  constructor(deps: SamplerDeps) {
    this.#deps = deps
  }

  #now(): number {
    return (this.#deps.now ?? Date.now)()
  }

  /** Somebody looked: keep sampling for `WANTED_MS`. Returns what was last seen. */
  want(): TrafficProcesses {
    const was = this.#wantedUntil > this.#now()
    this.#wantedUntil = this.#now() + WANTED_MS
    if (!was && !this.#timer) this.#schedule(0)
    return { ...this.#last, on: true }
  }

  get last(): TrafficProcesses {
    return { ...this.#last, on: this.#wantedUntil > this.#now() }
  }

  /** How long the sampler will wait before its next look. Public for the tests. */
  get next(): number {
    return this.#next
  }

  stop(): void {
    if (this.#timer) clearTimeout(this.#timer)
    this.#timer = null
    this.#wantedUntil = 0
  }

  #schedule(ms: number): void {
    // kehikot-polling: allow samples the processes only while Monitor is looked at (WANTED_MS after a look), then stops
    this.#timer = setTimeout(() => {
      this.#timer = null
      if (this.#wantedUntil <= this.#now()) {
        this.#seen.clear()
        this.#found = null
        this.#next = EVERY_MS
        return
      }
      void because(SAMPLE_REASON, () => this.look()).finally(() => {
        if (this.#wantedUntil > this.#now()) this.#schedule(this.#next)
      })
    }, ms)
    ;(this.#timer as { unref?: () => void }).unref?.()
  }

  /** Which module owns each pid: the process tree as last read, read again when it is `TREE_MS` old or a root changed. */
  async #owners(run: NonNullable<SamplerDeps['run']>): Promise<Map<number, string> | null> {
    const roots = await this.#deps.roots()
    const said = roots
      .map((root) => `${root.module}:${root.pid}:${root.group ? 1 : 0}`)
      .sort()
      .join(',')
    const now = this.#now()
    if (this.#tree && this.#tree.roots === said && now - this.#tree.at < TREE_MS) return this.#tree.owner
    const ps = await run(['ps', '-A', '-o', 'pid=,ppid=,pgid=,ucomm='])
    if (ps === null) {
      this.#tree = null
      return null
    }
    this.#tree = { at: now, roots: said, owner: owners(parsePs(ps), roots, this.#deps.self ?? process.pid) }
    return this.#tree.owner
  }

  /** One look. Public for the tests. */
  async look(): Promise<TrafficProcesses> {
    if (this.#looking) return this.#last
    this.#looking = true
    try {
      const run = this.#deps.run ?? runQuiet
      const owner = await this.#owners(run)
      if (owner === null) {
        this.#next = EVERY_MS
        this.#last = { on: true, bytes: false, at: this.#now(), why: 'This computer would not list its processes (ps), so connections cannot be told apart by module.', connections: [] }
        return this.#last
      }
      const pids = [...owner.keys()].slice(0, PIDS_MAX)
      /* Exits 1 when any of the pids has no socket, which always one has: what it printed is the answer. */
      const lsof = await run(['lsof', '-nP', '-i', '-a', '-p', pids.join(','), '-F', 'pcPn'], { printed: true })
      const now = this.#now()
      const connections: TrafficConnection[] = []
      const still = new Set<string>()
      /* The connections to other computers, which are what decides how soon to look again. */
      const outside: string[] = []
      let lookups = 0
      for (const { socket, by, local } of outgoing(lsof === null ? [] : parseLsof(lsof), owner, this.#deps.self ?? process.pid)) {
        const key = `${socket.pid}|${socket.proto}|${socket.localHost}:${socket.localPort}|${socket.remoteHost}:${socket.remotePort}`
        still.add(key)
        if (!local) outside.push(key)
        let since = this.#seen.get(key)
        let remote = socket.remoteHost
        if (!local) {
          if (!this.#names.has(remote) && lookups < NAMES_PER_LOOK) {
            lookups++
            this.#names.set(remote, await (this.#deps.name ?? nameOf)(remote))
          }
          remote = this.#names.get(remote) ?? remote
        }
        if (since === undefined) {
          since = now
          this.#seen.set(key, now)
          this.#deps.record.add({
            at: now,
            ms: null,
            /* A program this host started for a reason (a tracker read's `gh`) carries it to its connections. */
            reason: spawnedFor(socket.pid),
            kind: socket.proto,
            host: `${remote}${socket.remotePort ? `:${socket.remotePort}` : ''}`.slice(0, LIMITS.TRAFFIC_HOST),
            path: '',
            status: null,
            ok: null,
            by,
            via: 'process',
            side: 'seen',
            reported: 'sampled',
          })
        }
        if (connections.length < LIMITS.TRAFFIC_CONNECTIONS) {
          connections.push({ by, pid: socket.pid, process: socket.process, proto: socket.proto, remote: remote.slice(0, LIMITS.TRAFFIC_HOST), port: socket.remotePort, local, since })
        }
      }
      for (const key of this.#seen.keys()) if (!still.has(key)) this.#seen.delete(key)
      /*
       * The same connections to other computers as last time: wait longer for the next look; one new or
       * gone: look again soon. Calls on this computer come and go every second (a module asking this
       * host), and the record already has most of them from this side, so they do not hurry a look.
       */
      const found = outside.sort().join('\n')
      this.#next = found === this.#found ? Math.min(this.#next * 2, QUIET_MS) : EVERY_MS
      this.#found = found
      this.#last = { on: true, bytes: false, at: now, why: NO_BYTES, connections }
      return this.#last
    } finally {
      this.#looking = false
    }
  }
}
