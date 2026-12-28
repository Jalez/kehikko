import { createHash } from 'node:crypto'
import { LIMITS, type TrackerReviewer, type TrackerRow } from 'kehikot-module-protocol'

import { observedHead, type ReviewerAt } from '../../src/shared/reviewAgain.ts'
import { instant, login, nodes, obj, str } from './common.ts'

type Raw = Record<string, unknown>
const sha = (v: unknown) => typeof v === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(v) ? v.toLowerCase() : undefined

/** Never use a diff's merge base as the tip of the target branch. */
export function gitlabEvidence(r: Raw, pipeline: Raw, target?: unknown) {
  const status = str(r.detailedMergeStatus ?? r.detailed_merge_status).toUpperCase()
  // Approval can mask conflict information in detailedMergeStatus.
  const merge = str(r.mergeStatusEnum ?? r.merge_status).toUpperCase()
  const conflict = status === 'CONFLICT' || r.has_conflicts === true || merge === 'CANNOT_BE_MERGED'
  const clear = status === 'MERGEABLE'
  const id = String(pipeline.id ?? '')
  return {
    headSha: sha(r.diffHeadSha ?? r.sha),
    baseSha: sha(target),
    pipelineSha: sha(pipeline.sha),
    pipelineId: id && id.length <= 64 ? id : undefined,
    conflicts: conflict ? true : clear || merge === 'CAN_BE_MERGED' ? false : undefined,
    needsRebase: status === 'NEED_REBASE' || r.shouldBeRebased === true ? true :
      clear || r.shouldBeRebased === false ? false : undefined,
  }
}

/** A rollup belongs to a commit. Its id alone does not distinguish reruns. */
export function githubEvidence(r: Raw, head: Raw) {
  const contexts = obj(obj(head.statusCheckRollup).contexts)
  const ids = nodes(contexts).map((one) => str(obj(one).id))
  const complete = ids.length > 0 && ids.length === contexts.totalCount && ids.every((id) => id.trim()) && new Set(ids).size === ids.length
  const state = r.mergeStateStatus
  return {
    headSha: sha(r.headRefOid),
    baseSha: sha(r.baseRefOid),
    pipelineSha: complete ? sha(head.oid) : undefined,
    pipelineId: complete ? createHash('sha256').update(JSON.stringify(ids.sort())).digest('hex') : undefined,
    conflicts: r.mergeable === 'CONFLICTING' || state === 'DIRTY' ? true : r.mergeable === 'MERGEABLE' ? false : undefined,
    needsRebase: state === 'BEHIND' ? true : ['CLEAN', 'UNSTABLE', 'HAS_HOOKS'].includes(str(state)) ? false : undefined,
  }
}

function complete(connection: unknown) {
  const c = obj(connection)
  return Array.isArray(c.nodes) && c.nodes.length === c.totalCount && c.nodes.every(Boolean)
}

/** Preserve positive activity even when the bounded reading cannot prove absence. */
export function reviewHistory(reviewers: TrackerReviewer[], feed: unknown, threads?: unknown) {
  const events = nodes(feed).map(obj)
  let full = complete(feed)
  if (threads !== undefined) {
    full &&= complete(threads)
    for (const thread of nodes(threads).map(obj)) {
      full &&= complete(thread.comments)
      events.push(...nodes(thread.comments).map(obj))
    }
  } else {
    full = Array.isArray(obj(feed).nodes) && obj(obj(feed).pageInfo).hasPreviousPage === false
  }
  const last = new Map<string, string>()
  for (const event of events) {
    if (event.system === true || (event.__typename && !['IssueComment', 'PullRequestReview'].includes(str(event.__typename)))) continue
    if (event.state === 'PENDING') continue
    const key = login(event.author).toLowerCase()
    const at = instant(event.submittedAt ?? event.createdAt)
    if (!key || !at) { full = false; continue }
    if ((last.get(key) ?? '') < at) last.set(key, at)
  }
  const newest = [...last].sort((a, b) => b[1].localeCompare(a[1]))
  return reviewers.map((one) => {
    const key = one.login.toLowerCase()
    const activeAt = [one.activeAt, last.get(key)].sort().filter(Boolean).at(-1)
    const lastReplyAt = newest.find(([who]) => who !== key)?.[1]
    return { ...one, activeAt, lastReplyAt, historyComplete: full }
  })
}

/** Carry only the commit of the same review, even when a full listing replaces the old row. */
export function reviewCommits(row: TrackerRow, previous?: TrackerRow): TrackerRow {
  if (row.kind !== 'change' || !row.reviewers?.length) return row
  const known = new Map(previous?.reviewers?.map(one => [one.login.toLowerCase(), one]))
  const reviewers = row.reviewers.map(one => {
    if (!one.reviewedAt || one.reviewedSha) return one
    const prior = known.get(one.login.toLowerCase())
    const kept = prior?.reviewedAt === one.reviewedAt ? prior.reviewedSha : undefined
    const reviewedSha = kept ?? observedHead(row, one.reviewedAt)
    return reviewedSha ? { ...one, reviewedSha } : one
  })
  return { ...row, reviewers }
}

/**
 * GitHub supplies the reviewed commit directly.
 * `intact` only when the timeline read holds the review and no force push after it.
 */
export function reviewedHeads(row: TrackerRow | null, reviews: unknown, timeline: unknown): TrackerRow | null {
  if (!row?.reviewers) return row
  const given = new Map(nodes(reviews).map(obj).map((one) => [login(one.author).toLowerCase(), one]))
  const events = nodes(timeline).map(obj)
  const reviewers = row.reviewers.map((one): ReviewerAt => {
    const review = given.get(one.login.toLowerCase())
    const at = instant(review?.submittedAt)
    const reviewedSha = sha(obj(review?.commit).oid)
    if (!reviewedSha || !at || at !== one.reviewedAt) return one
    const from = events.findIndex((event) => event.__typename === 'PullRequestReview' && instant(event.submittedAt) === at)
    const intact = from >= 0 && !events.slice(from).some((event) => event.__typename === 'HeadRefForcePushedEvent')
    return { ...one, reviewedSha, ...(intact ? { intact: true as const } : {}) }
  })
  return { ...row, reviewers }
}

/** Only branch names known before the query can be resolved in the same round trip. */
export type Targets = ReadonlyMap<number, string | undefined>
export function targetQuery(merges: readonly number[], targets: Targets) {
  const fields = merges.flatMap((n) => {
    const name = targets.get(n)
    return name ? ['base' + n + ': commit(ref: ' + JSON.stringify('refs/heads/' + name) + ') { sha }'] : []
  })
  return fields.length ? 'repository { ' + fields.join(' ') + ' }' : ''
}

/** These are forward-only first pages. A short page alone does not prove it was the last. */
function roster(value: unknown, valid: (node: Raw) => boolean) {
  const { nodes, pageInfo, totalCount } = obj(value)
  return Array.isArray(nodes) && obj(pageInfo).hasNextPage === false &&
    (totalCount === undefined || totalCount === nodes.length) && nodes.every(one => valid(obj(one)))
}

function identified(person: unknown, field: 'login' | 'username') {
  const name = str(obj(person)[field])
  return !!name && !/\s/.test(name) && login(person) === name
}

/** Only a complete union can stand for everyone. Keep a known veto even without a usable list. */
export function reviewRoster(r: Raw, people: TrackerReviewer[], provider: 'github' | 'gitlab') {
  const github = provider === 'github'
  const full = github
    ? roster(r.reviewRequests, one => identified(one.requestedReviewer, 'login')) &&
      roster(r.latestReviews, one => identified(one.author, 'login') && (one.state === 'PENDING' ||
        (['APPROVED', 'CHANGES_REQUESTED', 'COMMENTED', 'DISMISSED'].includes(str(one.state)) && !!instant(one.submittedAt))))
    : roster(r.reviewers, one => {
        const interaction = obj(one.mergeRequestInteraction)
        return identified(one, 'username') && typeof interaction.approved === 'boolean' &&
          ['UNREVIEWED', 'APPROVED', 'REQUESTED_CHANGES', 'REVIEWED'].includes(str(interaction.reviewState))
      }) && roster(r.approvedBy, one => identified(one, 'username'))
  if (full && people.length <= LIMITS.REVIEWERS) return { reviewers: people }
  const changes = github
    ? nodes(r.latestReviews).some(one => obj(one).state === 'CHANGES_REQUESTED')
    : nodes(r.reviewers).some(one => obj(obj(one).mergeRequestInteraction).reviewState === 'REQUESTED_CHANGES')
  return changes ? { review: 'changes-requested' as const } : {}
}
