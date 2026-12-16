import type { AgentMessage, StepRunState } from 'kehikot-module-protocol'

import type { AgentStarts } from '../agentStarts.ts'
import type { Here } from '../../messages/doorPlaces.ts'
import { readerOf } from '../../messages/messageRoutes.ts'
import { budgetLines, budgetOf } from './budget.ts'
import { onceEach, subSpaceReports } from './subSpaceReports.ts'

/**
 * What `read_orchestration` says from what the host already holds (#689, #688): its budget, counted as the wake counts
 * it (`budget.ts`), and the reports from below its space that `read_messages` lists for it (`subSpaceReports.ts`, the
 * wake's rule). No module is asked and no file read: the start rows (one indexed query), the watcher's last look in
 * memory, and the project's messages as the watch keeps them (read again only when a message came).
 */

/** The watcher's half, wired in `server.ts` once the watcher is made. */
export interface HeldReads {
  /** What the watcher's last look read of a run, by its start's id (`OrchestratorWatcher.runState`). */
  runState(project: number, start: number): StepRunState | undefined
  /** Whether the watcher's last look read a run stalled for its quiet (`OrchestratorWatcher.stalled`, #965). */
  stalled?(project: number, start: number): boolean
  /** The project's messages as the watch keeps them (`watchedMessages` in `server.ts`). */
  messages(project: number): readonly AgentMessage[]
  /** Whether a module runs conversations: only their reports are listed (`fromAConversation`). */
  runsAgents?(module: string): boolean
}

/** Whether a module runs conversations: it is among the modules that deliver to agents, read when asked. */
export const runsAgentsOf =
  (deliverers: () => readonly { module: string }[]) =>
  (module: string): boolean =>
    deliverers().some((one) => one.module === module)

/** `read_orchestration`'s held state, as `Orchestration` reads it: the watcher's last look, the kept messages, who runs conversations. */
export function heldReadsOf(
  watcher: () => { runState(project: number, start: number): StepRunState | undefined; stalled?(project: number, start: number): boolean } | undefined,
  messages: (project: number) => readonly AgentMessage[],
  deliverers: () => readonly { module: string }[],
): HeldReads {
  return { runState: (project, start) => watcher()?.runState(project, start), stalled: (project, start) => watcher()?.stalled?.(project, start) ?? false, messages, runsAgents: runsAgentsOf(deliverers) }
}

const DAY = 24 * 3_600_000

export function heldLines(
  held: HeldReads | undefined,
  starts: Pick<AgentStarts, 'underParents' | 'parentStartsSince'>,
  ask: {
    project: number
    parent: number
    space: readonly string[]
    top: readonly string[]
    topName: string
    limits: { atWork: number; startsAnHour: number; depth: number }
    here: Here
    now: number
    /** A space's names, as the person wrote them, root first. */
    said(ids: readonly string[]): string
  },
): string[] {
  const budget = budgetOf(starts, { project: ask.project, parent: ask.parent, top: ask.top, now: ask.now }, (start) => held?.runState(ask.project, start), (start) => held?.stalled?.(ask.project, start) ?? false)
  const lines = budgetLines(budget, ask.limits, ask.topName, ask.now, ask.said)
  const { here } = ask
  if (!held || !here.module || !here.token) return lines
  /* The reader its own read_messages is (`readerOf`): what it lists is what it reads. */
  const reports = subSpaceReports(held.messages(ask.project), { below: ask.space }, ask.now - DAY, readerOf(here, here.token), undefined, onceEach((module) => held.runsAgents?.(module) ?? true))
  lines.push(`Reports from your sub-spaces in the last day that read_messages lists for you (${reports.length}):`)
  for (const one of reports.slice(-10)) lines.push(`- message #${one.id} from ${one.from} ${one.session} in ${ask.said(one.space)} (${one.space.join('/')})`)
  return lines
}
