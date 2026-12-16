import { fetchTrackerImage, shownAddress, type CliBytes, type ImageFetch } from './images.ts'
import { spawnBytes } from '../git/feedback.ts'
import {
  LIMITS,
  readTrackerRef,
  trackerScopeOf,
  spellTrackerRef,
  trackerSourceSchema,
  type TrackerColumns,
  type TrackerImage,
  type TrackerImageRefusal,
  type TrackerMissing,
  type TrackerReading,
  type TrackerRefreshResult,
  type TrackerRow,
  type TrackerSignal,
  type TrackerSource,
} from 'kehikot-module-protocol'

import type { Runner } from '../git/feedback.ts'
import { epicsIn, listEpics, readParts } from '../projects/holdings.ts'
import { epicOwnRefs, projectRefs, refsOf } from './spaceRefs.ts'
import type { EpicPlace } from '../../src/shared/trackerNews.ts'
import { flushingNow, Later } from '../base/quietWrites.ts'
import { loadReadingFile, ReadingWriter } from './shelf.ts'
import { closerLink, withContributors, type Adapter, type Me } from './common.ts'
import { githubAdapter } from './github.ts'
import { branchesOn, columnsOn, gitlabAdapter } from './gitlab.ts'
import { Peeks } from './peek.ts'
import { editTrackers, nextStep, startFresh, type Edit, type Edited } from './edit.ts'
import { withRoles } from './roles.ts'
import { withStacks } from './stacks.ts'
import { VERSION, type FileStored, type Stored, type StoredBoards, type StoredBranches } from './stored.ts'
import { detailCurrent, detailVersion } from './itemDetail.ts'
import { EVERY_DEFAULT, listSources, readConfig, remotesNamed, refAt, remotesOf, rowKeys, sourceKey, sourcesOf, type Source, type TrackerConfig } from './sources.ts'
import { readSince, type ReadSince } from '../../src/shared/trackerAge.ts'
import { MODE_REFUSED, NO_SOURCE_SAID, trackerModeOf, type TrackerListing, type TrackerMode } from '../../src/shared/trackerSources.ts'
import { spaceStore } from '../base/spaceStore.ts'
import { writtenReads } from '../../src/shared/trackerReads.ts'
import { basename } from 'node:path'
import { because } from '../base/traffic.ts'
import { identity, rowIdentity } from './identity.ts'
import { boardKey, boardsAfter, branchesAfter, keptRows, mergeRows, notFoundAfter, readOutcome, sourcesAfter, trimToReads, wantedIdentities } from './merge.ts'
import { detailFor, planRead, WHOLE_EVERY_MS, type ReadBy, type ReadPlan } from './readPlan.ts'
import { readBoards, readBranches, readDetail, readSources, type Fetched } from './readSources.ts'

/** Why a tracker read is made, for the record of traffic: whose project and how much of it. */
export function trackerReason(root: string, scope: Scope): string {
  const what = 'refs' in scope ? `${scope.refs.length} ref${scope.refs.length === 1 ? '' : 's'}` : wholeProject(scope) ? 'whole project' : `space ${scope.space.join('/')}`
  return `tracker read: ${basename(root)} (${what})`
}

/**
 * The host's one tracker reading per project, and the only thing in Kehikot
 * that reads GitHub or GitLab for a module.
 *
 * ## Where it is kept
 *
 * In memory, and in one file: `<project>/.kehikot/host/tracker-reading.json`,
 * spelled with `hostPath` beside the project's other host files (`shelf.ts`).
 * It is a cache of what the trackers said — nothing is lost by deleting it —
 * so the host writes a `.gitignore` line for it beside it, the way a module
 * marks its own cache. It is loaded off the loop when the project is first
 * asked about (`Trackers.ready`); until then the reading is empty, no read
 * starts before it has loaded, and its landing is told like a read's.
 *
 * ## Never waits on a tracker to answer a module
 *
 * `get` answers at once from what is held. A ref nobody has read yet comes back
 * `pending` and is kept among the asked; the next read the project's mode
 * allows (`refusal`: the schedule's tick, the person's Refresh all) reads it.
 * A ref an agent names is kept apart (`agentAsked`) and read only while it is in
 * one of the project's own sources (`Asker`).
 * The one question that starts a read is a module asking the detail of exactly
 * one ref, the item somebody has open, and only within `#look`'s limits. When a
 * read lands, `told` is called with the new signal and the host puts it in
 * `context.tracker` for every page standing in the project. Startup reads
 * nothing: a project nobody has read is read by the tick `FIRST_LOOK_MS` after
 * somebody first looks at it.
 *
 * ## One read at a time per project
 *
 * Two presses are one read. A refresh asked for while a whole-project read is
 * running joins it; a narrower one waits for it and then reads what it asked
 * for. While any read runs, the previous reading stays served and the signal
 * says `refreshing`.
 *
 * ## Boards
 *
 * Beside the rows, each source's boards and their columns (`boards`), for
 * `tracker.columns` and for placing a GitLab issue, which says only its labels.
 * A GitHub read brings the boards its items are on; a GitLab source's boards
 * are one more call on a whole read. A whole read replaces a listed source's
 * boards; a narrower one adds to them. When a tracker would not show its
 * boards (GitHub without `read:project`), the source holds the sentence saying
 * so and no boards, and the rows have no `column` — the reading itself is not
 * failed by it.
 *
 * ## Who I am, and my roles
 *
 * Each row carries `myRoles` (protocol 2.7.0): the person's roles on it,
 * worked out from who they are on its tracker host — asked of the adapter
 * (`gh api user`, `glab api user`), once per host, kept `ME_KNOWN_MS` when
 * known and `ME_UNKNOWN_MS` when not — over the whole reading on every read.
 * When who they are is not known the rows have no `myRoles` (never guessed),
 * and the tracker sources panel says why in one sentence (`peopleNote`), as it
 * does when a tracker would not say who reviews (an older GitLab). The same
 * login says whether a row's last activity was theirs (`lastActivity.mine`,
 * 2.8.0); unknown, `mine` is absent.
 *
 * ## Stacks
 *
 * A change's `stack` (2.8.0) is worked out over the whole reading on every
 * read, open changes only (`withStacks` in `stacks.ts`).
 *
 * ## A read costs what changed
 *
 * A project of two thousand items where five changed was read whole every
 * fifteen minutes: eight pages of fifty issues and fifty pull requests and every
 * named ref again, about 1.5 MB and nine `gh` runs each time. Now each source is
 * probed first (`Adapter.changed`, one conditional request; a 304 costs nothing
 * against the limit), and when nothing moved since the last clean listing there
 * is no listing. When something did, the listing asks only what changed since
 * (`ListHow.since`, the default `reads`) — since the earlier of when the last listing
 * started and the newest item it saw in the tracker's own clock, less an overlap, so an
 * item made while a read ran is never skipped (#407). A ref somebody names is read again by
 * name only when this read cannot vouch for it (`readAgain`): never read, an open
 * change whose CI was still running (`checking`), or a read that is not of what
 * changed — and not even then when it is a closed item older than the source
 * reads. Whole reads: the first, after `reads` changed, once per
 * `WHOLE_EVERY_MS` (deleted and moved items say nothing in a list of changes),
 * and the person's Refresh all, which also reads every named ref.
 *
 * ## A failure blanks nothing
 *
 * A source that fails keeps the rows it gave last time, each with its own
 * `readAt`, and the source carries the sentence saying why it is not newer.
 * Another source's failure never touches it.
 */

/** How many of each kind a listed source's listing reads. A module's number, measured there. */
export const LIST_LIMIT = 400
/** How soon after somebody first looks at a project nobody has read the schedule's tick reads it. */
const FIRST_LOOK_MS = 1000
/**
 * An item somebody has open (a module asking the detail of exactly one ref, `Trackers.#look`) is read
 * at once rather than at the next tick, which may be an hour away; so is the one item whose text an
 * agent asks and the reading does not hold (`readOne`), out of the same budget: at most once per ref in
 * `LOOK_REF_MS`, at most `LOOK_CAP` such reads across every project in `LOOK_WINDOW_MS`, once per
 * version of a ref's detail, and never when the project's trackers are off.
 */
export const LOOK_REF_MS = 60_000
export const LOOK_CAP = 10
export const LOOK_WINDOW_MS = 60_000
/** Why an agent's refresh of the refs it named was not read (`Trackers.#agentNamed`), in the sentence it is told. */
export const AGENT_REFRESH_REFUSED = {
  recent: 'Those were read less than a minute ago, so they were not read again. What was read is shown.',
  cap: 'Ten reads of single items were started in the last minute, across every project, so this one was not. What was last read is shown; ask again in a minute.',
} as const
/** How long an agent's question waits for the one item it had read (`readOne`). */
export const READ_ONE_MS = 10_000

/** Whether a question had its one item read (`#look`): the read to wait for, or why there is none. */
type Looked = { ok: true; landed: Promise<unknown> } | { ok: false; why: 'off' | 'tried' | 'recent' | 'cap' }

/**
 * What came of an agent asking the text of one item (`readOne`): held already, read now, still being
 * read, not read for a limit (`recent`: this ref, less than a minute ago; `cap`: every project's ten a
 * minute; `tried`: at this version, and it did not come), off, its source failing (`why`), nothing the
 * tracker has, no source to look it up in, or a repository that is none of the project's (`elsewhere`).
 */
export interface ReadOne {
  outcome: 'held' | 'read' | 'slow' | 'recent' | 'cap' | 'tried' | 'off' | 'failed' | 'gone' | 'unknown' | 'elsewhere' | 'pending'
  why?: string
}
/** How long a project counts as looked at after its last question, for the schedule. */
const LOOKED_AT_MS = 30 * 60_000
/** How long who the person is on a tracker host is believed. */
const ME_KNOWN_MS = 12 * 60 * 60_000
/** How long a failure to say who they are is believed before asking again. */
const ME_UNKNOWN_MS = 30 * 60_000
export { WHOLE_EVERY_MS }
/**
 * The most often a project's reading is written: a change is written at once when none was this long ago,
 * else at the end of it, and on the way out (`quietWrites.ts`). Only a reading that changed apart from its
 * times is written (`ReadingWriter`), off the loop's path.
 */
export const READING_SAVE_MS = 3 * 60_000

const empty = (): Stored => ({ version: VERSION, at: null, fullAt: null, sources: [], rows: [], asked: [], detailed: [], agentAsked: [], agentDetailed: [], notFound: [], boards: [], branches: [] })

/**
 * The project's stored reading, or an empty one — a broken cache is a cache to rebuild, not a verdict to keep —
 * and the writer that knows what the file holds, so the same is not written again.
 */
export async function loadReading(projectPath: string, log: (line: string) => void = () => {}): Promise<{ stored: Stored; writer: ReadingWriter }> {
  const writer = new ReadingWriter(projectPath, log)
  const stored = await loadReadingFile(projectPath)
  if (!stored) return { stored: empty(), writer }
  /* Linked again on the way in: a file written before the links were worked
     out over the whole reading is put right without waiting for a read. */
  const held = { ...stored, ...keptApart(stored), rows: backLinked(stored.rows) }
  writer.loaded(held)
  return { stored: held, writer }
}

/**
 * The refs a reading keeps, by whose asking. A file from before agents' refs were kept apart does not
 * say who named any of them, so they are all held to an agent's rule: read while in the project's own
 * sources, and otherwise answered as they were last read. A module that names one again makes it its
 * own (`#answer`).
 */
function keptApart(file: FileStored): Pick<Stored, 'asked' | 'detailed' | 'agentAsked' | 'agentDetailed'> {
  if (file.agentAsked === undefined) return { asked: [], detailed: [], agentAsked: file.asked, agentDetailed: file.detailed }
  return { asked: file.asked, detailed: file.detailed, agentAsked: file.agentAsked, agentDetailed: file.agentDetailed ?? [] }
}

export { rowIdentity }

/**
 * A reading's rows by identity, made once per set of rows (#611). Every question about a ref (a notice's refs on each
 * read of the board, whose turn a step is, `get`) built this map of every row again: for 2,000 rows and thirty
 * notices, sixty thousand entries per read of the board. A read that lands replaces `rows` with a new array, so the
 * map is made again then and never goes stale. Callers only read it.
 */
const indexed = new WeakMap<readonly TrackerRow[], ReadonlyMap<string, TrackerRow>>()
export function rowsById(rows: readonly TrackerRow[]): ReadonlyMap<string, TrackerRow> {
  let byId = indexed.get(rows)
  if (!byId) indexed.set(rows, (byId = new Map(rows.map((row) => [rowIdentity(row), row]))))
  return byId
}

/** A reading's rows without their detail, made once per set of rows, as `rowsById` is. Callers only read it. */
const summarized = new WeakMap<readonly TrackerRow[], TrackerRow[]>()
function summaries(rows: readonly TrackerRow[]): TrackerRow[] {
  let out = summarized.get(rows)
  if (!out) {
    /* In identity order, as the whole project was answered before (`rowsById`'s values). */
    out = [...rowsById(rows).values()].map(({ detail: _, ...row }) => row)
    summarized.set(rows, out)
  }
  return [...out]
}

/**
 * Give each issue the changes in the reading that declare it, and say it was
 * closed by a merge when one of them merged (Jalez/kehikko#38).
 *
 * Over the WHOLE reading, every time rows are merged into it, and not over the
 * rows of one read: an issue and the change that delivers it are often read by
 * different reads — one in a listing, the other by name — and an issue read
 * again by name arrives from GitLab with no links at all. Worked out per read,
 * the link exists only when both happened to arrive together.
 *
 * A change's own `closes` is the claim; `closed-by` is its mirror. So a mirror
 * naming a held change that no longer makes the claim is taken off — but only
 * when that change was read after the issue, since otherwise the link is the
 * tracker's own newer word about the issue (GitHub hands an issue its closers).
 * A link to a change the reading does not hold is left alone: nothing here
 * can say it is wrong.
 */
function backLinked(rows: TrackerRow[]): TrackerRow[] {
  /* Refs are spelled per source, so `#12` is only itself within one. */
  const within = (row: TrackerRow, ref: string) => `${sourceKey(row)}|${ref}`
  /* And the changes that are only part of an issue, as its `contributedBy`
     (protocol 2.26.0): over the whole reading for the same reason, after the
     closers, so that a change that closes the issue is not also one of them. */
  return withContributors(closedByDeclarers(rows, within), within)
}

function closedByDeclarers(rows: TrackerRow[], within: (row: TrackerRow, ref: string) => string): TrackerRow[] {
  const changes = new Map<string, TrackerRow>()
  const declarers = new Map<string, TrackerRow[]>()
  for (const one of rows) {
    if (one.kind !== 'change') continue
    changes.set(within(one, one.ref), one)
    for (const link of one.links) {
      if (link.relation === 'closes') declarers.set(within(one, link.ref), [...(declarers.get(within(one, link.ref)) ?? []), one])
    }
  }
  return rows.map((one) => {
    if (one.kind !== 'issue') return one
    const by = declarers.get(within(one, one.ref)) ?? []
    const declaring = new Set(by.map((d) => d.ref))
    const withdrawn = one.links
      .filter((link) => link.relation === 'closed-by' && !declaring.has(link.ref))
      .map((link) => changes.get(within(one, link.ref)))
      .filter((change): change is TrackerRow => change !== undefined && change.readAt > one.readAt)
    const known = new Set(one.links.map((l) => l.ref))
    const added = by.filter((d) => !known.has(d.ref))
    const merged = by.some((d) => d.state === 'merged')
    /* Where a declaring change stands now, over what the link was read with: a change that was open
       when the issue was read and has merged since says merged on the link too (protocol 2.100.0). */
    const standing = new Map(by.map((d) => [d.ref, d]))
    const stale = (l: TrackerRow['links'][number]) => {
      const d = l.relation === 'closed-by' ? standing.get(l.ref) : undefined
      if (!d) return false
      const now = closerLink(l.ref, d)
      return now.state !== l.state || now.draft !== l.draft
    }
    const restated = one.links.some(stale)
    if (!withdrawn.length && !added.length && !restated && (!merged || one.closedByMerge === true)) return one
    const gone = new Set(withdrawn.map((c) => c.ref))
    const { closedByMerge: was, ...rest } = one
    /* True when a declarer merged. Never false from this alone: a change
       outside the reading may be the one that closed it. And when the merged
       change it rested on has withdrawn, it is unknown again, not still true. */
    const closedByMerge = merged ? true : withdrawn.some((c) => c.state === 'merged') ? undefined : was
    return {
      ...rest,
      links: [
        ...one.links.filter((l) => !gone.has(l.ref)).map((l) => (stale(l) ? closerLink(l.ref, standing.get(l.ref)!) : l)),
        ...added.map((d) => closerLink(d.ref, d)),
      ].slice(0, LIMITS.TRACKER_LINKS),
      ...(closedByMerge !== undefined ? { closedByMerge } : {}),
    }
  })
}

/** A sentence cut to what a reason may be. */
const clip = (text: string) => (text.length > LIMITS.REASON ? `${text.slice(0, LIMITS.REASON - 1)}…` : text)

/**
 * The refs somebody asked for that a read still did not settle — no row, not said to be gone, their
 * source not failed — each as a log line saying how the read went at its source, so a ref that stays
 * "pending" read after read shows where it falls through (#407).
 */
export function unsettledLines(r: {
  refs: readonly string[]
  sources: readonly Source[]
  rows: readonly TrackerRow[]
  notFound: readonly string[]
  failed: (key: string) => boolean
  listed: (key: string) => boolean
  how: (key: string) => { since: boolean } | undefined
  askedByName: (key: string, id: string) => boolean
  by: string
}): string[] {
  const rowIds = new Set(r.rows.map(rowIdentity))
  const gone = new Set(r.notFound)
  const out: string[] = []
  for (const ref of r.refs) {
    const name = readTrackerRef(ref)
    if (!name) continue
    const found = refAt(r.sources, ref)
    if (!found) continue
    const { source } = found
    const id = identity(found.at, name.kind, name.number)
    const key = sourceKey(source)
    if (rowIds.has(id) || gone.has(id) || r.failed(key)) continue
    const how = r.how(key)
    const listing = !r.listed(key) ? 'not listed' : how ? (how.since ? 'listed what changed' : 'listed whole') : 'listing not finished'
    out.push(`tracker: ${ref} is still unread after a ${r.by} read of ${key} (${listing}; ${r.askedByName(key, id) ? 'asked by name' : 'not asked by name'})`)
  }
  return out
}

/**
 * Place each GitLab issue on the boards held for its source. A GitHub row
 * came from its tracker with its column already; a GitLab row says only its
 * labels, so its column is worked out here, every time, from the boards as
 * they now stand.
 */
function placedOnBoards(rows: TrackerRow[], boards: readonly StoredBoards[]): TrackerRow[] {
  const by = new Map(boards.map((b) => [b.source, b.boards]))
  return rows.map((row) => {
    if (row.tracker !== 'gitlab') return row
    const held = by.get(sourceKey(row))
    return held ? columnsOn(row, held) : row
  })
}

/**
 * Give each GitLab issue its related branches from the names held for its
 * source (protocol 2.19.0), worked out every time as its column is. A GitHub
 * row came from its tracker with its linked branches already; a source whose
 * names were never read leaves its issues with none said (absent).
 */
function withBranches(rows: TrackerRow[], branches: readonly StoredBranches[]): TrackerRow[] {
  const by = new Map(branches.map((b) => [b.source, b.names]))
  return rows.map((row) => {
    if (row.tracker !== 'gitlab') return row
    const names = by.get(sourceKey(row))
    return names ? branchesOn(row, names) : row
  })
}

/** Which epic names each ref spelling, the first by slug: where a tracker notice belongs. */
export function epicsByRef(root: string): Map<string, string> {
  /* Once per version of the tree (`spaceStore.derive`, #611): every read that lands asks it. A copy: the kept one is shared. */
  return new Map(
    spaceStore.derive(root, 'the epic of each ref', () => {
      const out = new Map<string, string>()
      const dir = epicsIn(root)
      if (!dir) return out
      for (const one of listEpics(dir)) {
        for (const ref of epicOwnRefs(root, one.slug)) if (!out.has(ref)) out.set(ref, one.slug)
      }
      return out
    }),
  )
}

/**
 * Every epic holding each ref spelling, and which of its parts: none when the
 * epic names the ref itself, else the parts whose refs hold it. Where tracker
 * news to agents goes (`src/shared/trackerNews.ts`); an item no epic holds is
 * told to nobody.
 */
export function epicPlacesByRef(root: string): Map<string, EpicPlace[]> {
  /* Once per version of the tree, as `epicsByRef`. */
  return new Map(spaceStore.derive(root, 'the places of each ref', () => placesByRef(root)))
}

function placesByRef(root: string): Map<string, EpicPlace[]> {
  const out = new Map<string, EpicPlace[]>()
  const dir = epicsIn(root)
  if (!dir) return out
  const add = (ref: string, place: EpicPlace) => out.set(ref, [...(out.get(ref) ?? []), place])
  for (const one of listEpics(dir)) {
    const own = new Set(epicOwnRefs(root, one.slug))
    for (const ref of own) add(ref, { epic: one.slug, parts: [] })
    const byRef = new Map<string, string[]>()
    for (const part of readParts(root, one.slug) ?? []) {
      for (const ref of part.refs) if (!own.has(ref)) byRef.set(ref, [...(byRef.get(ref) ?? []), part.id])
    }
    for (const [ref, parts] of byRef) add(ref, { epic: one.slug, parts })
  }
  return out
}

/**
 * Which refs a call is about (protocol 2.137.0): these `refs`, or a `space` and every space under it, at any depth
 * (`refsOf`); `space: []` is Root, the whole project, including each listed source's recent items. `agent`: a
 * question held to `Asker` named the refs, so they are read only among the project's own sources and not kept as a
 * module's are.
 */
export type Scope = { refs: string[]; agent?: true } | { space: readonly string[] }

/** Whether a scope is Root's: the whole project. */
export const wholeProject = (scope: Scope): boolean => 'space' in scope && scope.space.length === 0

/** The one scope a tracker call's parameters name (`trackerScopeOf`: `epic` is a space, `project` is Root). */
export function scopeOfParams(params: { refs?: readonly string[]; space?: readonly string[]; epic?: string; project?: true }): Scope {
  return trackerScopeOf(params)
}

/**
 * Who a question is put for, when not for a module's page: an agent at the host's door, or a module's
 * server, which answers agents at its own door and cannot say whether an agent or the person named a
 * ref, so it is held to the agent's rule. `own`: the project's own sources (`Trackers.own`). A ref such
 * a question names is kept, and its detail, only when it is in one of them; any other is answered from
 * what is held, `pending` while a space or a module's page has it read, and `no-tracker` otherwise. A
 * space's refs are the space's: a module's server asking a space is answered as its page is.
 */
export interface Asker {
  by: 'agent' | 'server'
  own: readonly Source[]
}

/** What a question may have kept for the next read (`Trackers.#keeping`). */
interface Keeping {
  /** The question is held to `Asker`, and the ref is in none of the project's own sources: nothing is kept of it. */
  away(ref: string): boolean
  want(ref: string): void
  wantDetail(ref: string): void
  /** A read of it has been asked for before, so one that failed is said to have. */
  askedBefore(ref: string): boolean
  /** A space or a module names it, so it is read whoever asks. */
  namedElse(ref: string): boolean
  /** What was kept for an agent only, for a module that names it now. Null: there is none, or no module asks. */
  agents: ReadonlySet<string> | null
}

/** Whether a ref names a repository outright that is none of these, the project's own sources. */
export const elsewhere = (own: readonly Source[], ref: string): boolean => Boolean(readTrackerRef(ref)?.repo) && refAt(own, ref) === null

/** One key for the spellings of a ref that names its repository, whatever sources are read. Null: it names none. */
function spelledKey(ref: string): string | null {
  const name = readTrackerRef(ref)
  return name?.repo ? `${name.tracker}|${name.repo.toLowerCase()}|${name.kind ?? ''}|${name.number}` : null
}

/** The project's tracker file; for one that will not read, its remotes on the default schedule. */
const configOr = (config: ReturnType<typeof readConfig>): TrackerConfig =>
  config.ok ? config.config : { version: 1, sources: [], remotes: true, every: EVERY_DEFAULT }


interface Held {
  stored: Stored
  /** The file being read (`#load`), until it has been; every read waits for it. */
  loading: Promise<void> | null
  /** What writes this project's file, once it has been read. */
  writer: ReadingWriter | null
  /**
   * Sources as last worked out, with their remotes: those read, then the repositories of refs only an agent
   * named, which are answered as held and read by nothing. Null until the first read works them out.
   */
  sources: Source[] | null
  running: Promise<TrackerRefreshResult> | null
  runningScope: Scope | null
  /** Who the running read is for: the person's Refresh all is not answered by a schedule's read (#407). */
  runningBy: ReadBy | null
  /** Details asked for and not read yet: the next read that covers the ref reads them. */
  queuedDetail: Set<string>
  /** The schedule's first look at a project nobody has read, a moment after somebody first looks (`FIRST_LOOK_MS`). */
  soon: ReturnType<typeof setTimeout> | null
  lookedAt: number
  /** Per ref: when it was last read because somebody had it open (`#look`). */
  looks: Map<string, number>
  /** Per ref: the read running because somebody had it open or an agent asked its text, which a second question joins. */
  looking: Map<string, Promise<unknown>>
  /** Identity@version of the details already read because somebody had them open, so an unreadable one is not read again until it changes. */
  lookTried: Set<string>
  /** Per source key: why the person's roles there are not whole, in the sentence they are told. */
  peopleNotes: Map<string, { about: 'me' | 'reviewers'; said: string }>
}

/**
 * A GitLab API path read with the person's own `glab`, as bytes: `glab api` answers an upload's file
 * on stdout, and it signs the request however the person signed in (config, keychain, OAuth with
 * refresh) and trusts the CA they configured for a company GitLab, which a bare `fetch` with a token
 * read out of the config would not.
 */
export async function glabBytes(host: string, path: string, limit: number): Promise<CliBytes> {
  const ran = await spawnBytes(['glab', 'api', '--hostname', host, path], limit)
  if (ran.missing) return { failed: 'glab is not installed' }
  if (ran.tooBig) return { tooBig: true }
  if (ran.timedOut) return { failed: 'glab api did not answer in time' }
  if (ran.code !== 0) {
    const said = (ran.err || new TextDecoder().decode(ran.bytes.slice(0, 200))).split('\n')[0]!.slice(0, 200)
    return { failed: said || `glab api exited ${ran.code}`, ...(/\b404\b/.test(ran.err) ? { notFound: true } : {}) }
  }
  return { bytes: ran.bytes }
}

export interface TrackersOptions {
  run: Runner
  /** Told whenever a project's signal changes: a read started, or one landed. */
  told?: (projectPath: string, signal: TrackerSignal) => void
  /**
   * Told when a read's rows are stored, with who the person is per
   * `tracker|host` where known: what tracker notices compare (`server/inbox/trackerNotices.ts`).
   */
  landed?: (projectPath: string, rows: readonly TrackerRow[], me: ReadonlyMap<string, string>) => void
  adapters?: Partial<Record<Source['tracker'], Adapter>>
  now?: () => Date
  listLimit?: number
  /** How a picture is fetched and whose token signs it; real `fetch` and the person's CLIs unless a test says. */
  images?: Partial<ImageFetch>
  /** Where a picture that could not be given is said, with why (`host.log` through the console by default). */
  log?: (line: string) => void
  /** How a source is peeked at while somebody looks (`peek.ts`); the person's CLIs' tokens and real `fetch` by default. */
  peeks?: Peeks
}

export class Trackers {
  #held = new Map<string, Held>()
  #run: Runner
  #told: (projectPath: string, signal: TrackerSignal) => void
  #landed: NonNullable<TrackersOptions['landed']>
  #adapters: Record<Source['tracker'], Adapter>
  #now: () => Date
  #listLimit: number
  #images: ImageFetch
  #log: (line: string) => void
  /** Pictures already fetched, by tracker host and address, newest last; bounded by count and bytes. */
  #pictures = new Map<string, { image: TrackerImage; at: number }>()
  /** When each read for an open item started, across every project, for `LOOK_CAP`. */
  #looksAt: number[] = []
  /** Who the person is per tracker host (`tracker|host`), and until when that is believed. */
  #me = new Map<string, { me: Me; until: number }>()
  /** Each project's write held back (`#save`). */
  #saves = new Map<string, Later>()
  #peeks: Peeks

  constructor(options: TrackersOptions) {
    this.#run = options.run
    this.#told = options.told ?? (() => {})
    this.#landed = options.landed ?? (() => {})
    this.#adapters = {
      github: options.adapters?.github ?? githubAdapter(options.run),
      gitlab: options.adapters?.gitlab ?? gitlabAdapter(options.run),
    }
    this.#now = options.now ?? (() => new Date())
    this.#listLimit = options.listLimit ?? LIST_LIMIT
    this.#images = {
      token: options.images?.token ?? ((tracker, host) => this.#token(tracker, host)),
      fetch: options.images?.fetch ?? ((url, init) => fetch(url, init)),
      gitlabApi: options.images ? options.images.gitlabApi : glabBytes,
      githubHtml: options.images ? options.images.githubHtml : (host, repo, number) => this.#githubHtml(host, repo, number),
    }
    this.#log = options.log ?? ((line) => console.log(line))
    this.#peeks = options.peeks ?? new Peeks({ token: (tracker, host) => this.#token(tracker, host) })
  }

  /** The person's own token for a host, from their CLI, for one request. Never stored, never sent to a page. */
  async #token(tracker: Source['tracker'], host: string): Promise<string | null> {
    const argv = tracker === 'github' ? ['gh', 'auth', 'token', '--hostname', host] : ['glab', 'config', 'get', 'token', '--host', host]
    const ran = await this.#run(argv)
    const token = ran.code === 0 ? ran.out.trim() : ''
    return token || null
  }

  /**
   * A GitHub item's description and comments as GitHub renders them (`body_html`), where a private
   * repository's attachments carry their signed addresses. Read through the person's own `gh`, like
   * every other GitHub read.
   */
  async #githubHtml(host: string, repo: string, number: number): Promise<string[] | null> {
    const at = host !== 'github.com' ? ['--hostname', host] : []
    const accept = ['-H', 'Accept: application/vnd.github.html+json']
    const item = await this.#run(['gh', 'api', `repos/${repo}/issues/${number}`, ...accept, '--jq', '.body_html // ""', ...at])
    if (item.code !== 0) return null
    const comments = await this.#run(['gh', 'api', `repos/${repo}/issues/${number}/comments?per_page=100`, ...accept, '--jq', '[.[].body_html // ""]', ...at])
    let more: string[] = []
    try {
      const parsed: unknown = comments.code === 0 ? JSON.parse(comments.out) : []
      if (Array.isArray(parsed)) more = parsed.filter((x): x is string => typeof x === 'string')
    } catch {
      /* the description alone */
    }
    return [item.out, ...more]
  }

  /**
   * `tracker.image`: one picture from the text of a ref this project's reading holds. A ref the
   * reading does not hold is declined as `host`: it names no tracker to fetch from. Answers for ten
   * minutes from a bounded cache; only an image is cached, so a failure is tried again.
   */
  async image(root: string, ref: string, address: string): Promise<TrackerImage> {
    const row = this.rowsHeld(root).find((r) => r.ref === ref)
    const declined = (why: TrackerImageRefusal, said: string): TrackerImage => {
      this.#log(`tracker image: declined (${why}) for ${ref}: ${said}`)
      return { outcome: 'declined', why }
    }
    if (!row) return declined('host', `${shownAddress(address)}: the reading of this project does not hold ${ref}, so there is no tracker to fetch it from`)
    const key = `${row.tracker}|${row.host}|${address}`
    const hit = this.#pictures.get(key)
    if (hit && this.#now().getTime() - hit.at < 10 * 60_000) return hit.image
    if (this.#modeOf(root).mode === 'off') return declined('unreadable', `${shownAddress(address)}: tracker reading is off for this project`)
    const fetched = await fetchTrackerImage(row, address, this.#images)
    const image = fetched.image
    if (image.outcome === 'declined') return declined(image.why, fetched.said)
    if (image.outcome === 'image') {
      this.#pictures.delete(key)
      this.#pictures.set(key, { image, at: this.#now().getTime() })
      let bytes = 0
      for (const one of this.#pictures.values()) bytes += one.image.outcome === 'image' ? one.image.base64.length : 0
      for (const k of [...this.#pictures.keys()]) {
        if (this.#pictures.size <= 64 && bytes <= 48 * 1024 * 1024) break
        const old = this.#pictures.get(k)!
        bytes -= old.image.outcome === 'image' ? old.image.base64.length : 0
        this.#pictures.delete(k)
      }
    }
    return image
  }

  #of(root: string): Held {
    let held = this.#held.get(root)
    if (!held) {
      held = {
        stored: empty(),
        loading: null,
        writer: null,
        sources: null,
        running: null,
        runningScope: null,
        runningBy: null,
        queuedDetail: new Set(),
        soon: null,
        lookedAt: 0,
        looks: new Map(),
        looking: new Map(),
        lookTried: new Set(),
        peopleNotes: new Map(),
      }
      this.#held.set(root, held)
      held.loading = this.#load(root, held)
    }
    return held
  }

  /**
   * Read the project's file, off the loop's path, into what is held. What questions kept meanwhile (the
   * asked refs) is kept beside what was loaded. Then every page standing in the project is told, so
   * what asked before it landed asks again.
   */
  async #load(root: string, held: Held): Promise<void> {
    let loaded: Awaited<ReturnType<typeof loadReading>>
    try {
      loaded = await loadReading(root, this.#log)
    } catch {
      loaded = { stored: empty(), writer: new ReadingWriter(root, this.#log) }
    }
    held.loading = null
    held.writer = loaded.writer
    if (this.#held.get(root) !== held) return
    const was = held.stored
    const union = (one: string[], two: string[]) => [...new Set([...one, ...two])].slice(-LIMITS.TRACKER_ROWS)
    held.stored = {
      ...loaded.stored,
      asked: union(loaded.stored.asked, was.asked),
      detailed: union(loaded.stored.detailed, was.detailed),
      agentAsked: union(loaded.stored.agentAsked, was.agentAsked),
      agentDetailed: union(loaded.stored.agentDetailed, was.agentDetailed),
    }
    if (held.stored.at !== null) this.#told(root, { at: held.stored.at, refreshing: held.running !== null })
    else if (held.lookedAt > 0 && !held.running) this.#firstLook(root)
  }

  /**
   * The project's reading has been loaded from its file, and every write asked for so far has finished.
   * Starts the load when nothing has asked about the project yet.
   */
  async ready(root: string): Promise<void> {
    const held = this.#of(root)
    if (held.loading) await held.loading
    await held.writer?.settled()
  }

  /** The small half, for `context.tracker`. Asking for it counts as somebody looking. While the shelf loads, nothing is read yet; its landing is told. */
  signal(root: string): TrackerSignal {
    const held = this.#of(root)
    held.lookedAt = Date.now()
    if (held.loading) return { at: null, refreshing: held.running !== null }
    if (held.stored.at === null && !held.running) this.#firstLook(root)
    return { at: held.stored.at, refreshing: held.running !== null }
  }

  /**
   * How fresh the reading is, for the bar's strip and an agent (`trackerAge.ts`): when the
   * whole project was last read, and the items read since — one an agent asked to refresh,
   * or somebody opened. `at` alone would say a read of one item was a read of everything.
   */
  freshness(root: string): { fullAt: string | null; since: ReadSince[]; sinceCount: number } {
    const stored = this.#of(root).stored
    const { since, count } = readSince(stored.rows, stored.fullAt)
    return { fullAt: stored.fullAt, since, sinceCount: count }
  }

  /**
   * The project's sources as a person is shown them: where each came from, its
   * switches, what it last read and how much — beside the schedule and the
   * remotes switch. Worked out from the file and the remotes, not from the
   * last read, so an edit shows at once.
   */
  listing(root: string, remotes: ReadonlyArray<{ name: string; url: string }>): TrackerListing {
    const held = this.#of(root)
    const config = readConfig(root)
    if (!config.ok) {
      return { sources: [], remotes: true, every: EVERY_DEFAULT, broken: { file: config.file, why: config.why } }
    }
    const stored = new Map(held.stored.sources.map((s) => [sourceKey(s), s]))
    const boards = new Map(held.stored.boards.map((b) => [b.source, b]))
    const counts = new Map<string, { issues: number; changes: number }>()
    const listed = listSources(config.config, remotes)
    const keyOf = rowKeys(listed.filter((s) => !s.off))
    for (const row of held.stored.rows) {
      const key = keyOf(row)
      if (key === null) continue
      const one = counts.get(key) ?? { issues: 0, changes: 0 }
      if (row.kind === 'change') one.changes += 1
      else one.issues += 1
      counts.set(key, one)
    }
    return {
      sources: listed.map((s) => {
        const was = stored.get(sourceKey(s))
        const n = counts.get(sourceKey(s))
        return {
          tracker: s.tracker,
          host: s.host,
          repo: s.repo,
          default: s.default,
          listed: s.listed,
          origin: s.origin,
          remote: s.remote,
          off: s.off,
          at: was?.at ?? null,
          error: was?.error ?? null,
          issues: was?.at ? (n?.issues ?? 0) : null,
          changes: was?.at ? (n?.changes ?? 0) : null,
          boards: (boards.get(sourceKey(s))?.boards ?? []).map(({ board, columns }) => ({ board, columns })),
          reads: s.reads ? writtenReads(s.reads) : null,
          ...(s.wide ? { forks: s.wide.forks, note: was?.note ?? null } : {}),
        }
      }),
      boardsNote: held.stored.boards.find((b) => b.unreadable && stored.has(b.source))?.unreadable ?? null,
      peopleNote: [...held.peopleNotes].find(([key]) => stored.has(key))?.[1].said ?? null,
      remotes: config.config.remotes,
      every: config.config.every,
      mode: trackerModeOf(config.config),
      broken: null,
    }
  }

  /** When the project's trackers are read, from its file; a file that will not read is read as its defaults are. */
  #modeOf(root: string): { mode: TrackerMode; every: number } {
    const config = readConfig(root)
    return config.ok ? { mode: trackerModeOf(config.config), every: config.config.every } : { mode: 'schedule', every: EVERY_DEFAULT }
  }

  /**
   * The one gate every tracker read passes (`refresh`, and `check` as a press; `image` fetches
   * nothing when the mode is off): why a read asked `by` may not be made in this project now, or
   * null when it may. Off reads nothing, a press included; manual reads only on the person's
   * press; the schedule reads on its tick and on the person's press. The one item somebody has
   * open, or whose text an agent asks, is read in either (`#look`, which holds its rate), and on the
   * schedule so are the refs an agent asks to refresh (`#agentNamed`, out of the same budget). Nothing else starts a read: any other
   * question, a module's refresh, an agent's refresh of an epic or the project, a first look or an edit waits for one of those.
   */
  refusal(root: string, by: ReadBy): string | null {
    const { mode } = this.#modeOf(root)
    if (mode === 'off') return MODE_REFUSED.off
    if (by === 'press' || by === 'looking' || ((by === 'schedule' || by === 'news') && mode === 'schedule')) return null
    return MODE_REFUSED[mode]
  }

  /**
   * A project nobody has read, looked at: on the schedule, its tick comes a moment later
   * (`FIRST_LOOK_MS`) instead of at the next minute. The read is the tick's own, so the mode
   * decides it as it decides every other.
   */
  #firstLook(root: string): void {
    const held = this.#of(root)
    if (held.soon || held.stored.fullAt !== null || this.#modeOf(root).mode !== 'schedule') return
    held.soon = setTimeout(() => {
      held.soon = null
      this.tick()
    }, FIRST_LOOK_MS)
    ;(held.soon as { unref?: () => void }).unref?.()
  }

  /** `listing`, with the project's remotes asked of git. */
  async describe(root: string): Promise<TrackerListing> {
    return this.listing(root, await remotesNamed(root, this.#run))
  }

  /**
   * One edit of the project's tracker sources — the only way the file is
   * written. A change has the host read again; an answer is the sentence and
   * the sources as they now stand.
   */
  async edit(root: string, edit: Edit | { kind: 'fresh' }): Promise<Edited & { listing: TrackerListing }> {
    const remotes = await remotesNamed(root, this.#run)
    const done = edit.kind === 'fresh' ? startFresh(root) : editTrackers(root, edit, remotes)
    if (done.outcome === 'changed') {
      this.sourcesChanged(root, remotes.map((r) => r.url))
      /* What the sources hold is read again as the person's mode allows: on the schedule at once (a
         project already read; a first read has its own look), on a press or never otherwise. */
      if (edit.kind !== 'fresh' && edit.kind !== 'mode' && edit.kind !== 'schedule' && this.#of(root).stored.at !== null) {
        void this.refresh(root, { space: [] }, 'schedule').catch(() => undefined)
      }
    }
    return { ...done, listing: this.listing(root, remotes) }
  }

  /**
   * The file changed: work the sources out again at once, so the next answer
   * is the new list. What they hold is read by the next read the mode allows:
   * the schedule's tick or the person's Refresh all.
   */
  sourcesChanged(root: string, remotes: readonly string[]): void {
    const held = this.#of(root)
    const config = readConfig(root)
    held.sources = sourcesOf(configOr(config), remotes, [...projectRefs(root), ...held.stored.asked, ...held.stored.agentAsked])
  }

  /**
   * Read one source once, now, as it would be read — nothing is stored. What
   * it found in counts, or why it could not in words with the next step.
   */
  async check(root: string, source: Source): Promise<{ ok: true; issues: number; changes: number; capped: boolean } | { ok: false; why: string }> {
    const refused = this.refusal(root, 'press')
    if (refused) return { ok: false, why: refused }
    const adapter = this.#adapters[source.tracker]
    const limit = 100
    const read = await adapter.list(source, limit, this.#now().toISOString())
    if (!read.ok) return { ok: false, why: nextStep(read.why, source.tracker, source.host) }
    const issues = read.rows.filter((r) => r.kind === 'issue').length
    const changes = read.rows.filter((r) => r.kind === 'change').length
    return { ok: true, issues, changes, capped: issues >= limit || changes >= limit }
  }

  /** Who the person is on a tracker host, asked of its adapter at most once per `ME_KNOWN_MS`. */
  async #whoAmI(source: Source): Promise<Me | null> {
    const ask = this.#adapters[source.tracker].me
    if (!ask) return null
    const key = `${source.tracker}|${source.host}`
    const was = this.#me.get(key)
    const now = this.#now().getTime()
    if (was && now < was.until) return was.me
    const me = await ask(source.host).catch((e: unknown) => ({ why: e instanceof Error ? e.message : String(e) }))
    this.#me.set(key, { me, until: now + ('login' in me ? ME_KNOWN_MS : ME_UNKNOWN_MS) })
    return me
  }

  /**
   * Who the person is on a tracker host, for a caller outside the reading
   * (`server/trackers/forgeLogins.ts`): the same answer, kept the same time, so a login
   * a read already learned is not asked again. Null for a tracker that cannot say.
   */
  me(tracker: Source['tracker'], host: string): Promise<Me | null> {
    return this.#whoAmI({ tracker, host, repo: '', default: false, listed: false })
  }

  /** The sources as last known, for sentences and for `get`. */
  #sourcesFor(held: Held): Source[] {
    if (held.sources) return held.sources
    return held.stored.sources.map((s) => ({ tracker: s.tracker, host: s.host, repo: s.repo, default: s.default, listed: s.listed }))
  }

  /** When everything was last read for a project, in ms; null when it has not been. Starts no read. */
  fullyReadAt(root: string): number | null {
    const at = this.#of(root).stored.fullAt
    const ms = at === null ? NaN : Date.parse(at)
    return Number.isFinite(ms) ? ms : null
  }

  /** Every row the reading holds for a project now, starting no read: what an adoption suggests from. */
  rowsHeld(root: string): readonly TrackerRow[] {
    return this.#of(root).stored.rows
  }

  /** One spelling for a ref of the project, whichever of its spellings it came in: to compare two by. As it came when it names no source read here. */
  spelled(root: string, ref: string): string {
    const name = readTrackerRef(ref)
    const found = name ? refAt(this.#sourcesFor(this.#of(root)), ref) : null
    if (!name || !found) return ref
    /* Read by an owner-wide source, the repository is the ref's own, in one case: GitHub reads either. */
    const repo = found.at === found.source ? found.source.repo : found.at.repo.toLowerCase()
    return spellTrackerRef({ tracker: found.at.tracker, repo, kind: name.kind ?? 'change', number: name.number, isDefault: false })
  }

  /**
   * Those of these refs, however spelled, that the reading this host has says are merged or closed
   * (a notice's end, protocol 2.114.0). Starts no read and asks for none; a ref not read is not among them.
   */
  closedAmong(root: string, refs: readonly string[]): string[] {
    const states = this.statesAmong(root, refs)
    return refs.filter((ref) => states.has(ref) && states.get(ref) !== 'open')
  }

  /**
   * What the reading this host has says of each of these refs, however spelled: open, merged or closed
   * (whose turn a step is, protocol 2.119.0). Starts no read and asks for none; a ref not read is not in it.
   */
  statesAmong(root: string, refs: readonly string[]): Map<string, TrackerRow['state']> {
    const held = this.#of(root)
    const sources = this.#sourcesFor(held)
    const byId = rowsById(held.stored.rows)
    const out = new Map<string, TrackerRow['state']>()
    for (const ref of refs) {
      const name = readTrackerRef(ref)
      const at = refAt(sources, ref)?.at
      const row = name && at ? this.#find(byId, at, name.kind, name.number) : undefined
      if (row !== undefined) out.set(ref, row.state)
    }
    return out
  }

  /**
   * What the reading holds for one scope, at once. What it does not hold yet is answered
   * `pending` and read by the next read the mode allows; the one exception is a single ref's
   * detail, which somebody has open, read now within its limits (`#look`). An agent's question
   * is not that exception; the one it has is `readOne`. `asker`: what `Asker` holds a question to.
   */
  get(root: string, scope: Scope, detail: 'summary' | 'detail' = 'summary', asker?: Asker): TrackerReading | { refused: string } {
    const got = this.#answer(root, scope, detail, asker)
    if ('refused' in got) return got
    if (got.look && asker?.by !== 'agent') this.#look(root, got.look.ref, got.look.tried, asker !== undefined)
    return got.reading
  }

  /**
   * The project's own sources: its remotes and what its file adds, an owner-wide source's repositories
   * included, nothing turned off. Not a repository that is read merely because a ref names it
   * (`sourcesOf`'s `namedRefs`). Asks git for the remotes; reads no tracker and holds nothing.
   */
  async own(root: string): Promise<readonly Source[]> {
    const remotes = await remotesOf(root, this.#run)
    return sourcesOf(configOr(readConfig(root)), remotes)
  }

  /**
   * An agent asked the text of exactly one item (`read_tracker` with `text`): what the reading holds
   * stands, and an item whose text it does not hold is read now through `#look`, with its limits and
   * on its sources, waited for at most `waitMs`. The answer is what came of it; what was read is then
   * in `get`. Two agents asking for one item at once wait for one read.
   *
   * Only an item of the project's own sources (`own`): an agent's question is a ref that names a
   * repository, and would make any the login can see one. Such an item is refused, kept nowhere, and
   * not read.
   */
  async readOne(root: string, ref: string, waitMs: number = READ_ONE_MS): Promise<ReadOne> {
    if (this.#heldRow(root, ref)?.detail) return { outcome: 'held' }
    const own = await this.own(root)
    /* Forgotten while its remotes, or its item, were read: asking the reading now would hold the project anew. */
    if (!this.#held.has(root)) return { outcome: 'unknown' }
    if (elsewhere(own, ref)) return { outcome: 'elsewhere' }
    const asker: Asker = { by: 'agent', own }
    const before = this.#answer(root, { refs: [ref] }, 'detail', asker)
    if ('refused' in before) return { outcome: 'unknown' }
    if (!before.look) return this.#unread(root, ref, before.reading)
    const looked = this.#look(root, before.look.ref, before.look.tried, true)
    if (!looked.ok) return looked.why === 'off' ? { outcome: 'off', why: MODE_REFUSED.off } : { outcome: looked.why }
    let timer: ReturnType<typeof setTimeout> | undefined
    const landed = await Promise.race([
      looked.landed.then(() => true, () => true),
      new Promise<false>((done) => (timer = setTimeout(() => done(false), waitMs))),
    ])
    clearTimeout(timer)
    if (!this.#held.has(root)) return { outcome: 'unknown' }
    const after = this.#answer(root, { refs: [ref] }, 'detail', asker)
    if ('refused' in after) return { outcome: 'unknown' }
    if (after.reading.rows[0]?.detail) return { outcome: 'read' }
    return landed ? this.#unread(root, ref, after.reading) : { outcome: 'slow' }
  }

  /** The row held for a ref, whichever of its spellings; asking keeps nothing. */
  #heldRow(root: string, ref: string): TrackerRow | undefined {
    const held = this.#of(root)
    const name = readTrackerRef(ref)
    const at = refAt(this.#sourcesFor(held), ref)?.at
    return name && at ? this.#find(rowsById(held.stored.rows), at, name.kind, name.number) : undefined
  }

  /** Why the one item a reading was asked for has no text in it, when nothing more is being read for it. */
  #unread(root: string, ref: string, reading: TrackerReading): ReadOne {
    const held = this.#of(root)
    const at = refAt(this.#sourcesFor(held), ref)
    const reason = reading.missing[0]?.reason
    if (reason === 'not-found') return { outcome: 'gone' }
    const failed = at ? held.stored.sources.find((s) => sourceKey(s) === sourceKey(at.source))?.error : null
    if (failed) return { outcome: 'failed', why: failed }
    return reason === 'no-tracker' || !at ? { outcome: 'unknown' } : { outcome: 'pending' }
  }

  /** `get`, starting nothing: the reading, and the one item a question about it may have read (`#look`). */
  #answer(
    root: string,
    scope: Scope,
    detail: 'summary' | 'detail',
    asker?: Asker,
  ): { reading: TrackerReading; look: { ref: string; tried: string | null } | null } | { refused: string } {
    const held = this.#of(root)
    held.lookedAt = Date.now()
    const sources = this.#sourcesFor(held)
    const known = sources.length > 0 || held.stored.at !== null
    const byId = rowsById(held.stored.rows)
    const notFound = new Set(held.stored.notFound)
    const keeping = this.#keeping(root, scope, asker)

    /* A module asking the detail of exactly one ref has that item open in front of somebody: the one
       question that may start a read (`#look`). Set below when that ref is not read, or its detail is not current. */
    const looking = detail === 'detail' && 'refs' in scope && scope.refs.length === 1
    let look: { ref: string; tried: string | null } | null = null

    let rows: TrackerRow[] = []
    const missing: TrackerMissing[] = []
    if (wholeProject(scope)) {
      /* A summary is a summary at every scope: the whole project's rows without their detail, as a ref's are (#611 —
         a reading's detail is most of its megabytes, and every reader of the whole project was handed all of it). */
      rows = detail === 'summary' ? summaries(held.stored.rows) : [...byId.values()]
      if (held.stored.at === null) this.#firstLook(root)
    } else {
      const refs = 'refs' in scope ? scope.refs : refsOf(root, scope.space)
      if (refs === null) return { refused: 'There is no space here at that path.' }
      for (const ref of refs) {
        const one = this.#answerRef(ref, { held, sources, known, byId, notFound, detail, keeping })
        if (looking && one.look) look = one.look
        if ('row' in one) rows.push(one.row)
        else missing.push({ ref, reason: one.reason })
      }
      /* A space's issues come with the changes that are part of them
         (protocol 2.26.0, Jalez/kehikko#187): "Part of #3912" names the issue,
         not the space, so without this the change is missing from the space
         while its issue is there. Only what the reading holds; nothing is
         asked for, and a ref asked for by name is answered as itself only. */
      if ('space' in scope) {
        const answered = new Set(rows.map(rowIdentity))
        for (const issue of [...rows]) {
          if (issue.kind !== 'issue') continue
          for (const ref of issue.contributedBy ?? []) {
            const name = readTrackerRef(ref)
            if (!name) continue
            const found = this.#find(byId, issue, 'change', name.number)
            if (!found || answered.has(rowIdentity(found))) continue
            answered.add(rowIdentity(found))
            const { detail: _, ...summary } = found
            rows.push(summary)
          }
        }
      }
    }

    return {
      look,
      reading: {
        at: held.stored.at,
        refreshing: held.running !== null,
        sources: this.#sourceRows(held),
        rows: rows.slice(0, LIMITS.TRACKER_ROWS),
        missing: missing.slice(0, LIMITS.TRACKER_ROWS),
      },
    }
  }

  /**
   * What a question may have kept for the next read. A question starts no read: the ref is kept among the
   * asked, and the next read the mode allows (its tick, the person's press) reads it. What an agent names
   * is kept apart, and only of the project's own sources (`Asker`).
   */
  #keeping(root: string, scope: Scope, asker: Asker | undefined): Keeping {
    const held = this.#of(root)
    const keep = (into: 'asked' | 'agentAsked' | 'agentDetailed', ref: string) => {
      if (!held.stored[into].includes(ref)) held.stored = { ...held.stored, [into]: [...held.stored[into], ref].slice(-LIMITS.TRACKER_ROWS) }
    }
    const limit = asker && (asker.by === 'agent' || 'refs' in scope) ? asker : undefined
    const away = (ref: string) => limit !== undefined && elsewhere(limit.own, ref)
    /* What a space or a module names, worked out when first needed. */
    let named: Set<string | null> | null = null
    return {
      away,
      want: (ref) => {
        if (!away(ref)) keep(limit ? 'agentAsked' : 'asked', ref)
      },
      wantDetail: (ref) => {
        if (!limit) held.queuedDetail.add(ref)
        else if (!away(ref)) keep('agentDetailed', ref)
      },
      askedBefore: (ref) => away(ref) || held.stored.asked.includes(ref) || (limit !== undefined && held.stored.agentAsked.includes(ref)),
      namedElse: (ref) => (named ??= new Set([...projectRefs(root), ...held.stored.asked].map(spelledKey))).has(spelledKey(ref)),
      agents: limit || !held.stored.agentAsked.length ? null : wantedIdentities(new Map(), held.stored.agentAsked, this.#sourcesFor(held)),
    }
  }

  /** One ref of a question: its row, or why it is not in the reading; and whether its item, open alone, may be read now (`#look`). */
  #answerRef(
    ref: string,
    of: {
      held: Held
      sources: readonly Source[]
      known: boolean
      byId: ReadonlyMap<string, TrackerRow>
      notFound: ReadonlySet<string>
      detail: 'summary' | 'detail'
      keeping: Keeping
    },
  ): ({ row: TrackerRow } | { reason: TrackerMissing['reason'] }) & { look?: { ref: string; tried: string | null } } {
    const { held, keeping } = of
    const name = readTrackerRef(ref)
    if (!name) return { reason: 'no-tracker' }
    const at = refAt(of.sources, ref)
    if (!at && !name.repo) {
      /* A short spelling with no default source for its tracker. Before
         the first read nobody knows the sources yet, so it waits for one. */
      if (of.known) return { reason: 'no-tracker' }
      keeping.want(ref)
      return { reason: 'pending', look: { ref, tried: null } }
    }
    const id = at ? identity(at.at, name.kind, name.number) : null
    const found = id === null ? undefined : of.byId.get(id)
    /* A module names what was kept for an agent: it is the module's too now, and read for it. */
    if (id !== null && (found || of.notFound.has(id)) && keeping.agents?.has(id)) keeping.want(ref)
    if (found) return this.#answerHeld(ref, found, of.detail, keeping)
    if (id !== null && of.notFound.has(id)) return { reason: 'not-found' }
    if (keeping.away(ref) && !keeping.namedElse(ref)) return { reason: 'no-tracker' }
    const failed = at ? held.stored.sources.find((s) => sourceKey(s) === sourceKey(at.source))?.error : null
    if (failed && keeping.askedBefore(ref) && !held.running) return { reason: 'failed' }
    keeping.want(ref)
    if (of.detail === 'detail') keeping.wantDetail(ref)
    return { reason: 'pending', ...(keeping.away(ref) ? {} : { look: { ref, tried: null } }) }
  }

  /** A ref whose row is held: the row under the spelling asked, with its detail when that is asked, which is wanted again when it is not current. */
  #answerHeld(ref: string, found: TrackerRow, detail: 'summary' | 'detail', keeping: Keeping): { row: TrackerRow; look?: { ref: string; tried: string | null } } {
    const row = { ...found, ref }
    if (detail === 'summary') {
      delete row.detail
      return { row }
    }
    if (detailCurrent(found)) return { row }
    keeping.want(ref)
    keeping.wantDetail(ref)
    return { row, ...(keeping.away(ref) ? {} : { look: { ref, tried: `${rowIdentity(found)}@${detailVersion(found)}` } }) }
  }

  /**
   * `tracker.columns`: the boards of the sources the project reads now and
   * their columns, from the reading, at once. A board two sources share is
   * one board. Nothing read yet starts the first read, as `get` does.
   */
  columns(root: string): TrackerColumns {
    const held = this.#of(root)
    held.lookedAt = Date.now()
    if (held.stored.at === null) this.#firstLook(root)
    const now = new Set(this.#sourcesFor(held).map(sourceKey))
    const seen = new Map<string, TrackerColumns['boards'][number]>()
    for (const one of held.stored.boards) {
      if (!now.has(one.source)) continue
      for (const b of one.boards) {
        const key = boardKey(b)
        if (seen.has(key)) continue
        seen.set(key, { board: b.board, ...(b.boardUrl ? { boardUrl: b.boardUrl } : {}), columns: b.columns })
      }
    }
    return { boards: [...seen.values()].slice(0, LIMITS.TRACKER_BOARDS) }
  }

  /**
   * `live.get`'s four bags for one epic, built from the reading: GitHub's keyed
   * by the ref as the epic spells it, GitLab's by number, with the state words
   * the old refresher wrote (`opened`, `closed`, `merged`). Null when the
   * reading holds none of the epic's refs and has not been read, or the
   * epic's refs are still being asked for. Starts a read for the rest, as `get`
   * does.
   *
   * With them, which change delivers which issue, in the refresher's two maps:
   * `links`, a GitLab issue's number to its merge requests' numbers, and
   * `ghLinks`, a GitHub issue's ref as the epic spells it to its pull requests'
   * numbers. A change is under an issue only where a row's link says so — a
   * `closes` on the change or its `closed-by` mirror on the issue — which for
   * GitLab is a closing keyword in the merge request's own description
   * (`closingIssues` in `common.ts`), and for GitHub its closing references. A
   * change that is only part of an issue ("Part of #12", protocol 2.26.0) is
   * not under it here: these maps say which change delivers which issue, and
   * their readers take an issue with a merged change as delivered. A change
   * that only mentions an issue has no link and folds nowhere.
   */
  live(root: string, epic: string): Record<string, unknown> | null {
    const got = this.get(root, { space: [epic] })
    if ('refused' in got) return null
    /* A reading that has landed and has nothing of this epic's in it, with
       nothing of the epic's still being asked for, is an honest empty
       reading — "the trackers were read and hold nothing live for it" — and
       not the refusal that means nobody has read them. */
    if (!got.rows.length && !(got.at && !got.missing.length)) return null
    const bags: Record<'issues' | 'mrs' | 'ghIssues' | 'ghPrs', Record<string, unknown>> = { issues: {}, mrs: {}, ghIssues: {}, ghPrs: {} }
    const links: Record<string, number[]> = {}
    const ghLinks: Record<string, number[]> = {}
    const spelled = new Map(got.rows.filter((row) => row.kind === 'issue').map((row) => [rowIdentity(row), row.ref]))
    for (const row of got.rows) {
      for (const link of row.links) {
        const other = readTrackerRef(link.ref)
        if (!other) continue
        let issue: string
        let change: number
        if (row.kind === 'issue' && link.relation === 'closed-by') {
          issue = row.tracker === 'github' ? row.ref : String(row.number)
          change = other.number
        } else if (row.kind === 'change' && link.relation === 'closes') {
          /* An issue the epic does not name has no spelling of the epic's; the link's own stands. */
          issue = row.tracker === 'github' ? (spelled.get(identity(row, 'issue', other.number)) ?? link.ref) : String(other.number)
          change = row.number
        } else continue
        const map = row.tracker === 'github' ? ghLinks : links
        if (!map[issue]?.includes(change)) map[issue] = [...(map[issue] ?? []), change]
      }
    }
    for (const row of got.rows) {
      const entry: Record<string, unknown> = {
        state: row.state === 'open' ? 'opened' : row.state,
        title: row.title,
        at: row.mergedAt ?? row.closedAt ?? row.updatedAt ?? '',
        url: row.url,
        labels: row.labels,
        assignees: row.assignees,
        ...(row.stateReason ? { stateReason: row.stateReason } : {}),
        ...(row.draft !== undefined ? { draft: row.draft } : {}),
        ...(row.author ? { author: row.author } : {}),
        ...(row.pipeline ? { pipeline: row.pipeline } : {}),
      }
      if (row.tracker === 'github') bags[row.kind === 'change' ? 'ghPrs' : 'ghIssues'][row.ref] = entry
      else bags[row.kind === 'change' ? 'mrs' : 'issues'][String(row.number)] = entry
    }
    return { generated: got.at, ...bags, links, ghLinks }
  }

  #find(byId: ReadonlyMap<string, TrackerRow>, source: Pick<Source, 'tracker' | 'host' | 'repo'>, kind: 'issue' | 'change' | null, number: number) {
    return byId.get(identity(source, kind, number))
  }

  #sourceRows(held: Held): TrackerSource[] {
    const stored = new Map(held.stored.sources.map((s) => [sourceKey(s), s]))
    const now = this.#sourcesFor(held)
    return now.slice(0, LIMITS.TRACKER_SOURCES).map((s) => {
      const was = stored.get(sourceKey(s))
      return trackerSourceSchema.parse({
        tracker: s.tracker,
        host: s.host,
        repo: s.repo,
        default: s.default,
        listed: s.listed,
        at: was?.at ?? null,
        error: was?.error ?? null,
        refreshing: held.running !== null,
      })
    })
  }

  /**
   * Read the one ref somebody has open now, or whose text an agent asked (`readOne`), so it shows
   * instead of "pending" until the next tick (which may be an hour away) — unless that would be churn: the mode is off,
   * a read already running covers it, it was read for this within `LOOK_REF_MS`, its detail at
   * this version was already read for this (`tried`; an unreadable one waits for the schedule), or
   * `LOOK_CAP` such reads started across every project in the last `LOOK_WINDOW_MS`. A module asks
   * again whenever the reading moves, so this is what keeps that from becoming a loop. A question
   * about an item already being read joins that read, whichever spelling it came in. `agent`: the
   * question is held to `Asker`, so the read is of the project's own sources and keeps the ref as an agent's.
   */
  #look(root: string, ref: string, tried: string | null, agent: boolean): Looked {
    const held = this.#of(root)
    if (this.refusal(root, 'looking')) return { ok: false, why: 'off' }
    const key = this.spelled(root, ref)
    const joined = held.looking.get(key)
    if (joined) return { ok: true, landed: joined }
    if (held.running && held.runningScope && (wholeProject(held.runningScope) || ('refs' in held.runningScope && held.runningScope.refs.includes(ref)))) {
      return { ok: true, landed: held.running }
    }
    if (tried !== null && held.lookTried.has(tried)) return { ok: false, why: 'tried' }
    const now = this.#now().getTime()
    const last = held.looks.get(key)
    if (last !== undefined && now - last < LOOK_REF_MS) return { ok: false, why: 'recent' }
    this.#looksAt = this.#looksAt.filter((at) => now - at < LOOK_WINDOW_MS)
    if (this.#looksAt.length >= LOOK_CAP) return { ok: false, why: 'cap' }
    this.#looksAt.push(now)
    for (const [one, at] of held.looks) if (now - at >= LOOK_REF_MS) held.looks.delete(one)
    held.looks.set(key, now)
    if (tried !== null) {
      if (held.lookTried.size >= LIMITS.TRACKER_ROWS) held.lookTried.clear()
      held.lookTried.add(tried)
    }
    const landed = this.refresh(root, agent ? { refs: [ref], agent } : { refs: [ref] }, 'looking').catch(() => {}).finally(() => held.looking.delete(key))
    held.looking.set(key, landed)
    return { ok: true, landed }
  }

  /**
   * An agent's refresh of the few refs it names (`read_tracker` with refs and `refresh`): on the
   * schedule, one read the person asked for through their agent, so it is let through as a read
   * of the items somebody has open is (`looking`) — at most `LIMITS.TRACKER_ASK` refs, of the
   * project's own sources only (`#read` holds an agent's refs to those), and out of the same
   * budget as `#look`: not when every ref named was read for this in the last `LOOK_REF_MS`, and
   * as one of the `LOOK_CAP` such reads in `LOOK_WINDOW_MS`. The GitHub share is spent as for any
   * read. A whole-project or epic refresh by an agent, and any refresh in manual or off, still
   * follows the mode (`refusal`). Null when this is not such a refresh.
   */
  #agentNamed(root: string, scope: Scope, by: ReadBy): { ok: true } | { ok: false; why: string } | null {
    if (by !== 'asked' || !('refs' in scope) || scope.agent !== true) return null
    if (!scope.refs.length || scope.refs.length > LIMITS.TRACKER_ASK || this.#modeOf(root).mode !== 'schedule') return null
    const held = this.#of(root)
    const now = this.#now().getTime()
    const keys = [...new Set(scope.refs.map((ref) => this.spelled(root, ref)))]
    if (keys.every((key) => { const last = held.looks.get(key); return last !== undefined && now - last < LOOK_REF_MS })) {
      return { ok: false, why: AGENT_REFRESH_REFUSED.recent }
    }
    this.#looksAt = this.#looksAt.filter((at) => now - at < LOOK_WINDOW_MS)
    if (this.#looksAt.length >= LOOK_CAP) return { ok: false, why: AGENT_REFRESH_REFUSED.cap }
    this.#looksAt.push(now)
    for (const key of keys) held.looks.set(key, now)
    return { ok: true }
  }

  /**
   * Read the trackers for one scope and answer when the read lands — or decline at once, reading
   * nothing, when the project's mode does not let a read `by` through (`refusal`). Every read of
   * the reading starts here.
   *
   * Joins a whole-project read already running that reads as much as this one would; waits behind anything else —
   * so the person's Refresh all, pressed while the schedule's read of only what changed runs, is read whole after it
   * rather than answered by it (#407).
   */
  refresh(root: string, scope: Scope, by: ReadBy): Promise<TrackerRefreshResult> {
    const held = this.#of(root)
    /* News from the repository is nobody looking: it must not keep a project nobody looks at on the schedule. */
    if (by !== 'news') held.lookedAt = Date.now()
    const named = this.#agentNamed(root, scope, by)
    if (named !== null && !named.ok) return Promise.resolve({ outcome: 'declined', at: held.stored.at, why: named.why })
    if (named?.ok) by = 'looking'
    const refused = this.refusal(root, by)
    if (refused) return Promise.resolve({ outcome: 'declined', at: held.stored.at, why: refused })
    if (held.running) {
      if (held.runningScope && wholeProject(held.runningScope) && (by !== 'press' || held.runningBy === 'press')) return held.running
      /* Asked again once that lands, unless the project was forgotten meanwhile: that would hold it, and write there, anew. */
      const again = (): Promise<TrackerRefreshResult> =>
        this.#held.has(root) ? this.refresh(root, scope, by) : Promise.resolve({ outcome: 'declined', at: null, why: 'This project is no longer on the list.' })
      const after = held.running.then(again, again)
      return after
    }
    const run = because(trackerReason(root, scope), () => this.#read(root, scope, by)).finally(() => {
      held.running = null
      held.runningScope = null
      held.runningBy = null
      this.#told(root, { at: held.stored.at, refreshing: false })
    })
    held.running = run
    held.runningScope = scope
    held.runningBy = by
    this.#told(root, { at: held.stored.at, refreshing: true })
    return run
  }

  /**
   * One read, in its phases: what to ask (`planRead`), asking it (`readSources`, then the boards,
   * branch names and detail a whole read reads apart), what that comes to beside what was held
   * (`merge.ts`), and the roles, the log and the file.
   */
  async #read(root: string, scope: Scope, by: ReadBy): Promise<TrackerRefreshResult> {
    const held = this.#of(root)
    /* A read builds on what was held: never on an empty reading because the shelf had not loaded yet. */
    if (held.loading) await held.loading
    const now = this.#now().toISOString()
    const nowMs = Date.parse(now)
    const whole = wholeProject(scope)
    const config = readConfig(root)
    const named = projectRefs(root)
    const remotes = await remotesOf(root, this.#run)
    /* What an agent named is read only among the project's own sources as they are now: not one named before its source was removed. */
    const own = sourcesOf(configOr(config), remotes)
    const ofOwn = (ref: string) => !elsewhere(own, ref)
    const byAgent = 'refs' in scope && scope.agent === true

    let refs: string[]
    if ('refs' in scope) refs = byAgent ? scope.refs.filter(ofOwn) : scope.refs
    else if (!whole) {
      const found = refsOf(root, scope.space)
      if (found === null) return { outcome: 'declined', at: held.stored.at, why: 'There is no space here at that path.' }
      refs = found
    } else refs = [...new Set([...named, ...held.stored.asked, ...held.stored.agentAsked.filter(ofOwn)])]

    /* What is read: never a repository that only an agent's ref names. `holding` adds those, whose rows are answered as held. */
    const naming = [...named, ...held.stored.asked, ...(byAgent || whole ? [] : refs)]
    const sources = sourcesOf(configOr(config), remotes, naming)
    const holding = sourcesOf(configOr(config), remotes, [...naming, ...held.stored.agentAsked])
    held.sources = holding
    if (!sources.length) {
      held.stored = { ...held.stored, at: now, sources: [] }
      this.#save(root, held)
      return {
        outcome: 'declined',
        at: held.stored.at,
        why: config.ok
          ? NO_SOURCE_SAID
          : `${config.file} will not read (${config.why}).`,
      }
    }

    const plan = planRead(sources, refs, whole)
    const fetched = await readSources(plan, this.#adapters, {
      whole,
      by,
      now,
      nowMs,
      held: new Map(held.stored.rows.map((row) => [rowIdentity(row), row])),
      listedBefore: new Map(held.stored.sources.map((s) => [sourceKey(s), s])),
      listLimit: this.#listLimit,
      reader: root,
    })
    if (whole) await readBoards(sources, this.#adapters, fetched)
    const branchesRead = whole ? await readBranches(sources, this.#adapters, fetched.failedOutright, root) : new Map<string, string[]>()
    const { errors, listedHow, listedNow, fresh } = fetched

    const wantedIds = wantedIdentities(plan, [...named, ...held.stored.asked, ...held.stored.agentAsked], holding)
    const kept = wantedIdentities(new Map(), held.stored.agentAsked, holding)
    const byId = trimToReads(mergeRows(held.stored.rows, fresh, { sources, listedNow, wanted: wantedIds, kept, thin: fetched.thin }), {
      sources,
      listedHow,
      wanted: wantedIds,
      nowMs,
      listLimit: this.#listLimit,
    })

    /* Detail, for the refs somebody asked the detail of and that this read covers. */
    const detailed = new Set([...held.stored.detailed, ...[...held.queuedDetail].filter((r) => refs.includes(r))])
    held.queuedDetail = new Set([...held.queuedDetail].filter((r) => !refs.includes(r)))
    const needDetail = detailFor([...detailed, ...held.stored.agentDetailed.filter(ofOwn)], { refs, whole, sources, rows: byId, failed: (key) => Boolean(errors.get(key)) })
    await readDetail(needDetail, this.#adapters, byId, errors, now)

    const notFound = notFoundAfter(held.stored.notFound, fresh, fetched.gone)
    const asked = 'refs' in scope && !byAgent ? [...new Set([...held.stored.asked, ...scope.refs])] : held.stored.asked
    const boards = boardsAfter(sources, held.stored.boards, fetched.boardsRead, listedNow)
    const branches = branchesAfter(sources, held.stored.branches, branchesRead)

    const meBy = await this.#meBy(sources, plan, fetched, held)
    const roled = [...byId.values()].map((row) => {
      const me = meBy.get(`${row.tracker}|${row.host}`)
      return me ? withRoles(row, me) : row
    })

    held.stored = {
      version: VERSION,
      at: now,
      fullAt: whole ? now : held.stored.fullAt,
      sources: sourcesAfter(holding, held.stored.sources, { errors, listedHow, now, notes: fetched.notes }),
      rows: keptRows(withBranches(placedOnBoards(withStacks(backLinked(roled)), boards), branches), wantedIds),
      asked: asked.slice(-LIMITS.TRACKER_ROWS),
      detailed: [...detailed].slice(-LIMITS.TRACKER_ROWS),
      agentAsked: held.stored.agentAsked,
      agentDetailed: held.stored.agentDetailed,
      notFound: [...notFound].slice(-LIMITS.TRACKER_ROWS),
      boards,
      branches,
    }
    for (const line of unsettledLines({
      refs: [...new Set([...refs, ...held.stored.asked])],
      sources,
      rows: held.stored.rows,
      notFound: held.stored.notFound,
      failed: (key) => Boolean(errors.get(key)),
      listed: (key) => Boolean(plan.get(key)?.list),
      how: (key) => listedHow.get(key),
      askedByName: (key, id) => Boolean(plan.get(key)?.wanted.has(id)),
      by,
    })) this.#log(line)
    try {
      this.#save(root, held)
    } catch {
      /* The reading is still served from memory; the file is a cache. */
    }
    try {
      const me = new Map<string, string>()
      for (const [key, known] of this.#me) if ('login' in known.me) me.set(key, known.me.login)
      this.#landed(root, held.stored.rows, me)
    } catch {
      /* A notice that could not be worked out is not a reason to fail the read. */
    }
    return readOutcome(errors, now)
  }

  /**
   * Who the person is on each host read, by `tracker|host`, for their roles over the whole reading;
   * and each source's `peopleNotes`: why who they are, or who reviews, could not be said.
   */
  async #meBy(sources: readonly Source[], plan: ReadPlan, fetched: Fetched, held: Held): Promise<Map<string, string>> {
    const meBy = new Map<string, string>()
    for (const source of sources) {
      const key = sourceKey(source)
      /* A source not read, or whose read failed, has its own sentence already. */
      if ((!plan.get(key)?.list && !plan.get(key)?.wanted.size) || fetched.errors.get(key)) continue
      const me = await this.#whoAmI(source)
      if (!me) continue
      if ('login' in me) {
        meBy.set(`${source.tracker}|${source.host}`, me.login)
        const note = fetched.peopleRead.get(key)
        if (note) held.peopleNotes.set(key, { about: 'reviewers', said: note })
        else if (note === null || held.peopleNotes.get(key)?.about === 'me') held.peopleNotes.delete(key)
      } else {
        held.peopleNotes.set(key, { about: 'me', said: clip(`My role needs to know who you are on ${source.host}: ${me.why}`) })
      }
    }
    return meBy
  }

  /**
   * Something that is not this host rewrote the project's `state/`, which
   * `live` reads under the reading. The view is not what it was, so `at` moves
   * and every module that reacts to `tracker` asks again.
   *
   * Nothing is said for a project that has never been read: the first look
   * starts its first read, and that read is told when it lands.
   */
  stateChanged(root: string): void {
    const held = this.#of(root)
    if (held.stored.at === null) return
    held.stored.at = this.#now().toISOString()
    this.#save(root, held)
    this.#told(root, { at: held.stored.at, refreshing: held.running !== null })
  }

  /**
   * Keep a project's reading. A read that lands after its project was forgotten writes nothing. A write is
   * made at most once per `READING_SAVE_MS`, off the loop's path, and only when its rows, sources or the
   * rest changed (`ReadingWriter`); one that moved only its times waits in memory for the next real write,
   * or the way out — where it is written at once (`flushingNow`).
   */
  #save(root: string, held: Held): void {
    if (this.#held.get(root) !== held || !held.writer) return
    let save = this.#saves.get(root)
    if (!save) {
      const writer = held.writer
      const later: Later = new Later(
        () => {
          if (flushingNow()) return writer.writeNow(held.stored)
          /* What it left (times alone moved) waits for the next write, or the way out — not once forgotten. */
          void writer.write(held.stored).then((left) => {
            if (left && this.#saves.get(root) === later) later.pend()
          })
        },
        { everyMs: READING_SAVE_MS, log: this.#log },
      )
      save = later
      this.#saves.set(root, save)
    }
    save.due()
  }

  /** Write every reading held back now, as the way out does: what a restart would otherwise find older. */
  flush(): void {
    for (const [root, save] of this.#saves) {
      save.drop()
      const held = this.#held.get(root)
      held?.writer?.writeNow(held.stored)
    }
  }

  /**
   * The project was taken off the list: hold nothing for it, so the schedule
   * reads and writes nothing there again. A read already running lands in
   * memory only.
   */
  forget(root: string): void {
    const held = this.#held.get(root)
    if (!held) return
    if (held.soon) clearTimeout(held.soon)
    /* What was read before it was taken off is kept, as it would have been at once. */
    this.#saves.get(root)?.flush()
    this.#saves.delete(root)
    this.#held.delete(root)
  }

  /**
   * The project's own repository moved (`nudge.ts`): read what changed now rather than at the next `every`, as the
   * schedule would — only a project held and looked at in the last half hour, in `schedule` mode (`refusal`), and
   * joining a read already running. Starts nothing for a project that is not held: news never adds one.
   */
  nudged(root: string, now: number = Date.now()): void {
    const held = this.#held.get(root)
    if (!held || now - held.lookedAt > LOOKED_AT_MS) return
    void this.refresh(root, { space: [] }, 'news').catch(() => {})
  }

  /**
   * Somebody is looking at this project right now (a page with its stream open on one of its kehikot): ask each of
   * its sources whether anything moved, with one conditional request made in this process (`peek.ts`), and read what
   * changed when one did, as the repository's news does (`nudged`). Nothing is spawned and nothing is read when
   * nothing moved. Only a project held, in `schedule` mode, with no read running; the sources as the last read
   * worked them out. Answers whether a read was started.
   */
  async peek(root: string): Promise<boolean> {
    const held = this.#held.get(root)
    if (!held || held.running || held.stored.at === null || this.#modeOf(root).mode !== 'schedule') return false
    const sources = this.#sourcesFor(held).filter((source) => source.listed)
    const said = await Promise.all(sources.map((source) => this.#peeks.changed(source).catch(() => null)))
    if (!said.includes(true) || !this.#held.has(root)) return false
    void this.refresh(root, { space: [] }, 'news').catch(() => {})
    return true
  }

  /**
   * The schedule: every project somebody has looked at in the last half hour
   * is read whole once its `every` has passed. Called on a minute tick by the
   * server; never at startup, and never for a project nobody is looking at.
   */
  tick(now: number = Date.now()): void {
    for (const [root, held] of this.#held) {
      if (held.running || now - held.lookedAt > LOOKED_AT_MS) continue
      const { mode, every } = this.#modeOf(root)
      if (mode !== 'schedule') continue
      const last = held.stored.fullAt ? Date.parse(held.stored.fullAt) : 0
      if (now - last >= every * 60_000) void this.refresh(root, { space: [] }, 'schedule').catch(() => {})
    }
  }
}
