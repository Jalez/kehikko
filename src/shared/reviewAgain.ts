import type { InboxEvent, MyRole, PipelineState, TrackerReviewer, TrackerRow } from 'kehikot-module-protocol'

/**
 * Why a review the person gave is asked of them again (Jalez/kehikko#1173): the change was pushed to after it
 * (`stillAsked` in `server/trackers/roles.ts`). Which commit they reviewed, where the head is now, the way to what
 * changed between the two, and CI beside it as a fact of its own. Pure, from what a reading already holds; the Inbox's
 * tracker notice and `read_tracker` both say it from here. What the reading did not say is said to be unknown.
 */

/** The declared event of such a notice: what the Inbox calls it where another item "needs you". */
export const REVIEW_AGAIN: InboxEvent = { id: 'review-again', says: 'Needs your review again', state: 'attention' }

/**
 * A reviewer with the commit their latest review was given on, where the tracker says (GitHub), and `intact` when that
 * commit is known to be on the change still: no force push after it. Only `intact` is host-local.
 */
export type ReviewerAt = TrackerReviewer & { intact?: true }

/** The person's latest review of a change, kept between readings. */
export interface Reviewed {
  /** Absent when they were asked again before a reading saw what they said. */
  verdict?: Exclude<TrackerReviewer['state'], 'requested'>
  at: string
  /** The commit it was given on. Absent: not known. */
  sha?: string
  /** `ReviewerAt.intact`, of the last reading. */
  intact?: true
}

/** What of a row's kept facts this reads (`Facts` in `trackerNotices.ts`). */
export interface ReviewFacts {
  state: TrackerRow['state']
  roles?: MyRole[]
  pushAt?: string
  head?: string
  /** The current head's pipeline, as the reading said it. */
  pipeline?: PipelineState
  reviewed?: Reviewed
}

const later = (a: string | undefined, b: string | undefined): boolean => Date.parse(a ?? '') > Date.parse(b ?? '')

/** GitLab gives push times but no review commit. Never infer one from GitHub commit dates. */
export function observedHead(row: TrackerRow, at: string) {
  return row.tracker === 'gitlab' && row.lastPushAt && Date.parse(row.lastPushAt) <= Date.parse(at) ? row.headSha : undefined
}

/**
 * The person's latest review, from the row just read and what was kept of it. The commit is the tracker's own word
 * where it gives one; else GitLab's head as read after the review with no push since, whose push times are its own
 * notes (`lastPushOf`). GitHub's are commit dates, which say nothing of when a commit was pushed: never worked out there.
 */
export function reviewedBy(row: TrackerRow, me: string | null, was?: Reviewed): Reviewed | undefined {
  if (row.kind !== 'change' || me === null || !row.reviewers) return was
  const mine: ReviewerAt | undefined = row.reviewers.find((one) => one.login.toLowerCase() === me.toLowerCase())
  if (!mine) return undefined
  const at = mine.reviewedAt
  if (!at) return was
  const kept = was?.at === at ? was : undefined
  const verdict = mine.state === 'requested' ? kept?.verdict : mine.state
  const sha = mine.reviewedSha ?? kept?.sha ?? observedHead(row, at)
  return { at, ...(verdict ? { verdict } : {}), ...(sha ? { sha } : {}), ...(mine.intact ? { intact: true } : {}) }
}

/** The review to give again because of a push after it, or null. */
export function reviewedBefore(facts: ReviewFacts): Reviewed | null {
  const { reviewed } = facts
  if (!reviewed || facts.state !== 'open' || !facts.roles?.includes('reviewer-asked')) return null
  return later(facts.pushAt, reviewed.at) && (!reviewed.sha || reviewed.sha !== facts.head) ? reviewed : null
}

/** "new commits since you approved". */
export const againSaid = ({ verdict }: Reviewed): string =>
  `new commits since ${verdict === 'approved' ? 'you approved' : verdict === 'changes' ? 'you asked for changes' : 'your review'}`

const CI_SAID: Record<PipelineState, string> = {
  success: 'passed',
  failed: 'failed',
  canceled: 'canceled',
  skipped: 'skipped',
  manual: 'waits at a manual job',
  running: 'running',
  pending: 'pending',
}

/** "Reviewed 1a2b3c4d5e, head now 5e4d3c2b1a · CI canceled": two facts, neither the reason for the other. */
export function againFacts(reviewed: Reviewed, facts: ReviewFacts, digits = 10): string {
  const commit = (sha: string | undefined) => sha?.slice(0, digits) ?? 'an unknown commit'
  return `Reviewed ${commit(reviewed.sha)}, head now ${commit(facts.head)} · CI ${facts.pipeline ? CI_SAID[facts.pipeline] : 'unknown'}`
}

/**
 * The page of what changed since the review; all the change changes when the reviewed commit is not known. GitLab
 * compares any two versions it has. GitHub's own page has no range from a commit a force push took off the change (a
 * 404), so unless none did, it is the repository's comparison of the two.
 */
export function againUrl(tracker: TrackerRow['tracker'], url: string, reviewed: Reviewed, head: string | undefined): string {
  if (tracker === 'gitlab') {
    if (!/\/-\/merge_requests\/\d+$/.test(url)) return url
    return `${url}/diffs${reviewed.sha ? `?start_sha=${reviewed.sha}` : ''}`
  }
  if (!/\/pull\/\d+$/.test(url)) return url
  if (!reviewed.sha || !head) return `${url}/files`
  return `${reviewed.intact ? `${url}/files` : url.replace(/\/pull\/\d+$/, '/compare')}/${reviewed.sha}..${head}`
}
