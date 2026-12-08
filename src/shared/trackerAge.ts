import { z } from 'zod'

import { ago } from './trackerSources.ts'

/**
 * How old the tracker reading is, said honestly.
 *
 * The reading keeps two times: `at`, when it last changed for any reason (a read of one
 * item an agent asked to refresh, or somebody opened, moves it), and `fullAt`, when the
 * whole project was last read. The bar's strip says the age of the WHOLE read — "trackers
 * read 2 h ago" — because that is the claim it makes about every item. A read of one item
 * since then is not a read of the project, so it is said apart: "· 1 item since", with
 * the refs and their times in the strip's menu. Shared by the page and the agents' door.
 *
 * Only rows read AFTER the whole read are said. A row read before it is not stale for
 * that: a scheduled read asks only what changed, and a row the tracker said did not
 * change keeps the `readAt` of the read that last fetched it. A source that failed says
 * so on its own line.
 */

/** One item read after the last whole read: its ref, and when. */
export const readSinceSchema = z.object({ ref: z.string(), at: z.string() })
export type ReadSince = z.infer<typeof readSinceSchema>

/** At most this many items read since are named; the count says the rest. */
export const SINCE_SHOWN = 20

/** The items of a reading read after its last whole read (all of them when it never had one), newest first. */
export function readSince(rows: ReadonlyArray<{ ref: string; readAt: string }>, fullAt: string | null): { since: ReadSince[]; count: number } {
  const after = fullAt === null ? Number.NEGATIVE_INFINITY : Date.parse(fullAt)
  const found = rows
    .filter((row) => Date.parse(row.readAt) > after)
    .map((row) => ({ ref: row.ref, at: row.readAt }))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
  return { since: found.slice(0, SINCE_SHOWN), count: found.length }
}

/** What the strip is handed: the reading's times, and what was read since its whole read. */
export interface AgeOf {
  at: string | null
  /** Absent from an older host: its `at` is the only time there is. */
  fullAt?: string | null
  since?: readonly ReadSince[]
  sinceCount?: number
}

/** The strip's words: the whole read's age, and the short "N items since" that drops first at narrow widths. */
export interface AgeSaid {
  /** "2 h ago", or null when the project was never read whole. */
  age: string | null
  /** "1 item since" ("2 items read" when there was no whole read), or null when none. */
  since: string | null
  /** One line per item read since, for the menu: "!5796 · 3 min ago". */
  lines: string[]
  /** Items read since and not in `lines`. */
  more: number
}

const items = (n: number) => `${n} item${n === 1 ? '' : 's'}`

export function ageSaid(t: AgeOf, now: number): AgeSaid {
  const whole = t.fullAt === undefined ? t.at : t.fullAt
  const age = whole ? ago(Date.parse(whole), now) : null
  const count = t.fullAt === undefined ? 0 : (t.sinceCount ?? t.since?.length ?? 0)
  const shown = t.fullAt === undefined ? [] : (t.since ?? [])
  return {
    age,
    since: count ? (whole ? `${items(count)} since` : `${items(count)} read`) : null,
    lines: shown.map((one) => `${one.ref} · ${ago(Date.parse(one.at), now)}`),
    more: Math.max(0, count - shown.length),
  }
}

/**
 * For an agent's line of one row: when that row was read, when it was after the whole read
 * (` read:<time> (after the whole read)`), else ''. A row read before it was vouched for by
 * the whole read, or its source's line says why not.
 */
export function rowReadSaid(readAt: string, fullAt: string | null): string {
  if (fullAt !== null && Date.parse(readAt) <= Date.parse(fullAt)) return ''
  return ` read:${readAt} (${fullAt === null ? 'the project was never read whole' : 'after the whole read'})`
}
