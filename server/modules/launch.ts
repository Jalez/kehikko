import { spawn } from 'node:child_process'
import { accessSync, closeSync, constants, openSync, statSync } from 'node:fs'
import { isAbsolute, join, resolve, sep } from 'node:path'
import { DEFAULT_FRAME_ORIGINS, HOST_ENV } from 'kehikot-module-protocol/serve'
import { START_TOKEN_ENV } from 'kehikot-module-protocol'
import { secretEnv } from '../base/launchSecret.ts'

import type { Registration } from './registrations.ts'

/**
 * Starting a module that is not running.
 *
 * ## Why this is not a contradiction
 *
 * The rest of this design is careful to say that the host does not install,
 * update or own a module. Starting one is the exception, and it is worth being
 * exact about why it is not a contradiction: a module the owner has installed
 * and registered, sitting on their disk, that they are looking at a Start
 * button for, is a program they are choosing to run. What the host must not do
 * — fetch code, update it, run something nobody named — it still does not.
 *
 * ## Why the ability lives in the registration and not the manifest
 *
 * Every other fact about a module comes from its manifest, and this one cannot,
 * for a reason that only sounds obvious once said: a manifest is served BY A
 * RUNNING MODULE. The moment you need to start something is precisely the
 * moment there is no manifest to read. The registration file — a file the
 * person wrote, on their disk, which the host reads directly — is the only
 * thing available when a module is down.
 *
 * ## The rules, and what each one closes
 *
 *  - **A registration names a directory, and one script inside it.** Not a
 *    command line. A string handed to a shell would make a registration file a
 *    place to write shell, which is a much larger thing to have on a machine
 *    than a script sitting in a directory somebody can read.
 *  - **The script is resolved and checked to stay inside that directory.** A
 *    `run.sh` reached through `../../` is refused rather than followed.
 *  - **It must exist and be executable**, and the refusal says which of the two
 *    failed, because "no such file" and "not executable" send a person to
 *    different fixes.
 *  - **Nothing starts on its own.** This is called from a press. There is no
 *    autostart, no retry loop, and no starting of a module because it appeared
 *    on a kehikko — a host that silently ran programs when a canvas loaded
 *    would be a host that runs programs.
 *  - **Started is not running.** What is reported is whether the module's
 *    manifest came back, not whether a process was created. Those are different
 *    facts and the second one is nearly useless: a script that starts and exits
 *    immediately has "started" and there is nothing there.
 */

/** The standard name, so somebody moving between modules meets one thing. */
export const RUN_SCRIPT = 'run.sh'

/** What the host would run, once it is known to be runnable. */
export interface Runnable {
  /** The module's id, for what is said to it at its start (why it was started again, `restartEnvFor`). */
  id?: string
  dir: string
  /** Absolute, and known to sit inside `dir`. */
  script: string
  /** What the module will be told to listen on, read from its registered url. */
  port: number | null
  /** Where to ask whether it came up. The registered origin, unchanged. */
  url: string
  /** The line shown to a person before they press Start. */
  command: string
  /**
   * Variables added on top of the environment `start` composes. Set for a
   * pinned VERSION of a module — see `server/modules/pins.ts` — and absent for a
   * module's own checkout, which gets exactly what it always got.
   */
  env?: Record<string, string>
  /** Arguments to the script. Only the host's own module host is given any (`moduleHost/shared.ts`). */
  args?: string[]
  /**
   * A file the script's output is appended to, instead of being discarded.
   * A file and not a pipe, so nothing has to drain it.
   */
  log?: string
}

export type Startable = { ok: true; run: Runnable } | { ok: false; why: string }

/**
 * Can this module be started, and with what?
 *
 * Every no is a sentence naming what to fix. A module registered without a
 * directory is the commonest case and is NOT a fault: it is a module somebody
 * starts themselves, and the container should say so rather than offering a button
 * that cannot work.
 */
export function startable(registration: Registration | null): Startable {
  if (!registration) return { ok: false, why: 'Kehikot has no such module.' }
  if (!registration.dir) {
    return {
      ok: false,
      why: `${registration.id} has no folder set, so Kehikot cannot start it. Add "dir" to ${registration.file} to offer a Start button, or start it yourself.`,
    }
  }

  const dir = registration.dir
  if (!isAbsolute(dir)) {
    return { ok: false, why: `"${dir}" is not a full path. A relative one would depend on where Kehikot happened to be started from.` }
  }

  /* Resolved, then checked to be inside. `resolve` collapses `..` before this
     compares, so a directory that climbs out is caught here rather than
     followed. The trailing separator matters: without it `/a/bc` would count as
     inside `/a/b`. */
  const root = resolve(dir)
  const script = resolve(join(root, RUN_SCRIPT))
  if (script !== join(root, RUN_SCRIPT) || !script.startsWith(root + sep)) {
    return { ok: false, why: `The script for ${registration.id} does not sit inside ${root}.` }
  }

  try {
    if (!statSync(root).isDirectory()) return { ok: false, why: `"${root}" is not a directory.` }
  } catch {
    return { ok: false, why: `"${root}" is not there. The folder this module is set to run from does not exist.` }
  }

  try {
    statSync(script)
  } catch {
    return { ok: false, why: `${root} has no ${RUN_SCRIPT}. Every module is expected to ship one; that is all Kehikot needs to start it.` }
  }

  try {
    accessSync(script, constants.X_OK)
  } catch {
    return { ok: false, why: `${script} is not executable. \`chmod +x ${script}\` and try again.` }
  }

  return {
    ok: true,
    run: {
      id: registration.id,
      dir: root,
      script,
      port: portOf(registration.url),
      url: registration.url,
      command: commandFor(script, portOf(registration.url)),
    },
  }
}

/** The line a person is shown before they press Start. */
function commandFor(script: string, port: number | null): string {
  return port === null ? script : `PORT=${port} ${script}`
}

function portOf(origin: string): number | null {
  try {
    const port = new URL(origin).port
    return port ? Number(port) : null
  } catch {
    return null
  }
}

export interface Started {
  ok: boolean
  /** What was run, so the page can show it whether or not it worked. */
  command: string
  why?: string
  /**
   * The process this host created, when it created one.
   *
   * A handle and not a number, and that distinction is the whole of the safety
   * — see the essay on `Nursery` below. A pid is a name that gets reused; this
   * is the child itself, which knows whether it has exited because the runtime
   * told it so.
   */
  child?: Child
  /**
   * The start token this process was handed in `KEHIKOT_START_TOKEN` (protocol 2.60.0): fresh per
   * start, so the process that says it back is this one and no other. An identity, not a secret.
   */
  token?: string
  /** Started on any free port (`PORT=0`, `anyPort.ts`): where it answers is its registration's to say. */
  anyPort?: boolean
}

/** A fresh start token: 32 hex characters, which `START_TOKEN` in the protocol accepts. */
export function mintStartToken(): string {
  return crypto.randomUUID().replaceAll('-', '')
}

/**
 * A process this host started, as the only thing that may later be signalled.
 *
 * `alive()` is not "does a process with this number exist". It is "has MY child
 * exited", answered from the `exit` event the runtime delivers for a child this
 * process spawned — so a pid that has died and been reused answers false, which
 * is the answer that matters.
 */
export interface Child {
  /** The process it runs in. For a Worker, the module host's: shared, so nothing ever signals it for one module. */
  readonly pid: number
  alive(): boolean
  /** A Worker in the module host (`moduleHost/shared.ts`): it shares its process with other modules. */
  readonly shared?: boolean
  /**
   * How it is stopped when it is not a process of its own: the module host's `stop` (`kehikot.stop`, then
   * `terminate()` after `graceMs`). A process child has none: the Nursery signals its group.
   */
  stop?(graceMs: number): void
}

/**
 * How long to keep asking whether it came up.
 *
 * A started module is not a running one, and the gap between them is a second
 * or two of a dev server booting. Reporting after one look would call every
 * successful start a failure — which is exactly what the first version of this
 * did: the spawn worked, the module was answering a moment later, and the
 * answer said `silent` because the sweep ran before Vite had bound its port.
 *
 * Six seconds is long enough for the modules here and short enough that a
 * person pressing a button is not left wondering. What it is NOT is a promise:
 * when it runs out, the honest answer is that the thing was run and has not
 * answered yet, which is different from saying it failed.
 */
const ANSWERS_WITHIN_MS = 6000
const ASK_EVERY_MS = 300
/** The first wait between two asks of a module the host started (`ManifestCache.wait`, `answered`). */
export const ASK_FIRST_MS = ASK_EVERY_MS

/**
 * The longest wait between two asks, which widen from `ASK_EVERY_MS` by half each time (`nextAsk`).
 *
 * Every ask is a GET of the module's manifest, and the host waits up to `STARTING_FOR_MS` for a
 * module it started. At a flat 300 ms a module that took five and a half seconds to start was asked
 * twenty-nine times, nearly all of them refused — Monitor's record showed it for every module of a
 * restart round, in bursts. Widening, the first second is asked as closely as before (a quick start
 * is seen as quickly) and a slow one about once a second: a five-second start is nine asks.
 */
export const ASK_LONGEST_MS = 1000

/** The wait after `wait`: half as long again, up to `ASK_LONGEST_MS`. */
export function nextAsk(wait: number): number {
  return Math.min(Math.round(wait * 1.5), ASK_LONGEST_MS)
}

/**
 * Wait for the module to answer its own well-known path.
 *
 * Polling rather than watching the process, because what a person wants to know
 * is whether the module is THERE, and a live process proves nothing — a script
 * that starts and exits has run, and a script still compiling has not finished
 * being useful. The manifest answering is the fact worth reporting.
 */
export async function answered(
  origin: string,
  wellKnown: string | readonly string[],
  within: number = ANSWERS_WITHIN_MS,
): Promise<boolean> {
  /* Every path given counts. Callers pass one, `WELL_KNOWN`: the pre-rename
     path was the second, until protocol 1.0.0 stopped serving it. */
  const paths = typeof wellKnown === 'string' ? [wellKnown] : wellKnown
  const until = Date.now() + within
  let wait = ASK_EVERY_MS
  while (Date.now() < until) {
    try {
      for (const path of paths) {
        const response = await fetch(new URL(path, origin), {
          signal: AbortSignal.timeout(ASK_EVERY_MS * 2),
        })
        if (response.ok) return true
      }
    } catch {
      /* Not up yet. Nothing here distinguishes "refused" from "still binding",
         and it does not need to: both mean ask again. */
    }
    /* Widening, but never past the deadline: the last ask is still made at it. */
    await new Promise((wake) => setTimeout(wake, Math.max(0, Math.min(wait, until - Date.now()))))
    wait = nextAsk(wait)
  }
  return false
}

/**
 * Wait for a stopped module to actually let go of its port.
 *
 * The mirror of `answered`, and needed for the same reason in reverse. A
 * SIGTERM returns immediately; the process then has to run its own shutdown,
 * close its listener and let the socket go. A replacement started inside that
 * window finds the old one still listening, decides a copy of itself is already
 * running -- which is exactly what `kehikot-module-protocol/serve` is supposed
 * to conclude -- and exits without starting anything.
 *
 * So the restart waits to see the address go quiet before asking for it. Bounded
 * the same way `answered` is bounded: a module that will not release its port is
 * a module that has not stopped, and the caller is better told that by trying
 * and failing visibly than by this waiting forever.
 *
 * `true` means the address is free. `false` means it never went quiet, and the
 * start that follows will report whatever it finds -- which is the honest
 * outcome rather than one this function invented.
 *
 * Only a connection that is REFUSED (or cut) is an address nothing is serving.
 * One that is taken and then not answered in time is a server that hangs: its
 * process is there and has the port, so it counts as still there.
 */
export async function gone(origin: string, wellKnown: string): Promise<boolean> {
  const until = Date.now() + ANSWERS_WITHIN_MS
  while (Date.now() < until) {
    try {
      await fetch(new URL(wellKnown, origin), { signal: AbortSignal.timeout(ASK_EVERY_MS * 2) })
      /* Something answered, so it is still there. */
    } catch (error) {
      /* Refused or reset: nothing is serving that address any more, which is the
         whole question being asked. Timed out is the other thing: somebody took
         the connection and is not answering on it. */
      if ((error as Error).name !== 'TimeoutError') return true
    }
    await new Promise((wake) => setTimeout(wake, ASK_EVERY_MS))
  }
  return false
}

/**
 * Run it, and do not pretend to know more than that.
 *
 * `detached` and unref'd, because the module outlives the request that started
 * it and should outlive this host too — a person restarting the canvas has not
 * asked for their modules to be killed. (The one host that does take them with
 * it is the desktop app's, when the app stops it: see `leaving` below and
 * `leave` in `server.ts`.) Output goes to `ignore` rather than to
 * a pipe: a pipe nobody drains fills, and a filled pipe blocks the child, so a
 * module would freeze after its first few hundred lines of logging. With
 * `run.log` it goes to that file instead, which the child appends to itself —
 * see `moduleLog.ts`.
 *
 * The script is spawned directly rather than through a shell — no `sh -c`, no
 * string interpolation — so nothing in a registration can become shell.
 *
 * ## The child gets the host's whole environment, and that is load-bearing
 *
 * `{ ...process.env }`, with `PORT` added and nothing removed. It reads like a
 * default and it is a decision, because of one variable in particular.
 *
 * Every module in this workspace decides who may frame it from
 * `KEHIKOT_ORIGINS` (or the single `KEHIKOT_ORIGIN`), falling back to
 * `http://127.0.0.1:4181` — the browser. A
 * Tauri window's origin is `tauri://localhost`, which that fallback does not
 * include, so a module started under the desktop shell without the variable
 * serves a `frame-ancestors` header that refuses the very window framing it.
 * The container draws blank and the reason is one line in a console nobody has
 * open.
 *
 * The desktop shell sets `KEHIKOT_ORIGIN` on the host process it launches. So
 * inheriting the environment is nearly the whole of what has to happen: a
 * module the host starts is framed correctly by whatever started the host. What
 * is done here (`originEnv`) is widening it to the list of every origin that
 * may frame it, under both the list's name and the single one. A person
 * running `./run.sh` in a terminal passes nothing and their modules take the
 * browser default, which is what they want.
 *
 * Nothing is filtered out either, and that is deliberate rather than lazy: the
 * host does not know which of a person's variables a module of theirs needs,
 * and a script started by hand in a terminal would have had all of them. A
 * module started by the host should be the same program in the same
 * environment, or "start it yourself and see" stops being useful advice.
 */
/**
 * The origins of this host's own page, set once by `server.ts` at startup —
 * `http://127.0.0.1:<port>` and `http://localhost:<port>` for whichever port the
 * page is really on — so a module this host starts allows the page that is
 * actually framing it, even when it is not on a default port.
 */
let ownPageOrigins: string[] = []

export function setPageOrigins(origins: readonly string[]): void {
  ownPageOrigins = [...origins]
}

/** The variable a module reads to know which host started it (protocol 2.95.0). */
export { HOST_ENV }

/**
 * This host's own origin, `http://127.0.0.1:<port>`, set once by `server.ts`: what every module it
 * starts is told in `KEHIKOT_HOST` (`hostEnv`).
 *
 * ## Why a module is told which host started it
 *
 * `KEHIKOT_ORIGINS` is a list of everything that may FRAME a module — this host's page, the
 * defaults of every host on the machine, and whatever this host itself inherited — so it cannot say
 * which host a module belongs to. A module that asked each origin in turn for a session's doors
 * took them from whichever answered first, and a module run by another host (a scratch copy an
 * agent started, with its own copy of a project) wrote that host's doors into files the person's
 * sessions read. With `KEHIKOT_HOST`, a module asks this host alone and builds every door on its
 * stable address (`startingHost`, `doorUrl` in the protocol). It is set last, over anything
 * inherited or registered, so a module never believes another host started it.
 */
/** What a start tells a module of why it was started again (`RestartEnv.envFor`); nothing until the host sets it. */
let restartEnvFor: (id: string | undefined) => Record<string, string> = () => ({})
export function setRestartEnv(envFor: (id: string | undefined) => Record<string, string>): void {
  restartEnvFor = envFor
}

let ownHost: string | null = null

export function setHostOrigin(origin: string): void {
  ownHost = origin
}

/** `KEHIKOT_HOST` for a module this host starts: this host, or nothing when it is not known yet (and nothing inherited either). */
export function hostEnv(origin: string | null = ownHost): Record<string, string> {
  return origin ? { [HOST_ENV]: origin } : {}
}

/**
 * Who may frame a module this host starts, for the module's `frame-ancestors`.
 *
 * `KEHIKOT_ORIGINS` is the LIST, space-separated, and is always set: whatever
 * the host was given in it, the single origin it was given (if any), this
 * host's own page, and every origin a host on this machine serves its page from
 * by default — the development page (4181), the desktop app's page (4170) and
 * the desktop window's `tauri://` origins (`DEFAULT_FRAME_ORIGINS` in the
 * protocol). A module reading it — see `frameOrigins` in the protocol's
 * `/serve` — can then be framed by every one of them, which a single origin
 * never could: the same module is framed by the development page and by the
 * installed app on one machine.
 *
 * `KEHIKOT_ORIGIN` is set to the SAME list. A module that reads only the single
 * name interpolates it straight into `frame-ancestors 'self' ${...}` — the
 * desktop shell already relies on that, passing four origins in it — so a list
 * there is what it already expects.
 */
export function originEnv(
  env: Record<string, string | undefined>,
  pageOrigins: readonly string[] = ownPageOrigins,
): { KEHIKOT_ORIGINS: string; KEHIKOT_ORIGIN: string } {
  const single = env.KEHIKOT_ORIGIN
  const words = (value: string | undefined) => (value ?? '').split(/\s+/).filter(Boolean)
  const list = [...new Set([...words(env.KEHIKOT_ORIGINS), ...words(single), ...pageOrigins, ...DEFAULT_FRAME_ORIGINS])]
  const all = list.join(' ')
  return { KEHIKOT_ORIGINS: all, KEHIKOT_ORIGIN: all }
}

/**
 * `exited` is told once, with the script's exit code (null when a signal ended
 * it), when the process this call created ends. It is how the host learns that
 * a module it started has died without asking its port on a timer.
 */
/** The whole environment a module is started with, as a process or as a Worker (`moduleHost/shared.ts`). */
export function moduleEnv(run: Runnable, token: string): Record<string, string> {
  const env: Record<string, string | undefined> = {
    ...process.env,
    ...originEnv(process.env),
    ...(run.port === null ? {} : { PORT: String(run.port) }),
    ...(run.env ?? {}),
    /* Why it is being started again, when the host knows (protocol 2.110.0, `restartHold.ts`). */
    ...restartEnvFor(run.id),
    /* Last, so nothing inherited or registered can name another host or another process's token. */
    [HOST_ENV]: ownHost ?? '',
    ...secretEnv(),
    [START_TOKEN_ENV]: token,
  }
  return Object.fromEntries(Object.entries(env).filter((one): one is [string, string] => typeof one[1] === 'string'))
}

export function start(run: Runnable, exited?: (code: number | null) => void): Started {
  try {
    const out = run.log ? openSync(run.log, 'a') : null
    const token = mintStartToken()
    const child = spawn(run.script, run.args ?? [], {
      cwd: run.dir,
      env: moduleEnv(run, token),
      detached: true,
      stdio: out === null ? 'ignore' : ['ignore', out, out],
      shell: false,
    })
    if (out !== null) closeSync(out)
    /* Its death, noticed. `unref` below stops the child holding this process
       open; it does not stop `exit` arriving, because reaping a child is
       something the runtime does for every child it has whether or not anybody
       is waiting. This listener is the whole of how the host knows that the
       process it started is the process still wearing that pid. */
    let gone = child.pid === undefined
    child.on('exit', (code) => {
      gone = true
      exited?.(code)
    })
    child.on('error', () => {
      gone = true
    })
    child.unref()

    if (child.pid === undefined) return { ok: true, command: run.command }
    const pid = child.pid
    return {
      ok: true,
      command: run.command,
      child: { pid, alive: () => !gone && child.exitCode === null && child.signalCode === null },
      token,
    }
  } catch (error) {
    return { ok: false, command: run.command, why: (error as Error).message }
  }
}

/**
 * What this host started, and the only thing it is allowed to stop.
 *
 * ## Why an object holding pids rather than a rule about ports
 *
 * The obvious implementation of "stop the module on 7920" is to find whatever
 * is listening there and kill it. That is not a smaller version of this; it is
 * a different and much larger claim. Every module on this machine right now was
 * started by hand in somebody's terminal — a foreground job, in a tab, with a
 * log they are reading. A host that could look up a port and kill its owner
 * could kill any of those, and the only thing between it and doing so would be
 * a policy in another file being right every single time.
 *
 * So the ability does not exist. `stop` takes a module id, looks it up in a map
 * written in exactly one place — `keep`, called immediately after this process
 * spawned the child — and refuses anything it does not find. There is no path
 * from a port, a url, a registration or a request to a signal. A module this
 * host did not start cannot be stopped by it, not because a check says no but
 * because there is nothing for the pid to be looked up in.
 *
 * (One path exists beside this, and it is narrower than a port: a person
 * pressing Restart on a module whose listener is proven, by its working
 * directory, to be running from the directory its registration names — see
 * `takeover.ts`. It is never taken by the reaper, only by that press.)
 *
 * ## A pid is a name that gets reused, so a pid is not what is held
 *
 * This is the failure that would be worst and quietest, and it is not
 * hypothetical: while this was being written another agent restarted eleven of
 * the thirteen modules on this machine, one at a time. Every pid the host had
 * for those is now a number belonging to nothing — and on a busy machine, a
 * number that something else will eventually be given. A host that checked
 * "does a process with this number exist" and then signalled would one day kill
 * a stranger, and the stranger would be whatever happened to inherit the
 * number: somebody's build, somebody's editor, somebody's shell.
 *
 * So what is held is a `Child` and not a number. `alive()` answers from the
 * `exit` event the runtime delivers for a child THIS PROCESS spawned, which is
 * a fact about identity and not about a number being in use. A module whose
 * process died — killed, crashed, restarted by hand — answers false from that
 * moment, and its entry is dropped the next time anything asks. The pid is used
 * once, to aim a signal, and only after `alive()` has said the process behind
 * it is still ours.
 *
 * ## Why the whole group
 *
 * `start` spawns detached, which on a POSIX system makes the child a process
 * GROUP leader. A `run.sh` is a shell that runs a dev server that spawns
 * workers, so signalling the shell alone would leave the server up and the port
 * held — the memory this whole exercise is about would not come back. The
 * signal therefore goes to `-pid`, the group; and since `alive()` has just said
 * our child is the process wearing that pid, the group named by it is ours.
 *
 * ## Why SIGTERM, then SIGKILL, and not one or the other
 *
 * SIGTERM first, because a dev server given the chance closes its sockets and
 * flushes; killed outright it can leave a port that its own restart then fails
 * to bind. SIGKILL after a pause, because a module that ignores SIGTERM would
 * otherwise be "stopped" in this map and still resident — the one outcome that
 * would make every memory number in this work a lie.
 */
export interface Held {
  /** The child itself, which knows whether it is still the process it was. */
  child: Child
  /** When the host spawned it, which is where idleness is measured from. */
  at: number
  /** The origin it was started to answer on, so a log line can name it. */
  url: string
  /** The start token it was handed (`Started.token`), which the proxy holds what answers to. */
  token?: string
}

/** How long a module gets to leave on its own before it is killed outright. */
export const TERM_GRACE_MS = 5000

/** How long a process that was stopped is waited for before it counts as one that cannot be: the grace, and what SIGKILL takes. */
export const ENDED_WITHIN_MS = TERM_GRACE_MS + 1000

export type Stopped = 'stopped' | 'not-ours' | 'already-gone'

export class Nursery {
  #held = new Map<string, Held>()
  /** What `stop` has signalled and has not been seen to exit, by id. Waited for by `ended`; never signalled from here. */
  #ending = new Map<string, Set<Held['child']>>()
  readonly #signal: (pid: number, signal: NodeJS.Signals | 0) => void
  readonly #after: (ms: number, run: () => void) => void

  /**
   * The signal and the timer are injected so that the whole of this — including
   * the refusal to stop somebody else's process — can be tested without a
   * single process being created. Nothing else about it is configurable.
   */
  constructor(
    signal: (pid: number, sig: NodeJS.Signals | 0) => void = (pid, sig) => {
      process.kill(pid, sig)
    },
    after: (ms: number, run: () => void) => void = (ms, run) => {
      setTimeout(run, ms).unref()
    },
  ) {
    this.#signal = signal
    this.#after = after
  }

  /** Written in one place, immediately after a spawn this process performed. */
  keep(id: string, held: Held): void {
    this.#held.set(id, held)
  }

  /** When the host started it, or `null` if the host did not. */
  startedAt(id: string): number | null {
    return this.#alive(id)?.at ?? null
  }

  /**
   * The start token of the live process this host holds for that module, or null: the host did
   * not start what is there, or what it started has ended.
   */
  tokenOf(id: string): string | null {
    return this.#alive(id)?.token ?? null
  }

  /** Whether this host holds a live process for that module. */
  holds(id: string): boolean {
    return this.#alive(id) !== null
  }

  /**
   * The pid of the live process this host holds for that module, or null. For
   * a sentence that names it — never for a signal: `stop` aims its own.
   */
  /** The pid it runs in: for a Worker the module host's, which `shares` says. Never a pid to signal for one module. */
  pidOf(id: string): number | null {
    return this.#alive(id)?.child.pid || null
  }

  /** Whether it runs in a process it shares with other modules (a Worker in the module host). */
  shares(id: string): boolean {
    return this.#alive(id)?.child.shared === true
  }

  /** Every module this host currently holds a live process for. */
  get ids(): string[] {
    return [...this.#held.keys()].filter((id) => this.#alive(id) !== null)
  }

  /**
   * Stop it, if it is ours.
   *
   * `already-gone` and `not-ours` are separate answers on purpose. The first
   * means the host started it and something else has since ended it — the
   * ordinary case while somebody restarts a module by hand — and the entry is
   * dropped, so the host stops believing it owns whatever next takes that port.
   * The second means the host never started it, and must never touch it.
   */
  stop(id: string): Stopped {
    const held = this.#held.get(id)
    if (!held) return 'not-ours'
    /* Not "is that number in use". Our child, still running. A process that
       died and whose number was handed to somebody else answers false here, and
       that is the entire reason a `Child` is held rather than a `pid`. */
    if (!held.child.alive()) {
      this.#held.delete(id)
      return 'already-gone'
    }
    this.#held.delete(id)
    if (held.child.stop) held.child.stop(TERM_GRACE_MS)
    else {
      try {
        this.#signal(-held.child.pid, 'SIGTERM')
      } catch {
        return 'already-gone'
      }
    }
    const ending = this.#ending.get(id) ?? new Set()
    this.#ending.set(id, ending.add(held.child))
    this.#after(TERM_GRACE_MS, () => {
      /* Asked again, of the same handle, for the same reason: between the two
         signals the child may have exited and its number been reused, and the
         second signal must not follow the number. */
      if (!held.child.alive() || held.child.stop) return
      try {
        this.#signal(-held.child.pid, 'SIGKILL')
      } catch {
        /* Gone between the check and the signal, which is the wanted outcome. */
      }
    })
    return 'stopped'
  }

  /**
   * Wait until every process of that module that `stop` signalled has exited, for at most `within`:
   * false when one is still there then. `stop` signals and returns, and the kill is `TERM_GRACE_MS`
   * later, so a module started again straight after is started beside the one before it: two
   * copies, one of them hung and holding the port. The exit is asked of the handle, as everything
   * here is, and nothing is signalled by waiting.
   */
  async ended(id: string, within: number = ENDED_WITHIN_MS): Promise<boolean> {
    const until = performance.now() + within
    for (;;) {
      const ending = this.#ending.get(id)
      for (const child of ending ?? []) if (!child.alive()) ending!.delete(child)
      if (!ending?.size) {
        this.#ending.delete(id)
        return true
      }
      const left = until - performance.now()
      if (left <= 0) return false
      await new Promise((wake) => setTimeout(wake, Math.min(50, left)))
    }
  }

  /** Forget one — its registration is gone, so nothing here refers to it. */
  forget(id: string): void {
    this.#held.delete(id)
  }

  /**
   * Hand one over to be stopped by `leaving`, and hold it no longer. Null for
   * anything this host did not start, or whose process has already ended —
   * the same refusal `stop` makes, from the same map.
   */
  release(id: string): Held | null {
    const held = this.#alive(id)
    if (held) this.#held.delete(id)
    return held
  }

  /**
   * The entry, if the process behind it is still there; otherwise nothing, and
   * the stale entry is dropped as it is found.
   *
   * This is what makes a module restarted by hand behave correctly, and it
   * happens constantly: while this was being written, eleven of the thirteen
   * modules here were stopped and started again by somebody else. The host's
   * child died, somebody started the module afresh in a terminal, the port
   * answers again — and from the moment the child exited the host holds nothing
   * for it and will not stop it. A module vanishing and coming back leaves
   * ownership with whoever last actually started it, which is the only honest
   * answer available and, conveniently, the safe one.
   */
  #alive(id: string): Held | null {
    const held = this.#held.get(id)
    if (!held) return null
    if (held.child.alive()) return held
    this.#held.delete(id)
    return null
  }
}

/** How long the modules get to leave before the host that is going kills what is left. */
export const LEAVE_WITHIN_MS = 3_000

/**
 * Stop processes this host started, on its own way out, and wait until they
 * have gone.
 *
 * `Nursery.stop` signals and returns, and leaves the kill to a timer — right
 * for a host that goes on running, and no use to one that is about to exit:
 * the timer dies with it. So this waits. Each group is sent SIGTERM; whatever
 * is still running after `within` is sent SIGKILL. `within` is shorter than
 * the five seconds the desktop app gives this host before killing it, so the
 * second signal is always sent.
 *
 * Takes `Held`s, which only `Nursery.release` gives out, so like `stop` it
 * cannot be aimed at a process this host did not spawn; and it asks `alive()`
 * of the handle before each signal, for the reason `Nursery` does.
 */
export async function leaving(
  held: readonly Held[],
  within: number = LEAVE_WITHIN_MS,
  signal: (pid: number, sig: NodeJS.Signals) => void = (pid, sig) => {
    process.kill(pid, sig)
  },
): Promise<void> {
  /* A Worker is asked through the module host, within the same wait; never a signal to the process it shares. */
  for (const one of held) if (one.child.stop && one.child.alive()) one.child.stop(Math.max(0, within - 500))
  const send = (one: Held, sig: NodeJS.Signals) => {
    if (!one.child.alive() || one.child.stop) return
    try {
      signal(-one.child.pid, sig)
    } catch {
      /* Gone between the check and the signal. */
    }
  }
  for (const one of held) send(one, 'SIGTERM')
  const until = Date.now() + within
  while (Date.now() < until && held.some((one) => one.child.alive())) await new Promise((wake) => setTimeout(wake, 50))
  for (const one of held) send(one, 'SIGKILL')
}
