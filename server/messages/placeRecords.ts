import { randomBytes } from 'node:crypto'
import type { Database } from 'bun:sqlite'

import { isReservedId } from '../../src/shared/hostIds.ts'
import type { Canvas } from '../projects/canvases.ts'
import type { Project } from '../projects/projects.ts'
import { changedOnly, Stamps } from '../base/quietWrites.ts'

/**
 * Whose place is this conversation? (protocol 2.4.0, `PLACE_PARAM`)
 *
 * A person runs several agent sessions, each about its own epic, and switches
 * the epic on screen while they work. The door used to answer every session
 * about the open kehikko and the project's epic — what the person looked at
 * last — so a session working on "methods" was told about "results" the moment
 * the person looked there.
 *
 * ## Records, never guesses
 *
 * A conversation's place is what a RECORD says, and only that. Nothing here
 * takes a folder or the screen as a stand-in. There are two records, each with
 * one owner and its own key, so no two stores can disagree about one thing:
 *
 *  - **A conversation a module started** (an agent module's, from a place): the
 *    module that keeps the conversation records owns them — in its own folder,
 *    `<project>/.kehikot/<module>/` — and hands the session a token on every Kehikot door's URL.
 *    The host keeps where to ASK about a token (`door_tokens`: the token,
 *    the module that issued it, the project's id). A call
 *    with the token is answered from the module's record as it is NOW
 *    (`RECORDED_PLACE_PATH` on the module), so a conversation moved to another
 *    place, or carried on under a new id, is answered right. What the module
 *    last said is kept beside the token (`keepSaid`) only to answer for a
 *    module that does not answer — one starting with a restarted host (#566).
 *  - **A connection nothing started** — an agent the person opened elsewhere.
 *    The agent does not tell an MCP server which conversation is calling
 *    (measured on 2.1.304: no header, no `initialize` field, and
 *    `${CLAUDE_CODE_SESSION_ID}` in a config is not expanded to the session's
 *    own id). What the door CAN know is the MCP session it handed out at
 *    `initialize` (`Mcp-Session-Id`). The record for one is the host's
 *    (`door_sessions`). Its first tool call settles one with nobody asked
 *    (`settledPlace`): the project its token names, or else the project open
 *    on screen; the epic only when that project has exactly one, otherwise
 *    the whole project. The answer says so, and `set_my_place` changes it.
 *    The person is never asked which epic a conversation is for.
 *
 * ## What a token is, and is not
 *
 * A pointer, not a credential. It names one conversation's record and grants
 * nothing a call could not do by naming the same kehikko and epic in its
 * arguments — the door is open to every program on this machine already. It
 * is random so that two conversations never share one by accident.
 *
 * Both tables are in `frame.sqlite`, so a restarted host answers a running
 * session's next call as before. A project is kept by its id (`uid`, protocol
 * 2.1.0), so a renamed folder is followed. Nothing here is written into a
 * project.
 */

/** More tokens than conversations anybody keeps; the least recently used go first. */
const TOKENS_MAX = 4000
/** More MCP sessions than a machine holds open; the least recently used go first. */
const SESSIONS_MAX = 2000
export const PLACE_TOKEN = /^[A-Za-z0-9_-]{22,64}$/
/** The query parameter, as the protocol (2.4.0) spells it: `PLACE_PARAM`. */
export const PLACE_PARAM = 'kehikot-place'
/** Where a module that keeps conversation records answers for a token (protocol 2.4.0, `RECORDED_PLACE_PATH`). */
export const RECORDED_PLACE_PATH = '/api/kehikot/place'
const SESSION_ID = /^[A-Za-z0-9_-]{16,64}$/
const SLUG = /^[a-z0-9-]{1,80}$/
const KEY = /^[a-z0-9][a-z0-9-]{0,30}[a-z0-9]$/
const MODULE_ID = /^[a-z0-9][a-z0-9.-]{1,62}[a-z0-9]$/

/**
 * When each token and each MCP session was last used, held in memory (`Stamps`, `quietWrites.ts`): every
 * door call and every `/host/place` uses one, and writing `used` each time was a write to `frame.sqlite`
 * per call. Written at most every `STAMP_FLUSH_MS` and on the way out; whatever orders or filters by
 * `used` reads it through `newestFirst`, and the least recently used go only after a flush (`trim`).
 */
const stamped = new WeakMap<Database, { tokens: Stamps; sessions: Stamps }>()
function stampsOf(db: Database): { tokens: Stamps; sessions: Stamps } {
  let held = stamped.get(db)
  if (!held) {
    const writer = (table: 'door_tokens' | 'door_sessions', key: string) => (stamps: ReadonlyMap<string, number>) => {
      const update = db.query(`update ${table} set used = ? where ${key} = ? and used < ?`)
      db.transaction(() => {
        for (const [one, at] of stamps) update.run(at, one, at)
      })()
    }
    held = { tokens: new Stamps(writer('door_tokens', 'token')), sessions: new Stamps(writer('door_sessions', 'id')) }
    stamped.set(db, held)
  }
  return held
}

/** A token was used now. Held in memory; see `stampsOf`. */
export function touchToken(db: Database, token: string, now = Date.now()): void {
  stampsOf(db).tokens.touch(token, now)
}

/** When a token was last used (the stored time, or a later one held in memory); null for one never issued. Touches none. */
export function tokenUsedAt(db: Database, token: string): number | null {
  const row = db.query<{ used: number }, [string]>('select used from door_tokens where token = ?').get(token)
  return row ? stampsOf(db).tokens.at(token, row.used) : null
}

/** Token rows with `used` as it is now — the stored time, or the later one held in memory — most recently used first. */
export function newestFirst<T extends { token: string; used: number }>(db: Database, rows: readonly T[]): T[] {
  const tokens = stampsOf(db).tokens
  return rows.map((row) => ({ ...row, used: tokens.at(row.token, row.used) })).sort((a, b) => b.used - a.used)
}

export function ensureDoorPlaces(db: Database): void {
  db.exec(`
    create table if not exists door_tokens (
      token       text primary key,
      module      text not null,
      project_uid text not null,
      made        integer not null,
      used        integer not null
    );
    create table if not exists door_sessions (
      id          text primary key,
      client      text not null default '',
      place       text,
      asked       integer,
      project_uid text,
      made        integer not null,
      used        integer not null
    );
  `)
  /* The token a connection proved it is (a key passed once as `placeToken`): absent from an older file. */
  const columns = db.query<{ name: string }, []>('pragma table_info(door_sessions)').all()
  if (!columns.some((one) => one.name === 'token')) db.exec('alter table door_sessions add column token text')
  /* The address a connection with no token is answered at (`addressOf`): absent from an older file. */
  if (!columns.some((one) => one.name === 'address')) db.exec('alter table door_sessions add column address text')
  /* The revision of the tool list a connection was last given (`toolListChanged.ts`, #630): absent from an older file. */
  if (!columns.some((one) => one.name === 'listed')) db.exec('alter table door_sessions add column listed text')
  /* The session a token was last read to be, and its place then (`addresses.ts`): absent from an older file. */
  const tokenColumns = db.query<{ name: string }, []>('pragma table_info(door_tokens)').all()
  if (!tokenColumns.some((one) => one.name === 'session')) db.exec('alter table door_tokens add column session text')
  if (!tokenColumns.some((one) => one.name === 'place')) db.exec('alter table door_tokens add column place text')
  /* What the token's module last said its record is (`saidLast`): absent from an older file. */
  if (!tokenColumns.some((one) => one.name === 'said')) db.exec('alter table door_tokens add column said text')
}

/**
 * The token a door call speaks for. A conversation proves which one it is with ONE key, the place token
 * its agent module issued for it, however it started (protocol 2.95.0):
 *
 *  - on the door's URL (`?kehikot-place=`): a conversation the module launched. As it came.
 *  - as the call's `placeToken` argument: a conversation placed afterwards, given its key in words by
 *    its module. Believed only when it is a token issued here (`door_tokens`); then this MCP session is
 *    bound to it, so the conversation passes it once per connection.
 *  - the token this MCP session was bound to earlier, while it is still issued.
 *
 * Never a session id, never a guess: what is not an issued token is no identity at all. Its place is
 * what its module's record says now — `resolveHere` asks the module on every call — and the place said last while
 * the module does not say one (#629); it ends when the module says the conversation is `closed`.
 */
export function doorToken(db: Database, urlToken: unknown, session: unknown, args: unknown, now = Date.now()): string | null {
  if (typeof urlToken === 'string' && urlToken) return urlToken
  const given = args && typeof args === 'object' && !Array.isArray(args) ? (args as Record<string, unknown>).placeToken : undefined
  const bound = typeof session === 'string' && SESSION_ID.test(session)
  if (typeof given === 'string' && PLACE_TOKEN.test(given)) {
    const issued = db.query<{ token: string }, [string]>('select token from door_tokens where token = ?').get(given)
    if (issued) {
      if (bound) {
        db.query('update door_sessions set token = ? where id = ? and token is not ?').run(given, session, given)
        stampsOf(db).sessions.touch(session as string, now)
      }
      return given
    }
  }
  if (!bound) return null
  const row = db.query<{ token: string | null }, [string]>('select token from door_sessions where id = ?').get(session as string)
  if (!row?.token) return null
  const still = db.query<{ token: string }, [string]>('select token from door_tokens where token = ?').get(row.token)
  return still ? row.token : null
}

/** A place as a record says it: the project by id, the epic, the parts, the kehikko by key. */
export interface Recorded {
  projectUid: string
  epic: string | null
  parts: string[]
  kehikko: string | null
  /** The conversation the record is about, when the record names one (a module's: the agent's session id). */
  conversation?: string | null
  /**
   * The space by its path of ids (protocol 2.89.0), when the record keeps one deeper than epic and parts
   * say. A module record before 2.89.0 has none; then the space is what epic and parts make.
   */
  space?: string[] | null
  /** The conversation named this place itself (`set_my_place`); absent on one the host settled it in, and from an older host. */
  named?: boolean
}

export interface DoorSession {
  id: string
  client: string
  place: Recorded | null
  asked: number | null
  projectUid: string | null
}

const fresh = (bytes: number) => randomBytes(bytes).toString('base64url')

/** Whether a place read off a module or a body is spelled as one. */
export function wellFormed(place: { epic: unknown; parts: unknown; kehikko: unknown }): boolean {
  if (place.epic !== null && (typeof place.epic !== 'string' || !SLUG.test(place.epic))) return false
  if (!Array.isArray(place.parts) || place.parts.length > 128 || place.parts.some((one) => typeof one !== 'string' || !SLUG.test(one))) return false
  if (place.kehikko !== null && (typeof place.kehikko !== 'string' || !KEY.test(place.kehikko))) return false
  const space = (place as { space?: unknown }).space
  if (space === undefined || space === null) return true
  /* Root, the whole project (protocol 2.142.0): `[]`, with no epic and no parts. */
  if (Array.isArray(space) && space.length === 0) return place.epic === null && place.parts.length === 0
  return Array.isArray(space) && space.length > 0 && space.length <= 32 && space.every((one) => typeof one === 'string' && SLUG.test(one)) && space[0] === place.epic
}

/** Where to ask about a token: the module that issued it, in a project. Kept again on every issue. */
export function issue(db: Database, token: string, module: string, projectUid: string, now = Date.now()): boolean {
  /* The host's own ids run no sessions: a token under one would speak as the host, or as a conversation outside Kehikot. */
  if (!PLACE_TOKEN.test(token) || !MODULE_ID.test(module) || isReservedId(module) || !projectUid) return false
  /* Issued again as it was (every `/host/place` issues): only used, which is held in memory. */
  const had = db.query<{ one: number }, [string]>('select 1 as one from door_tokens where token = ?').get(token) !== null
  db.query(
    `insert into door_tokens (token, module, project_uid, made, used) values (?, ?, ?, ?, ?)
     on conflict (token) do update set module = excluded.module, project_uid = excluded.project_uid,
       said = case when door_tokens.module = excluded.module and door_tokens.project_uid = excluded.project_uid then door_tokens.said else null end
     ${changedOnly('door_tokens', ['module', 'project_uid'])}`,
  ).run(token, module, projectUid, now, now)
  touchToken(db, token, now)
  if (!had) trim(db, 'door_tokens', 'token', TOKENS_MAX)
  return true
}

/** The tokens issued in a project, most recently used first, at most `limit`: where `sessions.placeOf` asks (protocol 2.85.0). Touches none. */
export function tokensOf(db: Database, projectUid: string, limit = 64): { token: string; module: string }[] {
  return newestFirst(db, db.query<{ token: string; module: string; used: number }, [string]>('select token, module, used from door_tokens where project_uid = ?').all(projectUid))
    .slice(0, limit)
    .map(({ token, module }) => ({ token, module }))
}

/**
 * What a token's module last said its record is, kept with the token (#566). A module that does not answer — it is
 * starting with the host after a restart, or busy past the ask's time — is answered for by this, so a conversation it
 * placed keeps its place, and with it what that place makes it (its space's parent), instead of being settled at Root
 * for a connection that is merely new. In `frame.sqlite`, so a restarted host has it; never in the project. So is one
 * that answers a null place without `closed` (a record not read yet, #629). Only a module that says the conversation
 * is `closed` is believed to have none: `keepSaid(db, token, null)`.
 */
export function keepSaid(db: Database, token: string, said: Omit<Recorded, 'projectUid'> | null): void {
  const text = said ? JSON.stringify(said) : null
  db.query('update door_tokens set said = ? where token = ? and said is not ?').run(text, token, text)
}

/** What a token's module last said (`keepSaid`), when it is still spelled as a place; else null. */
export function saidLast(db: Database, token: string): Omit<Recorded, 'projectUid'> | null {
  const raw = db.query<{ said: string | null }, [string]>('select said from door_tokens where token = ?').get(token)?.said ?? null
  if (!raw) return null
  try {
    const read = JSON.parse(raw) as Omit<Recorded, 'projectUid'>
    if (!read || typeof read !== 'object' || !wellFormed(read)) return null
    const conversation = typeof read.conversation === 'string' ? read.conversation : null
    return { epic: read.epic, parts: [...read.parts], kehikko: read.kehikko, conversation, ...(Array.isArray(read.space) ? { space: [...read.space] } : {}) }
  } catch {
    return null
  }
}

/** Who issued a token, or null. Touches it. */
export function issuerOf(db: Database, token: unknown, now = Date.now()): { token: string; module: string; projectUid: string } | null {
  if (typeof token !== 'string' || !PLACE_TOKEN.test(token)) return null
  const row = db.query<{ module: string; project_uid: string }, [string]>('select module, project_uid from door_tokens where token = ?').get(token)
  if (!row) return null
  touchToken(db, token, now)
  return { token, module: row.module, projectUid: row.project_uid }
}

function trim(db: Database, table: 'door_tokens' | 'door_sessions', key: string, max: number): void {
  const n = db.query<{ n: number }, []>(`select count(*) as n from ${table}`).get()!.n
  if (n <= max) return
  /* The least recently used as they are now: what is held in memory first. */
  const stamps = stampsOf(db)
  if (table === 'door_tokens') stamps.tokens.flush()
  else stamps.sessions.flush()
  db.query(`delete from ${table} where ${key} in (select ${key} from ${table} order by used asc limit ?)`).run(n - max)
}

/** A new MCP session, given at `initialize`. `client` is what the client called itself, for the Inbox's sentence. */
export function openSession(db: Database, client: string, now = Date.now()): string {
  const id = fresh(24)
  db.query('insert into door_sessions (id, client, made, used) values (?, ?, ?, ?)').run(id, client.slice(0, 80), now, now)
  trim(db, 'door_sessions', 'id', SESSIONS_MAX)
  return id
}

function placeFrom(raw: string | null): Recorded | null {
  if (!raw) return null
  try {
    const read = JSON.parse(raw) as Recorded
    return read && typeof read.projectUid === 'string' && wellFormed(read) ? read : null
  } catch {
    return null
  }
}

export function sessionOf(db: Database, id: unknown, now = Date.now()): DoorSession | null {
  if (typeof id !== 'string' || !SESSION_ID.test(id)) return null
  const row = db
    .query<{ id: string; client: string; place: string | null; asked: number | null; project_uid: string | null }, [string]>(
      'select id, client, place, asked, project_uid from door_sessions where id = ?',
    )
    .get(id)
  if (!row) return null
  stampsOf(db).sessions.touch(id, now)
  return { id: row.id, client: row.client, place: placeFrom(row.place), asked: row.asked, projectUid: row.project_uid }
}

/**
 * The address a connection with no token is answered at (#469), made the first time it is asked for and
 * kept with the connection, wherever its place moves. Random, and never the MCP session's id: who is told
 * the address can write to the conversation and cannot speak as it. Null for a connection this host does
 * not hold.
 */
export function addressOf(db: Database, session: unknown): string | null {
  if (typeof session !== 'string' || !SESSION_ID.test(session)) return null
  db.query('update door_sessions set address = ? where id = ? and address is null').run(`c-${fresh(12)}`, session)
  return db.query<{ address: string | null }, [string]>('select address from door_sessions where id = ?').get(session)?.address ?? null
}

/** Whether a connection this host holds has this address. */
export function addressHeld(db: Database, address: string): boolean {
  return db.query<{ id: string }, [string]>('select id from door_sessions where address = ?').get(address) !== null
}

/** Record an MCP session's place. */
export function record(db: Database, id: string, place: Recorded): boolean {
  if (!wellFormed(place)) return false
  const parts = [...new Set(place.parts)].sort()
  return db.query('update door_sessions set place = ?, asked = null where id = ?').run(JSON.stringify({ ...place, parts }), id).changes > 0
}

/**
 * The place a connection with no readable record is settled in, with nobody asked: the project
 * the call's token names, or else the project the person has open; the epic only when that
 * project has exactly one (anything else would be a guess), otherwise the whole project; the
 * kehikko open on screen when it is in that project. Null when no project can be named.
 */
export function settledPlace(
  project: Project | null,
  slugs: ReadonlySet<string> | null,
  open: Canvas | null,
): Omit<Recorded, 'projectUid'> & { project: Project } | null {
  if (!project || !project.uid || project.missing) return null
  const only = slugs && slugs.size === 1 ? [...slugs][0]! : null
  return { project, epic: only && SLUG.test(only) ? only : null, parts: [], kehikko: open && open.project === project.id ? open.key : null }
}
