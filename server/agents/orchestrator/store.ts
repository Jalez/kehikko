import type { Database } from 'bun:sqlite'
import { ORCHESTRATION, type WatchAbout, type WatchWhen } from 'kehikot-module-protocol'

import { ORCHESTRATOR_DEFAULTS, type OrchestratorLogAct, type OrchestratorSettings } from '../../../src/shared/orchestrator.ts'

/**
 * The project orchestrator's tables in `frame.sqlite` (protocol 2.122.0). Machine-level, like `agent_starts` and
 * `space_orchestration`: which space and conversation run a project is this computer's business, and a file in the
 * project would let a teammate's pull start agents. A host from before this ignores the tables.
 *
 *  - `orchestrators`: one row per project — the space the person chose, the conversation bound to it (or the start
 *    made to have one), whether it is on, the person's limits, depth and answering switch, and when it was stopped.
 *  - `orchestrator_log`: every act of its the person may want to see, with what puts it back (`undo_json`).
 *  - `orchestrator_watches`: what it subscribed to by an explicit act (`watch`): fired once, then ended.
 *  - `orchestrator_seen`: the keys of events it has been told of, so a restart re-tells nothing (the watcher's).
 *  - `orchestrator_events`: its queue — starts that wait for a limit, at most `ORCHESTRATION.QUEUED`.
 *  - `space_orchestration`: a space's own orchestrating, on or off, and who set it. Only the flag is kept here; the
 *    sweep that acts on it is the host's later work.
 */

export function ensureOrchestrators(db: Database): void {
  db.exec(`
    -- The orchestrator of each project (orchestrator/store.ts).
    create table if not exists orchestrators (
      project        integer primary key references projects(id) on delete cascade,
      space          text    not null,
      module         text,
      session        text,
      start          integer,
      "on"           integer not null default 1,
      running        integer not null,
      hour           integer not null,
      depth          integer not null,
      answers_for_me integer not null default 0,
      stopped_at     integer,
      at             integer not null
    );
    create table if not exists orchestrator_log (
      id         integer primary key autoincrement,
      project    integer not null references projects(id) on delete cascade,
      act        text    not null,
      target     text    not null,
      undo_json  text,
      at         integer not null,
      taken_back integer
    );
    create index if not exists orchestrator_log_project on orchestrator_log (project, id);
    create table if not exists orchestrator_watches (
      id        text    primary key,
      project   integer not null references projects(id) on delete cascade,
      about     text    not null,
      condition text    not null,
      why       text    not null,
      until     text    not null,
      fired     integer not null default 0,
      ended     integer,
      log       integer,
      at        integer not null
    );
    create index if not exists orchestrator_watches_project on orchestrator_watches (project);
    create table if not exists orchestrator_seen (
      project integer not null references projects(id) on delete cascade,
      key     text    not null,
      at      integer not null,
      primary key (project, key)
    );
    create table if not exists orchestrator_events (
      id      integer primary key autoincrement,
      project integer not null references projects(id) on delete cascade,
      kind    text    not null,
      body    text    not null,
      at      integer not null
    );
    create index if not exists orchestrator_events_project on orchestrator_events (project, id);
    -- A space's own orchestrating (machine-level: a pull never starts agents).
    create table if not exists space_orchestration (
      project integer not null references projects(id) on delete cascade,
      space   text    not null,
      "on"    integer not null,
      by      text    not null,
      at      integer not null,
      primary key (project, space)
    );
  `)
}

export interface OrchestratorRow {
  project: number
  space: string[]
  /** The conversation bound, by the module that runs it and its session id there (`sessionIdOf`). */
  module: string | null
  session: string | null
  /** The `agent_starts` row of a start made to have one, until its conversation is bound. */
  start: number | null
  on: boolean
  settings: OrchestratorSettings
  stoppedAt: number | null
  at: number
}

export interface LogRow {
  id: number
  project: number
  act: OrchestratorLogAct
  target: string
  undo: Record<string, unknown> | null
  at: number
  takenBack: number | null
}

export interface WatchRow {
  id: string
  project: number
  about: WatchAbout
  when: WatchWhen
  why: string
  until: string
  fired: boolean
  ended: number | null
  log: number | null
  at: number
}

/** A start that waits for a limit, as `start_in_space` asked it. */
export interface QueuedStart {
  space: string[]
  step?: { module: string; epic: string; id: string }
  title: string
  brief: string
}

interface Raw {
  project: number
  space: string
  module: string | null
  session: string | null
  start: number | null
  on: number
  running: number
  hour: number
  depth: number
  answers_for_me: number
  stopped_at: number | null
  at: number
}

const json = <T>(text: string | null): T | null => {
  if (!text) return null
  try {
    return JSON.parse(text) as T
  } catch {
    return null
  }
}

const readRow = (row: Raw): OrchestratorRow => ({
  project: row.project,
  space: row.space.split('/').filter(Boolean),
  module: row.module,
  session: row.session,
  start: row.start,
  on: row.on === 1,
  settings: { atWork: row.running, startsAnHour: row.hour, depth: row.depth, answersForMe: row.answers_for_me === 1 },
  stoppedAt: row.stopped_at,
  at: row.at,
})

/** How many log lines a project keeps; the oldest go first. */
const LOG_KEPT = 500

export class OrchestratorStore {
  constructor(
    readonly db: Database,
    private readonly clock: () => number = Date.now,
  ) {
    ensureOrchestrators(db)
  }

  now(): number {
    return this.clock()
  }

  /* ---- the choice ---- */

  get(project: number): OrchestratorRow | null {
    const row = this.db.query<Raw, [number]>('select * from orchestrators where project = ?').get(project)
    return row ? readRow(row) : null
  }

  all(): OrchestratorRow[] {
    return this.db.query<Raw, []>('select * from orchestrators').all().map(readRow)
  }

  /** The person chose a space: the row made, or its space changed (and its binding forgotten when the space changed). */
  choose(project: number, space: readonly string[]): OrchestratorRow {
    const had = this.get(project)
    const path = space.join('/')
    if (!had) {
      const d = ORCHESTRATOR_DEFAULTS
      this.db
        .query('insert into orchestrators (project, space, "on", running, hour, depth, answers_for_me, at) values (?, ?, 1, ?, ?, ?, ?, ?)')
        .run(project, path, d.atWork, d.startsAnHour, d.depth, d.answersForMe ? 1 : 0, this.clock())
    } else if (had.space.join('/') !== path) {
      this.db.query('update orchestrators set space = ?, module = null, session = null, start = null, at = ? where project = ?').run(path, this.clock(), project)
    }
    return this.get(project)!
  }

  /** The person took the choice back: nothing of it is left but its log. */
  forget(project: number): void {
    this.db.query('delete from orchestrators where project = ?').run(project)
  }

  settings(project: number, change: Partial<OrchestratorSettings>): void {
    const had = this.get(project)
    if (!had) return
    const next = { ...had.settings, ...change }
    this.db.query('update orchestrators set running = ?, hour = ?, depth = ?, answers_for_me = ? where project = ?').run(next.atWork, next.startsAnHour, next.depth, next.answersForMe ? 1 : 0, project)
  }

  bind(project: number, module: string, session: string): void {
    this.db.query('update orchestrators set module = ?, session = ?, start = null where project = ?').run(module, session, project)
  }

  /** A start was made to have a conversation to bind. */
  starting(project: number, start: number): void {
    this.db.query('update orchestrators set module = null, session = null, start = ? where project = ?').run(start, project)
  }

  stop(project: number): void {
    this.db.query('update orchestrators set "on" = 0, stopped_at = ? where project = ?').run(this.clock(), project)
  }

  resume(project: number): void {
    this.db.query('update orchestrators set "on" = 1, stopped_at = null where project = ?').run(project)
  }

  /* ---- the log ---- */

  log(project: number, act: OrchestratorLogAct, target: string, undo: Record<string, unknown> | null): number {
    const { lastInsertRowid } = this.db
      .query('insert into orchestrator_log (project, act, target, undo_json, at) values (?, ?, ?, ?, ?)')
      .run(project, act, target, undo ? JSON.stringify(undo) : null, this.clock())
    this.db.query('delete from orchestrator_log where project = ? and id <= (select max(id) from orchestrator_log where project = ?) - ?').run(project, project, LOG_KEPT)
    return Number(lastInsertRowid)
  }

  logged(project: number, limit = 50): LogRow[] {
    return this.db
      .query<{ id: number; project: number; act: string; target: string; undo_json: string | null; at: number; taken_back: number | null }, [number, number]>(
        'select * from orchestrator_log where project = ? order by id desc limit ?',
      )
      .all(project, limit)
      .map((row) => ({ id: row.id, project: row.project, act: row.act as OrchestratorLogAct, target: row.target, undo: json<Record<string, unknown>>(row.undo_json), at: row.at, takenBack: row.taken_back }))
  }

  logLine(project: number, id: number): LogRow | null {
    return this.logged(project, LOG_KEPT).find((one) => one.id === id) ?? null
  }

  takenBack(id: number): void {
    this.db.query('update orchestrator_log set taken_back = ? where id = ? and taken_back is null').run(this.clock(), id)
  }

  /* ---- watches ---- */

  watches(project: number): WatchRow[] {
    return this.db
      .query<{ id: string; project: number; about: string; condition: string; why: string; until: string; fired: number; ended: number | null; log: number | null; at: number }, [number]>(
        'select * from orchestrator_watches where project = ? order by at',
      )
      .all(project)
      .map((row) => ({ id: row.id, project: row.project, about: json<WatchAbout>(row.about)!, when: row.condition as WatchWhen, why: row.why, until: row.until, fired: row.fired === 1, ended: row.ended, log: row.log, at: row.at }))
      .filter((row) => row.about !== null)
  }

  /** The watches that are open now: not fired, not ended, not past their end. */
  openWatches(project: number): WatchRow[] {
    const now = this.clock()
    return this.watches(project).filter((one) => !one.fired && one.ended === null && Date.parse(one.until) > now)
  }

  watch(project: number, id: string, about: WatchAbout, when: WatchWhen, why: string, until: string, log: number): void {
    this.db
      .query('insert into orchestrator_watches (id, project, about, condition, why, until, log, at) values (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, project, JSON.stringify(about), when, why, until, log, this.clock())
  }

  /** A watch ended: removed by it, taken back, or every one at Stop. True when one was open. */
  endWatch(project: number, id: string): boolean {
    return this.db.query('update orchestrator_watches set ended = ? where project = ? and id = ? and ended is null').run(this.clock(), project, id).changes > 0
  }

  endWatches(project: number): number {
    return this.db.query('update orchestrator_watches set ended = ? where project = ? and ended is null').run(this.clock(), project).changes
  }

  /* ---- the queue ---- */

  queued(project: number): { id: number; start: QueuedStart; at: number; log: number | null }[] {
    return this.db
      .query<{ id: number; body: string; at: number }, [number]>("select id, body, at from orchestrator_events where project = ? and kind = 'queued' order by id")
      .all(project)
      .flatMap((row) => {
        const body = json<QueuedStart & { log?: number }>(row.body)
        return body ? [{ id: row.id, start: { space: body.space, ...(body.step ? { step: body.step } : {}), title: body.title, brief: body.brief }, at: row.at, log: body.log ?? null }] : []
      })
  }

  /** A start put in the queue, or null when it is full (`ORCHESTRATION.QUEUED`). */
  enqueue(project: number, start: QueuedStart, log: number): number | null {
    return this.db.transaction(() => {
      if (this.queued(project).length >= ORCHESTRATION.QUEUED) return null
      const { lastInsertRowid } = this.db.query("insert into orchestrator_events (project, kind, body, at) values (?, 'queued', ?, ?)").run(project, JSON.stringify({ ...start, log }), this.clock())
      return Number(lastInsertRowid)
    })()
  }

  dequeue(project: number, id: number): boolean {
    return this.db.query("delete from orchestrator_events where project = ? and id = ? and kind = 'queued'").run(project, id).changes > 0
  }

  emptyQueue(project: number): number {
    return this.db.query("delete from orchestrator_events where project = ? and kind = 'queued'").run(project).changes
  }

  /* ---- a space's own orchestrating ---- */

  spaceOrchestration(project: number, space: readonly string[]): { on: boolean; by: string } | null {
    const row = this.db.query<{ on: number; by: string }, [number, string]>('select "on" as "on", by from space_orchestration where project = ? and space = ?').get(project, space.join('/'))
    return row ? { on: row.on === 1, by: row.by } : null
  }

  /** Every space of a project whose own orchestrating is on, by its path. */
  orchestrating(project: number): string[][] {
    return this.db
      .query<{ space: string }, [number]>('select space from space_orchestration where project = ? and "on" = 1')
      .all(project)
      .map((row) => row.space.split('/'))
  }

  setSpaceOrchestration(project: number, space: readonly string[], on: boolean, by: 'person' | 'orchestrator'): void {
    this.db
      .query('insert into space_orchestration (project, space, "on", by, at) values (?, ?, ?, ?, ?) on conflict (project, space) do update set "on" = excluded."on", by = excluded.by, at = excluded.at')
      .run(project, space.join('/'), on ? 1 : 0, by, this.clock())
  }
}
