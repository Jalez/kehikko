import type { Database } from 'bun:sqlite'
import { ORCHESTRATION, type WatchAbout, type WatchWhen } from 'kehikot-module-protocol'
import { messageLimitsOf, setMessageLimits } from '../../messages/messageLimits.ts'

import { PARENT_DEFAULTS, type ParentLogAct, type ParentSettings } from '../../../src/shared/orchestrator.ts'

/**
 * The tables of parent spaces in `frame.sqlite` (protocol 2.128.0: the parent space runs its sub-spaces).
 * Machine-level, like `agent_starts`: which conversations run which spaces is this computer's business, and a file
 * in the project would let a teammate's pull start agents. Nothing is chosen: a row of `space_parents` is made the
 * first time a space's conversation acts as a parent, is woken as one, or the person flips its switch.
 *
 *  - `space_parents`: one row per parent space — the person's switch (`off`), their Stop (`stopped_at`), and the
 *    conversation last seen acting there with its place token (what a queued start is started as after a restart).
 *  - `parent_limits`: the person's limits, ONE set per project, applying to every parent's subtree.
 *  - `parent_log`: every act of a parent's, with what puts it back (`undo_json`): the record behind its items in the
 *    Inbox (`parentActItem`), where the person sees each act and takes it back. Every write tells `onLog`.
 *  - `parent_watches`: what a parent subscribed to by an explicit act (`watch`): fired once, then ended.
 *  - `parent_seen`: the keys of events a parent has been told of, so a restart re-tells nothing.
 *  - `parent_events`: a parent's queue (starts that wait for a limit) and the facts kept for the watcher.
 *  - `parent_wakes`: its wakes, their number and when.
 *  - `space_notes_seen`: the project-wide notes every space is told (`spaces.ts`), each once.
 *
 * MIGRATION (quiet, on open): the chosen orchestrator of protocol 2.122.0 (`orchestrators` and its `orchestrator_*`
 * tables, and `space_orchestration`) is dropped; its four numbers are carried into `parent_limits`. Nothing in the
 * project, and nothing of the person's tree, is touched. Old `agent_starts.tree` rows are left alone and never read.
 */

const OLD_TABLES = ['orchestrator_log', 'orchestrator_watches', 'orchestrator_seen', 'orchestrator_events', 'orchestrator_wakes', 'space_orchestration', 'orchestrators'] as const

const exists = (db: Database, table: string): boolean => db.query<{ one: number }, [string]>("select 1 as one from sqlite_master where type = 'table' and name = ?").get(table) !== null

export function ensureParents(db: Database): void {
  db.exec(`
    create table if not exists space_parents (
      id         integer primary key autoincrement,
      project    integer not null references projects(id) on delete cascade,
      space      text    not null,
      off        integer not null default 0,
      stopped_at integer,
      module     text,
      session    text,
      token      text,
      at         integer not null,
      unique (project, space)
    );
    create table if not exists parent_limits (
      project        integer primary key references projects(id) on delete cascade,
      running        integer not null,
      hour           integer not null,
      depth          integer not null,
      answers_for_me integer not null default 0,
      at             integer not null
    );
    create table if not exists parent_log (
      id         integer primary key autoincrement,
      parent     integer not null references space_parents(id) on delete cascade,
      act        text    not null,
      target     text    not null,
      undo_json  text,
      at         integer not null,
      taken_back integer
    );
    create index if not exists parent_log_parent on parent_log (parent, id);
    create table if not exists parent_watches (
      id        text    primary key,
      parent    integer not null references space_parents(id) on delete cascade,
      about     text    not null,
      condition text    not null,
      why       text    not null,
      until     text    not null,
      fired     integer not null default 0,
      ended     integer,
      log       integer,
      at        integer not null
    );
    create index if not exists parent_watches_parent on parent_watches (parent);
    create table if not exists parent_seen (
      parent integer not null references space_parents(id) on delete cascade,
      key    text    not null,
      at     integer not null,
      primary key (parent, key)
    );
    create table if not exists parent_events (
      id     integer primary key autoincrement,
      parent integer not null references space_parents(id) on delete cascade,
      kind   text    not null,
      body   text    not null,
      at     integer not null
    );
    create index if not exists parent_events_parent on parent_events (parent, id);
    create table if not exists parent_wakes (
      parent integer not null references space_parents(id) on delete cascade,
      n      integer not null,
      at     integer not null,
      heart  integer not null default 0,
      primary key (parent, n)
    );
    create table if not exists space_notes_seen (
      project integer not null references projects(id) on delete cascade,
      key     text    not null,
      at      integer not null,
      primary key (project, key)
    );
  `)
  migrateOrchestrator(db)
}

/** The chosen orchestrator of protocol 2.122.0, dropped quietly: its numbers carried over, every table of it gone. */
export function migrateOrchestrator(db: Database): void {
  if (!OLD_TABLES.some((table) => exists(db, table))) return
  db.transaction(() => {
    if (exists(db, 'orchestrators')) {
      db.exec(`insert or ignore into parent_limits (project, running, hour, depth, answers_for_me, at)
               select project, running, hour, depth, answers_for_me, at from orchestrators where project in (select id from projects)`)
    }
    for (const table of OLD_TABLES) db.exec(`drop table if exists ${table}`)
  })()
}

export interface ParentRow {
  id: number
  project: number
  space: string[]
  /** The person switched this space's running of its sub-spaces off. */
  off: boolean
  /** When the person pressed Stop; null when they did not, or pressed Resume. */
  stoppedAt: number | null
  /** The conversation last seen acting here as the parent, by its module and session id, and its place token. */
  module: string | null
  session: string | null
  token: string | null
  at: number
}

export interface LogRow {
  id: number
  parent: number
  act: ParentLogAct
  target: string
  undo: Record<string, unknown> | null
  at: number
  takenBack: number | null
}

export interface WatchRow {
  id: string
  parent: number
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
  id: number
  project: number
  space: string
  off: number
  stopped_at: number | null
  module: string | null
  session: string | null
  token: string | null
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

const readRow = (row: Raw): ParentRow => ({
  id: row.id,
  project: row.project,
  space: row.space.split('/').filter(Boolean),
  off: row.off === 1,
  stoppedAt: row.stopped_at,
  module: row.module,
  session: row.session,
  token: row.token,
  at: row.at,
})

interface LogRaw {
  id: number
  parent: number
  act: string
  target: string
  undo_json: string | null
  at: number
  taken_back: number | null
}

const readLog = (row: LogRaw): LogRow => ({ id: row.id, parent: row.parent, act: row.act as ParentLogAct, target: row.target, undo: json<Record<string, unknown>>(row.undo_json), at: row.at, takenBack: row.taken_back })

/** How many log lines a parent keeps; the oldest go first. */
const LOG_KEPT = 500

export class ParentStore {
  /** A parent's acts changed (logged, reworded, taken back): its items in the Inbox are said again (`Orchestration`). */
  onLog: ((parent: number) => void) | null = null

  constructor(
    readonly db: Database,
    private readonly clock: () => number = Date.now,
  ) {
    ensureParents(db)
  }

  now(): number {
    return this.clock()
  }

  /* ---- parents ---- */

  get(id: number): ParentRow | null {
    const row = this.db.query<Raw, [number]>('select * from space_parents where id = ?').get(id)
    return row ? readRow(row) : null
  }

  /** The row of a space, or null when it was never made. */
  find(project: number, space: readonly string[]): ParentRow | null {
    const row = this.db.query<Raw, [number, string]>('select * from space_parents where project = ? and space = ?').get(project, space.join('/'))
    return row ? readRow(row) : null
  }

  /** The row of a space, made when it was not. */
  of(project: number, space: readonly string[]): ParentRow {
    this.db.query('insert or ignore into space_parents (project, space, at) values (?, ?, ?)').run(project, space.join('/'), this.clock())
    return this.find(project, space)!
  }

  /** Every row of a project, or of every project. */
  all(project?: number): ParentRow[] {
    const rows = project === undefined ? this.db.query<Raw, []>('select * from space_parents').all() : this.db.query<Raw, [number]>('select * from space_parents where project = ?').all(project)
    return rows.map(readRow)
  }

  /** The person's switch: off, a parent is an ordinary conversation. */
  setOff(project: number, space: readonly string[], off: boolean): ParentRow {
    const row = this.of(project, space)
    this.db.query('update space_parents set off = ? where id = ?').run(off ? 1 : 0, row.id)
    return this.get(row.id)!
  }

  /**
   * The conversation acting here, as its door calls came. A conversation is the parent of its ONE space: any other
   * space's row of the project that still names it (by its address or its token) lets it go, Root's and every
   * depth's alike, so it is never woken as the parent of a space it has left.
   */
  seen(id: number, module: string, session: string, token: string): void {
    const run = this.db.transaction(() => {
      this.db
        .query('update space_parents set module = null, session = null, token = null where id <> ? and project = (select project from space_parents where id = ?) and ((module = ? and session = ?) or token = ?)')
        .run(id, id, module, session, token)
      this.db.query('update space_parents set module = ?, session = ?, token = ? where id = ? and (module is not ? or session is not ? or token is not ?)').run(module, session, token, id, module, session, token)
    })
    run()
  }

  /**
   * The conversation behind a token named a place of its own (`set_my_place`): a place it names makes it no space's
   * parent, so every row that still names that token lets it go, in every project. How many did.
   */
  release(token: string): number {
    return this.db.query('update space_parents set module = null, session = null, token = null where token = ?').run(token).changes
  }

  stop(id: number): void {
    this.db.query('update space_parents set stopped_at = ? where id = ?').run(this.clock(), id)
  }

  resume(id: number): void {
    this.db.query('update space_parents set stopped_at = null where id = ?').run(id)
  }

  /* ---- the person's limits, one set per project ---- */

  settings(project: number): ParentSettings {
    const row = this.db.query<{ running: number; hour: number; depth: number; answers_for_me: number }, [number]>('select * from parent_limits where project = ?').get(project)
    const limits = row ? { atWork: row.running, startsAnHour: row.hour, depth: row.depth, answersForMe: row.answers_for_me === 1 } : { ...PARENT_DEFAULTS }
    return { ...limits, ...messageLimitsOf(this.db, project) }
  }

  setSettings(project: number, change: Partial<ParentSettings>): void {
    /* The message limits are kept apart (`messageLimits.ts`), read by the message store. */
    const { messagesPerMinute, messagesPerHour, ...rest } = change
    if (messagesPerMinute !== undefined || messagesPerHour !== undefined) {
      setMessageLimits(this.db, project, { ...(messagesPerMinute !== undefined ? { messagesPerMinute } : {}), ...(messagesPerHour !== undefined ? { messagesPerHour } : {}) }, this.clock())
    }
    if (!Object.keys(rest).length) return
    const next = { ...this.settings(project), ...rest }
    this.db
      .query(
        'insert into parent_limits (project, running, hour, depth, answers_for_me, at) values (?, ?, ?, ?, ?, ?) on conflict (project) do update set running = excluded.running, hour = excluded.hour, depth = excluded.depth, answers_for_me = excluded.answers_for_me, at = excluded.at',
      )
      .run(project, next.atWork, next.startsAnHour, next.depth, next.answersForMe ? 1 : 0, this.clock())
  }

  /* ---- the log ---- */

  log(parent: number, act: ParentLogAct, target: string, undo: Record<string, unknown> | null): number {
    const { lastInsertRowid } = this.db.query('insert into parent_log (parent, act, target, undo_json, at) values (?, ?, ?, ?, ?)').run(parent, act, target, undo ? JSON.stringify(undo) : null, this.clock())
    this.db.query('delete from parent_log where parent = ? and id <= (select max(id) from parent_log where parent = ?) - ?').run(parent, parent, LOG_KEPT)
    this.onLog?.(parent)
    return Number(lastInsertRowid)
  }

  /** A log line's words and what puts it back, once a queued start came to something. */
  relog(id: number, target: string, undo: Record<string, unknown> | null): void {
    this.db.query('update parent_log set target = ?, undo_json = ? where id = ?').run(target, undo ? JSON.stringify(undo) : null, id)
    this.#told(id)
  }

  logged(parent: number, limit = 50): LogRow[] {
    return this.db.query<LogRaw, [number, number]>('select * from parent_log where parent = ? order by id desc limit ?').all(parent, limit).map(readLog)
  }

  logLine(parent: number, id: number): LogRow | null {
    const row = this.logById(id)
    return row && row.parent === parent ? row : null
  }

  /** One act by its id, whichever parent's. */
  logById(id: number): LogRow | null {
    const row = this.db.query<LogRaw, [number]>('select * from parent_log where id = ?').get(id)
    return row ? readLog(row) : null
  }

  takenBack(id: number): void {
    if (this.db.query('update parent_log set taken_back = ? where id = ? and taken_back is null').run(this.clock(), id).changes > 0) this.#told(id)
  }

  #told(id: number): void {
    const parent = this.db.query<{ parent: number }, [number]>('select parent from parent_log where id = ?').get(id)?.parent
    if (parent !== undefined) this.onLog?.(parent)
  }

  /* ---- watches ---- */

  watches(parent: number): WatchRow[] {
    return this.db
      .query<{ id: string; parent: number; about: string; condition: string; why: string; until: string; fired: number; ended: number | null; log: number | null; at: number }, [number]>('select * from parent_watches where parent = ? order by at')
      .all(parent)
      .map((row) => ({ id: row.id, parent: row.parent, about: json<WatchAbout>(row.about)!, when: row.condition as WatchWhen, why: row.why, until: row.until, fired: row.fired === 1, ended: row.ended, log: row.log, at: row.at }))
      .filter((row) => row.about !== null)
  }

  /** The watches that are open now: not fired, not ended, not past their end. */
  openWatches(parent: number): WatchRow[] {
    const now = this.clock()
    return this.watches(parent).filter((one) => !one.fired && one.ended === null && Date.parse(one.until) > now)
  }

  watch(parent: number, id: string, about: WatchAbout, when: WatchWhen, why: string, until: string, log: number): void {
    this.db.query('insert into parent_watches (id, parent, about, condition, why, until, log, at) values (?, ?, ?, ?, ?, ?, ?, ?)').run(id, parent, JSON.stringify(about), when, why, until, log, this.clock())
  }

  /** A watch ended: removed by it, taken back, or every one at Stop. True when one was open. */
  endWatch(parent: number, id: string): boolean {
    return this.db.query('update parent_watches set ended = ? where parent = ? and id = ? and ended is null').run(this.clock(), parent, id).changes > 0
  }

  endWatches(parent: number): number {
    return this.db.query('update parent_watches set ended = ? where parent = ? and ended is null').run(this.clock(), parent).changes
  }

  /** A watch fired: it ends. */
  fired(parent: number, id: string): void {
    this.db.query('update parent_watches set fired = 1, ended = ? where parent = ? and id = ? and ended is null').run(this.clock(), parent, id)
  }

  /* ---- the queue ---- */

  queued(parent: number): { id: number; start: QueuedStart; at: number; log: number | null }[] {
    return this.db
      .query<{ id: number; body: string; at: number }, [number]>("select id, body, at from parent_events where parent = ? and kind = 'queued' order by id")
      .all(parent)
      .flatMap((row) => {
        const body = json<QueuedStart & { log?: number }>(row.body)
        return body ? [{ id: row.id, start: { space: body.space, ...(body.step ? { step: body.step } : {}), title: body.title, brief: body.brief }, at: row.at, log: body.log ?? null }] : []
      })
  }

  /** A start put in the queue, or null when it is full (`ORCHESTRATION.QUEUED`). */
  enqueue(parent: number, start: QueuedStart, log: number): number | null {
    return this.db.transaction(() => {
      if (this.queued(parent).length >= ORCHESTRATION.QUEUED) return null
      const { lastInsertRowid } = this.db.query("insert into parent_events (parent, kind, body, at) values (?, 'queued', ?, ?)").run(parent, JSON.stringify({ ...start, log }), this.clock())
      return Number(lastInsertRowid)
    })()
  }

  dequeue(parent: number, id: number): boolean {
    return this.db.query("delete from parent_events where parent = ? and id = ? and kind = 'queued'").run(parent, id).changes > 0
  }

  emptyQueue(parent: number): number {
    return this.db.query("delete from parent_events where parent = ? and kind = 'queued'").run(parent).changes
  }

  /* ---- the watcher's ---- */

  /** Whether an event's key was told. */
  told(parent: number, key: string): boolean {
    return this.db.query<{ one: number }, [number, string]>('select 1 as one from parent_seen where parent = ? and key = ?').get(parent, key) !== null
  }

  /** The keys told whose key starts so. */
  toldKeys(parent: number, prefix = ''): string[] {
    return this.db
      .query<{ key: string }, [number, string]>("select key from parent_seen where parent = ? and key like ? escape '\\'")
      .all(parent, `${prefix.replace(/[\\%_]/g, (c) => `\\${c}`)}%`)
      .map((row) => row.key)
  }

  tell(parent: number, keys: readonly string[]): void {
    const at = this.clock()
    const put = this.db.query('insert or ignore into parent_seen (parent, key, at) values (?, ?, ?)')
    this.db.transaction(() => {
      for (const key of keys) put.run(parent, key, at)
    })()
  }

  /** Keys that may be told again: a run that went back to work finishes another turn. */
  untell(parent: number, keys: readonly string[]): void {
    const drop = this.db.query('delete from parent_seen where parent = ? and key = ?')
    for (const key of keys) drop.run(parent, key)
  }

  /** Forget what was told long ago: a run's events are not looked for after a week. */
  forgetTold(parent: number, before: number): void {
    this.db.query('delete from parent_seen where parent = ? and at < ?').run(parent, before)
  }

  /** A wake sent: its number. */
  woke(parent: number, heart: boolean): number {
    const n = (this.db.query<{ n: number | null }, [number]>('select max(n) as n from parent_wakes where parent = ?').get(parent)?.n ?? 0) + 1
    this.db.query('insert into parent_wakes (parent, n, at, heart) values (?, ?, ?, ?)').run(parent, n, this.clock(), heart ? 1 : 0)
    this.db.query('delete from parent_wakes where parent = ? and at < ?').run(parent, this.clock() - 2 * 86_400_000)
    return n
  }

  wakes(parent: number, since: number): { n: number; at: number; heart: boolean }[] {
    return this.db
      .query<{ n: number; at: number; heart: number }, [number, number]>('select n, at, heart from parent_wakes where parent = ? and at >= ? order by n')
      .all(parent, since)
      .map((row) => ({ n: row.n, at: row.at, heart: row.heart === 1 }))
  }

  lastWake(parent: number): { n: number; at: number } | null {
    return this.db.query<{ n: number; at: number }, [number]>('select n, at from parent_wakes where parent = ? order by n desc limit 1').get(parent) ?? null
  }

  /** Events of a kind kept for the watcher (`taken-back`, `freed`, `stacked`, `question`), oldest first. */
  events(parent: number, kind: string, since = 0): { id: number; body: Record<string, unknown>; at: number }[] {
    return this.db
      .query<{ id: number; body: string; at: number }, [number, string, number]>('select id, body, at from parent_events where parent = ? and kind = ? and at >= ? order by id')
      .all(parent, kind, since)
      .flatMap((row) => {
        const body = json<Record<string, unknown>>(row.body)
        return body ? [{ id: row.id, body, at: row.at }] : []
      })
  }

  addEvent(parent: number, kind: string, body: Record<string, unknown>): number {
    return Number(this.db.query('insert into parent_events (parent, kind, body, at) values (?, ?, ?, ?)').run(parent, kind, JSON.stringify(body), this.clock()).lastInsertRowid)
  }

  dropEvent(parent: number, id: number): void {
    this.db.query('delete from parent_events where parent = ? and id = ?').run(parent, id)
  }

  /* ---- every space's notes (`spaces.ts`), per project ---- */

  noteTold(project: number, key: string): boolean {
    return this.db.query<{ one: number }, [number, string]>('select 1 as one from space_notes_seen where project = ? and key = ?').get(project, key) !== null
  }

  noteTell(project: number, keys: readonly string[]): void {
    const at = this.clock()
    const put = this.db.query('insert or ignore into space_notes_seen (project, key, at) values (?, ?, ?)')
    this.db.transaction(() => {
      for (const key of keys) put.run(project, key, at)
    })()
  }
}
