import type { ActivityItem } from 'kehikot-module-protocol'
import type { Entry } from './inbox.ts'

function identified(entry: Entry): boolean {
  const prefix = entry.session + ':decision:'
  return !!entry.session && entry.id.startsWith(prefix) && entry.id.length > prefix.length
}

/** Independently tracked questions survive conversation activity and navigation.
 * Older, turn-scoped decisions retain their existing went-on behaviour. */
export function pendingDecision(entry: Entry): boolean {
  return entry.state === 'attention' && identified(entry) && entry.answered?.entered !== entry.entered
}

export type DecisionClosing = 'answered' | 'cancelled' | 'superseded'

export const decisionClosing = (how: unknown): how is DecisionClosing =>
  how === 'answered' || how === 'cancelled' || how === 'superseded'

/** Within one project's module list, a decision id belongs to just one question.
 * A terminal report goes straight to history. Preserve any original question and
 * host answer there. A missing row or unavailable module is never terminal. */
export function handledDecision(was: Entry | undefined, next: Entry, item: ActivityItem, puts: Entry[]): boolean {
  if (next.origin !== 'activity') return false
  if (was && identified(was) && (decisionClosing(was.how) || was.session !== next.session)) return true
  if (!identified(next) || item.state !== 'done' || item.question || item.event ||
      !decisionClosing(item.detail) || item.since === undefined) return false
  puts.push({ ...(was ?? next), closed: item.since, how: item.detail })
  return true
}
