import type { Database } from 'bun:sqlite'
import { createHash, randomBytes } from 'node:crypto'

import { CONNECT_LIMITS, type ConnectedApp, type Hello } from '../../src/shared/connect.ts'

/**
 * The apps the person connected, what they said they send, and what they sent (`docs/app-connectors.md`). In
 * `frame.sqlite`: an app and its token are about this machine, never about a project, so nothing of them is
 * written into a project.
 *
 * A token is shown to the person once, when it is made, and kept here only as its SHA-256: a copy of this
 * database hands nobody a working token, and no log line or answer carries one.
 */

/** One open Inbox item an app's events made in a project: what is reported, and how often it happened. */
export interface ConnectItem {
  project: number
  app: string
  item: string
  kind: string
  label: string
  detail: string
  /** The space it was delivered to (a path of ids), or null when it arrived unplaced. */
  space: string[] | null
  severity: 'needs-you' | 'fyi'
  count: number
  firstAt: number
  lastAt: number
  /** When the agents were last handed it, or null when they never were. */
  toldAt: number | null
}

interface AppRow {
  id: string
  name: string
  projects: string
  said: string | null
  version: string | null
  kinds: string
  created: number
  last_at: number | null
  events: number
  starts: number
}

interface ItemRow {
  project: number
  app: string
  item: string
  kind: string
  label: string
  detail: string
  space: string | null
  severity: string
  count: number
  first_at: number
  last_at: number
  told_at: number | null
}

const fingerprint = (token: string): string => createHash('sha256').update(token).digest('hex')

/** A new token: what the app sends as its bearer. `kc_` says what it is to a person who finds one. */
export const mintToken = (): string => `kc_${randomBytes(32).toString('base64url')}`

const appOf = (row: AppRow): ConnectedApp => ({
  id: row.id,
  name: row.name,
  said: row.said,
  version: row.version,
  projects: parsed<number[]>(row.projects, []),
  kinds: parsed<Hello['kinds']>(row.kinds, []),
  created: row.created,
  lastAt: row.last_at,
  events: row.events,
  starts: row.starts === 1,
})

const itemOf = (row: ItemRow): ConnectItem => ({
  project: row.project,
  app: row.app,
  item: row.item,
  kind: row.kind,
  label: row.label,
  detail: row.detail,
  space: row.space === null ? null : parsed<string[]>(row.space, []),
  severity: row.severity === 'needs-you' ? 'needs-you' : 'fyi',
  count: row.count,
  firstAt: row.first_at,
  lastAt: row.last_at,
  toldAt: row.told_at,
})

function parsed<T>(text: string, fallback: T): T {
  try {
    return JSON.parse(text) as T
  } catch {
    return fallback
  }
}

/** An app's id from the name the person gave it: lowercase words and dashes, unique among the apps. */
function idFor(name: string, taken: (id: string) => boolean): string {
  const base =
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32) || 'app'
  let id = base
  for (let n = 2; taken(id); n += 1) id = `${base}-${n}`
  return id
}

export class ConnectStore {
  readonly #db: Database
  readonly #clock: () => number
  /** Each app's events in the minute so far (`CONNECT_LIMITS.PER_MINUTE`). In memory: a restart forgives. */
  readonly #minute = new Map<string, { from: number; count: number }>()

  constructor(db: Database, clock: () => number = Date.now) {
    this.#db = db
    this.#clock = clock
    db.exec(`
      create table if not exists connect_apps (
        id       text primary key,
        name     text not null,
        token    text not null unique,
        projects text not null,
        said     text,
        version  text,
        kinds    text not null default '[]',
        created  integer not null,
        last_at  integer,
        events   integer not null default 0
      );
      create table if not exists connect_events (
        app     text not null references connect_apps(id) on delete cascade,
        id      text not null,
        project integer not null,
        item    text not null,
        at      integer not null,
        primary key (app, id)
      );
      create table if not exists connect_items (
        project  integer not null references projects(id) on delete cascade,
        app      text not null references connect_apps(id) on delete cascade,
        item     text not null,
        kind     text not null,
        label    text not null,
        detail   text not null,
        space    text,
        severity text not null,
        count    integer not null,
        first_at integer not null,
        last_at  integer not null,
        told_at  integer,
        primary key (project, app, item)
      );
      create table if not exists connect_starts (
        project integer not null references projects(id) on delete cascade,
        app     text not null references connect_apps(id) on delete cascade,
        item    text not null,
        at      integer not null
      );
    `)
    /* The person's switch, off until they turn it on (added after the table: an older table gets the column). */
    const columns = db.query<{ name: string }, []>('pragma table_info(connect_apps)').all()
    if (!columns.some((one) => one.name === 'starts')) db.exec('alter table connect_apps add column starts integer not null default 0')
  }

  /** A new app, allowed the projects given (the first is its home). Its token, said once. */
  add(name: string, projects: readonly number[]): { app: ConnectedApp; token: string } {
    const taken = (id: string) => this.#db.query<{ n: number }, [string]>('select count(*) as n from connect_apps where id = ?').get(id)!.n > 0
    const id = idFor(name, taken)
    const token = mintToken()
    this.#db
      .query('insert into connect_apps (id, name, token, projects, created) values (?, ?, ?, ?, ?)')
      .run(id, name.slice(0, 80), fingerprint(token), JSON.stringify([...new Set(projects)]), this.#clock())
    return { app: this.app(id)!, token }
  }

  /** A new token for an app; the old one stops working at once. Null for an app there is not. */
  rotate(id: string): string | null {
    const token = mintToken()
    const changed = this.#db.query('update connect_apps set token = ? where id = ?').run(fingerprint(token), id).changes
    return changed ? token : null
  }

  /** The person's switch: whether this app may have a conversation started when nobody is in the space. */
  setStarts(id: string, on: boolean): boolean {
    return this.#db.query('update connect_apps set starts = ? where id = ?').run(on ? 1 : 0, id).changes > 0
  }

  /** A start this app's event asked for, kept to hold the limits. */
  started(project: number, app: string, item: string): void {
    this.#db.query('insert into connect_starts (project, app, item, at) values (?, ?, ?, ?)').run(project, app, item, this.#clock())
    this.#db.query('delete from connect_starts where at < ?').run(this.#clock() - 24 * 3_600_000)
  }

  /** Every app's starts in a project since `since`, newest first. */
  startsSince(project: number, since: number): { app: string; item: string; at: number }[] {
    return this.#db.query<{ app: string; item: string; at: number }, [number, number]>('select app, item, at from connect_starts where project = ? and at >= ? order by at desc').all(project, since)
  }

  /** An item's line says something new (why no conversation was started), without counting it again. */
  say(project: number, app: string, item: string, detail: string): void {
    this.#db.query('update connect_items set detail = ? where project = ? and app = ? and item = ?').run(detail, project, app, item)
  }

  /** The app gone, with its events and its items; its token stops working at once. */
  revoke(id: string): boolean {
    this.#db.query('delete from connect_items where app = ?').run(id)
    this.#db.query('delete from connect_events where app = ?').run(id)
    this.#db.query('delete from connect_starts where app = ?').run(id)
    return this.#db.query('delete from connect_apps where id = ?').run(id).changes > 0
  }

  setProjects(id: string, projects: readonly number[]): boolean {
    return this.#db.query('update connect_apps set projects = ? where id = ?').run(JSON.stringify([...new Set(projects)]), id).changes > 0
  }

  /** The app a bearer token is, or null. Looked up by fingerprint: the token itself is never compared or kept. */
  byToken(token: string | null): ConnectedApp | null {
    if (!token || !token.startsWith('kc_') || token.length > 100) return null
    const row = this.#db.query<AppRow, [string]>('select * from connect_apps where token = ?').get(fingerprint(token))
    return row ? appOf(row) : null
  }

  app(id: string): ConnectedApp | null {
    const row = this.#db.query<AppRow, [string]>('select * from connect_apps where id = ?').get(id)
    return row ? appOf(row) : null
  }

  apps(): ConnectedApp[] {
    return this.#db.query<AppRow, []>('select * from connect_apps order by created, id').all().map(appOf)
  }

  /** What an app said it is and sends. */
  hello(id: string, hello: Hello): void {
    this.#db
      .query('update connect_apps set said = ?, version = ?, kinds = ? where id = ?')
      .run(hello.name, hello.version ?? null, JSON.stringify(hello.kinds), id)
  }

  /** Whether this app may send one more event this minute; counts it when it may. */
  allow(id: string): boolean {
    const now = this.#clock()
    const held = this.#minute.get(id)
    if (!held || now - held.from >= 60_000) {
      this.#minute.set(id, { from: now, count: 1 })
      return true
    }
    if (held.count >= CONNECT_LIMITS.PER_MINUTE) return false
    held.count += 1
    return true
  }

  /** The item an event id was delivered as, when this app sent that id before. */
  seen(app: string, id: string): { project: number; item: string } | null {
    return (
      this.#db.query<{ project: number; item: string }, [string, string]>('select project, item from connect_events where app = ? and id = ?').get(app, id) ??
      null
    )
  }

  /**
   * One event kept: its id remembered (so the same id again is a duplicate), and its item opened or counted up. The
   * item as it is now, with `fresh` when it was not open before.
   */
  record(app: string, eventId: string, item: Omit<ConnectItem, 'count' | 'firstAt' | 'lastAt' | 'toldAt' | 'app'>): ConnectItem & { fresh: boolean } {
    const now = this.#clock()
    const run = this.#db.transaction(() => {
      this.#db.query('insert into connect_events (app, id, project, item, at) values (?, ?, ?, ?, ?)').run(app, eventId, item.project, item.item, now)
      this.#db.query('update connect_apps set last_at = ?, events = events + 1 where id = ?').run(now, app)
      const had = this.#db
        .query<ItemRow, [number, string, string]>('select * from connect_items where project = ? and app = ? and item = ?')
        .get(item.project, app, item.item)
      if (had) {
        this.#db
          .query(
            'update connect_items set count = count + 1, last_at = ?, label = ?, detail = ?, space = ?, severity = ? where project = ? and app = ? and item = ?',
          )
          .run(now, item.label, item.detail, item.space ? JSON.stringify(item.space) : null, item.severity, item.project, app, item.item)
      } else {
        this.#db
          .query(
            'insert into connect_items (project, app, item, kind, label, detail, space, severity, count, first_at, last_at) values (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)',
          )
          .run(item.project, app, item.item, item.kind, item.label, item.detail, item.space ? JSON.stringify(item.space) : null, item.severity, now, now)
        this.#trim(item.project, app, item.item)
      }
      this.#trimEvents(app)
      const row = this.#db
        .query<ItemRow, [number, string, string]>('select * from connect_items where project = ? and app = ? and item = ?')
        .get(item.project, app, item.item)!
      return { ...itemOf(row), fresh: !had }
    })
    return run()
  }

  told(project: number, app: string, item: string): void {
    this.#db.query('update connect_items set told_at = ? where project = ? and app = ? and item = ?').run(this.#clock(), project, app, item)
  }

  /** A project's open items, newest first: what its Inbox list says. */
  items(project: number): ConnectItem[] {
    return this.#db.query<ItemRow, [number]>('select * from connect_items where project = ? order by last_at desc').all(project).map(itemOf)
  }

  /** Every project an app's items are in, for saying each list again when the app goes. */
  projectsWithItems(): number[] {
    return this.#db
      .query<{ project: number }, []>('select distinct project from connect_items')
      .all()
      .map((row) => row.project)
  }

  /** Past `OPEN_ITEMS` in one project, the app's oldest items close: never the one just said. */
  #trim(project: number, app: string, keep: string): void {
    this.#db
      .query(
        'delete from connect_items where project = ? and app = ? and item != ? and item not in (select item from connect_items where project = ? and app = ? order by last_at desc, rowid desc limit ?)',
      )
      .run(project, app, keep, project, app, CONNECT_LIMITS.OPEN_ITEMS)
  }

  /** The ids remembered for dedupe: a week's, and at most 5000 an app. */
  #trimEvents(app: string): void {
    const week = this.#clock() - 7 * 24 * 3_600_000
    this.#db
      .query('delete from connect_events where app = ? and (at < ? or id not in (select id from connect_events where app = ? order by at desc limit 5000))')
      .run(app, week, app)
  }
}
