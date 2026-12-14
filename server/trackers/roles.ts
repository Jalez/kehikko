import type { MyRole, TrackerReviewer, TrackerRow } from 'kehikot-module-protocol'

/**
 * The person's roles on a row (protocol 2.7.0 `myRoles`), worked out from who
 * they are on that row's tracker host (`Adapter.me`) and the logins the row
 * carries. Pure: the reading applies it over every row it holds.
 *
 * Logins are compared without case: GitHub and GitLab treat `Jalez` and
 * `jalez` as one person. Being mentioned in a comment is not a role.
 */

export const sameLogin = (a: string | null | undefined, b: string): boolean =>
  typeof a === 'string' && a.toLowerCase() === b.toLowerCase()

const at = (instant: string | undefined): number => (instant ? Date.parse(instant) : NaN)

/**
 * Whether a reviewer's review is still asked of them (Jalez/kehikko#745): asked and not given, or given as a
 * verdict — approved, changes requested — on a head the change has moved past. A verdict holds at the head it was
 * given on: once the author pushes after it (`lastPushAt` later than its `reviewedAt`), the ball is back with the
 * reviewer. Both times come from the same reading; when either is not known the state alone answers. A review
 * that only commented is done, as it always was.
 */
export function stillAsked(review: Pick<TrackerReviewer, 'state' | 'reviewedAt'>, row: Pick<TrackerRow, 'lastPushAt'>): boolean {
  if (review.state === 'requested') return true
  if (review.state !== 'approved' && review.state !== 'changes') return false
  return at(row.lastPushAt) > at(review.reviewedAt)
}

/** Reviewer roles first, since that is what a person looks for; then author, then assignee. */
export function rolesFor(row: Pick<TrackerRow, 'reviewers' | 'authorLogin' | 'assigneeLogins' | 'lastPushAt'>, me: string): MyRole[] {
  const out: MyRole[] = []
  const review = (row.reviewers ?? []).find((r) => sameLogin(r.login, me))
  if (review) out.push(stillAsked(review, row) ? 'reviewer-asked' : 'reviewer-done')
  if (sameLogin(row.authorLogin, me)) out.push('author')
  if ((row.assigneeLogins ?? []).some((login) => sameLogin(login, me))) out.push('assignee')
  return out
}

/**
 * The row with `myRoles` set for `me` (`[]` when they have none), and its last
 * activity said to be theirs or not (protocol 2.8.0 `lastActivity.mine`).
 */
export function withRoles(row: TrackerRow, me: string): TrackerRow {
  const lastActivity = row.lastActivity ? { ...row.lastActivity, mine: sameLogin(row.lastActivity.login, me) } : undefined
  return { ...row, myRoles: rolesFor(row, me), ...(lastActivity ? { lastActivity } : {}) }
}
