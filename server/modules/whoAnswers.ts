import { TERM_GRACE_MS } from './launch.ts'
import { freed, KILL_GRACE_MS, withinModule, type Processes } from './takeover.ts'

/**
 * What answers at a module's address when Kehikot did not start it: named, and stopped only on the
 * person's confirmed press (Jalez/kehikko#693).
 *
 * ## Why
 *
 * An Uninstall refuses to touch a module that answers and that this host did not start: it is somebody's
 * own process. That refusal used to say "stop it where it runs" and nothing more — about a dev server
 * left running in the background with no terminal to stop it in. So the refusal now NAMES it: the
 * process listening on the registered url's port, its command line and the folder it runs from.
 *
 * ## When anything here runs
 *
 * Only after an uninstall was refused for that reason (`refusedStop`), and on the person's press of Stop
 * (`stopAnswerer`). Never on a timer, a poll or a sweep. Every look is `lsof`/`ps` through `Processes`,
 * asynchronous, with the bounded timeout `takeover.ts` gives them.
 *
 * ## What is stopped, and only when
 *
 * ONE process: the pid the person was shown, and only when, at the moment of the press, it is still the
 * one listening on the registered url's port AND it runs from the registered `dir` (or inside it). Any of
 * that not so, nothing is signalled and the answer says which. SIGTERM, a bounded wait for the port, and
 * SIGKILL only if that same pid still listens. Never a group, never a name, never a broad kill.
 */

export interface Answerer {
  pid: number
  port: number
  /** Its command line as `ps` says it; null when that could not be read. Text, never run. */
  command: string | null
  /** Its working folder; null when that could not be read. */
  cwd: string | null
  /** It runs from the registered `dir`, or inside it: the only case a Stop is offered. */
  inDir: boolean
}

export interface Answering {
  url: string
  dir?: string | undefined
}

/** The port a registered url names, or null for none. */
export function portOf(url: string): number | null {
  try {
    const parsed = new URL(url)
    const port = Number(parsed.port || (parsed.protocol === 'https:' ? 443 : 80))
    return Number.isInteger(port) && port > 0 && port < 65536 ? port : null
  } catch {
    return null
  }
}

/** The process listening on the registration's port, named; null when nothing is, or it cannot be asked. */
export async function whoAnswers(registration: Answering, os: Processes): Promise<Answerer | null> {
  const port = portOf(registration.url)
  if (port === null) return null
  let pid: number | null
  try {
    pid = await os.listenerOf(port)
  } catch {
    return null
  }
  if (pid === null) return null
  const [command, cwd] = await Promise.all([os.commandOf(pid), os.cwdOf(pid)])
  return { pid, port, command, cwd, inDir: cwd !== null && registration.dir !== undefined && withinModule(cwd, registration.dir) }
}

/** "process 4242 (vite --force), running from /x/y". */
export function answererSaid(who: Answerer): string {
  return `process ${who.pid}${who.command ? ` (${who.command})` : ''}${who.cwd ? `, running from ${who.cwd}` : ''}`
}

export type RefusedStop = { ok: false; why: string; answerer?: Answerer }

/**
 * Why an Uninstall will not stop a module that answers and that this host did not start, with the process
 * named. Looks once, when asked: only after that refusal. `why` has no closing stop (`uninstall.ts` adds
 * "Nothing was removed.").
 */
export async function refusedStop(name: string, registration: Answering, os: Processes): Promise<RefusedStop> {
  const head = `${name} answers at ${registration.url} and Kehikot did not start it`
  const who = await whoAnswers(registration, os)
  if (!who) return { ok: false, why: `${head}: stop it where it runs, then press Uninstall again` }
  const elsewhere = !who.inDir && registration.dir ? ` That is not ${name}’s folder (${registration.dir}), so Kehikot will not stop it.` : ''
  return { ok: false, why: `${head}: it is ${answererSaid(who)}.${elsewhere} Stop it there, then press Uninstall again`, answerer: who }
}

export type StoppedAnswerer = { ok: true; killed: boolean } | { ok: false; why: string }

/**
 * Stop the one process the person was shown — only if it still listens on the registered url's port and
 * runs from the registered `dir`. Found again from nothing at the press, so what is signalled is proven
 * at the moment it is signalled. Nothing listening any more is not a failure: there is nothing to stop.
 */
export async function stopAnswerer(registration: Answering, pid: number, os: Processes): Promise<StoppedAnswerer> {
  const nothing = (why: string): StoppedAnswerer => ({ ok: false, why: `${why} Nothing was stopped.` })
  const port = portOf(registration.url)
  if (port === null || !registration.dir) return nothing('Its registration names no port or no folder to check the process against.')
  let now: number | null
  try {
    now = await os.listenerOf(port)
  } catch {
    return nothing(`Kehikot could not ask which process listens on port ${port}.`)
  }
  if (now === null) return { ok: true, killed: false }
  if (now !== pid) return nothing(`Process ${now} listens on port ${port} now, not process ${pid}, which you were shown.`)
  const cwd = await os.cwdOf(pid)
  if (cwd === null || !withinModule(cwd, registration.dir)) return nothing(`Process ${pid} does not run from ${registration.dir}.`)
  try {
    os.signal(pid, 'SIGTERM')
  } catch {
    /* Gone between the look and the signal. The port will say. */
  }
  if (await freed(port, TERM_GRACE_MS, os)) return { ok: true, killed: false }
  /* Asked again before the second signal: only that same pid, still listening, gets SIGKILL. */
  let still: number | null
  try {
    still = await os.listenerOf(port)
  } catch {
    still = null
  }
  if (still === null) return { ok: true, killed: false }
  if (still !== pid) return nothing(`Something else (process ${still}) took port ${port} while process ${pid} was stopping.`)
  try {
    os.signal(pid, 'SIGKILL')
  } catch {
    /* Gone, which is what was wanted. */
  }
  return (await freed(port, KILL_GRACE_MS, os)) ? { ok: true, killed: true } : { ok: false, why: `Process ${pid} was told to stop and still listens on port ${port}.` }
}
