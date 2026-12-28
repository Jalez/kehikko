import type { Database } from 'bun:sqlite'

/** A session by its module and its id there (`SessionKey` in `agentMessages.ts`, which reads this file). */
type SessionKey = { module: string; session: string }

/**
 * The messages a session was shown past its cursor (#697): what `read_messages` listed it by `since` or `thread`.
 *
 * A session's cursor (`agent_message_cursors`) is the last id handed to it in order, by its notes or by an unread read:
 * one number, moved only forward. A read by `since` or by `thread` lists messages out of that order, and moved nothing,
 * so a message the session had read, and even answered, still counted as not shown: a parent's wake named it as sub-space
 * news hours later (#697), and its notes could hand it again. What such a read listed is kept here, per message, beside
 * the cursor; `AgentMessages.shown` and `unread` read both.
 *
 * In `frame.sqlite`, so a restart forgets nothing. Written only when a read lists a message past the cursor that is not
 * kept yet (no change, no write). Trimmed with the messages (`trim`): a row below the project's oldest message goes.
 */

export const UNSHOWN_TELL_MS = 15 * 60_000

const seenOf = new WeakMap<Database, MessageSeen>()

export class MessageSeen {
  private constructor(private readonly db: Database) {
    db.exec(`
      create table if not exists agent_message_seen (
        project integer not null references projects(id) on delete cascade,
        module  text    not null,
        session text    not null,
        message integer not null,
        primary key (project, module, session, message)
      );
    `)
  }

  /** The one record of a database. */
  static of(db: Database): MessageSeen {
    let one = seenOf.get(db)
    if (!one) seenOf.set(db, (one = new MessageSeen(db)))
    return one
  }

  /** The ids past `after` that this session was shown out of order. */
  after(project: number, reader: SessionKey, after: number): Set<number> {
    const rows = this.db
      .query<{ message: number }, [number, string, string, number]>('select message from agent_message_seen where project = ? and module = ? and session = ? and message > ?')
      .all(project, reader.module, reader.session, after)
    return new Set(rows.map((one) => one.message))
  }

  has(project: number, reader: SessionKey, id: number): boolean {
    return this.db.query<{ n: number }, [number, string, string, number]>('select 1 as n from agent_message_seen where project = ? and module = ? and session = ? and message = ?').get(project, reader.module, reader.session, id) !== null
  }

  /** A read listed these to the session: the ones past its cursor are kept as shown. */
  mark(project: number, reader: SessionKey, ids: readonly number[], cursor: number): void {
    const past = ids.filter((id) => id > cursor)
    if (!past.length) return
    const insert = this.db.query('insert or ignore into agent_message_seen (project, module, session, message) values (?, ?, ?, ?)')
    this.db.transaction(() => {
      for (const id of past) insert.run(project, reader.module, reader.session, id)
    })()
  }

  /** What is kept of messages that are gone: below the project's oldest message. */
  trim(project: number): void {
    this.db.query('delete from agent_message_seen where project = ? and message < coalesce((select min(id) from agent_messages where project = ?), 0)').run(project, project)
  }
}
