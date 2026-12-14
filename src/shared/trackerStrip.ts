/**
 * What the bar's tracker control shows (`canvas/TrackerReading.tsx`), short: the mark of where the project's
 * tracker sources are, and few words. The whole sentence ("trackers read 5 min ago") stays its accessible name
 * and its tooltip, so nothing is lost to a screen reader. Pure, so the control and its tests share it.
 */

/** Whose mark the control carries: GitHub's, GitLab's, or a neutral one for a mix of them or none. */
export type TrackerKind = 'github' | 'gitlab' | 'mixed'

/** The kind of every source that is read (a source turned off is not); all one forge is that forge's. */
export function trackerKind(sources: readonly { tracker: 'github' | 'gitlab'; off?: boolean }[]): TrackerKind {
  const kinds = new Set(sources.filter((one) => one.off !== true).map((one) => one.tracker))
  return kinds.size === 1 ? [...kinds][0]! : 'mixed'
}

/** "5 min ago" → "5 m ago"; "3 h ago", "2 d ago" and "just now" as they are. */
export function shortAge(age: string): string {
  return age.replace(/(\d+) min ago$/, '$1 m ago')
}

/**
 * The words the control shows for the reading's state, as few as say it: the age alone when it was read whole
 * ("5 m ago") — no "trackers read" — and otherwise the state in a word or two.
 */
export function shortLabel(is: { refreshing: boolean; broken: boolean; empty: boolean; failed: number; age: string | null; since: boolean; sources: number }): string {
  if (is.refreshing) return 'reading…'
  if (is.broken) return 'will not read'
  if (is.empty) return 'add'
  if (is.failed) return 'not read'
  if (is.age) return shortAge(is.age)
  if (is.since) return 'not read whole'
  return is.sources ? 'not read yet' : 'none'
}
