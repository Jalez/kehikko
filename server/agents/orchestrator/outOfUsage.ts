import type { Database } from 'bun:sqlite'
import { LIMITS } from 'kehikot-module-protocol'

import type { Entry } from '../../../src/shared/inbox.ts'
import { START_LIMITS } from '../../../src/shared/serviceCalls.ts'
import { STARTING_MOST_MS } from '../agentSession.ts'
import type { AgentStarts, StartRow } from '../agentStarts.ts'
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
export const LIMITED_SAID = { nothing: 'did not start: out of usage', worked: 'stopped: out of usage' } as const
/** What its parent is told of one that may have done work: never to do it again from the start. */
export const READ_FIRST = 'It may have done work: read what it left (its messages, branch and worktree) before going on with another agent.'

const saysOut = (entry: Pick<Entry, 'closed' | 'named'>): boolean => entry.closed === null && entry.named?.id === OUT_OF_USAGE

/** Since when a module says so, in any project (a limit is the agent's, wherever it was met); null when it does not. */
export function outOfUsage(db: Database): (module: string) => number | null {
  return (module) => db.query<{ since: number | null }, [string, string]>("select min(entered) as since from inbox_items where module = ? and closed is null and event is not null and json_extract(event, '$.id') = ?").get(module, OUT_OF_USAGE)?.since ?? null
}

const WEEK = 7 * 86_400_000

/**
 * Whether a run the limit ended is known to have done nothing. Only then is it said not to have started, since that
 * invites its task to be started afresh; anything that cannot be known is taken for work. Known: the limit was heard of
 * soon after the start (so nothing went on unheard, with no page open say), its module is one that says when it works,
 * and of this run nothing else was ever heard: no other Inbox state, no tool call, no message.
 */
function didNothing(db: Database, project: number, row: StartRow, heard: number): boolean {
  if (row.worked || heard - row.at > STARTING_MOST_MS) return false
  const names = [row.conversation, row.handle].flatMap((id) => (id === null ? [] : [id.slice(0, LIMITS.SHOW_ID)]))
  const one = (sql: string, ...args: (string | number)[]) => db.query<{ one: number }, (string | number)[]>(sql).get(...args) !== null
  const mine = `in (${names.map(() => '?').join(', ')})`
  if (!one("select 1 as one from inbox_moves where module = ? and act is null and state = 'working' limit 1", row.agent.module)) return false
  if (one(`select 1 as one from agent_messages where project = ? and from_module = ? and substr(from_session, 1, ${LIMITS.SHOW_ID}) ${mine} limit 1`, project, row.agent.module, ...names)) return false
  return !one(
    `select 1 as one from inbox_moves m join inbox_items i on i.project = m.project and i.module = m.module and i.id = m.id
     where m.project = ? and m.module = ? and m.act is null and substr(i.session, 1, ${LIMITS.SHOW_ID}) ${mine}
       and not (m.state = i.state and i.event is not null and json_extract(i.event, '$.id') = ?) limit 1`,
    project, row.agent.module, ...names, OUT_OF_USAGE,
  )
}

/**
 * The runs a limit ended are marked so, by whether they did anything first, and one whose conversation works again no
 * longer is. Whether any moved.
 */
export function markLimited(db: Database, starts: Pick<AgentStarts, 'since' | 'limited' | 'worked' | 'now'>, project: number, entries: readonly Entry[]): boolean {
  const out = entries.filter(saysOut)
  let moved = false
  for (const row of starts.since(project, starts.now() - WEEK)) {
    if (row.outcome === 'making') continue
    // A task can report failure before its matching usage event reaches the Inbox.
    const met = out.find((entry) => isRunEntry(entry, row) && entry.entered >= row.at)
    if (row.outcome === 'failed' && !row.outOfUsage && !met) continue
    const works = entries.some((entry) => entry.closed === null && entry.state === 'working' && isRunEntry(entry, row))
    if (works && !row.worked) starts.worked(row.id)
    if (!met && (!row.outOfUsage || !works)) continue
    const how = !met ? null : row.outOfUsage !== 'worked' && didNothing(db, project, works ? { ...row, worked: true } : row, met.entered) ? 'nothing' : 'worked'
    if (how === (row.outOfUsage ?? null)) continue
    starts.limited(row.id, how, how ? `${row.agent.name} is out of usage` : '')
    moved = true
  }
  return moved
}

/** Whether a conversation is only what a start that failed left behind: nobody works in it. */
export function leftBehind(starts: Pick<AgentStarts, 'since' | 'now'>, project: number, one: { module: string; session: string }): boolean {
  return starts.since(project, starts.now() - START_LIMITS.countsMs).filter((row) => row.agent.module === one.module && (row.conversation ?? row.handle) === one.session).at(-1)?.outcome === 'failed'
}

/* The protocol's digest lines (`parentDigest`) of a start that failed and of a run that stalled. */
const ENDED = /^(- (?:the run|start) (\S+) in .*) (?:failed to start|stalled)\.$/

/** A wake's digest with each run a limit ended said so. */
export const withLimited = (body: string, limited: (start: string) => StartRow['outOfUsage']): string =>
  body
    .split('\n')
    .map((line) => {
      const found = ENDED.exec(line)
      const how = found && limited(found[2]!)
      return how ? `${found[1]} ${LIMITED_SAID[how]}.${how === 'worked' ? ` ${READ_FIRST}` : ''}` : line
    })
    .join('\n')
