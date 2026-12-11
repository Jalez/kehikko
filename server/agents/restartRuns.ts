import { isLive, type Entry } from '../../src/shared/inbox.ts'
import { isRunEntry } from './orchestrator/runBlocked.ts'
import type { StartRow } from './agentStarts.ts'

/**
 * Runs a restart ended (#790). An agent module that declares `holds: ['live-sessions']` (protocol 2.33.0) runs its
 * sessions in its own process, and a restart of that process ends them. So a run started before the process this host
 * started for its module now (`Nursery.startedAt`) is not at work, whatever the module's record says of it: a record
 * from before the restart can still say "a turn runs" or say nothing at all, and the module's own look at what was cut
 * off (`recover`, in the agent modules) comes later or never. Such a run counts again only when the module, since that
 * process started, has reported it working: its own Inbox entry entered `working` since then (the person resumed it,
 * or it was woken).
 *
 * Not touched: a run started after the module's process did; a module this host did not start (it holds no process
 * for it, so nothing here says the module restarted); a module that declares no live sessions. Those keep today's rules.
 *
 * This is what every at-work count reads (`AgentStarts.maybeAtWork`): the limits of spaces that run their sub-spaces
 * (`budgetOf`, the start guard, `spaces.runs`) and of agents starting agents. Cost: the Inbox's open entries of a
 * project, read once per count and only when a run predates its module's process.
 */
export interface RestartDeps {
  /** When this host started the module's running process; null when it did not start what runs. */
  startedAt(module: string): number | null
  /** Whether the module declares that a restart of it ends its sessions (`live-sessions`). */
  endsSessions(module: string): boolean
  /** The project's open Inbox entries. */
  entries(project: number): readonly Entry[]
}

/** The rows still possibly at work: without those a restart of their module ended. */
export function survivedRestart(deps: RestartDeps, rows: readonly StartRow[]): StartRow[] {
  const read = new Map<number, readonly Entry[]>()
  const entriesOf = (project: number): readonly Entry[] => {
    if (!read.has(project)) read.set(project, deps.entries(project))
    return read.get(project)!
  }
  return rows.filter((row) => {
    const since = deps.startedAt(row.agent.module)
    if (since === null || row.at >= since || !deps.endsSessions(row.agent.module)) return true
    return entriesOf(row.project).some((entry) => isLive(entry) && entry.state === 'working' && entry.entered >= since && isRunEntry(entry, row))
  })
}
