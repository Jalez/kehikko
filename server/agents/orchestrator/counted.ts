import { spaceWithin } from 'kehikot-module-protocol'

import { startSpace, type AgentStarts, type StartRow } from '../agentStarts.ts'

/**
 * What the person's limits for parent spaces count, as ONE rule for every reader: `read_orchestration`'s budget line
 * and the protocol's `spaces.runs` (`spaceRuns.ts`). `top` is the space counted under: the topmost running parent above
 * a start for a limit (`Orchestration.of(..).top`), or the space asked about for `spaces.runs` — `[]`, Root, the whole
 * project, by the same rule at every depth (`spaceWithin`).
 *
 * At work, today's rule: a run a space started (`underParents`, a row with a parent) that may be at work
 * (`maybeAtWork`: started in the last day, not stopped) and whose start did not fail. A run whose turn ended still
 * counts until its day is out. Jalez/kehikko#712 counts by what each run is doing (finished, asleep or waiting for the
 * person is no load); when it lands, `countedAtWork` is the one line that changes.
 *
 * From what is held only: the project's start rows of the last day, one indexed query of `agent_starts`. No module is
 * asked and no file is read.
 */

/** The runs spaces started under `top` that count as at work, oldest first. */
export function countedAtWork(starts: Pick<AgentStarts, 'underParents'>, project: number, top: readonly string[]): StartRow[] {
  return starts
    .underParents(project, top)
    .filter((row) => row.outcome !== 'failed')
    .sort((a, b) => a.at - b.at || a.id - b.id)
}

/** The starts spaces made under `top` in the hour before `now`: what the hourly limit counts. */
export function startsInHour(starts: Pick<AgentStarts, 'since'>, project: number, top: readonly string[], now: number): StartRow[] {
  return starts.since(project, now - 3_600_000).filter((row) => row.asker !== null && row.parent !== null && spaceWithin(top, startSpace(row)))
}
