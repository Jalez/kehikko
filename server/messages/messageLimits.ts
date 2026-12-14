import type { Database } from 'bun:sqlite'
import { LIMITS } from 'kehikot-module-protocol'

/**
 * How many messages one conversation may send in a minute and in an hour (`send_message`, Jalez/kehikko#776): the
 * person's, per project, on Project settings › Sub-space runs. Each is a whole number from 1 up, with no fixed most (the
 * person dislikes caps, #741), or null: Off, no limit. A project with none set has the protocol's
 * (`LIMITS.MESSAGES_PER_MINUTE`, `MESSAGES_PER_HOUR`). Kept in `frame.sqlite`, never in the project; only the person's
 * page changes them (the parents settings route, `PAGE_ONLY`).
 */

export interface MessageLimits {
  /** At most this many a minute from one conversation; null: Off. */
  messagesPerMinute: number | null
  /** At most this many an hour from one conversation; null: Off. */
  messagesPerHour: number | null
}

export const MESSAGE_LIMIT_DEFAULTS: MessageLimits = { messagesPerMinute: LIMITS.MESSAGES_PER_MINUTE, messagesPerHour: LIMITS.MESSAGES_PER_HOUR }

function ready(db: Database): void {
  db.exec(`
    create table if not exists message_limits (
      project    integer primary key,
      per_minute integer,
      per_hour   integer,
      at         integer not null
    )
  `)
}

/** The project's limits: as the person set them, else the defaults. */
export function messageLimitsOf(db: Database, project: number): MessageLimits {
  ready(db)
  const row = db.query<{ per_minute: number | null; per_hour: number | null }, [number]>('select per_minute, per_hour from message_limits where project = ?').get(project)
  return row ? { messagesPerMinute: row.per_minute, messagesPerHour: row.per_hour } : { ...MESSAGE_LIMIT_DEFAULTS }
}

/** The person's change of one or both, kept whole. */
export function setMessageLimits(db: Database, project: number, change: Partial<MessageLimits>, at: number = Date.now()): void {
  const next = { ...messageLimitsOf(db, project), ...change }
  db.query('insert into message_limits (project, per_minute, per_hour, at) values (?, ?, ?, ?) on conflict (project) do update set per_minute = excluded.per_minute, per_hour = excluded.per_hour, at = excluded.at').run(
    project,
    next.messagesPerMinute,
    next.messagesPerHour,
    at,
  )
}

/** One limit as a change gives it: null (Off), or a whole number from 1 with no fixed most; undefined when it is neither. */
export function messageLimitOf(value: unknown): number | null | undefined {
  if (value === null) return null
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 ? value : undefined
}

/**
 * When the next send goes through, in ms from `now`, for a window of `windowMs` holding `ats` (the counted sends' times)
 * and a limit of `limit`: the moment enough of them leave the window that one more fits. 0 when one fits now.
 */
export function retryAfterMs(ats: readonly number[], limit: number, windowMs: number, now: number): number {
  const inWindow = ats.filter((at) => now - at < windowMs).sort((a, b) => a - b)
  if (inWindow.length < limit) return 0
  return Math.max(1, inWindow[inWindow.length - limit]! + windowMs - now)
}

/** "23 s", "4 min": a wait in words, rounded up. */
export function waitSaid(ms: number): string {
  const seconds = Math.ceil(ms / 1000)
  return seconds <= 90 ? `${seconds} s` : `${Math.ceil(seconds / 60)} min`
}

/** Who sends, as the rate reads it. */
interface RateSender {
  module: string
  session: string
}

/**
 * Why a conversation's message is refused for its rate, with when the next one goes through, or null. Only messages
 * that were kept are counted: a refused send never was, so it never counts (#776). A session's are counted per
 * conversation in its project; a conversation outside Kehikot (`outside`) is counted by its address, and all of them
 * together in the project at `outsideTogether` times the limits.
 */
export function sendRateRefusal(db: Database, project: number, from: RateSender, now: number, outside: { module: string; together: number } | null): string | null {
  const limits = messageLimitsOf(db, project)
  const windows = [
    { per: 'minute' as const, ms: 60_000, limit: limits.messagesPerMinute },
    { per: 'hour' as const, ms: 3_600_000, limit: limits.messagesPerHour },
  ]
  const isOutside = outside !== null && from.module === outside.module
  const own = isOutside
    ? db.query<{ at: number }, [string, string, number]>('select at from agent_messages where from_module = ? and from_session = ? and at > ?').all(from.module, from.session, now - 3_600_000)
    : db
        .query<{ at: number }, [number, string, string, number]>('select at from agent_messages where project = ? and from_module = ? and from_session = ? and person = 0 and tell = 0 and copy_of is null and at > ?')
        .all(project, from.module, from.session, now - 3_600_000)
  for (const window of windows) {
    if (window.limit === null) continue
    const wait = retryAfterMs(own.map((one) => one.at), window.limit, window.ms, now)
    if (wait > 0) return rateSaid('this session', window.per, window.limit, wait)
  }
  if (!isOutside) return null
  const together = db.query<{ at: number }, [number, string, number]>('select at from agent_messages where project = ? and from_module = ? and at > ?').all(project, from.module, now - 3_600_000)
  for (const window of windows) {
    if (window.limit === null) continue
    const wait = retryAfterMs(together.map((one) => one.at), outside.together * window.limit, window.ms, now)
    if (wait > 0) return rateSaid('conversations outside Kehikot to this project, all of them together', window.per, outside.together * window.limit, wait)
  }
  return null
}

/** The refusal: the limit, and when the next send will go through. */
export const rateSaid = (who: string, per: 'minute' | 'hour', limit: number, wait: number): string =>
  `Too many messages from ${who} in the last ${per}: at most ${limit}. Nothing was sent; try again in ${waitSaid(wait)}, when the next one will go through. The person sets these limits in Project settings › Sub-space runs.`
