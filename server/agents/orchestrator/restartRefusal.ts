import { createHash } from 'node:crypto'
import { LIMITS, ORCHESTRATION, sameSpace } from 'kehikot-module-protocol'

import { isLive, type Entry } from '../../../src/shared/inbox.ts'
import { sessionIdOf } from '../../messages/agentMessages.ts'
import type { AgentStarts, StartRow } from '../agentStarts.ts'
import { blockedOf, blockedSaid, BLOCKED_TODO } from './runBlocked.ts'
import { QUIET_SAYS, RUN_QUIET_KEY } from './quietRuns.ts'
import type { ParentStore } from './store.ts'

/**
 * A parent's restart of a run that is held the same way (#742). Cleaning up permissions started its "Form answers"
 * sub-space three times with the same brief; each run stopped for good on a permission prompt nobody could see, and
 * each restart stalled the same way. So `start_in_space` with the same brief (or title) in the same space, while this
 * parent's last such run is blocked on a permission prompt or stalled, is refused in words that say why and what the
 * person does, instead of starting another.
 *
 * Not refused: a run the person took back (its row is stopped), one that went back to work (the watcher let its
 * stalled mark go), one whose module says it finished or works, and a start for another brief or space.
 */

const WEEK = 7 * 24 * 3_600_000

/** A run's session as the messages know it (`sessionIdOf`): what `send_message` takes to reach that run alone. Null before it is known. */
export function runSession(row: Pick<StartRow, 'conversation' | 'token'>): string | null {
  if (row.conversation) return sessionIdOf(row.conversation, '')
  return row.token ? sessionIdOf(null, row.token) : null
}

/** Whether the run's own Inbox entry says it works or finished: then it is not stalled, whatever was told. */
function movedOn(entries: readonly Entry[], row: StartRow): boolean {
  const ids = [row.conversation, row.handle].filter((id): id is string => id !== null).map((id) => id.slice(0, LIMITS.SHOW_ID))
  return entries.some((entry) => isLive(entry) && entry.module === row.agent.module && !!entry.session && ids.includes(entry.session.slice(0, LIMITS.SHOW_ID)) && (entry.state === 'working' || entry.state === 'done'))
}

/**
 * Whether the watcher told this parent the run stalled, and it has not moved on since: its state was unknown for
 * `STALLED_MS` and its own entry does not say it works or finished, or it is said to work and nothing was heard of it
 * for `RUN_QUIET_MS` (#965, `quietRuns.ts`) — then an entry that still says working is that stale word, not news.
 */
export function stalledNow(store: Pick<ParentStore, 'told'>, entries: readonly Entry[], parent: number, row: StartRow): boolean {
  return store.told(parent, `run-stalled:${row.id}`) && (store.told(parent, `${RUN_QUIET_KEY}${row.id}`) || !movedOn(entries, row))
}

export const RESTART_SAYS = {
  blocked: (start: number, title: string, where: string, held: string, session: string) =>
    `Nothing was started: your start ${start} (“${title}”) in ${where}, with the same brief, is ${held}. ${BLOCKED_TODO} `
    + `Tell the person it waits for them. Once they answered it, that run goes on by itself (${session}). If they changed the permission mode instead, they take back start ${start} in their Inbox, and then you may start it again.`,
  stalled: (start: number, title: string, where: string, session: string, quiet = false) =>
    `Nothing was started: your start ${start} (“${title}”) in ${where}, with the same brief, stalled: ${quiet ? QUIET_SAYS.why : `its module has not said what it does for ${ORCHESTRATION.STALLED_MS / 60_000} minutes`}, and a restart would most likely stall the same way (it may wait on a permission prompt nobody can see). `
    + `Ask the person to look at it (Go to it, in their Inbox; ${session}): they answer what it waits for, or change the permission mode for runs that spaces start in that agent module’s settings and take back start ${start}. Then you may start it again.`,
} as const

export interface RestartAsk {
  project: number
  parent: number
  space: readonly string[]
  title: string
  /** The parent's own words for the run (without the line Kehikot puts first). */
  brief: string
}

/** What says two briefs are the same, kept with a start's act (`undo.brief`): the parent's words, trimmed. */
export const briefKey = (brief: string): string => createHash('sha256').update(brief.trim()).digest('base64url').slice(0, 22)

/** Why this start is refused as a restart of a held run, in words; null to go on. */
export function restartRefusal(deps: { starts: Pick<AgentStarts, 'treeRows'>; store: Pick<ParentStore, 'told' | 'now' | 'logged'>; entries: readonly Entry[] }, ask: RestartAsk, where: string): string | null {
  const key = briefKey(ask.brief)
  const briefs = new Map(deps.store.logged(ask.parent, 200).flatMap((one) => (typeof one.undo?.start === 'number' ? [[one.undo.start, one.undo.brief] as const] : [])))
  const same = (row: StartRow) => row.title.trim() === ask.title.trim() || briefs.get(row.id) === key
  const last = deps.starts
    .treeRows(ask.project, ask.parent, deps.store.now() - WEEK)
    .filter((row) => row.depth <= 1 && row.outcome !== 'failed' && !row.outOfUsage && sameSpace(row.space ?? row.place?.space ?? [], ask.space) && same(row))
    .at(-1)
  if (!last || last.stopped !== null) return null
  const session = runSession(last)
  const said = session ? `session ${last.agent.module} ${session}` : 'its session is not known yet'
  const blocked = blockedOf(deps.entries, last)
  if (blocked) return RESTART_SAYS.blocked(last.id, last.title, where, blockedSaid(blocked), said)
  return stalledNow(deps.store, deps.entries, ask.parent, last) ? RESTART_SAYS.stalled(last.id, last.title, where, said, deps.store.told(ask.parent, `${RUN_QUIET_KEY}${last.id}`)) : null
}
