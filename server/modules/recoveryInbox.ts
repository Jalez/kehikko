import type { Database } from 'bun:sqlite'
import { dirname } from 'node:path'
import { LIMITS, type ActivityItem } from 'kehikot-module-protocol'

import { isHostQuestion } from '../../src/shared/hostIds.ts'
import type { Entry } from '../../src/shared/inbox.ts'
import { downId, downModuleOf, RECOVERY_BY, RECOVERY_CHOICES, RECOVERY_MODULE } from '../../src/shared/moduleRecovery.ts'
import type { Inbox } from '../inbox/inbox.ts'
import { logFile } from '../base/moduleLog.ts'
import { machineHome } from '../inbox/machineHome.ts'
import { listProjects } from '../projects/projects.ts'
import type { Runnable, Startable } from './launch.ts'
import { clockSaid, type Trouble } from './recovery.ts'
import { readRegistrations, type Registration } from './registrations.ts'

/**
 * A module that keeps failing to come back by itself, said ONCE in the person's Inbox (`kehikko.recovery`,
 * words in `src/shared/moduleRecovery.ts`).
 *
 * The host never gives up on a module a kehikko has (`Recovery`, `ExitRestarts` in `lifecycle.ts`): it
 * tries again, calmer each time. What it cannot do by itself is know why a module keeps failing, so from
 * the `RECOVERY_INBOX_AFTER`th failed try in a row the person is told, in one item: what it printed last,
 * when the next try is, and the two presses that are theirs — try now, and open the log. The item stays
 * while the tries go on (it does not come and go with each), and closes when the module answers, a person
 * stops it or its registration goes (`ModuleStates.troubles`).
 */
export interface RecoveryInboxDeps {
  inbox: Pick<Inbox, 'report' | 'open'>
  /** The modules that keep failing, now. */
  troubles(): ReadonlyMap<string, Trouble>
  /** Every project, to find where the list is held open. */
  projects(): number[]
  /** The projects the person is looking at, first the one to say it in (`machineHome`). */
  where(): readonly number[]
  nameOf(module: string): string
  /** A module's log file. */
  logOf(module: string): string
  /** The press path's Start: the person's own. */
  startNow(module: string): Promise<{ ok: true } | { ok: false; why: string }>
  /** Show the file in the system's file browser. */
  reveal(file: string): boolean
  changed(project: number, rev: number): void
}

const one = (text: string, max: number): string => {
  const line = text.replace(/[\s\p{Cc}]+/gu, ' ').trim()
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}

/** The item for one module that keeps failing. Pure: what the person reads is decided here and tested. */
export function recoveryItem(module: string, name: string, trouble: Trouble, log: string): ActivityItem {
  const last = trouble.detail.filter((line) => line.trim()).at(-1)
  const next = clockSaid(trouble.retryAt)
  return {
    id: downId(module),
    state: 'attention',
    priority: 'normal',
    label: one(`${name} keeps failing — Kehikot tries again at ${next}`, LIMITS.ACTIVITY_LABEL),
    detail: one(last ? `Last printed: ${last}` : trouble.line, LIMITS.ACTIVITY_DETAIL),
    question: {
      text: one(
        `${trouble.line} It failed ${trouble.times} times in a row. Kehikot keeps trying by itself, less often; the next try is at ${next}. `
          + `If what it printed points at its code or its install, an update or a reinstall from the modules menu is the fix. Its log is ${log}.`,
        LIMITS.ACTIVITY_QUESTION,
      ),
      choices: [RECOVERY_CHOICES.now, RECOVERY_CHOICES.log],
      to: { module: RECOVERY_MODULE, session: downId(module) },
    },
  } as ActivityItem
}

export class RecoveryInbox {
  readonly #deps: RecoveryInboxDeps
  /** What was said to each project, so an unchanged list is not said again. */
  readonly #said = new Map<number, string>()

  constructor(deps: RecoveryInboxDeps) {
    this.#deps = deps
  }

  /** On start: what an earlier run of the host said is cleared — this run has tried nothing yet. */
  restate(): void {
    this.say()
  }

  /** The projects that hold the list open, first by id. */
  #held(): number[] {
    return this.#deps.projects().filter((project) => {
      try {
        return this.#deps.inbox.open(project).some((entry) => entry.module === RECOVERY_MODULE)
      } catch {
        return false
      }
    })
  }

  /**
   * Say the list again. It is about this COMPUTER (a module's process), so it has ONE home
   * (`machineHome`): the project it is already open in, else the one the person is looking at. Every
   * other project holding it is cleared — the every-project panel would show it once per project (#909).
   */
  say(): void {
    const items = [...this.#deps.troubles()].map(([module, trouble]) => recoveryItem(module, this.#deps.nameOf(module), trouble, this.#deps.logOf(module)))
    const held = this.#held()
    const home = items.length ? machineHome(held, this.#deps.where()) : null
    for (const project of new Set([...held, ...(home === null ? [] : [home])])) {
      const list = project === home ? items : []
      const said = JSON.stringify(list)
      if (this.#said.get(project) === said) continue
      try {
        const out = this.#deps.inbox.report(project, RECOVERY_MODULE, RECOVERY_BY, list, { origin: 'host' })
        this.#deps.changed(project, out.rev)
        this.#said.set(project, said)
      } catch (error) {
        console.warn(`kehikko: the Inbox's failing modules of project ${project} could not be said: ${(error as Error).message}`)
      }
    }
  }

  /** The person's answer (`hostAnswer`): Try now starts it as their own press does; Open the log shows the file. */
  async answer(_project: number, entry: Entry, text: string): Promise<{ ok: true; said: string } | { ok: false; why: string }> {
    const module = isHostQuestion(entry, 'answer') && entry.module === RECOVERY_MODULE ? downModuleOf(entry.id) : null
    if (!module) return { ok: false, why: 'That is no longer open. Nothing was done.' }
    const name = this.#deps.nameOf(module)
    if (text === RECOVERY_CHOICES.log) {
      const log = this.#deps.logOf(module)
      return this.#deps.reveal(log) ? { ok: true, said: `${name}’s log is shown: ${log}.` } : { ok: false, why: `The log could not be shown. It is ${log}.` }
    }
    if (text !== RECOVERY_CHOICES.now) return { ok: false, why: `Answer with ${RECOVERY_CHOICES.now} or ${RECOVERY_CHOICES.log}.` }
    const started = await this.#deps.startNow(module)
    return started.ok ? { ok: true, said: `${name} is being started now.` } : { ok: false, why: started.why }
  }
}

/** What `recoveryInboxFor` builds the list from: the host's own parts, as `inboxWiring.ts` has them. */
export interface RecoveryWiring {
  db: Database
  inbox: RecoveryInboxDeps['inbox']
  states: { readonly troubles: ReadonlyMap<string, Trouble>; onTroubles?: () => void }
  stoppedByPerson: { pressed(id: string): void }
  startable(registration: Registration | null): Startable
  /** The press path's start (`Restarts.startOnce`), waited on for `pressMs`. */
  restarts: { startOnce(id: string, registration: Registration | null, run: Runnable, within: number): Promise<{ ok: true } | { ok: false; why: string }> }
  pressMs: number
  nameOf(module: string): string
  /** The projects the person is looking at (`machineWhere`). */
  where(): readonly number[]
  changed(project: number, rev: number): void
}

/** The list, wired to the host's parts and said again whenever what fails changes; what an earlier run said is cleared. */
export function recoveryInboxFor(w: RecoveryWiring): RecoveryInbox {
  const recovery = new RecoveryInbox({
    inbox: w.inbox,
    troubles: () => w.states.troubles,
    projects: () => listProjects(w.db).map((one) => one.id),
    where: w.where,
    nameOf: w.nameOf,
    logOf: (module) => logFile(module),
    startNow: async (module) => {
      const registration = (await readRegistrations()).registrations.find((r) => r.id === module) ?? null
      const can = w.startable(registration)
      if (!can.ok) return { ok: false, why: can.why }
      w.stoppedByPerson.pressed(module)
      const done = await w.restarts.startOnce(module, registration, can.run, w.pressMs)
      return done.ok ? { ok: true } : { ok: false, why: done.why }
    },
    reveal: (file) => {
      try {
        Bun.spawn(process.platform === 'darwin' ? ['open', '-R', file] : ['xdg-open', dirname(file)], { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' })
        return true
      } catch {
        return false
      }
    },
    changed: w.changed,
  })
  w.states.onTroubles = () => recovery.say()
  recovery.restate()
  return recovery
}
