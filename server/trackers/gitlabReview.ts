import type { TrackerReviewer } from 'kehikot-module-protocol'

import { instant, nodes, obj, str } from './common.ts'

/**
 * When a GitLab merge request was last pushed to, and whether a reviewer's review is handled (Jalez/kehikko#785).
 *
 * #745 made a reviewer's verdict hold at the head it was given on: a push after it asks the reviewer again
 * (`stillAsked` in roles.ts). On GitLab that push time was the later of the newest commit's date and the head
 * pipeline's CREATION — and a pipeline is made by much more than a push: a retry, a schedule, a merged-results or
 * merge-train run, a run after an approval. So an approval or changes requested at the current head looked older
 * than "the last push" the moment any pipeline started, and the review was "requested from you" again, with "new
 * commits", for merge requests nobody had pushed to.
 *
 * The push is what GitLab says it is: its system note "added N commits" (the newest among the notes read), else the
 * newest commit's date. Never a pipeline.
 *
 * And a reviewer GitLab still calls unreviewed after a re-request (`reviewState` back to UNREVIEWED) whose own latest
 * note — a comment, a thread reply, an approval or changes requested — is newer than both the request ("requested
 * review from @them") and the last push has answered it: their review is handled (`commented`).
 */

/** "added 3 commits", "added 1 commit", as GitLab's system note says it. */
const PUSH_NOTE = /^added \d+ (new )?commits?\b/i
/** "requested review from @alice", "requested review from @alice and @bob", "requested review from @a, @b and @c". */
const REQUEST_NOTE = /^requested review from (.+)$/i

/** The last push: the newest "added N commits" note among `notes`, else the newest commit's date; never a pipeline. */
export function lastPushOf(commits: unknown, notes?: unknown): string | undefined {
  let pushed: string | undefined
  for (const note of nodes(notes).map(obj)) {
    if (note.system !== true || !PUSH_NOTE.test(str(note.body).trim())) continue
    const at = instant(note.createdAt)
    if (at && (!pushed || at > pushed)) pushed = at
  }
  return pushed ?? instant(obj(nodes(commits)[0]).committedDate) ?? undefined
}

/** When each login was last asked to review, by lower-cased login, from the "requested review from" notes read. */
export function requestedAt(notes: unknown): Map<string, string> {
  const out = new Map<string, string>()
  for (const note of nodes(notes).map(obj)) {
    if (note.system !== true) continue
    const asked = REQUEST_NOTE.exec(str(note.body).trim())
    const at = instant(note.createdAt)
    if (!asked || !at) continue
    for (const named of asked[1]!.matchAll(/@([A-Za-z0-9_.-]+)/g)) {
      const key = named[1]!.toLowerCase()
      if (!out.has(key) || out.get(key)! < at) out.set(key, at)
    }
  }
  return out
}

/**
 * The reviewers with a review answered by the reviewer's own note made `commented`: GitLab says `requested`, but their
 * latest note (`activeAt`, or `reviewedAt`) is newer than their latest request and than the last push. A reviewer
 * never asked in the notes read keeps GitLab's word: when they were asked cannot be told.
 */
export function answeredReviews(reviewers: TrackerReviewer[], notes: unknown, lastPush: string | undefined): TrackerReviewer[] {
  const asked = requestedAt(notes)
  return reviewers.map((one) => {
    if (one.state !== 'requested') return one
    const at = asked.get(one.login.toLowerCase())
    const own = [one.activeAt, one.reviewedAt].filter((t): t is string => Boolean(t)).sort().at(-1)
    if (!at || !own || own <= at || (lastPush && own <= lastPush)) return one
    return { ...one, state: 'commented' }
  })
}
