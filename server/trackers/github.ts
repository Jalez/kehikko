import {
  LIMITS,
  type LastActivityKind,
  type PipelineState,
  type ReviewState,
  type TrackerBoard,
  type TrackerActivity,
  type TrackerColumn,
  type TrackerDetailFacts,
  type TrackerDiscussions,
  type TrackerReviewer,
  type TrackerRow,
} from 'kehikot-module-protocol'

import type { Ran, Runner } from '../git/feedback.ts'
import {
  chunks,
  clip,
  contributedIssues,
  contributesOf,
  instant,
  labelsOf,
  list,
  login,
  logins,
  nodes,
  obj,
  parsed,
  people,
  row,
  closerLink,
  spell,
  str,
  trouble,
  who,
  withContributors,
  withPeople,
  type Adapter,
  type BoardsRead,
  etags, type HttpGet,
  type ListHow,
  type Me,
  type Probe,
  type Read,
  type Wanted,
  UNKNOWN,
} from './common.ts'
import { closedSince } from '../../src/shared/trackerReads.ts'
import { Pace } from './pace.ts'
import { changedWide, listWide, refsWide, SEARCH_MOST, type WideTools } from './githubWide.ts'
import { isOwnerWide } from '../../src/shared/trackerSources.ts'
import { movedOf, ReadItems, sincePath, type Moved } from './githubSince.ts'
import type { ProbeStore } from './keptProbes.ts'
import { githubBot, githubItemFacts, githubItemQuery } from './itemDetail.ts'
import type { Source } from './sources.ts'

/**
 * GitHub, through `gh api graphql`.
 *
 * A listing is one GraphQL query per page of `PAGE` issues AND `PAGE`
 * pull requests, newest created first (the order `gh issue list` uses); named
 * refs are one query per fifty, by `issueOrPullRequest`, because GitHub numbers
 * issues and pull requests from one sequence and `gh#41` cannot say which it
 * is. Detail is a `gh … view` per ref, asked for a few at a time.
 *
 * ## Board columns
 *
 * Both queries carry each item's `projectItems`: the GitHub Projects (v2) it is
 * on, and where it stands on each. The column is the item's value of the
 * project's single-select field named "Status" — the field a new project's
 * board groups by. A project with no such field falls back to the first
 * single-select field the item has a value for, which is what a board made
 * from a custom field groups by in practice. An item on a project with a Status
 * field and no value for it ("No Status") has no column on that board. Archived
 * items and closed projects are left out.
 *
 * Projects need the `read:project` scope, which `gh auth login` does not ask
 * for. Without it GitHub refuses the whole query (`INSUFFICIENT_SCOPES`, no
 * data), so the query is asked again without `projectItems`, the rows come
 * back with no `column`, and the read says boards were unreadable — once, as
 * `NEEDS_PROJECT_SCOPE`. The refusal is remembered per host for
 * `SCOPE_RECHECK_MS`, so a reading does not pay a refused query every time,
 * and a `gh auth refresh -s read:project` is noticed within that.
 */

/** `--repo` for a source: `owner/repo`, or `host/owner/repo` off github.com. */
const repoArg = (s: Source) => (s.host === 'github.com' ? s.repo : `${s.host}/${s.repo}`)

/** GitHub's check rollup as one pipeline word, or nothing when no check ran. */
export function pipelineOf(checks: unknown): PipelineState | undefined {
  const all = nodes(checks).map(obj)
  if (!all.length) {
    /* GraphQL's rollup is one object with a `state`. */
    const state = str(obj(checks).state).toUpperCase()
    if (state === 'SUCCESS') return 'success'
    if (state === 'FAILURE' || state === 'ERROR') return 'failed'
    if (state === 'PENDING' || state === 'EXPECTED') return 'running'
    return undefined
  }
  const words = all.map((c) => (str(c.conclusion) || str(c.state) || str(c.status)).toUpperCase())
  if (words.some((w) => ['FAILURE', 'ERROR', 'TIMED_OUT', 'STARTUP_FAILURE', 'ACTION_REQUIRED'].includes(w))) return 'failed'
  if (words.some((w) => ['CANCELLED'].includes(w))) return 'canceled'
  if (words.some((w) => ['PENDING', 'QUEUED', 'IN_PROGRESS', 'EXPECTED', 'WAITING', 'REQUESTED', ''].includes(w))) {
    return 'running'
  }
  return 'success'
}

/**
 * Where a person sees a pull request's checks (protocol 2.34.0 `pipelineUrl`): its own `/checks`
 * page, spelled from the pull request's URL, since GitHub has no one page for a rollup. Only an
 * `https:` URL, and only when there is a pipeline to see. No time: the rollup carries none, and
 * reading each check's for it would cost a connection per pull request in GitHub's points.
 */
export function checksUrl(url: string, pipeline: PipelineState | undefined): string | undefined {
  if (!pipeline || !/^https:\/\/[^/]+\/.+\/pull\/\d+$/.test(url)) return undefined
  const checks = `${url}/checks`
  return checks.length <= LIMITS.URL ? checks : undefined
}

export function reviewOf(decision: unknown): ReviewState | undefined {
  switch (str(decision).toUpperCase()) {
    case 'APPROVED':
      return 'approved'
    case 'CHANGES_REQUESTED':
      return 'changes-requested'
    case 'REVIEW_REQUIRED':
      return 'required'
  }
  return undefined
}

/*
 * People (protocol 2.7.0).
 *
 * A pull request's reviewers are its review requests and its latest review by
 * each person, by login. A login both asked and reviewed has been asked again,
 * so it is `requested`. Only users, bots and mannequins are asked for: a team
 * reviewer needs `read:org`, which a token may not have, and a team is nobody's
 * own role. A pending review is the reviewer's unsent draft and is left out.
 *
 * The review threads are counted only when every one was read (`totalCount`
 * equals what came back): a count of the first hundred would be wrong.
 *
 * The last push is the head commit's `committedDate`; GitHub's `pushedDate` is
 * always null now. A rebase or an amend moves it, which is the push that
 * matters for "ready for another look".
 */

const REVIEW_STATE: Record<string, TrackerReviewer['state']> = {
  APPROVED: 'approved',
  CHANGES_REQUESTED: 'changes',
  COMMENTED: 'commented',
  DISMISSED: 'commented',
}

/**
 * The reviewers of a pull request: its latest reviews, then its open requests, which win.
 *
 * Each says what else the reading holds of them (protocol 2.66.0): `reviewedAt`, their latest
 * review's `submittedAt`; `activeAt`, the newest of that and their items among the newest
 * timeline items (a comment on the conversation counts: a reviewer still asked who commented has
 * started); `openThreads`, the unresolved threads whose first comment is theirs, only when every
 * thread was read.
 */
export function reviewersOf(requests: unknown, reviews: unknown, timeline?: unknown, threads?: unknown): TrackerReviewer[] {
  const out = new Map<string, TrackerReviewer>()
  const put = (person: Record<string, unknown>, state: TrackerReviewer['state'], reviewedAt?: string) => {
    const who = login(person)
    if (!who) return
    const name = clip(str(person.name).trim(), LIMITS.TRACKER_PERSON)
    out.set(who.toLowerCase(), { login: who, ...(name ? { name } : {}), state, ...(reviewedAt ? { reviewedAt } : {}) })
  }
  const reviewedAt = new Map<string, string>()
  for (const review of nodes(reviews).map(obj)) {
    const state = REVIEW_STATE[str(review.state).toUpperCase()]
    const at = instant(review.submittedAt) ?? undefined
    const key = login(obj(review.author)).toLowerCase()
    if (at && key) reviewedAt.set(key, at)
    if (state) put(obj(review.author), state, at)
  }
  const asked = nodes(requests).map((one) => obj(obj(one).requestedReviewer))
  for (const person of asked) {
    const key = login(person).toLowerCase()
    /* Asked again after reviewing: asked, and first, since that is the news. */
    if (key) out.delete(key)
  }
  const reviewed = [...out.values()]
  out.clear()
  for (const person of asked) put(person, 'requested', reviewedAt.get(login(person).toLowerCase()))
  const active = actedAt(timeline)
  const open = openThreadsOf(threads)
  return [...out.values(), ...reviewed].slice(0, LIMITS.REVIEWERS).map((r) => {
    const key = r.login.toLowerCase()
    const times = [r.reviewedAt, active.get(key)].filter((t): t is string => Boolean(t)).sort()
    const activeAt = times.at(-1)
    const threadsOpened = open?.get(key) ?? (open ? 0 : undefined)
    return { ...r, ...(activeAt ? { activeAt } : {}), ...(threadsOpened !== undefined ? { openThreads: threadsOpened } : {}) }
  })
}

/** Each login's newest comment or review among the timeline items read, by lower-cased login. */
function actedAt(timeline: unknown): Map<string, string> {
  const out = new Map<string, string>()
  for (const item of nodes(timeline).map(obj)) {
    const type = str(item.__typename)
    if (type !== 'IssueComment' && type !== 'PullRequestReview') continue
    const key = login(item.author).toLowerCase()
    const at = instant(item.submittedAt ?? item.createdAt)
    if (key && at && (!out.has(key) || out.get(key)! < at)) out.set(key, at)
  }
  return out
}

/** Unresolved threads by whoever wrote each one's first comment; null unless every thread was read and each open one has an author. */
export function openThreadsOf(threads: unknown): Map<string, number> | null {
  const t = obj(threads)
  if (!Array.isArray(t.nodes)) return null
  const all = nodes(threads).map(obj)
  if (typeof t.totalCount === 'number' && t.totalCount !== all.length) return null
  const out = new Map<string, number>()
  for (const thread of all) {
    if (thread.isResolved === true) continue
    const key = login(obj(nodes(thread.comments)[0]).author).toLowerCase()
    /* An open thread nobody can be named for: no count for anybody rather than a low one. */
    if (!key) return null
    out.set(key, (out.get(key) ?? 0) + 1)
  }
  return out
}

/** Resolved and unresolved review threads, or nothing when not all of them were read. */
export function discussionsOf(threads: unknown): TrackerDiscussions | undefined {
  const t = obj(threads)
  if (!Array.isArray(t.nodes) && !Array.isArray(threads)) return undefined
  const all = nodes(threads).map(obj)
  if (typeof t.totalCount === 'number' && t.totalCount !== all.length) return undefined
  const resolved = all.filter((one) => one.isResolved === true).length
  return { resolved, unresolved: all.length - resolved }
}

/*
 * Branches and last activity (protocol 2.8.0).
 *
 * A pull request's `baseRefName` is the branch it merges into and its
 * `headRefName` the branch it comes from; a pull request from a fork
 * (`isCrossRepository`) has no head branch here, since no pull request in
 * this repository can be based on a fork's branch. The reading works out the
 * stacks from them (`stacks.ts`).
 *
 * The last activity is the newest item of the timeline among comments,
 * reviews, commits, force-pushes and closes, reopens and merges (`last: 1`,
 * one node per item, in the same query). An item with none of them was last
 * touched when it was opened, by its author. A commit whose author is no
 * GitHub user cannot be put to a login, so there is no last activity then
 * rather than an older one.
 */

const ACTED: Record<string, LastActivityKind> = {
  IssueComment: 'comment',
  PullRequestReview: 'review',
  PullRequestCommit: 'commit',
  HeadRefForcePushedEvent: 'commit',
  ClosedEvent: 'state',
  ReopenedEvent: 'state',
  MergedEvent: 'state',
}

/** A review's verdict, in a reviewer state's words (protocol 2.66.0). */
const VERDICT: Record<string, 'approved' | 'changes' | 'commented'> = { APPROVED: 'approved', CHANGES_REQUESTED: 'changes', COMMENTED: 'commented' }

/**
 * The newest timeline item as the protocol's last activity, or the opening when there is none.
 *
 * What it was, where the timeline says (protocol 2.66.0): a review's `verdict`; a review that only
 * commented on lines of the diff is a `comment` on its first comment's `path` and `line`; a run of
 * commits by one person at the end of the timeline is one push of that many `commits` (counted
 * among the items read).
 */
export function activityOf(timeline: unknown, author: unknown, createdAt: unknown): TrackerActivity | undefined {
  const items = nodes(timeline).map(obj)
  const last = items.at(-1)
  if (!last) {
    const by = login(author)
    const at = instant(createdAt)
    return by && at ? { login: by, at, kind: 'state' } : undefined
  }
  const type = str(last.__typename)
  const kind = ACTED[type]
  if (!kind) return undefined
  const commit = obj(last.commit)
  const committer = (item: Record<string, unknown>) => login(obj(obj(obj(item.commit).author).user))
  const actor = [last.author, last.actor, obj(obj(commit.author).user)].find((one) => login(one))
  const by = login(actor)
  const at = instant(last.submittedAt ?? last.createdAt ?? commit.committedDate)
  if (!by || !at) return undefined
  /* An automated account, as GitHub types the actor (protocol 2.111.0); said only when it does. */
  const bot = githubBot(actor)
  const botSaid = bot !== undefined ? { bot } : {}
  if (type === 'PullRequestReview') {
    const verdict = VERDICT[str(last.state).toUpperCase()]
    const first = obj(nodes(last.comments)[0])
    const path = clip(str(first.path), LIMITS.PATH)
    const line = first.line ?? first.originalLine
    if (verdict === 'commented' && path && !str(last.body).trim()) {
      return { login: by, at, kind: 'comment', path, ...(typeof line === 'number' && Number.isInteger(line) && line > 0 ? { line } : {}), ...botSaid }
    }
    return { login: by, at, kind, ...(verdict ? { verdict } : {}), ...botSaid }
  }
  if (type === 'PullRequestCommit') {
    let commits = 0
    for (let i = items.length - 1; i >= 0 && str(items[i]!.__typename) === 'PullRequestCommit' && same(committer(items[i]!), by); i -= 1) commits += 1
    return { login: by, at, kind, commits, ...botSaid }
  }
  return { login: by, at, kind, ...botSaid }
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/**
 * Every person object an issue or pull request answer carries, for its row's
 * `people` (protocol 2.10.0): the author, the assignees, the review requests,
 * the latest reviews and whoever did the newest timeline item. `withPeople`
 * keeps the ones the row names.
 */
export function peopleRead(r: Record<string, unknown>): unknown[] {
  const last = obj(nodes(r.timelineItems).at(-1))
  return [
    r.author,
    ...nodes(r.assignees),
    ...nodes(r.reviewRequests).map((one) => obj(one).requestedReviewer),
    ...nodes(r.latestReviews).map((one) => obj(one).author),
    last.author,
    last.actor,
    obj(obj(obj(last.commit).author).user),
  ]
}

const has = (r: Record<string, unknown>, field: string) => Object.prototype.hasOwnProperty.call(r, field)

const branchOf = (v: unknown): string | undefined => {
  const b = str(v)
  return b && b.length <= LIMITS.BRANCH ? b : undefined
}

/*
 * Linked branches (protocol 2.19.0).
 *
 * An issue's Development branches — made with "Create a branch" or linked by
 * hand — are its `linkedBranches`, asked in the same query as everything else
 * about the issue: no request of their own. A branch may be in another
 * repository; its link is that repository's `/tree/<name>`. A GitHub
 * Enterprise Server too old for the field refuses the whole query ("Field
 * 'linkedBranches' doesn't exist on type 'Issue'"): it is asked again without
 * them, the refusal is believed for `SCOPE_RECHECK_MS`, and its issues have no
 * `branches` (absent: not read), never an empty list.
 */

/** Development branches asked of an issue. Ten: the row's bound. */
const LINKED_BRANCHES = `linkedBranches(first: ${LIMITS.TRACKER_BRANCHES}) { nodes { ref { name repository { url } } } }`

/** A branch's page on GitHub, each segment of its name encoded; nothing when the repository's link is not https. */
export function branchUrl(repositoryUrl: unknown, name: string): string | undefined {
  const base = str(repositoryUrl).replace(/\/+$/, '')
  if (!base.startsWith('https://')) return undefined
  const url = `${base}/tree/${name.split('/').map(encodeURIComponent).join('/')}`
  return url.length <= LIMITS.URL ? url : undefined
}

/** An issue's linked branches as the row carries them, each once. */
export function linkedBranchesOf(linked: unknown): Array<{ name: string; url?: string }> {
  const out = new Map<string, { name: string; url?: string }>()
  for (const node of nodes(linked).map(obj)) {
    const ref = obj(node.ref)
    const name = branchOf(ref.name)
    if (!name) continue
    const url = branchUrl(obj(ref.repository).url, name)
    const key = url ?? name
    if (!out.has(key)) out.set(key, { name, ...(url ? { url } : {}) })
  }
  return [...out.values()].slice(0, LIMITS.TRACKER_BRANCHES)
}

/** GitHub refusing a query for a field it does not have — here, `linkedBranches` on an older Enterprise Server. */
export function lacksLinkedBranches(answer: unknown, ran: { err: string; out: string }): boolean {
  const said = [...list(obj(answer).errors).map((e) => str(obj(e).message)), ran.err, ran.out].join('\n')
  return /linkedBranches/.test(said) && /doesn't exist|undefinedField|Field '/i.test(said) && !Object.keys(obj(obj(answer).data)).length
}

/** One issue, from `gh issue list --json` or GraphQL — the two spell these fields the same. */
export function issueRow(source: Source, raw: unknown, now: string): TrackerRow | null {
  const r = obj(raw)
  const number = r.number
  if (typeof number !== 'number' || !Number.isInteger(number) || number <= 0) return null
  const ref = spell(source, 'issue', number)
  if (!ref) return null
  const state = str(r.state).toUpperCase() === 'OPEN' ? 'open' : str(r.state).toUpperCase() === 'CLOSED' ? 'closed' : null
  if (!state) return null
  const closers = nodes(r.closedByPullRequestsReferences).map(obj)
  const links = closers
    .flatMap((pr) => {
      const one = typeof pr.number === 'number' ? spell(source, 'change', pr.number) : null
      return one ? [closerLink(one, { state: pr.state, merged: pr.merged, draft: pr.isDraft })] : []
    })
    .slice(0, LIMITS.TRACKER_LINKS)
  return row(withPeople({
    ref,
    tracker: 'github',
    host: source.host,
    repo: source.repo,
    number,
    kind: 'issue',
    state,
    title: clip(str(r.title), LIMITS.TITLE),
    url: clip(str(r.url), LIMITS.URL),
    /* Only when there is one. An open issue answers "" or null, and a reason
       written as an empty string would be one somebody has to read past. */
    stateReason: str(r.stateReason) ? clip(str(r.stateReason).toUpperCase(), LIMITS.TRACKER_WORD) : undefined,
    closedByMerge: closers.length ? closers.some((pr) => pr.merged === true) : undefined,
    labels: labelsOf(r.labels),
    assignees: people(r.assignees),
    author: who(r.author) || undefined,
    authorLogin: login(r.author) || undefined,
    assigneeLogins: logins(r.assignees),
    createdAt: instant(r.createdAt) ?? undefined,
    updatedAt: instant(r.updatedAt) ?? undefined,
    closedAt: state === 'open' ? null : (instant(r.closedAt) ?? undefined),
    links,
    lastActivity: has(r, 'timelineItems') ? activityOf(r.timelineItems, r.author, r.createdAt) : undefined,
    /* Absent when the answer did not carry them (an older Enterprise Server), which is not "none". */
    branches: has(r, 'linkedBranches') ? linkedBranchesOf(r.linkedBranches) : undefined,
    ...placed(r.projectItems),
    readAt: now,
  }, peopleRead(r), source.host))
}

/** One pull request, from `gh pr list --json` or GraphQL. */
export function pullRow(source: Source, raw: unknown, now: string): TrackerRow | null {
  const r = obj(raw)
  const number = r.number
  if (typeof number !== 'number' || !Number.isInteger(number) || number <= 0) return null
  const ref = spell(source, 'change', number)
  if (!ref) return null
  const word = str(r.state).toUpperCase()
  const state = word === 'OPEN' ? 'open' : word === 'MERGED' ? 'merged' : word === 'CLOSED' ? 'closed' : null
  if (!state) return null
  const links = nodes(r.closingIssuesReferences)
    .map(obj)
    .map((issue) => (typeof issue.number === 'number' ? spell(source, 'issue', issue.number) : null))
    .filter((one): one is string => one !== null)
    .slice(0, LIMITS.TRACKER_LINKS)
    .map((one) => ({ ref: one, relation: 'closes' as const }))
  /* GitHub's closing references are its own closing truth; "Part of #12" in
     the body is a contribution (protocol 2.26.0), and never one of them. Only
     when the body was asked for: without it, nothing is said. */
  const contributes = has(r, 'body') ? contributesOf(source, contributedIssues(str(r.body)), links.map((l) => l.ref)) : undefined
  /* GraphQL hangs the rollup off the last commit; the list hands it over flat. */
  const head = obj(obj(nodes(obj(r.commits))[0]).commit)
  const rollup = r.statusCheckRollup ?? head.statusCheckRollup
  const read = (field: string) => has(r, field)
  const url = clip(str(r.url), LIMITS.URL)
  const pipeline = rollup === undefined || rollup === null ? undefined : pipelineOf(rollup)
  return row(withPeople({
    ref,
    tracker: 'github',
    host: source.host,
    repo: source.repo,
    number,
    kind: 'change',
    state,
    title: clip(str(r.title), LIMITS.TITLE),
    url,
    draft: typeof r.isDraft === 'boolean' ? r.isDraft : undefined,
    labels: labelsOf(r.labels),
    assignees: people(r.assignees),
    author: who(r.author) || undefined,
    authorLogin: login(r.author) || undefined,
    assigneeLogins: logins(r.assignees),
    createdAt: instant(r.createdAt) ?? undefined,
    updatedAt: instant(r.updatedAt) ?? undefined,
    closedAt: state === 'open' ? null : (instant(r.closedAt) ?? undefined),
    mergedAt: state === 'merged' ? (instant(r.mergedAt) ?? undefined) : null,
    links,
    contributes,
    pipeline,
    pipelineUrl: checksUrl(url, pipeline),
    review: reviewOf(r.reviewDecision),
    /* Absent when the answer did not carry them, which is not the same as nobody. */
    reviewers: read('reviewRequests') || read('latestReviews') ? reviewersOf(r.reviewRequests, r.latestReviews, r.timelineItems, r.reviewThreads) : undefined,
    discussions: read('reviewThreads') ? discussionsOf(r.reviewThreads) : undefined,
    lastPushAt: instant(head.committedDate) ?? undefined,
    baseBranch: branchOf(r.baseRefName),
    headBranch: r.isCrossRepository === false ? branchOf(r.headRefName) : undefined,
    lastActivity: read('timelineItems') ? activityOf(r.timelineItems, r.author, r.createdAt) : undefined,
    ...placed(r.projectItems),
    readAt: now,
  }, peopleRead(r), source.host))
}

/**
 * Give each issue the changes that say they close it, from the changes in the
 * same reading — the listing hands over a pull request's closing references and
 * not an issue's closers. The pull requests that say they are only part of it
 * go in its `contributedBy`, and never make it `closedByMerge` (protocol 2.26.0).
 */
export function linkClosers(rows: TrackerRow[]): TrackerRow[] {
  return withContributors(closedByClosers(rows))
}

function closedByClosers(rows: TrackerRow[]): TrackerRow[] {
  const closers = new Map<string, TrackerRow[]>()
  for (const one of rows) {
    if (one.kind !== 'change') continue
    for (const link of one.links) {
      if (link.relation !== 'closes') continue
      closers.set(link.ref, [...(closers.get(link.ref) ?? []), one])
    }
  }
  return rows.map((one) => {
    const by = one.kind === 'issue' ? closers.get(one.ref) : undefined
    if (!by?.length) return one
    const known = new Set(one.links.map((l) => l.ref))
    /* The change's own row is the freshest word on where it stands. */
    const standing = new Map(by.map((c) => [c.ref, c]))
    const links = [
      ...one.links.map((l) => {
        const c = l.relation === 'closed-by' ? standing.get(l.ref) : undefined
        return c ? closerLink(l.ref, c) : l
      }),
      ...by.filter((c) => !known.has(c.ref)).map((c) => closerLink(c.ref, c)),
    ].slice(0, LIMITS.TRACKER_LINKS)
    return { ...one, links, closedByMerge: one.closedByMerge || by.some((c) => c.state === 'merged') }
  })
}

/** What a person is told, once, when GitHub would not show the boards. */
export const NEEDS_PROJECT_SCOPE = 'Board columns need `gh auth refresh -s read:project`.'

/** How long a host's refusal of `read:project` is believed before the boards are asked for again. */
export const SCOPE_RECHECK_MS = 30 * 60_000

const SINGLE_SELECT = '... on ProjectV2SingleSelectField { name options { name } }'

/** An item's place on every project it is on. See "Board columns" above. */
const PROJECT_ITEMS = `projectItems(first: 10) { nodes { isArchived
      project { title url closed status: field(name: "Status") { ${SINGLE_SELECT} } }
      status: fieldValueByName(name: "Status") { ... on ProjectV2ItemFieldSingleSelectValue { name } }
      fieldValues(first: 20) { nodes { ... on ProjectV2ItemFieldSingleSelectValue { name field { ${SINGLE_SELECT} } } } } } }`

const optionsOf = (field: unknown): string[] =>
  list(obj(field).options)
    .map((o) => clip(str(obj(o).name), LIMITS.TRACKER_LABEL))
    .filter(Boolean)
    .slice(0, LIMITS.TRACKER_COLUMNS)

/** The boards one item is on, with its column on each where it has one. */
export function boardsOf(projectItems: unknown): Array<{ board: TrackerBoard; column: TrackerColumn | null }> {
  const out: Array<{ board: TrackerBoard; column: TrackerColumn | null }> = []
  for (const item of nodes(projectItems).map(obj)) {
    if (item.isArchived === true) continue
    const project = obj(item.project)
    const title = clip(str(project.title).trim(), LIMITS.TITLE)
    if (!title || project.closed === true) continue
    const url = str(project.url)
    const at = url && url.length <= LIMITS.URL ? { boardUrl: url } : {}
    const statusField = obj(project.status)
    let name: string
    let columns: string[]
    if (str(statusField.name)) {
      /* The project has a Status: that is the board's column, valued or not. */
      name = str(obj(item.status).name)
      columns = optionsOf(statusField)
    } else {
      const first = nodes(item.fieldValues).map(obj).find((v) => str(v.name) && str(obj(v.field).name))
      name = first ? str(first.name) : ''
      columns = first ? optionsOf(first.field) : []
    }
    const column = name ? { name: clip(name, LIMITS.TRACKER_LABEL), board: title, ...at } : null
    out.push({ board: { board: title, ...at, columns }, column })
  }
  return out.slice(0, LIMITS.TRACKER_BOARDS)
}

/** `column`, and `columns` when there is more than one, for a row; nothing when it is on no board. */
function placed(projectItems: unknown): { column?: TrackerColumn; columns?: TrackerColumn[] } {
  const columns = boardsOf(projectItems)
    .map((one) => one.column)
    .filter((one): one is TrackerColumn => one !== null)
  if (!columns.length) return {}
  return columns.length > 1 ? { column: columns[0], columns } : { column: columns[0] }
}

/** Every board the items of one answer are on, each once, by title and link. */
export function boardsSeen(items: readonly unknown[]): TrackerBoard[] {
  const out = new Map<string, TrackerBoard>()
  for (const raw of items) {
    for (const { board } of boardsOf(obj(raw).projectItems)) {
      const key = `${board.board}|${board.boardUrl ?? ''}`
      const was = out.get(key)
      if (!was || (!was.columns.length && board.columns.length)) out.set(key, board)
    }
  }
  return [...out.values()].slice(0, LIMITS.TRACKER_BOARDS)
}

/**
 * A person's picture, at 48 pixels: three times the 16 a module draws it at.
 * `avatarUrl` is on GitHub's `Actor` interface, so it is asked of any author or
 * actor, as of users, bots and mannequins. (protocol 2.10.0)
 */
const AVATAR = 'avatarUrl(size: 48)'
/** An actor's login and picture. */
const ACTOR = `{ login ${AVATAR} }`
/** Whoever did a timeline item: an actor, and whether it is an automated account (`__typename` Bot or User, protocol 2.111.0). */
const ACTED_BY = `{ __typename login ${AVATAR} }`
/**
 * An author's login, picture and, when a user, name — as `fullName`, so that
 * `author` (the row's `who`) stays the login it has always been.
 */
const AUTHOR = `{ login ${AVATAR} ... on User { fullName: name } }`

/** Who did it and when, for every timeline item `ACTED` names. An issue's timeline holds no reviews or commits. */
const ISSUE_ACTS = `__typename ... on IssueComment { createdAt author ${ACTED_BY} }
      ... on ClosedEvent { createdAt actor ${ACTED_BY} } ... on ReopenedEvent { createdAt actor ${ACTED_BY} }`
const PULL_ACTS = `${ISSUE_ACTS}
      ... on PullRequestReview { submittedAt createdAt state body author ${ACTED_BY} comments(first: 1) { nodes { path line originalLine } } }
      ... on PullRequestCommit { commit { committedDate author { user ${ACTED_BY} } } }
      ... on HeadRefForcePushedEvent { createdAt actor ${ACTED_BY} } ... on MergedEvent { createdAt actor ${ACTED_BY} }`
/**
 * How many of a pull request's newest timeline items are read: the newest is its last activity,
 * and the rest say which reviewers commented and how many commits the last push added (2.66.0).
 */
export const TIMELINE = 10
const ISSUE_ACTIVITY = `timelineItems(last: 1, itemTypes: [ISSUE_COMMENT, CLOSED_EVENT, REOPENED_EVENT]) { nodes { ${ISSUE_ACTS} } }`
const PULL_ACTIVITY = `timelineItems(last: ${TIMELINE}, itemTypes: [ISSUE_COMMENT, PULL_REQUEST_REVIEW, PULL_REQUEST_COMMIT, HEAD_REF_FORCE_PUSHED_EVENT, CLOSED_EVENT, REOPENED_EVENT, MERGED_EVENT]) { nodes { ${PULL_ACTS} } }`

const ISSUE_GRAPH = (boards: boolean, branches = true) => `number state stateReason title url createdAt updatedAt closedAt
    author ${AUTHOR} labels(first: 32) { nodes { name } } assignees(first: 16) { nodes { login name ${AVATAR} } }
    closedByPullRequestsReferences(first: 10, includeClosedPrs: true) { nodes { number merged state isDraft } }
    ${ISSUE_ACTIVITY}${branches ? `\n    ${LINKED_BRANCHES}` : ''}${boards ? `\n    ${PROJECT_ITEMS}` : ''}`
/** A pull request's people: see "People" above. Users, bots and mannequins; never a team (`read:org`). */
const peopleGraph = (openers: boolean) => `reviewRequests(first: 32) { nodes { requestedReviewer { ... on User { login name ${AVATAR} } ... on Bot { login ${AVATAR} } ... on Mannequin { login ${AVATAR} } } } }
    latestReviews(first: 32) { nodes { state submittedAt author { login ${AVATAR} ... on User { name } } } }
    reviewThreads(first: 100) { totalCount nodes { isResolved${openers ? ` comments(first: 1) { nodes { author ${ACTOR} } }` : ''} } }`
/* `body` for the issues a pull request says it is part of (protocol 2.26.0): a field of the node, at no cost in GitHub's points. */
/* Who opened each thread is most of what GitHub charges for a page of changes (a point a change): asked of every change but a listing's closed ones. */
const PULL_GRAPH = (boards: boolean, openers = true) => `number state title url body createdAt updatedAt closedAt mergedAt isDraft reviewDecision
    baseRefName headRefName isCrossRepository ${PULL_ACTIVITY}
    author ${AUTHOR} labels(first: 32) { nodes { name } } assignees(first: 16) { nodes { login name ${AVATAR} } }
    closingIssuesReferences(first: 10) { nodes { number } }
    commits(last: 1) { nodes { commit { committedDate statusCheckRollup { state } } } }
    ${peopleGraph(openers)}${boards ? `\n    ${PROJECT_ITEMS}` : ''}`

const repository = (source: Source) => {
  const [owner, name] = source.repo.split('/')
  return `repository(owner: "${owner}", name: "${name}")`
}

/**
 * The GraphQL for a batch of numbers, with each item's boards unless `boards`
 * is false. Owner and name passed `NAME` in `sources.ts`, so they cannot leave
 * the string.
 */
export function refsQuery(source: Source, numbers: readonly number[], boards = true, branches = true): string {
  const asked = numbers
    .map((n) => `n${n}: issueOrPullRequest(number: ${n}) { __typename
  ... on Issue { ${ISSUE_GRAPH(boards, branches)} }
  ... on PullRequest { ${PULL_GRAPH(boards)} } }`)
    .join('\n')
  return `query { ${repository(source)} {\n${asked}\n} }`
}

/** The GraphQL for items whose kind is known: each is asked only its own kind's fields, so an issue costs next to nothing. */
export function movedQuery(source: Source, moved: readonly Moved[], boards = true, branches = true): string {
  const asked = moved.map((one) =>
    one.pull ? `n${one.number}: pullRequest(number: ${one.number}) { __typename ${PULL_GRAPH(boards)} }` : `n${one.number}: issue(number: ${one.number}) { __typename ${ISSUE_GRAPH(boards, branches)} }`,
  )
  return `query { ${repository(source)} {\n${asked.join('\n')}\n} }`
}

/** A cursor GitHub handed back, checked before it goes into a query: base64 and nothing else. */
const CURSOR = /^[A-Za-z0-9+/=:_-]{1,200}$/

/**
 * Items per half of a listing page. Fifty, not GitHub's hundred: with the
 * people, boards and timeline asked of each item, a page of a hundred and a
 * hundred takes GitHub ten seconds or more on a busy repository (cli/cli) and
 * is cut off with a 502; fifty and fifty answers in about six.
 */
export const PAGE = 50
/** The first page of a pass from an instant (what changed since): most such reads find a handful. */
export const FIRST_SINCE_PAGE = 10

/**
 * One page of a listing: up to `PAGE` issues and `PAGE` pull requests,
 * newest created first, after the cursors given. `null` asks for the first
 * page; `false` leaves that half out (it has run out or is not wanted).
 */
/**
 * Which states and order one listing pass asks for (Jalez/kehikko#318). Absent:
 * every state, newest created first, as a whole listing always was.
 */
export interface ListPass {
  /** `open`: open only. `closed`: closed and merged only. Absent: every state. */
  states?: 'open' | 'closed'
  /** Newest updated first, so a pass can stop at an instant; issues are also filtered from it (`since`). */
  updatedFrom?: string
  /** The pass of what changed since the last read: it starts with a small page. */
  sinceLast?: boolean
}

/** The GraphQL states for a pass's half: GitHub spells an issue's and a pull request's apart. */
const statesOf = (pass: ListPass, half: 'issues' | 'pulls'): string =>
  pass.states === 'open' ? ', states: [OPEN]' : pass.states === 'closed' ? (half === 'issues' ? ', states: [CLOSED]' : ', states: [CLOSED, MERGED]') : ''

/** An instant as it may go into a query: what `toISOString` writes, and nothing else. */
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/

export function listQuery(
  source: Source,
  after: { issues: string | null | false; pulls: string | null | false },
  boards = true,
  size = PAGE,
  branches = true,
  pass: ListPass = {},
): string {
  const from = pass.updatedFrom && INSTANT.test(pass.updatedFrom) ? pass.updatedFrom : null
  const order = from ? 'UPDATED_AT' : 'CREATED_AT'
  const page = (cursor: string | null, half: 'issues' | 'pulls') =>
    `first: ${size}${cursor ? `, after: "${cursor}"` : ''}, orderBy: { field: ${order}, direction: DESC }${statesOf(pass, half)}`
    + (from && half === 'issues' ? `, filterBy: { since: "${from}" }` : '')
  const parts: string[] = []
  if (after.issues !== false) {
    parts.push(`issues(${page(after.issues, 'issues')}) { pageInfo { hasNextPage endCursor } nodes { ${ISSUE_GRAPH(boards, branches)} } }`)
  }
  if (after.pulls !== false) {
    parts.push(`pullRequests(${page(after.pulls, 'pulls')}) { pageInfo { hasNextPage endCursor } nodes { ${PULL_GRAPH(boards, pass.states !== 'closed')} } }`)
  }
  return `query { ${repository(source)} {\n${parts.join('\n')}\n} }`
}

/** GitHub refusing a query for a scope the token lacks — here, only ever `read:project`. */
export function lacksProjectScope(answer: unknown, ran: { err: string; out: string }): boolean {
  const errors = list(obj(answer).errors).map(obj)
  if (errors.some((e) => str(e.type) === 'INSUFFICIENT_SCOPES')) return true
  return /read:project/.test(`${ran.err}\n${ran.out}`) && !Object.keys(obj(obj(answer).data)).length
}

/**
 * What every call of one GitHub adapter goes through: its runner, paced per host (each call is
 * given the host's learned limit, and teaches it, Jalez/kehikko#317), the clock, the pace, the
 * ETags of its conditional requests, and what it learned of each host. The adapter's parts below
 * each take one; `githubAdapter` makes it and puts them together.
 */
interface GithubClient {
  clock: () => number
  pace: Pace
  timed: (argv: string[], host: string) => Promise<Ran>
  probes: ReturnType<typeof etags>
  /** Hosts that refused `read:project`, until when that is believed. */
  noScope: Map<string, number>
  /** Hosts that have no `linkedBranches` (an older Enterprise Server), until when that is believed. */
  noBranches: Map<string, number>
  /** What an owner-wide source's probe last found, by host and search (`changedWide`). */
  wide: Map<string, string>
  http: HttpGet | undefined
  /** The items read lately, each at its version (`githubSince.ts`): the same one is not asked again for another project. */
  items: ReadItems
}

function githubClient(run: Runner, clock: () => number, pace: Pace, http?: HttpGet, store?: ProbeStore): GithubClient {
  return { clock, pace, timed: pace.runner(run, clock), probes: etags(http, store), noScope: new Map(), noBranches: new Map(), wide: new Map(), http, items: new ReadItems() }
}

const gh = (hub: GithubClient, args: string[], source: Source) => hub.timed(['gh', ...args], source.host).then((ran) => ({ ran, source }))
const believedNot = (hub: GithubClient, map: Map<string, number>, host: string) => {
  const until = map.get(host)
  return until !== undefined && hub.clock() < until
}
/** One GraphQL query, and its answer parsed. */
function askGraph(hub: GithubClient, source: Source, query: string) {
  const args = ['api', 'graphql', '-f', `query=${query}`]
  if (source.host !== 'github.com') args.push('--hostname', source.host)
  return gh(hub, args, source).then(({ ran }) => ({ ran, answer: parsed(ran) }))
}
const notOwnerRepo = (source: Source) => source.repo.split('/').length !== 2

/**
 * One GraphQL query, with the boards when the host is believed to show them,
 * and again without them when it refuses the scope; with linked branches
 * unless the host is believed not to have them, and again without them when
 * it says it has not. Says which boards it got.
 */
async function graph(hub: GithubClient, source: Source, build: (boards: boolean, branches: boolean) => string) {
  const call = (query: string) => askGraph(hub, source, query)
  /* The branches first: a host without the field refuses every query that names it, boards or not. */
  const ask = async (boards: boolean) => {
    const branches = !believedNot(hub, hub.noBranches, source.host)
    const got = await call(build(boards, branches))
    if (!branches || !lacksLinkedBranches(got.answer, got.ran)) return got
    hub.noBranches.set(source.host, hub.clock() + SCOPE_RECHECK_MS)
    return call(build(boards, false))
  }
  if (!believedNot(hub, hub.noScope, source.host)) {
    const first = await ask(true)
    if (!lacksProjectScope(first.answer, first.ran)) {
      hub.noScope.delete(source.host)
      return { ...first, boards: true }
    }
    hub.noScope.set(source.host, hub.clock() + SCOPE_RECHECK_MS)
  }
  return { ...(await ask(false)), boards: false }
}

const boardsRead = (boards: boolean, items: readonly unknown[]): BoardsRead =>
  boards ? { boards: boardsSeen(items) } : { unreadable: NEEDS_PROJECT_SCOPE }

/**
 * The repository's newest updated issue or pull request (GitHub's issues list holds both), asked
 * conditionally: 304, free of the rate limit, when nothing was updated since the probe kept.
 */
async function changed(hub: GithubClient, source: Source, reader = ''): Promise<Probe> {
  if (notOwnerRepo(source)) return UNKNOWN
  const path = `repos/${source.repo}/issues?state=all&sort=updated&direction=desc&per_page=1`
  const args = ['gh', 'api', path, ...(source.host !== 'github.com' ? ['--hostname', source.host] : [])]
  return hub.probes.ask((argv) => hub.timed(argv, source.host), args, `${reader}|${source.host}|${path}`, { tool: 'gh', host: source.host, path })
}

async function me(hub: GithubClient, host: string): Promise<Me> {
  const args = ['gh', 'api', 'user']
  if (host !== 'github.com') args.push('--hostname', host)
  const ran = await hub.timed(args, host)
  const who = ran.code === 0 ? login(parsed(ran)) : ''
  if (who) return { login: who }
  return { why: ran.code === 0 ? `gh did not say who is logged in to ${host}.` : trouble(ran, 'gh', host) }
}

/** What the passes of one listing have gathered: the items of each half, whether the boards were seen, and why it stopped part way. */
interface Listed {
  issues: unknown[]
  pulls: unknown[]
  boards: boolean
  partial?: string
}

/**
 * One half's page of a pass into `into`, and the cursor of its next page — or false when it is
 * done: the half was not asked (`was` false), it has no next page, it reached an item updated
 * before the pass's `updatedFrom`, or it read `limit` since the pass started (`from`).
 */
function nextCursor(connection: Record<string, unknown>, into: unknown[], was: string | null | false, from: number, pass: ListPass, limit: number): string | null | false {
  if (was === false) return false
  const got = nodes(connection)
  const cutoff = pass.updatedFrom ? Date.parse(pass.updatedFrom) : null
  /* An item without a time is kept: nothing says it is older. */
  const fresh = cutoff === null ? got : got.filter((one) => !(Date.parse(str(obj(one).updatedAt)) < cutoff))
  into.push(...fresh)
  const info = obj(connection.pageInfo)
  const cursor = str(info.endCursor)
  const older = fresh.length < got.length
  return info.hasNextPage === true && !older && into.length - from < limit && CURSOR.test(cursor) ? cursor : false
}

/**
 * One listing pass, page by page, into `into`. With
 * `updatedFrom`, newest updated first, and a half stops at the first
 * item updated before it. A page that fails after the first item was
 * read keeps what was read (`partial`). The sentence why when the pass failed outright.
 */
async function listPass(
  hub: GithubClient,
  source: Source,
  limit: number,
  want: { issues: boolean; pulls: boolean },
  into: Listed,
  pass: ListPass,
): Promise<string | null> {
  const { issues, pulls } = into
  const start = { issues: issues.length, pulls: pulls.length }
  let after: { issues: string | null | false; pulls: string | null | false } = {
    issues: want.issues ? null : false,
    pulls: want.pulls ? null : false,
  }
  let pages = 0
  while (after.issues !== false || after.pulls !== false) {
    /* As many a page as the host answers comfortably; a page that ran over is asked again smaller.
       A pass from an instant starts small: GitHub filters pull requests by nothing but order, so a
       full first page would bring fifty pull requests to find the two that changed. */
    const size = Math.min(hub.pace.size(source.host, PAGE), pass.sinceLast && pages === 0 ? FIRST_SINCE_PAGE : PAGE)
    pages += 1
    const got = await graph(hub, source, (b, branches) => listQuery(source, after, b, size, branches, pass))
    if (got.ran.timedOut && size > 1) continue
    into.boards &&= got.boards
    const repo = obj(obj(obj(got.answer).data).repository)
    if (!Object.keys(repo).length) {
      const why = got.ran.code === 0 && obj(got.answer).data
        ? 'gh answered with something that is not a listing. A version of gh answering GraphQL differently.'
        : trouble(got.ran, 'gh', source.host)
      /* The pages already read are kept; only a first page that fails fails the listing. */
      if (!issues.length && !pulls.length) return why
      into.partial = clip(`${why} The newest ${Math.min(issues.length, limit)} issues and ${Math.min(pulls.length, limit)} pull requests were read; the rest are as last read.`, LIMITS.REASON)
      return null
    }
    after = {
      issues: nextCursor(obj(repo.issues), issues, after.issues, start.issues, pass, limit),
      pulls: nextCursor(obj(repo.pullRequests), pulls, after.pulls, start.pulls, pass, limit),
    }
  }
  return null
}

/* Which passes a source's `reads` take (Jalez/kehikko#318): what changed since, in every
   state so a closing is seen; open only; open, and what closed inside the window; or all. */
function passesFor(now: string, how?: ListHow): ListPass[] {
  const reads = how?.reads
  return how?.since
    ? [{ updatedFrom: how.since, sinceLast: true }]
    : !reads || reads.closed === true
      ? [{}]
      : reads.closed === false
        ? [{ states: 'open' }]
        : [{ states: 'open' }, { states: 'closed', updatedFrom: closedSince(reads, Date.parse(now))! }]
}

const whereOf = (source: Source) => `${source.host}|${source.repo.toLowerCase()}`

/** What changed since an instant, by REST's list of it and the items by number (`githubSince.ts`); null when a listing is to say it instead. */
async function readSince(hub: GithubClient, source: Source, now: string, how: ListHow): Promise<Read | null> {
  const path = sincePath(source.repo, how.since!)
  const got = hub.http ? await hub.http('gh', source.host, path, undefined).catch(() => null) : null
  const body = got?.status === 200 ? got.body : await hub.timed(['gh', 'api', path, ...(source.host !== 'github.com' ? ['--hostname', source.host] : [])], source.host).then((ran) => (ran.code === 0 ? ran.out : ''))
  const listed = movedOf(body)
  if (!listed) return null
  const kinds = how.reads?.kinds
  const moved = listed.filter((one) => !kinds || kinds.includes(one.pull ? 'changes' : 'issues'))
  const where = whereOf(source)
  const items: unknown[] = []
  const ask: Moved[] = []
  let boards = true
  for (const one of moved) {
    const held = hub.items.at(where, one, hub.clock())
    if (!held) ask.push(one)
    else {
      items.push(held.node)
      boards &&= held.boards
    }
  }
  for (const group of chunks(ask, PAGE)) {
    const answered = await graph(hub, source, (b, branches) => movedQuery(source, group, b, branches))
    const data = obj(obj(obj(answered.answer).data).repository)
    if (!Object.keys(data).length) return { ok: false, why: trouble(answered.ran, 'gh', source.host) }
    boards &&= answered.boards
    for (const one of group) {
      const node = data[`n${one.number}`]
      if (node === null || node === undefined) continue
      items.push(node)
      hub.items.keep(where, node, answered.boards, hub.clock())
    }
  }
  const rows = items.map((node) => (str(obj(node).__typename) === 'PullRequest' ? pullRow(source, node, now) : issueRow(source, node, now))).filter((one): one is TrackerRow => one !== null)
  return { ok: true, rows: linkClosers(rows), notFound: [], boards: boardsRead(boards, items) }
}

async function listSource(hub: GithubClient, source: Source, limit: number, now: string, how?: ListHow): Promise<Read> {
  if (notOwnerRepo(source)) {
    return { ok: false, why: `${source.repo} is not an owner/repo name GitHub can have.` }
  }
  if (how?.since) {
    const moved = await readSince(hub, source, now, how)
    if (moved) return moved
  }
  const reads = how?.reads
  const want = { issues: !reads || reads.kinds.includes('issues'), pulls: !reads || reads.kinds.includes('changes') }
  const into: Listed = { issues: [], pulls: [], boards: true }
  for (const one of passesFor(now, how)) {
    const failed = await listPass(hub, source, limit, want, into, one)
    if (failed) return { ok: false, why: failed }
    if (into.partial) break
  }
  const { issues, pulls, boards, partial } = into
  const items = [...issues, ...pulls]
  const rows = [
    ...issues.map((one) => issueRow(source, one, now)),
    ...pulls.map((one) => pullRow(source, one, now)),
  ].filter((one): one is TrackerRow => one !== null)
  return { ok: true, rows: linkClosers(rows), notFound: [], boards: boardsRead(boards, items), ...(partial ? { partial } : {}) }
}

async function refs(hub: GithubClient, source: Source, wanted: readonly Wanted[], now: string): Promise<Read> {
  if (notOwnerRepo(source)) {
    return { ok: false, why: `${source.repo} is not an owner/repo name GitHub can have.` }
  }
  const numbers = [...new Set(wanted.map((w) => w.number))]
  const rows: TrackerRow[] = []
  const items: unknown[] = []
  const notFound: Array<{ number: number; kind: null }> = []
  let boards = true
  for (const group of chunks(numbers, 50)) {
    const got = await graph(hub, source, (b, branches) => refsQuery(source, group, b, branches))
    boards &&= got.boards
    const data = obj(obj(obj(got.answer).data).repository)
    /* Partly found is still an answer: GraphQL says NOT_FOUND for a
       number that does not exist and exits 1 with the rest in `data`. */
    if (!Object.keys(data).length) return { ok: false, why: trouble(got.ran, 'gh', source.host) }
    for (const n of group) {
      const node = data[`n${n}`]
      if (node === null || node === undefined) {
        notFound.push({ number: n, kind: null })
        continue
      }
      items.push(node)
      hub.items.keep(whereOf(source), node, got.boards, hub.clock())
      const made = str(obj(node).__typename) === 'PullRequest' ? pullRow(source, node, now) : issueRow(source, node, now)
      if (made) rows.push(made)
    }
  }
  return { ok: true, rows, notFound, boards: boardsRead(boards, items) }
}

/** The detail facts of one item from what `gh pr view` / `gh issue view` answered for it (`r`). */
function detailFacts(one: TrackerRow, r: Record<string, unknown>, now: string): TrackerDetailFacts {
  const body = str(r.body)
  const files = list(r.files).map(obj)
  return {
    body: clip(body, LIMITS.TRACKER_BODY),
    bodyClipped: body.length > LIMITS.TRACKER_BODY,
    files: files
      .slice(0, LIMITS.TRACKER_FILES)
      .filter((f) => str(f.path))
      .map((f) => ({
        path: clip(str(f.path), LIMITS.PATH),
        ...(typeof f.additions === 'number' ? { additions: f.additions } : {}),
        ...(typeof f.deletions === 'number' ? { deletions: f.deletions } : {}),
      })),
    filesClipped: files.length > LIMITS.TRACKER_FILES,
    ...(one.kind === 'change'
      ? {
          headSha: str(r.headRefOid) ? clip(str(r.headRefOid), LIMITS.TRACKER_WORD) : null,
          approvedBy: list(r.latestReviews)
            .map(obj)
            .filter((review) => str(review.state).toUpperCase() === 'APPROVED')
            .map((review) => who(review.author))
            .filter(Boolean)
            .slice(0, LIMITS.TRACKER_PEOPLE),
        }
      : {}),
    readAt: now,
  }
}

async function detail(hub: GithubClient, source: Source, rows: readonly TrackerRow[], now: string): Promise<Map<string, TrackerDetailFacts> | { why: string }> {
  const out = new Map<string, TrackerDetailFacts>()
  for (const one of rows) {
    /* Its own repository: the source may be an owner's every one. */
    const at: Source = { ...source, repo: one.repo }
    const args =
      one.kind === 'change'
        ? ['pr', 'view', String(one.number), '--repo', repoArg(at), '--json', 'body,files,headRefOid,latestReviews']
        : ['issue', 'view', String(one.number), '--repo', repoArg(at), '--json', 'body']
    const { ran } = await gh(hub, args, source)
    if (ran.code !== 0) return { why: trouble(ran, 'gh', source.host) }
    out.set(one.ref, detailFacts(one, obj(parsed(ran)), now))
    /* What a person reads the item for (protocol 2.98.0), one GraphQL query. One that fails
       leaves those fields absent and keeps the rest of the detail. */
    if (!notOwnerRepo(at)) {
      const args = ['api', 'graphql', '-f', `query=${githubItemQuery(at, one.number)}`]
      if (source.host !== 'github.com') args.push('--hostname', source.host)
      const item = await gh(hub, args, source)
      const node = obj(obj(obj(parsed(item.ran)).data).repository).issueOrPullRequest
      const facts = out.get(one.ref)
      if (facts && node) out.set(one.ref, { ...facts, ...githubItemFacts(node, source.host) })
    }
  }
  return out
}

/** The GitHub adapter: the parts above, over one client. */
export function githubAdapter(run: Runner, clock: () => number = Date.now, pace: Pace = new Pace(), http?: HttpGet, store?: ProbeStore): Adapter {
  const hub = githubClient(run, clock, pace, http, store)
  /* An owner's every repository is read by search (`githubWide.ts`), with these. */
  const wide: WideTools = {
    graph: (source, build) => graph(hub, source, build),
    ask: (source, query) => askGraph(hub, source, query),
    issueGraph: ISSUE_GRAPH,
    pullGraph: PULL_GRAPH,
    issueRow,
    pullRow,
    link: linkClosers,
    boardsRead,
    trouble: (ran, host) => trouble(ran, 'gh', host),
    size: (host, full) => hub.pace.size(host, full),
  }
  return {
    changed: (source, reader) => (isOwnerWide(source.repo) ? changedWide(wide, source, hub.wide, reader) : changed(hub, source, reader)),
    me: (host) => me(hub, host),
    /* A one-off Check (no `how`) reads its own few; a listing, as much as search gives. */
    list: (source, limit, now, how) => (isOwnerWide(source.repo) ? listWide(wide, source, how ? SEARCH_MOST : limit, now, how) : listSource(hub, source, limit, now, how)),
    refs: (source, wanted, now) => (isOwnerWide(source.repo) ? refsWide(wide, source, wanted, now) : refs(hub, source, wanted, now)),
    detail: (source, rows, now) => detail(hub, source, rows, now),
  }
}
