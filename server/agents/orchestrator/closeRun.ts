import type { Database } from 'bun:sqlite'
import type { StepRunState } from 'kehikot-module-protocol'

import { startSpace, type AgentStarts, type StartRow } from '../agentStarts.ts'
import { closedRuns, closeRun, reopenRun } from '../runCloses.ts'
import { neverStarted } from '../startPhase.ts'
import type { LogRow, ParentRow, ParentStore } from './store.ts'

/*
 * `close_run` (#737): the conversation of a parent space closes a run it started once that run finished or never
 * started, or nothing says what it does any more — its module answers "unknown" for it, or it stalled (#790) — so the
 * run stops counting toward the person's at-work limit (`AgentStarts.underParents` leaves a closed run out). One a turn
 * of runs in, or that waits for the person, is not closed. It is the parent's act like any other: logged, said in the person's Inbox, and undone with
 * Take back (`closeTakenBack`). It stops nothing and touches no conversation; the person's Take back of the start
 * itself stays as it was.
 */

/** States in which a run has finished: its turn ended, its program does not run, or its start failed. Not one waiting for the person. */
const ENDED: ReadonlySet<StepRunState> = new Set<StepRunState>(['finished', 'asleep', 'failed'])

export interface CloseDeps {
  db: Database
  starts: Pick<AgentStarts, 'get' | 'now'>
  store: Pick<ParentStore, 'log'>
  /** What the watcher's last look read of a run (`OrchestratorWatcher.runState`); undefined when not looked at yet. */
  runState(start: number): StepRunState | undefined
  /** Whether the watcher told the parent the run stalled and it has not moved on since (`stalledNow`). */
  stalled(row: StartRow): boolean
  /** A space's names, as the person wrote them, root first. */
  said(ids: readonly string[]): string
  changed(): void
}

export const CLOSE_SAYS = {
  start: 'start is the number of one of the runs you started, as read_orchestration lists them (start N). Nothing was closed.',
  notYours: (id: number) => `Start ${id} is not one you started, so it is not yours to close. Nothing was closed.`,
  atWork: (id: number, state: string) =>
    `Start ${id} may still be at work (${state}), so it was not closed: only a run that finished, never started, stalled or whose state is unknown can be. Wait for its report, or ask its conversation with send_message.`,
  closed: (id: number) => `Start ${id} was closed already: it does not count toward the limit.`,
} as const

/** Why a run is not done yet, in words, from the watcher's last look. */
const stateSaid = (state: StepRunState | undefined): string =>
  state === undefined ? 'not looked at yet' : state === 'waits' ? 'it waits for the person' : state === 'working' ? 'a turn of it runs' : `its state is ${state}`

/** Why a run may be closed: what the parent's close says of it. */
export type Closable = 'never-started' | 'out-of-usage' | 'finished' | 'unknown' | 'stalled'
const CLOSABLE_SAID: Record<Closable, string> = { 'never-started': 'it never started', 'out-of-usage': 'it stopped when its agent ran out of usage', finished: 'it finished', unknown: 'its state is unknown', stalled: 'it stalled' }

/**
 * Whether a run may be closed: it never started, its start failed, the watcher last read it finished or asleep, its
 * module answered nothing of it (`unknown`, #790), or it stalled. Not one not looked at yet, a turn of which runs, or that waits.
 */
export function runDone(row: StartRow, state: StepRunState | undefined, now: number, stalled = false): Closable | null {
  if (neverStarted(row, now)) return 'never-started'
  if (row.outOfUsage) return 'out-of-usage'
  if (row.outcome === 'failed' || (state !== undefined && ENDED.has(state))) return 'finished'
  if (state === 'unknown') return 'unknown'
  if (stalled && state !== 'waits') return 'stalled'
  return null
}

export function closeRunBy(deps: CloseDeps, me: { project: { id: number }; row: ParentRow }, raw: unknown): { text: string; failed: boolean } {
  if (typeof raw !== 'number' || !Number.isSafeInteger(raw) || raw < 1) return { text: CLOSE_SAYS.start, failed: true }
  const run = deps.starts.get(raw)
  if (!run || run.project !== me.project.id || run.parent !== me.row.id) return { text: CLOSE_SAYS.notYours(raw), failed: true }
  if (closedRuns(deps.db).has(run.id)) return { text: CLOSE_SAYS.closed(run.id), failed: false }
  const state = deps.runState(run.id)
  const done = runDone(run, state, deps.starts.now(), deps.stalled(run))
  if (!done) return { text: CLOSE_SAYS.atWork(run.id, stateSaid(state)), failed: true }
  closeRun(deps.db, run.id, me.row.id, deps.starts.now())
  const space = startSpace(run)
  const why = CLOSABLE_SAID[done]
  const said = `Closed start ${run.id} “${run.title}” in ${deps.said(space)}: ${why}, so it no longer counts toward the limit`
  deps.store.log(me.row.id, 'close', said, { close: run.id })
  deps.changed()
  return { text: `${said}. The person sees it in their Inbox and may undo it.`, failed: false }
}

/** The person's Take back of a close: the run counts again as whatever it is. */
export function closeTakenBack(db: Database, line: Pick<LogRow, 'undo'>): string {
  const start = typeof line.undo?.close === 'number' ? line.undo.close : null
  if (start === null) return 'That close cannot be named any more.'
  reopenRun(db, start)
  return 'The run counts again as whatever it is.'
}
