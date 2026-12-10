import { spaceWithin, type StepRunState } from 'kehikot-module-protocol'

import { startSpace, type StartRow } from '../agentStarts.ts'
import { mayBeAtWork } from './budget.ts'

/**
 * The watcher's half of when "Next up" is said (`chainToSay` in `src/shared/nextUp.ts`, #697): whether a space is busy
 * with a run, read from held state — the start rows and states of its last look. Nothing is asked.
 */

/** What the watcher's look says of one run (`RunLook`), as far as this reads it. */
interface Look {
  state: StepRunState
  turn?: string | null
  change?: string | null
}

/**
 * Whether a run spaces started is live in this space or below it, by the watcher's last look of each parent's runs: at
 * work, or waiting for the person (handed out all the same), and its step not done.
 */
export function runIn(seen: readonly { rows: readonly StartRow[]; looks: ReadonlyMap<number, Look> }[], space: readonly string[]): boolean {
  const live = (row: StartRow, look: Look | undefined) =>
    (look?.state === 'waits' || mayBeAtWork(row, look?.state)) && look?.turn !== 'done' && look?.change !== 'merged' && look?.change !== 'closed'
  return seen.some(({ rows, looks }) => rows.some((row) => spaceWithin(space, startSpace(row)) && live(row, looks.get(row.id))))
}
