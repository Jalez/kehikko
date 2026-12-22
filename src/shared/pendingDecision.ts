import { isAnswered, type Entry } from './inbox.ts'

/** Independently tracked questions survive conversation activity and navigation.
 * Older, turn-scoped decisions retain their existing went-on behaviour. */
export function pendingDecision(entry: Entry): boolean {
  return entry.state === 'attention' && !!entry.session && entry.id.startsWith(entry.session + ':decision:') && !isAnswered(entry)
}
