import { expect } from 'bun:test'
import type { TrackerRow } from 'kehikot-module-protocol'
import { activityOf, pullRow, refsQuery, reviewersOf } from '../../server/trackers/github.ts'
import { gitlabAdapter, mergeRow, refsQuery as gitlabQuery } from '../../server/trackers/gitlab.ts'
import { mergeRows } from '../../server/trackers/merge.ts'
import { rowIdentity } from '../../server/trackers/identity.ts'

const gh = { tracker: 'github', host: 'github.com', repo: 'org/app', listed: true, default: true } as const
const gl = { ...gh, tracker: 'gitlab', host: 'gitlab.com' } as const
const now = '2026-01-03T00:00:00Z'
const earlier = '2026-01-02T00:00:00Z'
const source = 'a'.repeat(40)
const base = 'b'.repeat(40)
const moved = 'c'.repeat(40)
const person = { login: 'sam', name: 'Sam Smith', username: 'sam' }
const other = { login: 'other', username: 'other' }
const page = (nodes: unknown[], hasNextPage = false) => ({ nodes, pageInfo: { hasNextPage } })
const interaction = { approved: false, reviewState: 'UNREVIEWED' }
const raw = {
  title: 'Review', state: 'opened', iid: '1', webUrl: 'https://gitlab.com/org/app/-/merge_requests/1',
  diffHeadSha: source, targetBranch: 'main', detailedMergeStatus: 'MERGEABLE',
  headPipeline: { sha: source, status: 'SUCCESS', id: 'run1' },
  resolvableDiscussionsCount: 3, resolvedDiscussionsCount: 2,
  reviewers: page([{ ...person, mergeRequestInteraction: interaction }]), approvedBy: page([]),
  notes: { pageInfo: { hasPreviousPage: false }, nodes: [
    { system: false, createdAt: earlier, author: person }, { system: false, createdAt: now, author: other },
  ] },
}

function pull(conclusion = 'SUCCESS', totalCount = 1, oid = source,
  checks: unknown[] = [{ id: 'check1', status: 'COMPLETED', conclusion }], state: string | null = 'SUCCESS', fields: object = {}) {
  const contexts = { totalCount, nodes: checks }
  return pullRow(gh, {
    title: 'Review', state: 'OPEN', number: 1, url: 'https://github.com/org/app/pull/1',
    headRefOid: source, baseRefOid: base, mergeStateStatus: 'CLEAN', mergeable: 'MERGEABLE',
    commits: { nodes: [{ commit: { oid, committedDate: now, statusCheckRollup: { state, contexts } } }] },
    reviewRequests: page([{ requestedReviewer: person }]), latestReviews: page([]),
    timelineItems: { totalCount: 1, nodes: [{ __typename: 'IssueComment', createdAt: earlier, author: person }] },
    reviewThreads: { totalCount: 1, nodes: [{ isResolved: false, comments: { totalCount: 1, nodes: [{ createdAt: now, author: other }] } }] },
    ...fields,
  }, now)!
}

export class Evidence {
  before = mergeRow(gl, raw, now, base)!
  after?: TrackerRow

  passing() {
    expect(this.before).toMatchObject({ headSha: source, baseSha: base, pipelineSha: source, pipeline: 'success', conflicts: false, needsRebase: false })
    expect(pull()).toMatchObject({ headSha: source, baseSha: base, pipelineSha: source, pipeline: 'success', conflicts: false, needsRebase: false })
    expect(refsQuery(gh, [1])).toContain('contexts(first: 100)')
  }

  async move() {
    const adapter = gitlabAdapter(async (args) => {
      expect(args.join(' ')).toContain('base1: commit(ref: "refs/heads/main")')
      const project = { repository: { base1: { sha: moved } }, mergeRequests: { nodes: [{ ...raw, detailedMergeStatus: 'CONFLICT' }] } }
      return { code: 0, out: JSON.stringify({ data: { project } }), err: '' }
    })
    const got = await adapter.refs(gl, [{ kind: 'change', number: 1, baseBranch: 'main' }], now)
    if (!got.ok) throw new Error(got.why)
    this.after = got.rows[0]
  }

  conflict() {
    expect(this.after).toMatchObject({ headSha: source, baseSha: moved, conflicts: true, pipelineId: 'run1', discussions: { unresolved: 1 } })
    expect(mergeRow(gl, { ...raw, detailedMergeStatus: 'NEED_REBASE' }, now)?.needsRebase).toBe(true)
  }

  partial() {
    const id = rowIdentity(this.before)
    const thin = mergeRow(gl, { iid: 1, state: 'opened', title: 'Review', webUrl: raw.webUrl }, now)!
    const row = mergeRows([this.before], [thin], { sources: [gl], wanted: new Set(), thin: new Set([id]), listedNow: new Set() }).get(id)!
    for (const key of ['headSha', 'baseSha', 'conflicts', 'needsRebase', 'pipeline', 'pipelineSha', 'reviewers', 'discussions'] as const) {
      expect(row[key]).toBeUndefined()
    }
  }
}

export function runs() {
  expect(pull('CANCELLED').pipeline).toBe('canceled')
  expect(pull('SUCCESS', 2).pipeline).toBeUndefined()
  expect(pull('SUCCESS', 2).pipelineSha).toBeUndefined()
  expect(pull('SUCCESS', 1, moved).pipeline).toBeUndefined()
  expect(mergeRow(gl, { ...raw, headPipeline: { status: 'SUCCESS', sha: moved } }, now)?.pipeline).toBeUndefined()
  expect(mergeRow(gl, { ...raw, headPipeline: { status: 'CANCELED', sha: source } }, now)?.pipeline).toBe('canceled')
  const absent = mergeRow(gl, { ...raw, diffHeadSha: null, headPipeline: { status: 'SUCCESS' }, detailedMergeStatus: 'CHECKING' }, now)!
  expect(absent.pipeline).toBeUndefined()
  expect(absent.pipelineSha).toBeUndefined()
  expect(absent.headSha).toBeUndefined()
  expect(absent.conflicts).toBeUndefined()
}

export const replies = () => [mergeRow(gl, raw, now)!, pull()]
export function activity(rows: TrackerRow[]) {
  for (const row of rows) {
    const reviewer = row.reviewers![0]!
    expect(reviewer).toMatchObject({ login: 'sam', name: 'Sam Smith', historyComplete: true })
    expect(Date.parse(reviewer.activeAt!)).toBe(Date.parse(earlier))
    expect(Date.parse(reviewer.lastReplyAt!)).toBe(Date.parse(now))
  }
}

export function incomplete() {
  const short = mergeRow(gl, { ...raw, notes: { nodes: [], pageInfo: { hasPreviousPage: true } } }, now)!
  const partial = mergeRow(gl, { ...raw, notes: { ...raw.notes, pageInfo: { hasPreviousPage: true } } }, now)!
  const reviewer = partial.reviewers![0]!
  expect(reviewer.historyComplete).toBe(false)
  expect(Date.parse(reviewer.activeAt!)).toBe(Date.parse(earlier))
  expect(Date.parse(reviewer.lastReplyAt!)).toBe(Date.parse(now))
  const pending = { __typename: 'PullRequestReview', state: 'PENDING', createdAt: now, author: person }
  const [asked] = reviewersOf([{ requestedReviewer: person }], [pending], [pending])
  expect(activityOf([pending], undefined, undefined)).toBeUndefined()
  expect(asked!.activeAt).toBeUndefined()
  expect(short.reviewers![0]!.historyComplete).toBe(false)
}

export function rollup() {
  // #1157 had 31 passing jobs, one successful status and three informational jobs.
  const job = (id: string, conclusion: string) => ({ id, status: 'COMPLETED', conclusion })
  const info = [job('a', 'SKIPPED'), job('b', 'SKIPPED'), job('c', 'NEUTRAL')]
  const jobs = Array.from({ length: 31 }, (_, i) => job(String(i), 'SUCCESS'))
  const checks = [...jobs, { id: 'status', state: 'SUCCESS' }, ...info]
  const read = (items: unknown[], state: string | null = 'SUCCESS') => pull('', items.length, source, items, state)
  const green = read(checks)
  expect(green.pipeline).toBe('success')
  expect(green.pipelineId).toBeTruthy()
  expect(read([...checks].reverse()).pipelineId).toBe(green.pipelineId)
  expect(read([...checks.slice(1), job('retry', 'SUCCESS')]).pipelineId).not.toBe(green.pipelineId)
  expect(read(info).pipeline).toBeUndefined()
  expect(read(checks, null).pipeline).toBeUndefined()
  expect(read(checks, 'FAILURE').pipeline).toBe('failed')
  expect(read(checks, 'PENDING').pipeline).toBe('running')
  expect(pull('', 35, source, checks.slice(0, 32)).pipeline).toBeUndefined()
  for (const extra of [job('x', 'CANCELLED'), job('x', 'FAILURE'), job('x', 'STALE'), null,
    job('', 'SUCCESS'), job('a', 'SUCCESS'), { ...job('x', 'SUCCESS'), status: 'IN_PROGRESS' }]) {
    expect(read([...checks, extra]).pipeline).not.toBe('success')
  }
}

export function awaiting() {
  expect(gitlabQuery(gl, [], [1])).toContain('mergeStatusEnum')
  const waiting = { ...raw, detailedMergeStatus: 'NOT_APPROVED', shouldBeRebased: false }
  const read = (mergeStatusEnum?: string) => mergeRow(gl, { ...waiting, mergeStatusEnum }, now)!
  expect(read('CAN_BE_MERGED')).toMatchObject({ conflicts: false, needsRebase: false })
  expect(read('CANNOT_BE_MERGED').conflicts).toBe(true)
  expect(read('UNCHECKED').conflicts).toBeUndefined()
  expect(read().conflicts).toBeUndefined()
  expect(mergeRow(gl, { ...waiting, mergeStatusEnum: 'CAN_BE_MERGED', shouldBeRebased: true }, now)?.needsRebase).toBe(true)
}

export function rosters() {
  const lab = (fields: object) => mergeRow(gl, { ...raw, approved: false, draft: false,
    commits: { nodes: [{ committedDate: now }] }, resolvedDiscussionsCount: 3, notes: { nodes: [], pageInfo: { hasPreviousPage: false } }, ...fields }, now, base)!
  const hub = (fields: object) => pull('SUCCESS', 1, source, undefined, 'SUCCESS', {
    isDraft: false, reviewThreads: { totalCount: 0, nodes: [] }, timelineItems: { totalCount: 0, nodes: [] }, ...fields,
  })
  for (const row of [lab({}), hub({})]) {
    expect(row).toMatchObject({ pipeline: 'success', conflicts: false, needsRebase: false, discussions: { unresolved: 0 } })
    expect(row.reviewers).toMatchObject([{ login: 'sam', state: 'requested', historyComplete: true }])
  }
  // The same person can review again without GitHub naming the new review's commit.
  const approved = { author: person, state: 'APPROVED', submittedAt: earlier, commit: { oid: base } }
  const old = hub({ reviewRequests: page([]), latestReviews: page([approved]) })
  expect(old.reviewers![0]!.reviewedSha).toBe(base)
  const newer = hub({ reviewRequests: page([]), latestReviews: page([{ ...approved, submittedAt: now, commit: null }]) })
  const merged = mergeRows([old], [newer], { sources: [gh], wanted: new Set(), thin: new Set(), listedNow: new Set() })
  expect(merged.get(rowIdentity(old))!.reviewers![0]!).not.toHaveProperty('reviewedSha')
  expect(lab({ reviewers: page([]) }).reviewers).toEqual([])
  expect(hub({ reviewRequests: page([]) }).reviewers).toEqual([])
  const users = Array.from({ length: 32 }, (_, i) => ({ username: 'user' + i, mergeRequestInteraction: interaction }))
  const requests = users.map(user => ({ requestedReviewer: { login: user.username } }))
  const veto = { state: 'CHANGES_REQUESTED', author: { login: 'last' }, submittedAt: earlier }
  const last = { username: 'last', mergeRequestInteraction: { approved: false, reviewState: 'REQUESTED_CHANGES' } }
  for (const bad of [null, { nodes: [] }, page([null]), page([], true)]) {
    expect(lab({ reviewers: bad }).reviewers).toBeUndefined()
    expect(lab({ approvedBy: bad }).reviewers).toBeUndefined()
    expect(hub({ reviewRequests: bad }).reviewers).toBeUndefined()
    expect(hub({ latestReviews: bad }).reviewers).toBeUndefined()
  }
  for (const row of [
    lab({ reviewers: page(users, true) }), hub({ reviewRequests: page(requests, true) }),
    lab({ reviewers: page(users), approvedBy: page([{ username: 'extra' }]) }),
    lab({ reviewers: page([person]) }), lab({ reviewers: page([{ ...person, mergeRequestInteraction: { approved: false } }]) }),
    hub({ latestReviews: page([{ ...veto, state: null }]) }), hub({ reviewRequests: page([{ requestedReviewer: {} }]) }),
  ]) expect(row.reviewers).toBeUndefined()
  for (const row of [
    lab({ reviewers: page([...users, last]) }), lab({ reviewers: page([last]), approvedBy: null }),
    hub({ reviewRequests: page(requests), latestReviews: page([veto]) }),
  ]) {
    expect(row.reviewers).toBeUndefined()
    expect(row.review).toBe('changes-requested')
  }
  expect(lab({ reviewers: page(users), approvedBy: page([{ username: 'user0' }]) }).reviewers).toHaveLength(32)
  for (const query of [refsQuery(gh, [1]), gitlabQuery(gl, [], [1])]) {
    expect(query.match(/first: 32\) \{ pageInfo \{ hasNextPage \}/g)).toHaveLength(2)
  }
}
