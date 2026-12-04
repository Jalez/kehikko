import type { Database } from 'bun:sqlite'
import {
  NOTICE_LIMITS,
  noticeEndsNow,
  noticeOrder,
  noticeSchema,
  noticeUntil,
  type EndedNotice,
  type Notice,
  type NoticeAbout,
  type NoticeEnd,
  type NoticeEndResult,
  type NoticeFacts,
  type NoticePostResult,
  type NoticeTo,
} from 'kehikot-module-protocol'

/**
 * A project's notice board (protocol 2.114.0, its docs/notices.md): the one record, on this machine and
 * not in the project.
 *
 * In the host's own database (`frame.sqlite`), per project id, beside the messages, for the same reason:
 * a session is a fact about THIS machine, and a file in the repository would let a pulled branch put
 * words into somebody's sessions. The host is the only writer, and every fact about who posted is the
 * host's: nothing a call says sets `from`, `rev`, `permanent` or `stale`. The rows go with the project.
 *
 * A notice warns and never blocks: nothing here refuses, presses, runs or opens anything because of one.
 *
 * `token` is the place token of the session that posted. Never handed out: it is how a notice stays its
 * author's when the conversation is carried on under another id (`follow`).
 */

/** Who posts: a session (with the token its module issued), or a module on its own behalf (`session` null). */
export interface Poster {
  module: string
  name: string
  session: string | null
  token: string | null
  place: { epic: string | null; parts: string[]; kehikko: string | null; space?: string[] | null }
}

/** A notice as it is kept: its fields, and what is the host's own. */
export interface Held {
  notice: Notice
  project: number
  token: string | null
  /** The branch it names was there when the host last looked. */
  branchSeen: boolean
  ended: number | null
  why: NoticeEnd | null
}

/** What a post says, held to `noticePostParams` already. */
export interface Post {
  text: string
  about?: NoticeAbout | undefined
  to?: NoticeTo | undefined
  minutes?: number | undefined
  wants?: 'permanent' | undefined
  id?: number | undefined
}

export const NOTICES_SAY = {
  rate: (per: 'minute' | 'hour') =>
    `Too many notices posted or changed in the last ${per}: at most ${per === 'minute' ? NOTICE_LIMITS.POSTS_PER_MINUTE : NOTICE_LIMITS.POSTS_PER_HOUR}. Nothing was posted.`,
  open: `At most ${NOTICE_LIMITS.OPEN_PER_POSTER} of your notices may be open at a time. End one that is no longer true (end_notice), or change one (id).`,
  project: `This project’s board holds ${NOTICE_LIMITS.OPEN_PER_PROJECT} open notices already. Nothing was posted.`,
  proposal: 'One of your notices waits for the person’s Keep already: one proposal at a time. Post this one without wants.',
  declined: 'The person declined to keep this notice, so it is not proposed again. Post without wants.',
  notYours: 'That notice is not yours: only what you posted is yours to change or end.',
  kept: 'The person kept that notice, so it is theirs now: its author neither changes nor ends it.',
  none: 'There is no open notice with that number here.',
  off: 'The person turned this module’s notices off, so none is posted or shown.',
  changed: 'The notice changed since you read it. Read it again first.',
  notProposed: 'Its author does not ask to keep it.',
  notPersons: 'Only a notice you wrote yourself is changed here. End it instead.',
} as const

interface Row {
  id: number
  project: number
  rev: number
  at: number
  until: number | null
  text: string
  about: string
  to_json: string
  module: string
  name: string
  session: string | null
  token: string | null
  place: string
  person: number
  permanent: number
  wants: number
  declined: number
  branch_seen: number
  ended: number | null
  why: string | null
}

export function ensureNotices(db: Database): void {
  db.exec(`
    create table if not exists notices (
      id          integer primary key autoincrement,
      project     integer not null references projects(id) on delete cascade,
      rev         integer not null default 1,
      at          integer not null,
      until       integer,
      text        text    not null,
      about       text    not null default '{}',
      to_json     text    not null,
      module      text    not null,
      name        text    not null default '',
      session     text,
      token       text,
      place       text    not null,
      person      integer not null default 0,
      permanent   integer not null default 0,
      wants       integer not null default 0,
      -- The person declined to keep it: its author does not propose it again.
      declined    integer not null default 0,
      branch_seen integer not null default 0,
      ended       integer,
      why         text
    );
    create index if not exists notices_project on notices (project, ended);
    -- Posts and changes, for the pace of each poster.
    create table if not exists notice_posts (
      project integer not null references projects(id) on delete cascade,
      module  text    not null,
      session text,
      token   text,
      at      integer not null
    );
    -- "Notices" off, per module, machine-wide: the person's switch (Notices.use).
    create table if not exists notices_off (
      module text primary key,
      at     integer not null
    );
    -- The modules that say the board to their sessions: they asked for one.
    create table if not exists notice_modules (
      module text primary key
    );
    -- What a session's work met, said once to it ever: as the host's message, or in its notes.
    create table if not exists notice_met (
      notice  integer not null references notices(id) on delete cascade,
      module  text    not null,
      session text    not null,
      token   text    not null,
      how     text    not null,
      primary key (notice, module, session)
    );
  `)
  /* A temporary notice always ends: one an older host left without `until` gets the default from when it was posted. */
  db.query('update notices set until = at + ? where until is null and permanent = 0 and ended is null').run(DEFAULT_STANDS_MS)
}

/** How long a temporary notice stands when nothing says otherwise: the protocol's default, 8 hours. */
export const DEFAULT_STANDS_MS = NOTICE_LIMITS.MINUTES_DEFAULT * 60_000

/**
 * When a notice ends by itself, as it is written: never only for one the person kept or wrote to stay
 * (`permanent`); every other one ends, at what was asked or after `DEFAULT_STANDS_MS`. The one place a
 * row's `until` is decided, so no path can write a temporary notice that stands for ever.
 */
export const expiry = (now: number, permanent: number, asked: number | null): number | null =>
  permanent === 1 ? null : asked !== null && Number.isFinite(asked) ? asked : now + DEFAULT_STANDS_MS

const parse = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

const iso = (ms: number): string => new Date(ms).toISOString()

function toHeld(row: Row): Held | null {
  const read = noticeSchema.safeParse({
    id: row.id,
    rev: row.rev,
    at: iso(row.at),
    until: row.until === null ? null : iso(row.until),
    text: row.text,
    about: parse(row.about) ?? {},
    to: parse(row.to_json),
    from: { module: row.module, name: row.name, session: row.session, place: parse(row.place), person: row.person === 1 },
    permanent: row.permanent === 1,
    ...(row.wants === 1 ? { wants: 'permanent' } : {}),
  })
  if (!read.success) return null
  return { notice: read.data, project: row.project, token: row.token, branchSeen: row.branch_seen === 1, ended: row.ended, why: row.why as NoticeEnd | null }
}

/** Where a notice that is no session's is from: nowhere in particular. */
export const NOWHERE = { epic: null, parts: [], kehikko: null }

export class Notices {
  constructor(
    private readonly db: Database,
    private readonly clock: () => number = () => Date.now(),
  ) {
    ensureNotices(db)
  }

  /* ---- reading ---- */

  #row(project: number, id: number): Row | null {
    return this.db.query<Row, [number, number]>('select * from notices where project = ? and id = ? and ended is null').get(project, id)
  }

  /** Every open notice of a project, in the order they are handed. Another project's are never among them. */
  open(project: number): Held[] {
    return this.db
      .query<Row, [number]>('select * from notices where project = ? and ended is null')
      .all(project)
      .flatMap((row) => toHeld(row) ?? [])
      .sort((a, b) => noticeOrder(a.notice, b.notice))
  }

  one(project: number, id: number): Held | null {
    const row = this.#row(project, id)
    return row ? toHeld(row) : null
  }

  /** The ones that ended lately, newest first. */
  ended(project: number): Held[] {
    return this.db
      .query<Row, [number, number]>('select * from notices where project = ? and ended is not null and ended > ? order by ended desc, id desc')
      .all(project, this.clock() - NOTICE_LIMITS.ENDED_KEPT_MS)
      .flatMap((row) => toHeld(row) ?? [])
  }

  /** The projects with an open notice: what the clock looks over. Nothing is looked at anywhere else. */
  projects(): number[] {
    return this.db.query<{ project: number }, []>('select distinct project from notices where ended is null order by project').all().map((row) => row.project)
  }

  /* ---- the person's switch, per module, machine-wide ---- */

  /** The modules whose notices are off, and since when. */
  off(): Map<string, number> {
    return new Map(this.db.query<{ module: string; at: number }, []>('select module, at from notices_off order by module').all().map((row) => [row.module, row.at]))
  }

  use(module: string, on: boolean): boolean {
    if (this.off().has(module) === !on) return false
    if (on) this.db.query('delete from notices_off where module = ?').run(module)
    else this.db.query('insert into notices_off (module, at) values (?, ?)').run(module, this.clock())
    return true
  }

  /* ---- the modules that say the board ---- */

  /** A module asked for a board: it says it to its sessions, also after this host restarts. */
  says(module: string): void {
    this.db.query('insert or ignore into notice_modules (module) values (?)').run(module)
  }

  saysBoard(module: string): boolean {
    return this.db.query<{ n: number }, [string]>('select 1 as n from notice_modules where module = ?').get(module) !== null
  }

  /* ---- what was said to a session of a notice its work met ---- */

  /** How a session was told that its work met this notice, or null. By its id or its key: also after a resume. */
  metSaid(notice: number, to: { module: string; session: string; token: string }): 'message' | 'notes' | null {
    const row = this.db
      .query<{ how: string }, [number, string, string, string]>("select how from notice_met where notice = ? and module = ? and (session = ? or token = ?) order by how limit 1")
      .get(notice, to.module, to.session, to.token)
    return row ? (row.how as 'message' | 'notes') : null
  }

  sayMet(notice: number, to: { module: string; session: string; token: string }, how: 'message' | 'notes'): void {
    this.db.query('insert or ignore into notice_met (notice, module, session, token, how) values (?, ?, ?, ?, ?)').run(notice, to.module, to.session, to.token, how)
  }

  /* ---- posting ---- */

  #mine(row: Row, poster: Poster): boolean {
    if (row.person === 1 || row.module !== poster.module) return false
    if (poster.session === null) return row.session === null
    return row.session !== null && (row.session === poster.session || (poster.token !== null && row.token === poster.token))
  }

  #posts(project: number, poster: Poster, since: number): number {
    const all = this.db
      .query<{ session: string | null; token: string | null }, [number, string, number]>('select session, token from notice_posts where project = ? and module = ? and at > ?')
      .all(project, poster.module, since)
    if (poster.session === null) return all.filter((one) => one.session === null).length
    return all.filter((one) => one.session !== null && (one.session === poster.session || (poster.token !== null && one.token === poster.token))).length
  }

  /** Post, or with `id` change one of the poster's own, whole. Every cap is held here, and nothing of another poster's is dropped to make room. */
  post(project: number, poster: Poster, said: Post): NoticePostResult {
    const declined = (why: string): NoticePostResult => ({ outcome: 'declined', id: null, until: null, why })
    const run = this.db.transaction((): NoticePostResult => {
      const now = this.clock()
      if (this.off().has(poster.module)) return declined(NOTICES_SAY.off)
      if (this.#posts(project, poster, now - 60_000) >= NOTICE_LIMITS.POSTS_PER_MINUTE) return declined(NOTICES_SAY.rate('minute'))
      if (this.#posts(project, poster, now - 3_600_000) >= NOTICE_LIMITS.POSTS_PER_HOUR) return declined(NOTICES_SAY.rate('hour'))
      const rows = this.db.query<Row, [number]>('select * from notices where project = ? and ended is null and person = 0 and permanent = 0').all(project)
      const own = rows.filter((row) => this.#mine(row, poster))
      const was = said.id === undefined ? null : this.#row(project, said.id)
      if (said.id !== undefined) {
        if (!was) return declined(NOTICES_SAY.none)
        if (!this.#mine(was, poster)) return declined(NOTICES_SAY.notYours)
        if (was.permanent === 1) return declined(NOTICES_SAY.kept)
        if (said.wants && was.declined === 1) return declined(NOTICES_SAY.declined)
      } else {
        if (own.length >= NOTICE_LIMITS.OPEN_PER_POSTER) return declined(NOTICES_SAY.open)
        if (rows.length >= NOTICE_LIMITS.OPEN_PER_PROJECT) return declined(NOTICES_SAY.project)
      }
      if (said.wants && own.filter((row) => row.wants === 1 && row.id !== was?.id).length >= NOTICE_LIMITS.PROPOSALS_PER_POSTER) return declined(NOTICES_SAY.proposal)
      const until = Date.parse(noticeUntil(now, said.minutes))
      const wants = said.wants ? 1 : 0
      const id = was ? this.#change(was, said, until, { wants, permanent: 0 }) : this.#insert(project, poster, said, now, until, { wants, person: 0, permanent: 0 })
      this.db.query('insert into notice_posts (project, module, session, token, at) values (?, ?, ?, ?, ?)').run(project, poster.module, poster.session, poster.token, now)
      return { outcome: 'posted', id, until: iso(until), why: '' }
    })
    return run()
  }

  #insert(project: number, poster: Poster, said: Post, now: number, asked: number | null, as: { wants: number; person: number; permanent: number }): number {
    const until = expiry(now, as.permanent, asked)
    return this.db
      .query<{ id: number }, (number | string | null)[]>(
        `insert into notices (project, at, until, text, about, to_json, module, name, session, token, place, person, permanent, wants)
         values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) returning id`,
      )
      .get(
        project, now, until, said.text, JSON.stringify(said.about ?? {}), JSON.stringify(said.to ?? { project: true }),
        poster.module, poster.name.slice(0, 80), poster.session, poster.token, JSON.stringify(poster.place), as.person, as.permanent, as.wants,
      )!.id
  }

  /** The notice, whole, as it now reads: a new `rev` when anything a session is told moved. */
  #change(was: Row, said: Post, asked: number | null, as: { wants: number; permanent: number }): number {
    const until = expiry(this.clock(), as.permanent, asked)
    const about = JSON.stringify(said.about ?? {})
    const to = JSON.stringify(said.to ?? { project: true })
    const moved = was.text !== said.text || was.about !== about || was.to_json !== to || was.until !== until || was.permanent !== as.permanent
    const branch = (text: string): unknown => (parse(text) as { branch?: unknown } | null)?.branch
    this.db
      .query('update notices set rev = ?, text = ?, about = ?, to_json = ?, until = ?, wants = ?, permanent = ?, branch_seen = ? where id = ?')
      .run(was.rev + (moved ? 1 : 0), said.text, about, to, until, as.wants, as.permanent, branch(was.about) === branch(about) ? was.branch_seen : 0, was.id)
    return was.id
  }

  /** The author takes one of its own down. Another project's number is no such notice. */
  end(project: number, poster: Poster, id: number): NoticeEndResult {
    const row = this.#row(project, id)
    if (!row) return { outcome: 'no-such-notice', why: '' }
    if (!this.#mine(row, poster)) return { outcome: 'declined', why: NOTICES_SAY.notYours }
    if (row.permanent === 1) return { outcome: 'declined', why: NOTICES_SAY.kept }
    this.#end(id, 'author')
    return { outcome: 'ended', why: '' }
  }

  #end(id: number, why: NoticeEnd): void {
    this.db.query('update notices set ended = ?, why = ?, wants = 0 where id = ? and ended is null').run(this.clock(), why, id)
  }

  /** The conversation a token names goes by this id now: what it posted is still its own. */
  follow(project: number, module: string, token: string, session: string): void {
    this.db.query('update notices set session = ? where project = ? and module = ? and token = ? and session <> ?').run(session, project, module, token, session)
  }

  /* ---- ending by itself ---- */

  /**
   * End what ends by itself now (`noticeEndsNow`), by what the host knows of each, and drop what ended
   * longer ago than it is kept. Answers how many ended. A fact not known ends nothing.
   */
  settle(project: number, factsOf: (held: Held) => Omit<NoticeFacts, 'now'> = () => ({})): number {
    const now = this.clock()
    let ended = 0
    for (const held of this.open(project)) {
      const why = noticeEndsNow(held.notice, { now, ...factsOf(held) })
      if (why === null) continue
      this.#end(held.notice.id, why)
      ended += 1
    }
    this.db.query('delete from notices where project = ? and ended is not null and ended <= ?').run(project, now - NOTICE_LIMITS.ENDED_KEPT_MS)
    this.db.query('delete from notice_posts where at <= ?').run(now - 3_600_000)
    return ended
  }

  /** The branch a notice names is there: from here on, its being gone ends the notice. */
  sawBranch(id: number): void {
    this.db.query('update notices set branch_seen = 1 where id = ?').run(id)
  }

  /** A module was uninstalled: what it and its sessions posted ends, but not what the person kept. The projects it changed. */
  moduleGone(module: string): number[] {
    return this.projects().filter((project) => this.settle(project, (held) => ({ moduleGone: held.notice.from.module === module && !held.notice.from.person })) > 0)
  }

  /* ---- the person's acts ---- */

  /** Keep or decline what was read at `rev`, or end any. A notice that reads otherwise now is left as it is: `changed`. */
  act(project: number, act: { do: 'keep' | 'decline' | 'end'; id: number; rev?: number | undefined }): { outcome: 'done' | 'changed' | 'declined' | 'no-such-notice'; why: string } {
    const row = this.#row(project, act.id)
    if (!row) return { outcome: 'no-such-notice', why: NOTICES_SAY.none }
    if (act.do === 'end') {
      this.#end(row.id, 'person')
      return { outcome: 'done', why: '' }
    }
    if (row.rev !== act.rev) return { outcome: 'changed', why: NOTICES_SAY.changed }
    if (act.do === 'keep') {
      if (row.permanent === 0) this.db.query('update notices set permanent = 1, until = null, wants = 0, rev = rev + 1 where id = ?').run(row.id)
      return { outcome: 'done', why: '' }
    }
    if (row.wants === 0) return { outcome: 'declined', why: NOTICES_SAY.notProposed }
    this.db.query('update notices set wants = 0, declined = 1 where id = ?').run(row.id)
    return { outcome: 'done', why: '' }
  }

  /** A notice the person writes, or a change to one they wrote, at the `rev` they read. */
  write(
    project: number,
    by: { module: string; name: string },
    said: Post & { permanent: boolean; rev?: number | undefined },
  ): { outcome: 'posted' | 'changed' | 'declined' | 'no-such-notice'; id: number | null; why: string } {
    const now = this.clock()
    const until = said.permanent ? null : Date.parse(noticeUntil(now, said.minutes))
    const permanent = said.permanent ? 1 : 0
    if (said.id === undefined) {
      const id = this.#insert(project, { ...by, session: null, token: null, place: NOWHERE }, said, now, until, { wants: 0, person: 1, permanent })
      return { outcome: 'posted', id, why: '' }
    }
    const row = this.#row(project, said.id)
    if (!row) return { outcome: 'no-such-notice', id: null, why: NOTICES_SAY.none }
    if (row.person !== 1) return { outcome: 'declined', id: null, why: NOTICES_SAY.notPersons }
    if (row.rev !== said.rev) return { outcome: 'changed', id: null, why: NOTICES_SAY.changed }
    return { outcome: 'posted', id: this.#change(row, said, until, { wants: 0, permanent }), why: '' }
  }
}

/** An ended notice as a board says it. */
export const endedOf = (held: Held): EndedNotice => ({ id: held.notice.id, at: iso(held.ended ?? 0), why: held.why ?? 'other' })
