import type { StepRunState } from 'kehikot-module-protocol'

import { startSpace, type AgentStarts, type StartRow } from '../agentStarts.ts'

/**
 * A parent's budget as `read_orchestration` and its wake say it (#689, #697): ONE count for both, of what the person's
 * limit governs, and the runs it is made of.
 *
 * ## What the limit governs
 *
 * `atWork` limits the runs SPACES started (a parent's `start_in_space`, and what its runs start in turn) that are at
 * work, counted across the whole tree under the topmost running parent (`Orchestration.of(..).top`), as a safety
 * budget. A conversation the person started is not counted and not limited (its start has no parent:
 * `AgentStarts.underParents`). A start over it is refused at the one start path (`AgentStarts.byConversation`, which
 * asks each run's module then) and waits in the parent's queue.
 *
 * ## At work
 *
 * Load, as the start guard asks it (`atWork.ts`: a turn runs): a run whose turn ended, whose program does not run, or
 * that waits for the person — for leave, an answer or a decision — is no load and not counted; its module says
 * `working: false` to the guard as well. Said from the states the watcher read of each run on its last look
 * (`OrchestratorWatcher.runState`); a run not looked at yet counts, as the guard counts one it could not ask. The line
 * listed none of them before, and counted every start of the last day that had not failed: "at work 10 of 3" with
 * "Runs you started (0)" while most had finished and the rest were other parents'. Now the counted runs are listed
 * (space, conversation, since when), and those waiting for the person are listed as not counted.
 *
 * ## Cost
 *
 * From what is held only: the project's start rows of the last day (one indexed query of `agent_starts`, the one
 * `underParents` already made) and the watcher's last look, in memory. No module is asked, no file read, no space walked.
 */

/** States in which a run is no load: its turn ended, its program does not run, it waits for the person, or its start failed. */
export const RESTING: ReadonlySet<StepRunState> = new Set<StepRunState>(['finished', 'asleep', 'waits', 'failed'])

/** Whether a run may be at work, by the state last read of it; one not read counts unless its start failed. */
export const mayBeAtWork = (row: StartRow, state: StepRunState | undefined): boolean => (state === undefined ? row.outcome !== 'failed' : !RESTING.has(state))

export interface Budget {
  /** Runs spaces started under the top that may be at work: what the limit counts. */
  counted: StartRow[]
  /** Runs spaces started under the top that wait for the person: not counted. */
  waiting: StartRow[]
  /** Of the counted, how many this parent's own tree started. */
  mine: number
  /** Starts spaces made under the top in the last hour that ran (`parentStartsSince`). */
  hour: number
}

export function budgetOf(
  starts: Pick<AgentStarts, 'underParents' | 'parentStartsSince'>,
  ask: { project: number; parent: number; top: readonly string[]; now: number },
  stateOf: (start: number) => StepRunState | undefined,
  /** A run said to work that has been quiet too long (`quietRuns.ts`, #965): stalled, no load, its slot free. */
  stalled: (start: number) => boolean = () => false,
): Budget {
  const rows = starts.underParents(ask.project, ask.top).map((row) => ({ row, state: stateOf(row.id) }))
  const counted = rows.filter((one) => mayBeAtWork(one.row, one.state) && !stalled(one.row.id)).map((one) => one.row)
  return {
    counted,
    waiting: rows.filter((one) => one.state === 'waits').map((one) => one.row),
    mine: counted.filter((row) => row.parent === ask.parent).length,
    hour: starts.parentStartsSince(ask.project, ask.top, ask.now - 3_600_000).length,
  }
}

/** The budget's lines of `read_orchestration`: what is counted, of which limit, how many are this space's, the runs themselves, and what a start over it does. */
export function budgetLines(budget: Budget, limits: { atWork: number; startsAnHour: number; depth: number }, topName: string, now: number, said: (ids: readonly string[]) => string): string[] {
  const { counted, waiting, mine, hour } = budget
  const n = counted.length
  const state =
    n > limits.atWork
      ? ` More than the limit: the person lowered it while these ran; none is stopped, and new starts wait in your queue until enough finish.`
      : n === limits.atWork
        ? ' The limit is reached: a new start waits in your queue until one finishes.'
        : ''
  const run = (row: StartRow) => {
    const space = startSpace(row)
    const who = row.conversation ?? row.handle ?? null
    return `- start ${row.id} in ${space.length ? `${said(space)} (${space.join('/')})` : topName}: ${row.agent.name} ${who ?? '(not started yet)'}, started ${sinceSaid(now - row.at)} ago`
  }
  return [
    `Budget, counted under ${topName}: ${n} at work of a limit of ${limits.atWork} (${mine} started by this space). `
    + `The limit counts runs started by spaces under ${topName} while a turn of theirs runs: not conversations the person started, not runs whose turn ended, not runs waiting for the person.${state} `
    + `${Math.max(0, limits.startsAnHour - hour)} of ${limits.startsAnHour} starts left this hour (only starts that ran count); what you start may start ${limits.depth} deep.`,
    ...(n ? [`Counted against the limit (${n}):`, ...counted.slice(-12).map(run)] : []),
    ...(waiting.length ? [`Waiting for the person, not counted (${waiting.length}):`, ...waiting.slice(-12).map(run)] : []),
  ]
}

/** How long ago, in words: minutes under two hours, else hours. */
function sinceSaid(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000))
  return minutes < 120 ? `${minutes} min` : `${Math.round(minutes / 60)} h`
}
