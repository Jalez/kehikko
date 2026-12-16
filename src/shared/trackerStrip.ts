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
  /* With no source there is nothing to read: "add" stays while the host looks, so the word does not flip. */
  if (is.empty) return 'add'
  if (is.refreshing) return READING
  if (is.broken) return 'will not read'
  if (is.failed) return 'not read'
  if (is.age) return shortAge(is.age)
  if (is.since) return 'not read whole'
  return is.sources ? 'not read yet' : 'none'
}

/** The word for a read in progress, shown in place of the others while one is. */
export const READING = 'reading…'

/**
 * The words the control keeps room for, the same while a read is going on and after it: its words when no read is,
 * and the words while one is ("reading…"). A read starts and ends on its own — while the person opens a menu, say —
 * and the control, then everything beside it on the bar (the Inbox), would move by the difference (gh#846's no-shift
 * rule, seen as the Inbox moving 32 pixels when the space picker opened). With no source the words never change
 * ("add"), and no room is kept: the bar is tight at 480 pixels.
 */
export function shortRoom(is: Parameters<typeof shortLabel>[0]): string[] {
  const settled = shortLabel({ ...is, refreshing: false })
  const reading = shortLabel({ ...is, refreshing: true })
  return settled === reading ? [settled] : [settled, reading]
}
