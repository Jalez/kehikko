import { LIMITS, type ActivityItem } from 'kehikot-module-protocol'

import { isHostEntry } from '../../src/shared/hostIds.ts'
import { isAnswered, isOpen } from '../../src/shared/inbox.ts'
import type { Inbox } from '../inbox/inbox.ts'
import { machineHome, strays } from '../inbox/machineHome.ts'
import type { Retired } from './official.ts'
import { confirmWords, failedWords, listed, type Asked, type Failed } from './retiredFailure.ts'
import type { UninstallOutcome } from './uninstall.ts'
import type { Answerer, StoppedAnswerer } from './whoAnswers.ts'

/**
 * A module the official list retired, still on this machine.
 *
 * The list (`modules.json`'s `retired`, read by `officialSource.ts`) says which modules are
 * deprecated. Every registered module the list retires carries a note on its presence (`noteOf`) —
 * wherever its directory is — which the modules menu draws as a "Deprecated" badge, with "Replaced by
 * <successor>." when the list names one, and Uninstall beside it.
 *
 * And ONE Inbox item says it (`retiredOffer`), in ONE project (`machineHome`: it is about this computer, and the
 * panel shows every project's items): "Atlas, Notifications and Tests are retired and still
 * installed. Uninstall them?", with one press to uninstall them all — each fully, as Uninstall does
 * (`uninstall.ts`), project data kept. Asked on start and when the list or the registry changes; "Not
 * now" holds until the app starts again. Nothing is ever removed without that press. Where the item stands is
 * read from the Inbox, never remembered: one an earlier run put in a project follows the same words, is
 * asked afresh when it was answered and modules are still there, and closes with the rest.
 *
 * A press whose Uninstall is refused does not raise the question again: the refusal takes its place in
 * the same item, with why, the process named when Kehikot did not start it, and Stop it (confirmed, one
 * pid), Try again and Not now (`retiredFailure.ts`, #693). The question comes back when the cause is gone,
 * as the next sweep sees it — no look of its own, no timer — or on Try again.
 *
 * The host names no module here; every id and word arrives from the list or the registry.
 */

/** The host speaks as itself, under the name it goes by. */
export const BY = { module: 'kehikko', name: 'Kehikot' } as const

/** The host's own Inbox list the offer is in: about the modules on this computer. */
export const RETIRED_INBOX_MODULE = 'kehikko.modules'
export const RETIRED_ITEM = 'retired-installed'

/** What a presence says of a retired module: the list's words, and the successor when it names one. */
export interface RetiredNote {
  says: string
  successor?: { id: string; name: string }
}

/** The note for a module, or nothing when the list does not retire it. `nameOf` is the successor's name, when known. */
export function noteOf(retired: readonly Retired[], id: string, nameOf: (id: string) => string | null): RetiredNote | null {
  const entry = retired.find((one) => one.id === id)
  if (!entry) return null
  const name = entry.replacedBy ? nameOf(entry.replacedBy) : null
  return { says: entry.says, ...(entry.replacedBy && name ? { successor: { id: entry.replacedBy, name } } : {}) }
}

/** The retired modules registered here, by name. `nameOf` is the registered name, else the list's. */
export function retiredStill(retired: readonly Retired[], registered: readonly string[], nameOf: (id: string) => string | null): { id: string; name: string }[] {
  const here = new Set(registered)
  return retired
    .filter((one) => here.has(one.id))
    .map((one) => ({ id: one.id, name: nameOf(one.id) ?? one.name }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

/** The words of the offer and its two choices. Pure. */
export function retiredWords(names: readonly string[]): { label: string; yes: string; no: string } {
  const one = names.length === 1
  return {
    label: `${listed(names)} ${one ? 'is' : 'are'} retired and still installed. Uninstall ${one ? 'it' : 'them'}?`,
    yes: one ? 'Uninstall it' : 'Uninstall them',
    no: 'Not now',
  }
}

/** The one Inbox item, as the host reports it into its own list. */
export function retiredItem(names: readonly string[]): ActivityItem {
  const words = retiredWords(names)
  return {
    id: RETIRED_ITEM,
    state: 'attention',
    priority: 'normal',
    label: words.label,
    detail: 'Each is taken off this computer fully: stopped, its copy, logs and registration removed, and what it put in your agent taken out. What it saved in your projects stays.',
    question: { text: words.label, choices: [words.yes, words.no], to: { module: RETIRED_INBOX_MODULE, session: RETIRED_ITEM } },
  } as ActivityItem
}

/** The same item asking something else in the question's place: a refusal (`failedWords`) or a Stop to confirm (`confirmWords`). */
export function askedItem(words: Asked, choices: readonly string[]): ActivityItem {
  return {
    id: RETIRED_ITEM,
    state: 'attention',
    priority: 'normal',
    label: words.label.slice(0, LIMITS.ACTIVITY_LABEL),
    detail: words.text.slice(0, LIMITS.ACTIVITY_DETAIL),
    question: { text: words.text.slice(0, LIMITS.ACTIVITY_QUESTION), choices: [...choices], to: { module: RETIRED_INBOX_MODULE, session: RETIRED_ITEM } },
  } as ActivityItem
}

const failedItem = (failed: readonly Failed[]): ActivityItem => {
  const words = failedWords(failed)
  return askedItem(words, [...words.stops.map((one) => one.choice), words.yes, words.no])
}
/** A refusal whose process may be stopped on a confirmed press. */
type Stoppable = Failed & { answerer: Answerer }

const confirmItem = (one: Stoppable): ActivityItem => {
  const words = confirmWords(one)
  return askedItem(words, [words.yes, words.no])
}

/** One refusal of an Uninstall, as the item keeps it. */
const refusedOf = (one: { id: string; name: string }, done: Extract<UninstallOutcome, { ok: false }>): Failed => ({
  id: one.id,
  name: one.name,
  why: done.why,
  ...(done.answerer ? { answerer: done.answerer } : {}),
})

/** The log line of a Stop. */
const stopSaid = (one: Stoppable, stopped: StoppedAnswerer): string =>
  `kehikko: process ${one.answerer.pid}, answering as ${one.id}, ${stopped.ok ? `was stopped on a press${stopped.killed ? ' (it needed SIGKILL)' : ''}` : `was not stopped on a press — ${stopped.why}`}`

export interface RetiredOfferDeps {
  inbox: Pick<Inbox, 'report' | 'entry' | 'openIn' | 'notice'>
  /** The projects to speak in (the open ones, else the first). */
  where(): number[]
  changed(project: number, rev: number): void
  /** The retired modules registered here now; null while what is registered is not known. */
  still(): Promise<{ id: string; name: string }[] | null>
  /** One full Uninstall, project data kept. */
  uninstall(id: string): Promise<UninstallOutcome>
  /**
   * Whether the module answered at the last sweep (no new look: what the sweep already saw); null when not
   * known. A refusal because of a process Kehikot did not start stands while this is true (`retiredFailure.ts`).
   */
  answers?(id: string): boolean | null
  /** Stop the one process the person confirmed, re-checked against the registration (`stopAnswerer`). */
  stopProcess?(id: string, pid: number): Promise<StoppedAnswerer>
  log?(line: string): void
}

type Answered = { ok: true; said: string } | { ok: false; why: string }

/** The offer: put up, taken down, and answered. */
export class RetiredOffer {
  readonly #deps: RetiredOfferDeps
  readonly #clock: () => number
  #declined = false
  /* The last press's refusals, and the Stop the person pressed and has yet to confirm. In memory: a host
     that starts again asks afresh, which is the safe way to forget. */
  #failed: Failed[] = []
  #armed: Stoppable | null = null

  constructor(deps: RetiredOfferDeps, clock: () => number = Date.now) {
    this.#deps = deps
    this.#clock = clock
  }

  #list(project: number, items: ActivityItem[]): void {
    const out = this.#deps.inbox.report(project, RETIRED_INBOX_MODULE, BY.name, items, { origin: 'host' })
    this.#deps.changed(project, out.rev)
  }

  /** The item in one project: as it should read, unless it already does. `fresh`: asked anew after a press. */
  #raise(project: number, item: ActivityItem, fresh: boolean): void {
    const was = this.#deps.inbox.entry(project, RETIRED_INBOX_MODULE, RETIRED_ITEM)
    const answered = was !== null && isAnswered(was)
    /* One the host did not write (from before that was stored) is written again, whatever it says. */
    if (!fresh && was && isHostEntry(was) && isOpen(was) && was.label === item.label && !answered) return
    /* Answered, or asked anew after a press, and modules are still there: a new question, so it can be
       pressed (a press marks only the entry it pressed: `Inbox.answer`'s `asked`). */
    this.#list(project, [answered || fresh ? { ...item, since: Math.max(this.#clock(), (was?.entered ?? 0) + 1) } : item])
  }

  /**
   * The one item — the confirm, the refusal, or the question — in its ONE home project (`machineHome`): where it
   * already is, else where the person is. A copy in any other project (an earlier run put one in each) is cleared.
   */
  #put(names: readonly string[], fresh = false): void {
    const held = this.#deps.inbox.openIn(RETIRED_INBOX_MODULE, RETIRED_ITEM)
    if (names.length === 0 || this.#declined) {
      for (const project of held) this.#list(project, [])
      return
    }
    const home = machineHome(held, this.#deps.where())
    for (const project of strays(held, home)) this.#list(project, [])
    if (home === null) return
    const item = this.#armed ? confirmItem(this.#armed) : this.#failed.length ? failedItem(this.#failed) : retiredItem(names)
    this.#raise(home, item, fresh)
  }

  /**
   * Look again: on start, and whenever the list or the registry changes (each sweep). A refusal stands
   * until its cause is gone — its module no longer registered, or, for a process Kehikot did not start,
   * the module no longer answering at the sweep — and the question comes back only then.
   */
  async #look(fresh: boolean): Promise<void> {
    const still = await this.#deps.still()
    if (!still) return
    this.#failed = this.#failed.filter((one) => still.some((s) => s.id === one.id) && !(one.answerer && this.#deps.answers?.(one.id) === false))
    if (this.#armed && !this.#failed.some((one) => one.id === this.#armed?.id)) this.#armed = null
    this.#put(still.map((one) => one.name), fresh)
  }

  offer(): Promise<void> {
    return this.#look(false)
  }

  /** Say it once in the project holding the offer. */
  #tell(line: string): void {
    const { inbox } = this.#deps
    const project = machineHome(inbox.openIn(RETIRED_INBOX_MODULE, RETIRED_ITEM), this.#deps.where())
    if (project === null) return
    const out = inbox.notice(project, RETIRED_INBOX_MODULE, BY.name, { epic: '', message: line, level: 'done', refs: [] }, undefined, 'normal', 'host')
    this.#deps.changed(project, out.rev)
  }

  /** Uninstall each, fully; a success is told, a refusal is kept for the item, which then says it in place of the question. */
  async #run(modules: readonly { id: string; name: string }[]): Promise<{ ok: true; said: string }> {
    const lines: string[] = []
    const refused: Failed[] = []
    for (const one of modules) {
      const done = await this.#deps.uninstall(one.id)
      if (done.ok) this.#tell(done.said)
      else refused.push(refusedOf(one, done))
      lines.push(done.ok ? done.said : `${one.name} was not uninstalled: ${done.why}`)
    }
    this.#failed = refused
    this.#armed = null
    await this.#look(true)
    return { ok: true, said: lines.join(' ') }
  }

  /** The confirmed Stop: that one process stopped, re-checked first, then the module uninstalled. */
  async #stop(one: Stoppable): Promise<{ ok: true; said: string }> {
    const stopped = this.#deps.stopProcess ? await this.#deps.stopProcess(one.id, one.answerer.pid) : ({ ok: false, why: 'This host cannot stop it. Nothing was stopped.' } as const)
    this.#deps.log?.(stopSaid(one, stopped))
    if (stopped.ok) return this.#run([one])
    this.#failed = this.#failed.map((f) => (f.id === one.id ? { id: f.id, name: f.name, why: `${f.name} was not uninstalled: ${stopped.why}` } : f))
    this.#armed = null
    await this.#look(true)
    return { ok: true, said: stopped.why }
  }

  /** A press on the confirmation of a Stop. */
  #confirm(armed: Stoppable, names: readonly string[], text: string): Promise<Answered> | Answered {
    const words = confirmWords(armed)
    if (text === words.yes) return this.#stop(armed)
    if (text !== words.no) return { ok: false, why: `Press “${words.yes}” or “${words.no}”.` }
    this.#armed = null
    this.#put(names, true)
    return { ok: true, said: 'Nothing was stopped.' }
  }

  /** The person's press on one of the item's choices, as the item reads now. */
  async answer(text: string): Promise<Answered> {
    const still = await this.#deps.still()
    if (!still) return { ok: false, why: 'Which modules are installed is not known yet. Press again in a moment.' }
    const names = still.map((one) => one.name)
    if (this.#armed) return this.#confirm(this.#armed, names, text)
    const words = this.#failed.length ? failedWords(this.#failed) : { ...retiredWords(names), stops: [] }
    if (text === words.no) this.#declined = true
    if (text === words.no || still.length === 0) {
      this.#put([])
      return { ok: true, said: '' }
    }
    const stopping = words.stops.find((one) => one.choice === text)?.failed
    if (stopping?.answerer) {
      this.#armed = { ...stopping, answerer: stopping.answerer }
      this.#put(names, true)
      return { ok: true, said: '' }
    }
    if (text !== words.yes) return { ok: false, why: `Press one of: ${[...words.stops.map((one) => one.choice), words.yes, words.no].map((one) => `“${one}”`).join(', ')}.` }
    return this.#run(still)
  }
}

/** The offer, as the server wires it. */
export const retiredOffer = (deps: RetiredOfferDeps, clock: () => number = Date.now): RetiredOffer => new RetiredOffer(deps, clock)
