import type { Database } from 'bun:sqlite'
import { LIMITS } from 'kehikot-module-protocol'

import type { Entry } from '../../../src/shared/inbox.ts'
import { START_LIMITS } from '../../../src/shared/serviceCalls.ts'
import type { AgentStarts } from '../agentStarts.ts'
import { isRunEntry } from './runBlocked.ts'

/**
 * How the host knows an agent is out of usage (Jalez/kehikko#1175): its module says so in the Inbox, with an event it
 * declares (protocol 2.31.0, a manifest's `events`) under this id, on an item it keeps open until the limit resets. The
 * item's `session` is the conversation that met the limit. Nothing is read from an item's words, and a module that never
 * says it is never taken to be out. Read whether or not the person looked at the item or put it away: that is about the
 * line, and the limit is the module's word.
 */
export const OUT_OF_USAGE = 'out-of-usage'

/** What a run that ended on it says: in its line, its act and the wake of the space that started it. */
export const NOT_STARTED = 'did not start: out of usage'

const saysOut = (entry: Pick<Entry, 'closed' | 'named'>): boolean => entry.closed === null && entry.named?.id === OUT_OF_USAGE

/** Since when a module says so, in any project (a limit is the agent's, wherever it was met); null when it does not. */
export function outOfUsage(db: Database): (module: string) => number | null {
  return (module) => db.query<{ since: number | null }, [string, string]>("select min(entered) as since from inbox_items where module = ? and closed is null and event is not null and json_extract(event, '$.id') = ?").get(module, OUT_OF_USAGE)?.since ?? null
}

const WEEK = 7 * 86_400_000

/**
 * The runs a limit ended are marked so, and one whose conversation works again no longer is. Whether any moved.
 */
export function markLimited(starts: Pick<AgentStarts, 'since' | 'limited' | 'now'>, project: number, entries: readonly Entry[]): boolean {
  const out = entries.filter(saysOut)
  let moved = false
  for (const row of starts.since(project, starts.now() - WEEK)) {
    if (row.outcome === 'making' || (row.outcome === 'failed' && !row.outOfUsage)) continue
    const met = out.some((entry) => isRunEntry(entry, row) && entry.entered >= row.at)
    if (met === !!row.outOfUsage) continue
    if (!met && !entries.some((entry) => entry.closed === null && entry.state === 'working' && isRunEntry(entry, row))) continue
    starts.limited(row.id, met ? `${row.agent.name} is out of usage` : null)
    moved = true
  }
  return moved
}

/** Whether a conversation is only what a start that failed left behind: nobody works in it. */
export function leftBehind(starts: Pick<AgentStarts, 'since' | 'now'>, project: number, one: { module: string; session: string }): boolean {
  const same = (id: string | null) => id?.slice(0, LIMITS.SHOW_ID) === one.session.slice(0, LIMITS.SHOW_ID)
  return starts.since(project, starts.now() - START_LIMITS.countsMs).filter((row) => row.agent.module === one.module && (same(row.conversation) || same(row.handle))).at(-1)?.outcome === 'failed'
}

/* The protocol's digest line of a failed start (`parentDigest`). */
const FAILED = /^(- start (\S+) in .*) failed to start\.$/

/** A wake's digest with each start a limit ended said so. */
export const withLimited = (body: string, limited: (start: string) => boolean): string =>
  body
    .split('\n')
    .map((line) => {
      const found = FAILED.exec(line)
      return found && limited(found[2]!) ? `${found[1]} ${NOT_STARTED}.` : line
    })
    .join('\n')
