import { createHash } from 'node:crypto'
import type { TrackerReviewer } from 'kehikot-module-protocol'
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

/** Only branch names known before the query can be resolved in the same round trip. */
export type Targets = ReadonlyMap<number, string | undefined>
export function targetQuery(merges: readonly number[], targets: Targets) {
  const fields = merges.flatMap((n) => {
    const name = targets.get(n)
    return name ? ['base' + n + ': commit(ref: ' + JSON.stringify('refs/heads/' + name) + ') { sha }'] : []
  })
  return fields.length ? 'repository { ' + fields.join(' ') + ' }' : ''
}
