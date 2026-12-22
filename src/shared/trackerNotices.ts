import {
  LIMITS,
  type ActivityItem,
  type LastActivityKind,
  type MyRole,
  type PipelineState,
  type ReviewerState,
  type TrackerRow,
} from 'kehikot-module-protocol'

import { REVIEW_AGAIN, againFacts, againSaid, againUrl, reviewedBefore, reviewedBy, type Reviewed } from './reviewAgain.ts'

/**
 * Tracker notices: what happened on the issues and changes a person cares
 * about — approved, changes requested, their review asked for, somebody else
 * commented, merged, closed, reopened, new commits on a change they review —
 * told in the Inbox as the host's own items. Pure, shared by the page (the
 * Settings section's words) and the server (`server/inbox/trackerNotices.ts`, which
 * keeps the last-seen facts and reports the list).
 *
 * ## One item per ref, not one per event
 *
 * Per tracker item there is at most ONE Inbox item, under
 * `TRACKER_NOTICES_MODULE`. Events accrue on it ("!123 approved by mona · 2 new
 * comments from bob") until the person puts it away — sees it, or dismisses
 * it — after which only a NEW event brings it back. A burst of events in one
 * reading is one update.
 *
 * ## Found between two readings, never on the first
 *
 * An event is a difference between the facts last seen for an item and the
 * row just read (`happenings`). The first reading of a project only records
 * the facts. What the person did themselves is never an event: their login on
 * the row's tracker, or `lastActivity.mine`.
 *
 * ## The Inbox's own states
 *
 *  - review requested from you, changes requested → `attention` (needs you),
 *    while it is still true;
 *  - approved, merged → `done` (good news), normal priority;
 *  - comments, reviews, closed, reopened, new commits → `done` at low priority:
 *    something to know, nothing to do.
 */

/**
 * The module id the host files these items under; the by-line is `TRACKER_NOTICES_BY`. Not an
 * agent speaking, so the row says "Tracker · needs you", never "… says" (`byLine` in `inbox.ts`).
 */
export const TRACKER_NOTICES_MODULE = 'kehikko.trackers'
export const TRACKER_NOTICES_BY = 'Tracker'

/** What a notice of a ref no space names says for its place, before the tracker's host. */
export const NOT_IN_AN_EPIC = 'Not in any space'

/** The tracker's host an item id names (`itemId`: `<tracker>:<host>/<repo>…`); null for a hashed one. */
export function noticeHostOf(id: string): string | null {
  const m = /^(?:github|gitlab):([^/\s]+)\//.exec(id)
  return m ? m[1]! : null
}

/** A notice's place in words when no space names its ref: "Not in any space · gitlab.example.org". */
export function notInAnEpic(id: string): string {
  const host = noticeHostOf(id)
  return host ? `${NOT_IN_AN_EPIC} · ${host}` : NOT_IN_AN_EPIC
}

export const NOTICE_EVENTS = [
  'review-requested',
  'changes-requested',
  'approved',
  'commented',
  'merged',
  'closed',
  'reopened',
  'pushed',
] as const
export type NoticeEvent = (typeof NOTICE_EVENTS)[number]

/* ---- the setting ---- */

/** `roles`: only where the person has a role. `epics`: that, and every ref an epic of the project names. */
export type NoticeScope = 'roles' | 'epics'

export interface NoticeSettings {
  on: boolean
  scope: NoticeScope
  events: Record<NoticeEvent, boolean>
  /** Also items where the person has a role that no epic of the project names. On by default. */
  outside: boolean
}

export const DEFAULT_NOTICES: NoticeSettings = {
  on: true,
  scope: 'roles',
  outside: true,
  events: Object.fromEntries(NOTICE_EVENTS.map((one) => [one, true])) as Record<NoticeEvent, boolean>,
}

/** The Settings section's words. */
export const NOTICE_WORDS = {
  title: 'Tracker notices',
  lead: 'A line in the Inbox when something happens on an issue, merge request or pull request: one line per item, updated as more happens. Your own actions are never told.',
  on: 'Tell me in the Inbox',
  outside: "Tell me about my items that aren't in any space",
  untracked: 'Not tracked',
  untrackedLead: 'Items you said not to track. Kehikot tells you nothing more about them in this project.',
  retrack: 'Track again',
  scopes: {
    roles: 'Only where I have a role (author, assignee or reviewer)',
    epics: 'Also everything my spaces name',
  } satisfies Record<NoticeScope, string>,
  events: {
    'review-requested': 'My review is asked for',
    'changes-requested': 'Changes are requested',
    approved: 'Approved',
    commented: 'Somebody else comments or reviews',
    merged: 'Merged',
    closed: 'Closed',
    reopened: 'Reopened',
    pushed: 'New commits on a change I review',
  } satisfies Record<NoticeEvent, string>,
  needs: 'A review asked of you, and changes asked of yours, need you until they are done. The rest are told as finished.',
} as const

/**
 * A change to the setting, read strictly: an unknown key or a value of the
 * wrong kind refuses the whole change. Absent keys keep what `was` has.
 */
export function noticesPatched(was: NoticeSettings, raw: unknown): NoticeSettings | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const body = raw as Record<string, unknown>
  for (const key of Object.keys(body)) if (!['on', 'scope', 'events', 'outside'].includes(key)) return null
  if (body.on !== undefined && typeof body.on !== 'boolean') return null
  if (body.outside !== undefined && typeof body.outside !== 'boolean') return null
  if (body.scope !== undefined && body.scope !== 'roles' && body.scope !== 'epics') return null
  let events = was.events
  if (body.events !== undefined) {
    const given = body.events as Record<string, unknown> | null
    if (!given || typeof given !== 'object' || Array.isArray(given)) return null
    events = { ...events }
    for (const [key, value] of Object.entries(given)) {
      if (!(NOTICE_EVENTS as readonly string[]).includes(key) || typeof value !== 'boolean') return null
      events[key as NoticeEvent] = value
    }
  }
  return {
    on: (body.on as boolean | undefined) ?? was.on,
    scope: (body.scope as NoticeScope | undefined) ?? was.scope,
    events,
    outside: (body.outside as boolean | undefined) ?? was.outside,
  }
}

/** What is stored, read leniently: anything unreadable is the default. */
export function noticesStored(raw: unknown): NoticeSettings {
  return noticesPatched(DEFAULT_NOTICES, raw) ?? DEFAULT_NOTICES
}

/* ---- facts, and what changed between two of them ---- */

/** What is kept of a row between readings: only what an event is read from. */
export interface Facts {
  kind: 'issue' | 'change'
  state: TrackerRow['state']
  /** Reviewer states by login, lower case. Absent when the tracker did not say who reviews. */
  reviewers?: Record<string, ReviewerState>
  review?: TrackerRow['review']
  activity?: { login: string; at: string; kind: LastActivityKind; mine?: boolean }
  pushAt?: string
  /** Absent when who the person is was not known. */
  roles?: MyRole[]
  updatedAt?: string
  /**
   * A change's last finished CI verdict: `passed` or `failed`, carried over while a new pipeline runs;
   * `none` while none has finished. Absent on an issue and on a record from before it, which tells nothing.
   * What agents are told "CI failed" or "CI passes again" from (`trackerNews.ts`).
   */
  ci?: 'passed' | 'failed' | 'none'
  /** A change's head commit, that head's pipeline, and the person's latest review: why a review is asked again (`reviewAgain.ts`). */
  head?: string
  pipeline?: PipelineState
  reviewed?: Reviewed
}

/** One thing that happened, as kept on the item until it is put away. */
export interface Happening {
  kind: NoticeEvent
  /** Who did it, by login; absent when the tracker did not say. */
  by?: string
  /** Their display name, when the row carried one. */
  name?: string
  /** When the host noticed it. */
  at: number
  /** A comment's place on a change's diff, when the reading said (protocol 2.67.0). */
  path?: string
  line?: number
  /** How many commits a push added, when the reading said (protocol 2.67.0). */
  commits?: number
  /** On `commented`: it was a review submitted, not a comment. */
  review?: true
  /** On `commented`: the tracker says an automated account wrote it (protocol 2.111.0). Never guessed from a name. */
  bot?: true
}

/** A deep adoption shares a storage key with its enclosing part. Keep its exact path
 * as long as that space still holds this ref. Older records know only the key. */
export type NoticeOwner = (previous?: string[]) => string[]

/**
 * Where a tracker item is: its forge, project path, number and page. What pressing its Inbox item
 * picks (`ref`) or opens (`url`, through the host's own safe open). Read back by the page at
 * `GET /host/inbox/link`; absent on a record from before it, until the next reading.
 */
export interface NoticeLink {
  reviewRequested?: true
  ref: string
  tracker: TrackerRow['tracker']
  host: string
  repo: string
  number: number
  kind: TrackerRow['kind']
  url: string
  title: string
  /** A change's own branch, when the reading said: what an adoption's suggestion and finder match by. */
  branch?: string
}

/** The link of a row, as a notice keeps it. */
export function linkOf(row: TrackerRow): NoticeLink {
  return {
    ref: row.ref,
    tracker: row.tracker,
    host: row.host,
    repo: row.repo,
    number: row.number,
    kind: row.kind,
    url: row.url,
    title: row.title,
    ...(row.headBranch ? { branch: row.headBranch } : {}),
  }
}

/** The record of one tracker item between readings. */
export interface Seen {
  id: string
  ref: string
  title: string
  /** Where it is (`NoticeLink`); absent on a record from before it. */
  link?: NoticeLink
  /** Whose it is — its author's name or login — when that is somebody other than the person. */
  author?: string
  /** The epic naming the ref, when one does. */
  epic?: string
  space?: string[]
  facts: Facts
  /** What happened since the person last put the item away. */
  events: Happening[]
  /** When the latest event was noticed: the Inbox item's `since`. */
  since: number | null
  /** When these facts were taken. */
  at: number
  /**
   * Comments by automated accounts on it that tracker news to agents has not told yet: held back
   * while no report with people's news goes out to its space, and said in the next one that does
   * (`src/shared/trackerNews.ts`). Absent: none waiting.
   */
  quiet?: QuietBot[]
}

/** One automated account's comments on an item, not told yet: who, and how many. */
export interface QuietBot {
  by: string
  name?: string
  count: number
}

export const EVENTS_MAX = 40

const lower = (login: string) => login.toLowerCase()
const same = (a: string | null | undefined, b: string | null | undefined) =>
  typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase()

/** A change's CI verdict now (`Facts.ci`): a finished pipeline's, else the last one's. */
export function ciOf(row: Pick<TrackerRow, 'kind' | 'pipeline'>, was?: Facts): Facts['ci'] {
  if (row.kind !== 'change') return undefined
  const pipeline: PipelineState | undefined = row.pipeline
  if (pipeline === 'success') return 'passed'
  if (pipeline === 'failed') return 'failed'
  return was?.ci ?? 'none'
}

/** What is kept of a row; `was`, the facts last kept, carries what a row alone does not say (`ci`, `reviewed`). */
export function factsOf(row: TrackerRow, was: Facts | undefined, me: string | null): Facts {
  const ci = ciOf(row, was)
  const reviewed = reviewedBy(row, me, was?.reviewed)
  return {
    kind: row.kind,
    state: row.state,
    ...(row.reviewers ? { reviewers: Object.fromEntries(row.reviewers.map((r) => [lower(r.login), r.state])) } : {}),
    ...(row.review ? { review: row.review } : {}),
    ...(row.lastActivity
      ? {
          activity: {
            login: row.lastActivity.login,
            at: row.lastActivity.at,
            kind: row.lastActivity.kind,
            ...(row.lastActivity.mine !== undefined ? { mine: row.lastActivity.mine } : {}),
          },
        }
      : {}),
    ...(row.lastPushAt ? { pushAt: row.lastPushAt } : {}),
    ...(row.myRoles ? { roles: [...row.myRoles] } : {}),
    ...(row.updatedAt ? { updatedAt: row.updatedAt } : {}),
    ...(ci ? { ci } : {}),
    ...(row.headSha ? { head: row.headSha } : {}),
    ...(row.pipeline ? { pipeline: row.pipeline } : {}),
    ...(reviewed ? { reviewed } : {}),
  }
}

/** One item however its ref is spelled: GitHub numbers are shared by issues and pull requests. */
export function itemId(row: Pick<TrackerRow, 'tracker' | 'host' | 'repo' | 'kind' | 'number'>): string {
  const whole = `${row.tracker}:${row.host}/${row.repo}${row.tracker === 'github' ? '#' : row.kind === 'change' ? '!' : '#'}${row.number}`
  if (whole.length <= LIMITS.ACTIVITY_ID) return whole
  /* A deep GitLab path: kept unique by a hash of the whole, readable by its end. */
  let h = 0x811c9dc5
  for (let i = 0; i < whole.length; i += 1) h = Math.imul(h ^ whole.charCodeAt(i), 0x01000193) >>> 0
  const tail = whole.slice(-(LIMITS.ACTIVITY_ID - 10))
  return `${h.toString(36).padStart(8, '0')}:${tail}`.slice(0, LIMITS.ACTIVITY_ID)
}

const time = (at: string | null | undefined): number => {
  const t = at ? Date.parse(at) : NaN
  return Number.isFinite(t) ? t : 0
}

/** The display name the row carries for a login (protocol 2.10.0 `people`), when it does. */
function nameOf(row: TrackerRow, login: string): string | undefined {
  const people = row.people
  if (!people) return undefined
  const one = people[login] ?? Object.entries(people).find(([key]) => same(key, login))?.[1]
  return one?.name?.trim() || undefined
}

/** Whose the item is, by name where the row carries one: absent when unknown or the person's own. */
export function authorOf(row: TrackerRow, me: string | null): string | undefined {
  const login = row.authorLogin ?? undefined
  if (row.myRoles?.includes('author') || (login && me !== null && same(login, me))) return undefined
  if (!login) return row.author?.trim() || undefined
  return nameOf(row, login) || row.author?.trim() || login
}

/** Whether the person has any role on the item, before or now. */
export function hasRole(was: Seen | undefined, row: TrackerRow): boolean {
  return Boolean(row.myRoles?.length || was?.facts.roles?.length)
}

const REVIEWING: readonly MyRole[] = ['reviewer-asked', 'reviewer-done']

/**
 * What happened to one item between the facts last seen (`was`) and the row
 * just read, leaving out what the person (`me`, their login on the row's
 * tracker; null when not known) did themselves.
 *
 * `lastAt` is when the project was last read, or null for its first reading,
 * which tells nothing. An item not seen before tells only that the person's
 * review was asked for, and only when the item moved since the last reading.
 */
export function happenings(
  was: Seen | undefined,
  row: TrackerRow,
  me: string | null,
  now: number,
  lastAt: number | null,
  /** `anyPush`: new commits on any change, not only one the person reviews (what agents are told). */
  options: { anyPush?: boolean } = {},
): Happening[] {
  if (lastAt === null) return []
  const mine = (login: string | undefined) => login !== undefined && me !== null && same(login, me)
  const by = (login: string | undefined): Pick<Happening, 'by' | 'name'> =>
    login === undefined ? {} : { by: login, ...(nameOf(row, login) ? { name: nameOf(row, login)! } : {}) }
  const out: Happening[] = []

  if (!was) {
    const moved = Math.max(time(row.updatedAt), time(row.lastActivity?.at))
    if (row.state === 'open' && row.myRoles?.includes('reviewer-asked') && moved > lastAt) {
      out.push({ kind: 'review-requested', at: now })
    }
    return out
  }

  const facts = was.facts
  const activity = row.lastActivity
  const actor = activity && !activity.mine && !mine(activity.login) ? activity.login : undefined
  const reviewed = new Set<string>()

  /* Reviews, reviewer by reviewer where the tracker says; else the change's own review state. */
  if (row.reviewers && facts.reviewers) {
    for (const r of row.reviewers) {
      if (mine(r.login)) continue
      const before = facts.reviewers[lower(r.login)]
      if (before === r.state) continue
      const kind: NoticeEvent | null =
        r.state === 'approved' ? 'approved' : r.state === 'changes' ? 'changes-requested' : r.state === 'commented' ? 'commented' : null
      if (!kind) continue
      out.push({ kind, ...by(r.login), at: now, ...(kind === 'commented' ? { review: true as const } : {}) })
      reviewed.add(lower(r.login))
    }
  } else if (row.review !== facts.review && (row.review === 'approved' || row.review === 'changes-requested')) {
    const self = activity?.kind === 'review' && (activity.mine === true || mine(activity.login))
    if (!self) {
      const who = activity?.kind === 'review' ? actor : undefined
      out.push({ kind: row.review === 'approved' ? 'approved' : 'changes-requested', ...by(who), at: now })
      if (who) reviewed.add(lower(who))
    }
  }

  /* The person's review asked for, by their role (`stillAsked` in server/trackers/roles.ts): asked, or their verdict
     left behind by a push since (#745) — asked again. The same rule `stillTrue` keeps the item by. */
  const askedNow = Boolean(row.myRoles?.includes('reviewer-asked'))
  const askedWas = Boolean(facts.roles?.includes('reviewer-asked'))
  if (row.state === 'open' && askedNow && !askedWas) out.push({ kind: 'review-requested', at: now })

  /* Merged, closed, reopened — not when the person did it. */
  if (row.state !== facts.state) {
    const self = activity?.kind === 'state' && (activity.mine === true || mine(activity.login))
    if (!self) {
      const kind: NoticeEvent = row.state === 'merged' ? 'merged' : row.state === 'closed' ? 'closed' : 'reopened'
      out.push({ kind, ...by(activity?.kind === 'state' ? actor : undefined), at: now })
    }
  }

  /* Somebody else commented or reviewed: the latest activity moved, and is not the person's. */
  if (activity && (activity.kind === 'comment' || activity.kind === 'review')) {
    const after = facts.activity ? time(facts.activity.at) : was.at
    const known = activity.mine === false || (activity.mine === undefined && me !== null && !mine(activity.login))
    if (time(activity.at) > after && known && !(activity.kind === 'review' && reviewed.has(lower(activity.login)))) {
      const place = activity.kind === 'comment' && activity.path ? { path: activity.path, ...(activity.line ? { line: activity.line } : {}) } : {}
      out.push({
        kind: 'commented',
        ...by(activity.login),
        at: now,
        ...place,
        ...(activity.kind === 'review' ? { review: true as const } : {}),
        ...(activity.kind === 'comment' && activity.bot === true ? { bot: true as const } : {}),
      })
    }
  }

  /* New commits on a change the person reviews, pushed by somebody else. */
  if (row.kind === 'change' && row.lastPushAt && facts.pushAt && time(row.lastPushAt) > time(facts.pushAt)) {
    const reviewing = [...(row.myRoles ?? []), ...(facts.roles ?? [])].some((one) => REVIEWING.includes(one))
    const self = (activity?.kind === 'commit' && (activity.mine === true || mine(activity.login))) || mine(row.authorLogin ?? undefined)
    const pushed = activity?.kind === 'commit' && time(activity.at) > time(facts.pushAt) && activity.commits ? { commits: activity.commits } : {}
    if ((reviewing || options.anyPush) && !self) out.push({ kind: 'pushed', ...by(activity?.kind === 'commit' ? activity.login : undefined), at: now, ...pushed })
  }

  return out
}

/**
 * Events that asked something of the person, kept only while that is still
 * true: their review while it is still asked and the item open; changes asked
 * while that reviewer still asks them (or the change's review still says so).
 */
export function stillTrue(events: readonly Happening[], facts: Facts): Happening[] {
  return events.filter((one) => {
    if (one.kind === 'review-requested') return facts.state === 'open' && Boolean(facts.roles?.includes('reviewer-asked'))
    if (one.kind === 'changes-requested') {
      if (facts.state !== 'open') return false
      if (facts.reviewers && one.by) return facts.reviewers[lower(one.by)] === 'changes'
      return facts.review === 'changes-requested' || Object.values(facts.reviewers ?? {}).includes('changes')
    }
    return true
  })
}

/* ---- the item ---- */

/** "mona", "mona and bob", "mona, bob and carol", "mona, bob and 2 others". */
export function namesSaid(events: readonly Happening[]): string {
  const names: string[] = []
  const had = new Set<string>()
  for (const one of events) {
    if (!one.by || had.has(lower(one.by))) continue
    had.add(lower(one.by))
    names.push(one.name ?? one.by)
  }
  if (names.length <= 1) return names[0] ?? ''
  if (names.length === 2) return `${names[0]} and ${names[1]}`
  if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]}`
  return `${names[0]}, ${names[1]} and ${names.length - 2} others`
}

const withBy = (words: string, events: readonly Happening[]) => {
  const who = namesSaid(events)
  return who ? `${words} by ${who}` : words
}

/** The phrases of an item's events, most pressing first. `again`: the review a push asks the person to give again. */
export function phrases(events: readonly Happening[], again: Reviewed | null = null): string[] {
  const of = (kind: NoticeEvent) => events.filter((one) => one.kind === kind)
  const out: string[] = []
  if (of('changes-requested').length) out.push(withBy('changes requested', of('changes-requested')))
  if (of('review-requested').length) out.push(again ? againSaid(again) : 'review requested from you')
  if (of('approved').length) out.push(withBy('approved', of('approved')))
  /* Of merged, closed and reopened, only where it ended up. */
  const states = events.filter((one) => one.kind === 'merged' || one.kind === 'closed' || one.kind === 'reopened')
  const last = states[states.length - 1]
  if (last) out.push(withBy(last.kind, [last]))
  const comments = of('commented')
  const one = comments.length === 1 ? comments[0]! : null
  if (one?.path && one.by) {
    /* "mona commented on line 42 of api.ts": where, when the reading said. */
    const file = one.path.split('/').filter(Boolean).at(-1) ?? one.path
    out.push(`${one.name ?? one.by} commented ${one.line ? `on line ${one.line} of ${file}` : `on ${file}`}`)
  } else if (comments.length) {
    const who = namesSaid(comments)
    const said = comments.length === 1 ? 'a new comment' : `${comments.length} new comments`
    out.push(who ? `${said} from ${who}` : said)
  }
  const pushes = of('pushed')
  const push = pushes.length === 1 ? pushes[0]! : null
  if (push?.commits) {
    /* "ali pushed 3 commits", or "3 new commits" when who is not known. */
    const count = `${push.commits} ${push.commits === 1 ? 'commit' : 'commits'}`
    out.push(push.by ? `${push.name ?? push.by} pushed ${count}` : `${push.commits} new ${push.commits === 1 ? 'commit' : 'commits'}`)
  } else if (pushes.length && !again) out.push('new commits')
  return out
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)

/** Where the person's re-review of an item starts: what changed since their review. Null when none is asked. */
export function againLink({ link, facts }: Seen): string | null {
  const again = reviewedBefore(facts)
  return again && link ? againUrl(link.tracker, link.url, again, facts.head) : null
}

/**
 * The Inbox item for one tracker item, or null when nothing is left to tell.
 * Events the setting does not want are left out; what asked something of the
 * person and is no longer true is left out.
 */
export function noticeItem(seen: Seen, settings: NoticeSettings): (ActivityItem & { action?: 'review' }) | null {
  if (!settings.on) return null
  /* An item no epic names, when the person asked not to hear of those. */
  if (!seen.epic && settings.outside === false) return null
  const events = stillTrue(seen.events, seen.facts).filter((one) => settings.events[one.kind])
  if (!events.length || seen.since === null) return null
  const review = events.some((one) => one.kind === 'review-requested')
  const needs = review || (seen.facts.roles?.includes('author') && events.some((one) => one.kind === 'changes-requested'))
  const good = events.some((one) => one.kind === 'approved' || one.kind === 'merged')
  const again = review ? reviewedBefore(seen.facts) : null
  /* "!4454 by mona · review requested from you": which change, whose, and what happened. */
  const label = clip(`${seen.ref}${seen.author ? ` by ${seen.author}` : ''} · ${phrases(events, again).join(' · ')}`, LIMITS.ACTIVITY_LABEL)
  return {
    id: seen.id,
    state: needs ? 'attention' : 'done',
    label,
    ...(again || seen.title ? { detail: clip([...(again ? [againFacts(again, seen.facts)] : []), ...(seen.title ? [seen.title] : [])].join(' · '), LIMITS.ACTIVITY_DETAIL) } : {}),
    ...(again ? { event: REVIEW_AGAIN.id } : {}),
    priority: needs || good ? 'normal' : 'low',
    refs: [seen.ref],
    ...(review && seen.link?.kind === 'change' && seen.link.url ? { action: 'review' as const } : {}),
    ...(seen.epic ? { place: { epic: seen.epic, ...(seen.space ? { space: seen.space, parts: seen.space.slice(1, 2) } : {}) } } : {}),
    since: seen.since,
  }
}
