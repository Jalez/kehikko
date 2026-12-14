import type { Recorded } from '../messages/doorPlaces.ts'
import type { Seen, StartRow } from './agentStarts.ts'

/** The starts a place token may be the conversation of (`AgentStarts.inDoubt`). */
export type StartsInDoubt = (one: Seen) => readonly Pick<StartRow, 'project' | 'place'>[]

/**
 * The place a conversation this host started is in when it calls before its module keeps a record of it (#705): a
 * start's conversation may call `my_place` first, before the agent module that runs it has written which place it
 * is. The host knows where it started it: the place on the start's own row. Used only when every start of that
 * module in that project which the token may be (`inDoubt`) gave the same place, so it is never a guess between two.
 * Null otherwise: the connection is settled the usual way. The module's record wins from the call it is read on.
 */
export function startedPlace(inDoubt: StartsInDoubt | undefined, issued: { module: string; token: string }, project: number): Omit<Recorded, 'projectUid'> | null {
  if (!inDoubt) return null
  let rows: readonly Pick<StartRow, 'project' | 'place'>[]
  try {
    rows = inDoubt({ module: issued.module, token: issued.token, conversation: '' }).filter((row) => row.project === project && row.place !== null)
  } catch {
    /* A database that has never had a start names no place. */
    return null
  }
  const places = new Set(rows.map((row) => JSON.stringify(row.place)))
  const place = places.size === 1 ? rows[0]!.place! : null
  if (!place) return null
  return { epic: place.epic, parts: [...place.parts], kehikko: place.kehikko, ...(place.space ? { space: [...place.space] } : {}) }
}
