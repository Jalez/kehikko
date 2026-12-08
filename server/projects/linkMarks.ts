import type { Database } from 'bun:sqlite'

/**
 * Which agent conversation made which link between spaces (`link_marks` in `frame.sqlite`), for the mark a module
 * reading `spaces.links` draws on an agent's link with Take back and Keep. Machine-level: a conversation's id is this computer's fact and
 * never goes in the committed `space-links.json`, which says only the module (`by`). A link whose mark is gone
 * (another computer made it, or the row was forgotten) still shows whose module made it, from the file.
 *
 * Rows are keyed by the project's id (`projects.uid`) and the link's key (`linkKey`), and follow the links when a
 * space moves or is removed (`follow`, fed by `followSpaceLinks`). A host from before this ignores the table.
 */

export function ensureLinkMarks(db: Database): void {
  db.exec(`
    -- Which agent conversation made a link between spaces, and why it said (linkMarks.ts).
    create table if not exists link_marks (
      project  text    not null,
      link_key text    not null,
      module   text    not null,
      session  text,
      why      text,
      at       integer not null,
      primary key (project, link_key)
    );
  `)
}

export interface LinkMark {
  key: string
  module: string
  session: string | null
  why: string | null
  at: number
}

export class LinkMarks {
  constructor(
    private readonly db: Database,
    private readonly clock: () => number = Date.now,
  ) {
    ensureLinkMarks(db)
  }

  /** An agent made this link now. */
  mark(project: string, key: string, module: string, session: string | null, why: string | null = null): void {
    this.db
      .query('insert into link_marks (project, link_key, module, session, why, at) values (?, ?, ?, ?, ?, ?) on conflict (project, link_key) do update set module = excluded.module, session = excluded.session, why = excluded.why, at = excluded.at')
      .run(project, key, module, session, why, this.clock())
  }

  /** Every mark of a project. */
  all(project: string): LinkMark[] {
    return this.db
      .query<{ link_key: string; module: string; session: string | null; why: string | null; at: number }, [string]>('select link_key, module, session, why, at from link_marks where project = ? order by at')
      .all(project)
      .map((row) => ({ key: row.link_key, module: row.module, session: row.session, why: row.why, at: row.at }))
  }

  /** The link is not an agent's any more: taken back, kept by the person, or gone. */
  forget(project: string, key: string): void {
    this.db.query('delete from link_marks where project = ? and link_key = ?').run(project, key)
  }

  /** The links moved and removed with a space (`followSpaceLinks`), followed. */
  follow(project: string, said: { removed: readonly string[]; moved: readonly (readonly [string, string])[] }): void {
    this.db.transaction(() => {
      for (const key of said.removed) this.forget(project, key)
      for (const [from, to] of said.moved) this.db.query('update or replace link_marks set link_key = ? where project = ? and link_key = ?').run(to, project, from)
    })()
  }
}
