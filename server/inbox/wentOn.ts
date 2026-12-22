import { pendingDecision } from '../../src/shared/pendingDecision.ts'
import { DECISION_EVENT } from 'kehikot-module-protocol'

import { CLEARING_ACTS } from '../../src/shared/clearing.ts'
import { isDismissed, isOpen, rowKey, type Entry } from '../../src/shared/inbox.ts'
import type { Inbox } from './inbox.ts'

/**
 * A legacy turn-scoped question answered by its going on (Jalez/kehikko#746).
 *
 * An agent that ends a turn with `tell_finished needs-decision` leaves an `attention` item with the
 * module's `needs-decision` event, filed for its conversation (`session`). The module keeps reporting
 * it until it hears the answer, and some cannot hear one that came another way (a message relayed by a
 * parent conversation). But a conversation that starts a NEW turn after asking got its answer: the
 * person — or someone for them — wrote to it, and it is working on it. Its question no longer waits on
 * the person.
 *
 * So after a module's list is applied, each open, not put away, `needs-decision` entry whose conversation
 * has a `working` or `done` entry of the same module that entered that state AFTER the question was asked is put
 * away (`Inbox.clearFor`: `dismissed = entered`, and an `inbox_moves` act `CLEARING_ACTS.wentOn`). That
 * is the record's own dismissal: it stays put away while the module reports the same question, Earlier
 * says why, and a NEW question (a new `since`) comes back as any dismissed item does. Nothing here
 * closes the module's other items, nor a question whose conversation is still on the turn that asked it.
 */

/** The conversation an entry is of: its own `session`, else its id (a module's row for a conversation carries the conversation's id). */
const conversationOf = (entry: Pick<Entry, 'id' | 'session'>): string => entry.session ?? entry.id

/** The open questions of `module` whose conversation started a new turn after asking them. Pure. */
export function answeredByTurn(entries: readonly Entry[], module: string): Entry[] {
  const mine = entries.filter((one) => one.module === module && isOpen(one))
  /* A later turn, or the conversation said it finished: either way it went on past the question (#1113). */
  const later = mine.filter((one) => one.state === 'working' || one.state === 'done')
  if (!later.length) return []
  return mine.filter(
    (one) =>
      one.state === 'attention' &&
      one.named?.id === DECISION_EVENT &&
      one.session !== undefined &&
      !pendingDecision(one) && !isDismissed(one) &&
      later.some((turn) => turn.id !== one.id && conversationOf(turn) === one.session && turn.entered > one.entered),
  )
}

/** Put away what a module's list says was answered by a new turn: the Inbox's new revision and the keys put away, or null when none was. */
export function putAwayAnswered(inbox: Pick<Inbox, 'open' | 'clearFor'>, project: number, module: string): { rev: number; keys: Set<string> } | null {
  const answered = answeredByTurn(inbox.open(project), module)
  if (!answered.length) return null
  const out = inbox.clearFor(project, answered, CLEARING_ACTS.wentOn, 'its conversation')
  return out.cleared.length ? { rev: out.rev, keys: new Set(out.cleared.map(rowKey)) } : null
}

/**
 * After a module's list was reported (`Inbox.report`'s answer, `out`): put away what it says was answered, when the
 * list was said (`said`: not a page that went quiet). The revision pages are told and the body the page adopts — the
 * record as it is after, and the news without what was put away at once.
 */
export function answeredAfter<Out extends { rev: number; open: Entry[]; earlier: number; news: Entry[] }>(
  inbox: Pick<Inbox, 'open' | 'clearFor' | 'snapshot'>,
  project: number,
  module: string,
  out: Out,
  said: boolean,
): { rev: number; body: { rev: number; open: Entry[]; earlier: number; news: Entry[] } } {
  const answered = said ? putAwayAnswered(inbox, project, module) : null
  if (!answered) return { rev: out.rev, body: { rev: out.rev, open: out.open, earlier: out.earlier, news: out.news } }
  const now = inbox.snapshot(project)
  return { rev: answered.rev, body: { ...now, news: out.news.filter((one) => !answered.keys.has(rowKey(one))) } }
}
