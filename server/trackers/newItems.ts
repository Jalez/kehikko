import type { Database } from 'bun:sqlite'
import type { TrackerRow } from 'kehikot-module-protocol'

import { itemId } from '../../src/shared/trackerNotices.ts'

/**
 * What is new in a project's tracker reading for ONE conversation: what `read_tracker` with
 * `new: true` lists. No tracker is asked anything here; the rows are the reading as it is held.
 *
 * ## Why not a time alone
 *
 * A reading is always behind: what changed at 9:50 may be read at 10:15, after a conversation that
 * asked at 10:00. "Updated since you asked" would never tell it, and a source that failed for an
 * hour would lose that hour. So the host numbers the versions it has held: `tracker_moves` keeps,
 * per item, the last `updatedAt` seen and the number it was given when it was first noticed, and a
 * conversation keeps the last number it was told (`tracker_asks`). The numbering happens when
 * somebody asks (`sync`), from the reading then held, so nothing runs for a project nobody asks about.
 *
 * ## An item never held before
 *
 * Is new only when it moved lately: an old issue an epic names today, or a repository added as a
 * source with ten years of issues, is new to the reading and not news. "Lately" is after the
 * conversation's `floor`: where it asked from the first time, and a day before its last ask after that.
 *
 * ## Where it lives
 *
 * In `frame.sqlite`, per project id, never in the project: what this machine's conversations have
 * been told. Bounded: `MOVES_MAX` items a project, `ASKS_MAX` conversations (the least recently used
 * go first), and an answer lists `NEW_SHOWN` unless asked for more (`NEW_SHOWN_MOST`).
 */

const DAY = 86_400_000
/** How far back a conversation that has never asked is answered. */
export const FIRST_ASK_MS = DAY
/** Lines in one answer, unless `limit` says otherwise. */
export const NEW_SHOWN = 30
export const NEW_SHOWN_MOST = 200
/** Items numbered per project; past it, those longest unmoved and no longer in the reading go. */
const MOVES_MAX = 4000
/** Conversations remembered; the least recently used go first. */
export const ASKS_MAX = 2000

export function ensureNewItems(db: Database): void {
  db.exec(`
    create table if not exists tracker_moves (
      project integer not null references projects(id) on delete cascade,
      id      text    not null,
      version text    not null,
      was     text,
      first   integer not null,
      seq     integer not null,
      primary key (project, id)
    );
    create table if not exists tracker_asks (
      project      integer not null references projects(id) on delete cascade,
      conversation text    not null,
      seq          integer not null,
      floor        integer not null,
      since        integer not null,
      told         text    not null default '{}',
      used         integer not null,
      primary key (project, conversation)
    );
  `)
}

/** One thing that happened to an item: who did it by login, and whether that is the person themselves. */
export interface Change {
  what: 'opened' | 'reopened' | 'commented' | 'reviewed' | 'pushed' | 'merged' | 'closed' | 'updated'
  by?: string
  you?: true
  /** The tracker says an automated account did it. */
  bot?: true
}

export interface NewItem {
  row: TrackerRow
  changes: Change[]
}

export interface NewAnswer {
  /** The instant this answer is measured from. */
  since: number
  /** Measured from `FIRST_ASK_MS` ago: the conversation never asked here, or there is none to remember. */
  first: boolean
  /** The items, most relevant first, at most `limit`. */
  items: NewItem[]
  /** How many more there are. */
  rest: number
  /** Items that closed or merged since then and were left out because `closed` was not asked. */
  closedLeftOut: number
}

interface Move {
  id: string
  version: string
  was: string | null
  first: number
  seq: number
}

interface Ask {
  seq: number
  floor: number
  since: number
  /** What was listed while there was more than fits: item id to the number it had. */
  told: Record<string, number>
}

const time = (at: string | null | undefined): number => {
  const t = at ? Date.parse(at) : NaN
  return Number.isFinite(t) ? t : 0
}

/** Number what moved in `rows` since anybody last asked in this project. Every item's move, and the highest number. */
function sync(db: Database, project: number, rows: readonly TrackerRow[]): { moves: Map<string, Move>; top: number } {
  const moves = new Map(
    db.query<Move, [number]>('select id, version, was, first, seq from tracker_moves where project = ?').all(project).map((one) => [one.id, one]),
  )
  let top = 0
  for (const one of moves.values()) top = Math.max(top, one.seq)
  const put = db.query<unknown, [number, string, string, string | null, number, number]>(
    `insert into tracker_moves (project, id, version, was, first, seq) values (?, ?, ?, ?, ?, ?)
     on conflict (project, id) do update set version = excluded.version, was = excluded.was, seq = excluded.seq`,
  )
  const held = new Set<string>()
  for (const row of rows) {
    const id = itemId(row)
    if (held.has(id)) continue
    held.add(id)
    const version = row.updatedAt ?? ''
    const was = moves.get(id)
    if (was && was.version === version) continue
    top += 1
    const move: Move = was ? { id, version, was: was.version, first: was.first, seq: top } : { id, version, was: null, first: top, seq: top }
    moves.set(id, move)
    put.run(project, id, version, move.was, move.first, move.seq)
  }
  if (moves.size > MOVES_MAX) {
    /* Never one the reading holds, and never the highest: its number must not be given again. */
    const go = [...moves.values()].filter((one) => !held.has(one.id) && one.seq !== top).sort((a, b) => a.seq - b.seq).slice(0, moves.size - MOVES_MAX)
    const drop = db.query<unknown, [number, string]>('delete from tracker_moves where project = ? and id = ?')
    for (const one of go) drop.run(project, one.id)
  }
  return { moves, top }
}

function askOf(db: Database, project: number, conversation: string): Ask | null {
  const row = db
    .query<{ seq: number; floor: number; since: number; told: string }, [number, string]>('select seq, floor, since, told from tracker_asks where project = ? and conversation = ?')
    .get(project, conversation)
  if (!row) return null
  let told: Record<string, number> = {}
  try {
    told = JSON.parse(row.told) as Record<string, number>
  } catch {
    /* A record that will not read lists those again, which loses nothing. */
  }
  return { seq: row.seq, floor: row.floor, since: row.since, told }
}

function keepAsk(db: Database, project: number, conversation: string, ask: Ask, now: number): void {
  db.query(
    `insert into tracker_asks (project, conversation, seq, floor, since, told, used) values (?, ?, ?, ?, ?, ?, ?)
     on conflict (project, conversation) do update set seq = excluded.seq, floor = excluded.floor, since = excluded.since, told = excluded.told, used = excluded.used`,
  ).run(project, conversation, ask.seq, ask.floor, ask.since, JSON.stringify(ask.told), now)
  db.query('delete from tracker_asks where rowid in (select rowid from tracker_asks order by used desc limit -1 offset ?)').run(ASKS_MAX)
}

/**
 * What happened to an item after `from`, told from its row alone: `opened` when it was also made
 * after `opened` (null: the conversation knew of it), then where it ended up, then the newest thing
 * somebody did. `updated` when the row says it moved and not how (a label, an edit).
 */
export function changesOf(row: TrackerRow, from: number, opened: number | null): Change[] {
  const out: Change[] = []
  const author = row.authorLogin ?? row.author ?? undefined
  if (opened !== null && time(row.createdAt) > opened) {
    out.push({ what: 'opened', ...(author ? { by: author } : {}), ...(row.myRoles?.includes('author') ? { you: true as const } : {}) })
  }
  const activity = row.lastActivity
  const did = activity && time(activity.at) > from ? activity : undefined
  const by: Omit<Change, 'what'> = did
    ? { by: did.login, ...(did.mine === true ? { you: true as const } : {}), ...(did.bot === true ? { bot: true as const } : {}) }
    : {}
  if (row.state !== 'open') {
    if (time(row.mergedAt ?? row.closedAt) > from) out.push({ what: row.state === 'merged' ? 'merged' : 'closed', ...(did?.kind === 'state' ? by : {}) })
  } else if (did?.kind === 'state' && time(did.at) > time(row.createdAt)) out.push({ what: 'reopened', ...by })
  if (did?.kind === 'comment') out.push({ what: 'commented', ...by })
  else if (did?.kind === 'review') out.push({ what: 'reviewed', ...by })
  else if (did?.kind === 'commit' && !out.some((one) => one.what === 'opened')) out.push({ what: 'pushed', ...by })
  return out.length ? out : [{ what: 'updated' }]
}

/** How soon somebody looking for work should read it: issues that are new or talked about, then changes, then what ended. */
export function rankOf({ row, changes }: NewItem): number {
  const has = (what: Change['what']) => changes.some((one) => one.what === what)
  const talked = changes.some((one) => (one.what === 'commented' || one.what === 'reviewed') && !one.bot)
  if (row.state !== 'open') return 9
  if (row.kind === 'issue') return has('opened') ? 0 : has('reopened') ? 1 : talked ? 2 : 7
  if (row.myRoles?.includes('reviewer-asked')) return 3
  return has('opened') || has('reopened') ? 4 : talked ? 5 : has('pushed') ? 6 : 8
}

/**
 * What is new in `rows` for a conversation, and the record that it was told. `since` looks back to
 * an instant instead of the conversation's own record. Without a conversation (`null`) nothing is
 * remembered, and the answer is the last `FIRST_ASK_MS` each time.
 *
 * What does not fit is not told: the same ask again lists the rest.
 */
export function newItems(
  db: Database,
  ask: { project: number; conversation: string | null; rows: readonly TrackerRow[]; now: number; since?: number; closed?: boolean; limit?: number },
): NewAnswer {
  ensureNewItems(db)
  const limit = ask.limit ?? NEW_SHOWN
  return db.transaction((): NewAnswer => {
    const { moves, top } = sync(db, ask.project, ask.rows)
    const was = ask.conversation === null ? null : askOf(db, ask.project, ask.conversation)
    const start = ask.since ?? ask.now - FIRST_ASK_MS
    const from: Ask = ask.since === undefined && was ? was : { seq: 0, floor: start, since: start, told: {} }
    const found: NewItem[] = []
    let closedLeftOut = 0
    const seen = new Set<string>()
    for (const row of ask.rows) {
      const id = itemId(row)
      const move = moves.get(id)
      if (!move || seen.has(id)) continue
      seen.add(id)
      if (move.seq <= from.seq || (from.told[id] ?? 0) >= move.seq) continue
      const unknown = move.first > from.seq
      if (unknown && time(row.updatedAt) <= from.floor) continue
      if (row.state !== 'open' && !ask.closed) {
        closedLeftOut += 1
        continue
      }
      /* The reading is behind, so what moved a known item may be older than the last ask: it is whatever is newer than the version held before. */
      const after = unknown ? from.floor : Math.min(from.since, time(move.was))
      found.push({ row, changes: changesOf(row, after, unknown ? from.floor : null) })
    }
    found.sort((a, b) => rankOf(a) - rankOf(b) || time(b.row.updatedAt) - time(a.row.updatedAt))
    const items = found.slice(0, limit)
    const rest = found.length - items.length
    if (ask.conversation !== null) {
      const next: Ask = rest
        ? { ...from, told: { ...from.told, ...Object.fromEntries(items.map(({ row }) => [itemId(row), moves.get(itemId(row))!.seq])) } }
        : { seq: top, floor: ask.now - DAY, since: ask.now, told: {} }
      keepAsk(db, ask.project, ask.conversation, next, ask.now)
    }
    return { since: from.since, first: was === null && ask.since === undefined, items, rest, closedLeftOut }
  })()
}
