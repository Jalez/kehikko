/**
 * Whether the modules that did not answer the host's check are slow one by one, or all at once.
 *
 * A module that does not answer its check in time is slow (`liveness.ts`), and each check and each door
 * call held for it is logged (`moduleProxy.ts`). When MANY modules stop answering together, the cause
 * is not in them: twelve module processes do not all get busy in the same second. It is on the host's
 * side or the machine's — the host's own requests stuck behind something (#685), or a computer too
 * loaded to answer anyone. Logging that once per module per call buried it in hundreds of lines that
 * each blamed a module.
 *
 * So every check's outcome is told here (`saw`). When at least `HOST_WIDE_MOST` different modules were
 * checked within `HOST_WIDE_WINDOW_MS` and every one of them was slow — none answered, none refused —
 * it is said ONCE as the host's problem, and until a module answers again the per-module lines are
 * counted instead of logged. When one answers, that is said once too, with what was not logged. One
 * module that is slow while others answer is that module's, and keeps its own lines.
 *
 * One watch for the whole host, fed by both ways it checks modules: the door's check before a call
 * (`ModuleProxy`) and the sweep the pages are told (`view`). While every module is silent, a container
 * says the host's line instead of "has not answered" (`hostWideLine`): never a Start on every container
 * for one host-side stall.
 *
 * Kept in memory only; nothing is written but the log lines.
 */

import { slowSaid } from './liveness.ts'

/** How far back the outcomes are looked at when judging whether every module is slow at once. */
export const HOST_WIDE_WINDOW_MS = 10_000

/** The fewest different modules that, all slow at once, are the host's problem: more than two modules that are busy each on its own. */
export const HOST_WIDE_MOST = 3

/** What one check of a module came to: `slow` (took no answer in time), or `answered` (anything else: it answered, refused, or nothing was there). */
export type Outcome = 'slow' | 'answered'

/** What `sweepOutcome` reads of a sweep's presence (`Presence` in `discover.ts`). */
export type SweptPresence = { id: string; at: string; condition: string; reached: boolean; served?: true; line?: string }

/** What a sweep's presence of a module says the check came to; null for one nothing listens for (asleep, stopped), which says nothing about the host. */
export function sweepOutcome(presence: SweptPresence): Outcome | null {
  if (presence.condition !== 'silent') return 'answered'
  if (!presence.reached) return null
  /* `slowSaid` with any wait: the sentence `look` writes of a manifest that did not come in time. */
  const [lead] = slowSaid(presence.id, presence.at, 1_000).split(' within ')
  return !presence.served && presence.line?.startsWith(`${lead} within `) ? 'slow' : 'answered'
}

/** Said on the container of a module that did not answer while every module did not: the host's problem, nothing to start. */
export function hostWideLine(name: string, modules: number): string {
  return `${name} did not answer, and neither did ${modules - 1} other modules at the same moment, so the cause is on this computer or in Kehikot, not in ${name}. It clears by itself; nothing needs starting.`
}

export class ProbeWatch {
  readonly #log: (line: string) => void
  readonly #now: () => number
  /** Each module's last outcome and when. */
  readonly #last = new Map<string, { at: number; outcome: Outcome }>()
  /** Since when every module is slow, and the lines not logged meanwhile; null while they are not. */
  #wide: { since: number; modules: Set<string>; quiet: number } | null = null

  constructor(log: (line: string) => void, now: () => number = Date.now) {
    this.#log = log
    this.#now = now
  }

  /** Whether every module the host checked lately is slow: per-module lines are then counted, not logged. */
  get hostWide(): boolean {
    return this.#wide !== null
  }

  /** How many modules have not answered since every module went silent; 0 while they are not. */
  get silent(): number {
    return this.#wide?.modules.size ?? 0
  }

  /** One check's outcome. Says once when every module turns slow together, and once when one answers again. */
  saw(id: string, outcome: Outcome): void {
    const now = this.#now()
    this.#last.set(id, { at: now, outcome })
    if (this.#wide) {
      if (outcome === 'slow') {
        this.#wide.modules.add(id)
        return
      }
      const { since, modules, quiet } = this.#wide
      this.#wide = null
      this.#log(
        `kehikko: modules answer the host again (${id} first) after ${Math.round((now - since) / 1000)} s in which ${modules.size} did not; ${quiet} lines about single modules were not logged meanwhile`,
      )
      return
    }
    if (outcome !== 'slow') return
    const recent = [...this.#last].filter(([, one]) => now - one.at <= HOST_WIDE_WINDOW_MS)
    if (recent.length < HOST_WIDE_MOST || recent.some(([, one]) => one.outcome !== 'slow')) return
    const modules = new Set(recent.map(([module]) => module))
    this.#wide = { since: now, modules, quiet: 0 }
    this.#log(
      `kehikko: ${modules.size} modules did not answer the host's check at once (${[...modules].sort().join(', ')}): the cause is on this computer or in the host, not in those modules. Single modules are not logged until one answers again.`,
    )
  }

  /**
   * A sweep as the page is told it (`told`, from `swept`): each module's check is noted, and while every
   * module is silent at once, each that did not answer — and that the host is not starting or updating —
   * says the host's line (`hostWideLine`) instead of its own: no "has not answered", no log under it,
   * nothing that invites a Start on every container for one host-side stall.
   */
  view<P extends { id: string; line: string; name?: string; lifecycle?: unknown; detail?: string[] }, V extends { presences: P[] }>(swept: readonly SweptPresence[], told: V): V {
    const slow = new Set<string>()
    for (const presence of swept) {
      const outcome = sweepOutcome(presence)
      if (outcome) this.saw(presence.id, outcome)
      if (outcome === 'slow') slow.add(presence.id)
    }
    if (!this.#wide) return told
    const modules = this.silent
    const said = (presence: P): P => {
      if (!slow.has(presence.id) || presence.lifecycle) return presence
      const { detail: _detail, ...rest } = presence
      return { ...rest, line: hostWideLine(presence.name ?? presence.id, modules) } as P
    }
    return { ...told, presences: told.presences.map(said) }
  }

  /** A line about one module: logged, or counted while every module is slow. */
  line(text: string): void {
    if (this.#wide) this.#wide.quiet += 1
    else this.#log(text)
  }
}
