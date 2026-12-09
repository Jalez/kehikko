import type { Database } from 'bun:sqlite'
import { LIMITS, type MessageTo } from 'kehikot-module-protocol'

import { OUTSIDE } from '../../src/shared/outside.ts'
import { ensureDoorPlaces, newestFirst, touchToken, type Here } from './doorPlaces.ts'
import type { Reader, SessionKey } from './agentMessages.ts'

/**
 * A session's address, one rule for every door (#555, #556): `{ module, session }` with the session's
 * WHOLE id, as `read_messages` says "This conversation’s address" and every list of sessions prints it.
 * Never a prefix, never a guess: a message to an address no session of the project has is refused in
 * words, naming the addresses it may have meant, and never answered "Sent".
 *
 * Who the sessions are is what the host already holds: each token its agent modules issued
 * (`door_tokens`), with the session it was last read to be and that session's place, written whenever
 * the host reads a token's record (`heard`) — its notes at a prompt or between tool calls, its messages,
 * its notices. A session is known in a project while it was heard from within `LIMITS.MESSAGES_UNREAD_MS`,
 * the time a message waits for it unread: one heard from longer ago would not be handed it anyway.
 */

/** How long a session counts as one of its project's after it was last heard from: as long as a message waits for it. */
export const KNOWN_MS = LIMITS.MESSAGES_UNREAD_MS

/** A session of a project as the host last heard it: its address, the token it came with, and its place then. */
export interface KnownSession extends SessionKey {
  token: string
  projectUid: string
  /** Its place when it was last heard, as a message's reader (`isFor`). */
  reader: Reader
  /** When it was last heard from, in ms. */
  heard: number
}

const ensured = new WeakSet<Database>()
function ensure(db: Database): void {
  if (ensured.has(db)) return
  ensureDoorPlaces(db)
  ensured.add(db)
}

/** The session behind a token and its place, as the host just read them: kept with the token. */
export function heard(db: Database, token: string, session: string, here: Pick<Here, 'epic' | 'parts' | 'key' | 'space'>, now = Date.now()): void {
  ensure(db)
  const place = JSON.stringify({ epic: here.epic, parts: here.parts, kehikko: here.key, space: here.space ?? null })
  /* Heard at every prompt: the session and place are written when they changed, the time is held in memory (`touchToken`). */
  db.query('update door_tokens set session = ?, place = ? where token = ? and (session is not ? or place is not ?)').run(session, place, token, session, place)
  touchToken(db, token, now)
}

/** The rows used since `since`, by `used` as it is now (`newestFirst`). */
function usedSince<T extends { token: string; used: number }>(db: Database, rows: readonly T[], since: number): T[] {
  return newestFirst(db, rows).filter((row) => row.used >= since)
}

interface Row {
  token: string
  module: string
  project_uid: string
  session: string
  place: string | null
  used: number
}

function knownOf(row: Row): KnownSession {
  type Place = { epic?: unknown; parts?: unknown; kehikko?: unknown; space?: unknown }
  let place = null as Place | null
  try {
    place = row.place ? (JSON.parse(row.place) as Place) : null
  } catch {
    place = null
  }
  const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string') : [])
  return {
    module: row.module,
    session: row.session,
    token: row.token,
    projectUid: row.project_uid,
    heard: row.used,
    reader: {
      module: row.module,
      session: row.session,
      epic: typeof place?.epic === 'string' ? place.epic : null,
      kehikko: typeof place?.kehikko === 'string' ? place.kehikko : null,
      parts: strings(place?.parts),
      space: Array.isArray(place?.space) ? strings(place.space) : null,
    },
  }
}

/** One per address, the most recently heard: a session that was given several tokens is one session. */
function latest(rows: readonly Row[]): KnownSession[] {
  const out = new Map<string, Row>()
  for (const row of rows) {
    const key = `${row.module}\n${row.session}`
    if ((out.get(key)?.used ?? -1) < row.used) out.set(key, row)
  }
  return [...out.values()].map(knownOf)
}

/** The sessions of a project heard from lately, one per address. */
export function knownIn(db: Database, projectUid: string | null, now = Date.now()): KnownSession[] {
  if (!projectUid) return []
  ensure(db)
  return latest(
    usedSince(
      db,
      db.query<Row, [string]>('select token, module, project_uid, session, place, used from door_tokens where project_uid = ? and session is not null').all(projectUid),
      now - KNOWN_MS,
    ),
  )
}

/** The projects (by uid) other than this one where a session by this id was heard from lately: where a message to it belongs. */
export function knownElsewhere(db: Database, session: string, projectUid: string | null, now = Date.now()): KnownSession[] {
  ensure(db)
  return latest(
    usedSince(
      db,
      db.query<Row, [string, string]>('select token, module, project_uid, session, place, used from door_tokens where session = ? and project_uid != ?').all(session, projectUid ?? ''),
      now - KNOWN_MS,
    ),
  )
}

/** The tokens of a project whose session the host has not read yet, or not lately: what is asked before an address is refused. */
export function unreadTokens(db: Database, projectUid: string | null, now = Date.now(), most = 64): { token: string; module: string }[] {
  if (!projectUid) return []
  ensure(db)
  const rows = db
    .query<{ token: string; module: string; session: string | null; used: number }, [string]>('select token, module, session, used from door_tokens where project_uid = ?')
    .all(projectUid)
  return newestFirst(db, rows)
    .filter((row) => row.session === null || row.used < now - KNOWN_MS)
    .slice(0, most)
    .map(({ token, module }) => ({ token, module }))
}

/** An address as it is written to be passed back: the JSON `send_message` takes. */
export const addressWords = (one: SessionKey): string => JSON.stringify({ module: one.module, session: one.session })

/**
 * Why a message to this address cannot be sent in this project, or null when a session of the project
 * has it. Only an address to one session (`to.session`) of an agent module is held to a session: one to
 * a module, a place or the project goes to whoever is there (and the answer says how many that is), and
 * one to a conversation outside Kehikot is held by its own rule (`unreachable` in `messageRoutes.ts`).
 */
export function addressRefused(
  to: MessageTo | undefined,
  known: readonly KnownSession[],
  project: { name: string },
  elsewhere: readonly { session: KnownSession; project: string }[],
): string | null {
  const asked = to?.session
  if (!asked || asked.module === OUTSIDE.module) return null
  if (known.some((one) => one.module === asked.module && one.session === asked.session)) return null
  const there = elsewhere.find((one) => one.session.module === asked.module)
  if (there) {
    return `${addressWords(asked)} is a session of ${there.project}, not of ${project.name}. Call send_message again with project: ${JSON.stringify(there.project)} to send it there. Nothing was sent.`
  }
  const near = known.filter(
    (one) => one.session !== asked.session ? one.session.startsWith(asked.session) || asked.session.startsWith(one.session) : one.module !== asked.module,
  )
  const meant = near.length
    ? ` Did you mean ${near.slice(0, 5).map(addressWords).join(' or ')}? A session's address is its module and its WHOLE id, never the short id a list shows beside it.`
    : ` A session's address is its module and its whole id, as read_messages says "This conversation’s address".`
  return `No session of ${project.name} has the address ${addressWords(asked)}: none was heard from there in the last ${Math.round(KNOWN_MS / 3_600_000)} hours.${meant} Nothing was sent.`
}
