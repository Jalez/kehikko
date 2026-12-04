import type { Database } from 'bun:sqlite'

import { runLive, type RunItemState, type RunPhase } from '../../src/shared/adoptRuns.ts'

/**
 * The record of adoption runs (`src/shared/adoptRuns.ts`): one agent conversation adopting one or more
 * tracker items, kept in `frame.sqlite` (`adopt_runs`) from the person's press until they close its
 * card. What the dialog and the card show after a reload or an app restart is read from here, never from
 * memory: which agent and conversation, what it proposed for each item, what the person adopted or took
 * out, whether it was stopped and how.
 *
 * Only `Adoption` (`adoption.ts`) writes it, on the person's acts from the page, on the agent's proposals
 * (`propose_adoption`, which a stopped run ignores) and on what the agent module reports of its task.
 */

export interface RunItemRecord {
  id: string
  ref: string
  title: string
  state: RunItemState
  proposal: { epic: string; parts: string[]; conversations: string[]; why: string } | null
  said: string
  /** The space it was adopted into, in words. */
  into?: string
}

export interface RunRecord {
  id: number
  project: number
  kehikko: string | null
  /** The kehikko the conversation is kept on, by name. */
  where: string | null
  agent: { module: string; name: string }
  /** What the module's `start` answered: what it reports by. */
  session: string | null
  /** The conversation's own id, when the module reported it. */
  conversation: string | null
  phase: RunPhase
  why: string
  view: string | null
  items: RunItemRecord[]
  at: number
  ended: number | null
  /** The person closed its card. */
  dismissed: boolean
}

/** How many runs are kept per project: the oldest ended ones go first. */
const KEPT = 50

export class AdoptRuns {
  constructor(
    private readonly db: Database,
    private readonly clock: () => number = Date.now,
  ) {
    db.exec(`
      create table if not exists adopt_runs (
        id      integer primary key autoincrement,
        project integer not null references projects(id) on delete cascade,
        data    text    not null,
        at      integer not null,
        live    integer not null default 1
      );
      create index if not exists adopt_runs_project on adopt_runs (project, live);
    `)
  }

  #read(row: { id: number; data: string } | null): RunRecord | null {
    if (!row) return null
    try {
      return { ...(JSON.parse(row.data) as Omit<RunRecord, 'id'>), id: row.id }
    } catch {
      return null
    }
  }

  /** A new run, with its id. */
  create(run: Omit<RunRecord, 'id' | 'at' | 'ended' | 'dismissed'>): RunRecord {
    const at = this.clock()
    const record = { ...run, at, ended: null, dismissed: false }
    const out = this.db.query<{ id: number }, [number, string, number, number]>('insert into adopt_runs (project, data, at, live) values (?, ?, ?, ?) returning id').get(run.project, JSON.stringify(record), at, runLive(run.phase) ? 1 : 0)!
    this.#trim(run.project)
    return { ...record, id: out.id }
  }

  get(id: number): RunRecord | null {
    return this.#read(this.db.query<{ id: number; data: string }, [number]>('select id, data from adopt_runs where id = ?').get(id))
  }

  /** Write a run as it now stands. */
  save(run: RunRecord): void {
    const { id, ...data } = run
    this.db.query('update adopt_runs set data = ?, live = ? where id = ?').run(JSON.stringify(data), runLive(run.phase) ? 1 : 0, id)
  }

  /** Every run of a project, newest first. */
  of(project: number, limit = KEPT): RunRecord[] {
    return this.db
      .query<{ id: number; data: string }, [number, number]>('select id, data from adopt_runs where project = ? order by id desc limit ?')
      .all(project, limit)
      .flatMap((row) => this.#read(row) ?? [])
  }

  /** The live runs of a project, newest first. */
  live(project: number): RunRecord[] {
    return this.db
      .query<{ id: number; data: string }, [number]>('select id, data from adopt_runs where project = ? and live = 1 order by id desc')
      .all(project)
      .flatMap((row) => this.#read(row) ?? [])
  }

  /** The newest runs of every project whose card may still show: live, or not closed. */
  recent(limit: number): RunRecord[] {
    return this.db
      .query<{ id: number; data: string }, [number]>('select id, data from adopt_runs order by id desc limit ?')
      .all(limit * 4)
      .flatMap((row) => this.#read(row) ?? [])
      .filter((run) => !run.dismissed)
      .slice(0, limit)
  }

  /** The live run that holds an item still to be decided, if any. */
  holding(project: number, item: string): RunRecord | null {
    return this.live(project).find((run) => run.items.some((one) => one.id === item && (one.state === 'waiting' || one.state === 'proposed'))) ?? null
  }

  /** The newest run an item was in, whatever became of it. */
  latest(project: number, item: string): RunRecord | null {
    return this.of(project).find((run) => run.items.some((one) => one.id === item)) ?? null
  }

  #trim(project: number): void {
    this.db.query('delete from adopt_runs where project = ? and live = 0 and id not in (select id from adopt_runs where project = ? order by id desc limit ?)').run(project, project, KEPT)
  }
}
