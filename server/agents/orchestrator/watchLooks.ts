import type { StartRow } from '../agentStarts.ts'
import type { RunWaits, SpaceState, StepRunState, StepTurn } from 'kehikot-module-protocol'

/** What one run of its tree is doing now, as the host can say it. */
export interface RunLook {
  prompt?: import('./runBlocked.ts').Prompt
  state: StepRunState
  /** What it waits for, when it waits: the person's permission, answer or decision. */
  waits?: 'permission' | 'answer' | 'decision'
  /** Its step's turn, for a run for a step. */
  turn?: StepTurn | null
  /** Its change as the tracker reading has its step's refs: open, merged or closed; null when none is known. */
  change?: 'open' | 'merged' | 'closed' | null
  /** The branch it works on, when the host knows. */
  branch?: string | null
  heard?: number | null // when anything was last heard of a run said to work (`heardOf`, #965)
  inCall?: boolean // its module last said a tool call of it was running (`heardOf`)
}

/** A link between spaces as the watcher reads it, with its stacked mark. */
export interface WatchedLink {
  from: string[]
  to: string[]
  kind: 'blocks' | 'shares'
  stacked: boolean
}

/** The state of the spaces a look needs (`spaceStates.ts`): each space's state by its key, and what blocks each. */
export interface SpacesLook {
  state: ReadonlyMap<string, SpaceState>
  /** The keys of the spaces that block a space, by its key (links and the plans' order). */
  blockers: ReadonlyMap<string, readonly string[]>
}

/** One step, as a watch on it is looked at. */
export interface StepLook {
  turn: StepTurn
  change: 'open' | 'merged' | 'closed' | null
  waits: boolean
}

const terminalOutcome = (row: StartRow): boolean => row.outcome === 'failed'
/** A row whose business is over: failed, its step done, or its change merged or closed. */
export const settled = (row: StartRow, look: RunLook | undefined): boolean => terminalOutcome(row) || look?.turn === 'done' || look?.change === 'merged' || look?.change === 'closed'
export const RUN_WAITS_OF: Record<NonNullable<RunLook['waits']>, RunWaits> = { permission: 'permission', answer: 'answer', decision: 'decision' }
