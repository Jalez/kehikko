import type { Database } from 'bun:sqlite'
import type { AgentMessage } from 'kehikot-module-protocol'

import type { SessionKey } from './agentMessages.ts'

/*
 * The host's word of an update, as a message (#578): who it is from, and how it is known. Kept with the
 * messages it is read from, so the record (`agentMessages.ts`, which holds it back from a session that began
 * after it) and the agents' side (`agents/agentNews.ts`, which says it) read the one spelling.
 */

/** Who the news is from: the host, under an id of its own, read as `⟦Kehikot updated · report #N⟧`. */
export const UPDATED_FROM = { module: 'kehikot.host.updates', name: 'Kehikot updated' } as const

/** Whether a message is the host's word of an update, as it said it (never a session's). */
export const isUpdateNews = (message: AgentMessage): boolean => message.from.module === UPDATED_FROM.module && !message.from.session

/**
 * Whether a message is an update said before this session began, so no news to it: it says what changed since a
 * session was told, and one that began after it started on that version. When a session began is when its place
 * token was issued (`issue` in `doorPlaces.ts`, one token a session, kept across a resume); with none held, nothing.
 */
export function newsBefore(db: Database, project: number, reader: SessionKey): (message: AgentMessage) => boolean {
  let began: number | null = null
  try {
    began =
      db
        .query<{ made: number | null }, [number, string, string]>(
          'select min(t.made) as made from door_tokens t join projects p on p.uid = t.project_uid where p.id = ? and t.module = ? and t.session = ?',
        )
        .get(project, reader.module, reader.session)?.made ?? null
  } catch {
    /* No token table yet: a host that issued none. */
  }
  return (message) => began !== null && isUpdateNews(message) && Date.parse(message.at) < began
}
