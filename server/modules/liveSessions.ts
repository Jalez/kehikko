import type { Live } from '../../src/shared/autoUpdates.ts'
import { parsePs, programsUnder, runQuiet } from '../base/processTable.ts'

/**
 * What a restart of a module would end right now: asked of the module, for an automatic update of
 * one that says it holds live sessions (`holds: ['live-sessions']`). The manifest's word is about what
 * it CAN hold and is true all day; an update that waited on it alone waited until the app restarted.
 *
 * The module answers `GET HELD_PATH` with `{ sessions, busy }`: the sessions a restart ends, and those
 * of them that must not be ended now (a turn runs, one waits for the person, text is typed and not
 * sent, its own background work runs). One that outlives its module is in neither.
 *
 * A module from before that answer says nothing. Its sessions are programs it runs, so one that runs
 * no program holds none; with programs running, what they are cannot be told, and it is null: unknown,
 * never taken for idle.
 */

export const HELD_PATH = '/api/kehikot/held'
const ANSWERS_WITHIN_MS = 2000

const count = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0

/** A module's answer, or null for anything that is not one. */
export function heldIn(body: unknown): Live | null {
  const { sessions, busy } = (body ?? {}) as { sessions?: unknown; busy?: unknown }
  return count(sessions) && count(busy) && busy <= sessions ? { sessions, busy } : null
}

export interface LookedAt {
  /** Where the module answers; null when that is not known. */
  url: string | null
  /** Its own process; null when this host does not hold one, or it shares it with other modules. */
  pid: number | null
}

export async function liveSessions(
  at: LookedAt,
  how: { fetch?: (url: string, init: RequestInit) => Promise<Response>; ps?: () => Promise<string | null> } = {},
): Promise<Live | null> {
  if (at.url) {
    const said = await (how.fetch ?? fetch)(`${at.url.replace(/\/+$/, '')}${HELD_PATH}`, { signal: AbortSignal.timeout(ANSWERS_WITHIN_MS) })
      .then(async (response) => (response.ok ? heldIn(await response.json()) : null))
      .catch(() => null)
    if (said) return said
  }
  if (at.pid === null) return null
  const table = await (how.ps ?? (() => runQuiet(['ps', '-A', '-o', 'pid=,ppid=,pgid=,ucomm='])))()
  const programs = table === null ? null : programsUnder(parsePs(table), at.pid, false)
  return programs?.length === 0 ? { sessions: 0, busy: 0 } : null
}
