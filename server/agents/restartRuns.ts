import { ORCHESTRATION } from 'kehikot-module-protocol'

import { isLive, type Entry } from '../../src/shared/inbox.ts'
import { isRunEntry } from './orchestrator/runBlocked.ts'
import type { StartRow } from './agentStarts.ts'

/**
 * Runs a restart of their module may have ended (#790), and the runs it did not (#835).
 *
 * An agent module that declares `holds: ['live-sessions']` (protocol 2.33.0) may run its sessions in its own process,
 * and a restart of that process can end them. A run started before the process this host started for its module now
 * (`Nursery.startedAt`) is CUT OFF until something since that process started says it is at work:
 *
 *  - its own Inbox entry entered `working` since then (the person resumed it, or it was woken), or
 *  - its module said it runs (`running: true`: a turn runs, it waits, or its turn ended with its process alive), asked
 *    since then: the parents' watcher asks every run of a tree on each look (`orchestrator/wiring.ts`, `RunningSaid`).
 *    A conversation that runs in its program's own background outlives its module's restart, and is told
 *    apart this way from one that ended with it.
 *
 * A run that is cut off does not count at work (`AgentStarts.maybeAtWork`): the at-work limits read that, so the
 * queue drains once the slots are free (#790). It is NOT forgotten (#835): the record is the parent's, kept in
 * `agent_starts` across every restart and update of the host and its modules, and `AgentStarts.startedBy` still lists
 * it, with its session, so the parent sees it in `read_orchestration` (as ended once `ORCHESTRATION.ENDED_MS` passed
 * with nothing said of it), can message it, close it, and the person's Stop holds it. Once it is seen at work it
 * counts again, as any run does.
 *
 * Not touched: a run started after the module's process did; a module this host did not start (it holds no process
 * for it, so nothing here says the module restarted); a module that declares no live sessions. Those keep today's rules.
 *
 * Cost: the Inbox's open entries of a project, read once per call and only when a run predates its module's process.
 */
export interface RestartDeps {
  /** When this host started the module's running process; null when it did not start what runs. */
  startedAt(module: string): number | null
  /** Whether the module declares that a restart of it ends its sessions (`live-sessions`). */
  endsSessions(module: string): boolean
  /** The project's open Inbox entries. */
  entries(project: number): readonly Entry[]
  /** When its module last said the run's conversation runs (`RunningSaid`); null when it never did here. */
  saidRunning?(start: number): number | null
}

/**
 * The runs a restart of their module cut off, each with when that process started (`since`): those not seen at work
 * since. A run not in the map is not cut off.
 */
export function cutOffByRestart(deps: RestartDeps, rows: readonly StartRow[]): Map<number, number> {
  const read = new Map<number, readonly Entry[]>()
  const entriesOf = (project: number): readonly Entry[] => {
    if (!read.has(project)) read.set(project, deps.entries(project))
    return read.get(project)!
  }
  const out = new Map<number, number>()
  for (const row of rows) {
    const since = deps.startedAt(row.agent.module)
    if (since === null || row.at >= since || !deps.endsSessions(row.agent.module)) continue
    const said = deps.saidRunning?.(row.id) ?? null
    if (said !== null && said >= since) continue
    if (entriesOf(row.project).some((entry) => isLive(entry) && entry.state === 'working' && entry.entered >= since && isRunEntry(entry, row))) continue
    out.set(row.id, since)
  }
  return out
}

/** When each run's module last said its conversation runs, by start id (the watcher's look, #835). In memory, like the module processes it is about. */
export class RunningSaid {
  readonly #at = new Map<number, number>()

  saw(id: number, at = Date.now()): void {
    this.#at.delete(id)
    this.#at.set(id, at)
    if (this.#at.size > 20_000) this.#at.delete(this.#at.keys().next().value!)
  }

  at(id: number): number | null {
    return this.#at.get(id) ?? null
  }
}

/** The rows still possibly at work: without those a restart of their module cut off. */
export function survivedRestart(deps: RestartDeps, rows: readonly StartRow[]): StartRow[] {
  const cut = cutOffByRestart(deps, rows)
  return rows.filter((row) => !cut.has(row.id))
}

/** What a run a restart cut off is, in words for its parent: not seen since, or ended once `ENDED_MS` passed. */
export function cutOffSaid(since: number, now: number): string {
  const at = new Date(since).toISOString().slice(0, 16).replace('T', ' ')
  return now - since < ORCHESTRATION.ENDED_MS
    ? `not seen at work since its module restarted (${at}Z), so it does not count toward the limit until it is`
    : `ended: its module restarted (${at}Z) and has not said it runs since, so it does not count toward the limit; if its session still works, a message to it or its report brings it back, and close_run closes it`
}
