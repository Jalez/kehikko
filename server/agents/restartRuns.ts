import { isLive, isOpen, type Entry } from '../../src/shared/inbox.ts'
import { isRunEntry } from './orchestrator/runBlocked.ts'
import type { StartRow } from './agentStarts.ts'

/**
 * Runs a restart ended (#790). An agent module that declares `holds: ['live-sessions']` (protocol 2.33.0) runs its
 * sessions in its own process, and a restart of that process ends them. So a run started before the process this host
 * started for its module now (`Nursery.startedAt`) is not at work, whatever the module's record says of it: a record
 * from before the restart can still say "a turn runs" or say nothing at all, and the module's own look at what was cut
 * off (`recover`, in the agent modules) comes later or never. Such a run counts again only when the module, since that
 * process started, has said it is alive: its own Inbox entry entered `working` since then (the person resumed it, or it
 * was woken), or the module's whole list, heard since then, still holds its entry (#835).
 *
 * That list is the restarted module's own word on what runs now. A module whose conversations outlive it (Claude Code's
 * background sessions, which the Claude module runs since 1.65) lists each one still running, in the state it entered
 * before the restart — a turn that began then, a turn that ended then — so nothing enters `working` and the first rule
 * alone took every one for ended: Root read "Runs you started (0)" while six worked on (#835). A whole list closes
 * whatever it no longer holds (`Inbox.report`), so an entry open after one heard since the restart is in it. Not that
 * word: an entry held only from before the restart (its list not heard since), and one of a module that is not
 * answering (`quiet`). Those runs still drop out, as #790 has it.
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

/** Whether the module's whole list, heard since its process started, holds the entry: its word that the session lives (#835). */
const listedSince = (entry: Entry, since: number): boolean => isOpen(entry) && entry.quiet !== true && entry.heard !== undefined && entry.heard >= since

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
    return entriesOf(row.project).some((entry) => isRunEntry(entry, row) && (listedSince(entry, since) || (isLive(entry) && entry.state === 'working' && entry.entered >= since)))
  })
}
