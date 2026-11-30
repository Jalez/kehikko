import { createHash } from 'node:crypto'
import type { Database } from 'bun:sqlite'
import type { ConversationPlace, TasksReportParams } from 'kehikot-module-protocol'

import { START_LIMITS, START_SAYS, type StartPhase, type StartsMost } from '../../src/shared/serviceCalls.ts'
import { readStartsMost } from '../settings/startsRule.ts'
import { reportSaid } from './agentSession.ts'
import { STARTING_MOST_MS } from './adoptTasks.ts'

/**
 * What this host had an agent module start for a module that asked (`services.call`, protocol 2.116.0):
 * one row per start, in `frame.sqlite` — machine-level, like `kehikko_settings`, since a conversation is
 * this computer's and a file in the project would let a pulled branch say who started what.
 *
 * A row says what was started, for whom, with which agent, when, and what became of the START. Whether
 * the conversation works now is never stored: it is asked (`serviceCalls.ts`), on every read. The brief is
 * not kept, only what says it is the same one.
 *
 * Because it is kept, a restart forgets neither the limits on what conversations start nor the start a
 * module's report (`tasks.report`) is about, and a conversation that was started stays known as one:
 * by the id its module reported, by the handle it was accepted under, and, once either was seen with a
 * place token, by that token (`bound`) — a conversation carried on under a new id keeps its token.
 */

export type StartOutcome = 'starting' | 'accepted' | 'started' | 'failed' | 'unknown'

export interface StartRow {
  id: number
  project: number
  /** The module that asked. */
  module: string
  /** The conversation it asked for, by the module that runs it and its id there; null when the person pressed. */
  asker: { module: string; session: string } | null
  agent: { module: string; name: string }
  title: string
  place: ConversationPlace | null
  folder: string
  /** What `start` answered: what the module reports by. */
  handle: string | null
  /** The conversation's own id, once its module said it. */
  conversation: string | null
  /** The place token the conversation was seen with. */
  token: string | null
  outcome: StartOutcome
  why: string
  at: number
}

export type StartAsk = Pick<StartRow, 'project' | 'module' | 'asker' | 'agent' | 'title' | 'place' | 'folder'> & { brief: string }

/** Why a conversation's start is refused: the words it is told. */
export type Refused = { ok: false; why: string }

interface Row {
  id: number
  project: number
  module: string
  asker_module: string | null
  asker_session: string | null
  agent: string
  agent_name: string
  title: string
  same: string
  place: string | null
  folder: string
  handle: string | null
  conversation: string | null
  token: string | null
  outcome: string
  why: string
  at: number
}

/** How many rows are kept; the oldest go first. At the most a person can set that is two weeks of one project's (60 an hour), far past `countsMs`. */
const KEPT = 20_000
/** How soon after a start its module issues the new conversation's place token, at the latest. */
const RIGHT_AFTER_MS = 120_000
const OUTCOMES = new Set<string>(['starting', 'accepted', 'started', 'failed', 'unknown'])

export function ensureAgentStarts(db: Database): void {
  db.exec(`
    -- What an agent module was had start for a module that asked (agentStarts.ts).
    create table if not exists agent_starts (
      id            integer primary key autoincrement,
      project       integer not null references projects(id) on delete cascade,
      module        text    not null,
      asker_module  text,
      asker_session text,
      agent         text    not null,
      agent_name    text    not null,
      title         text    not null,
      same          text    not null,
      place         text,
      folder        text    not null,
      handle        text,
      conversation  text,
      token         text,
      outcome       text    not null,
      why           text    not null default '',
      at            integer not null
    );
    create index if not exists agent_starts_project on agent_starts (project, at);
    create index if not exists agent_starts_agent on agent_starts (agent, handle);
  `)
}

/** What says two starts are the same one: the title and the brief, as they are sent. */
export const sameKey = (title: string, brief: string): string => createHash('sha256').update(JSON.stringify([title, brief])).digest('hex')

function placeOf(text: string | null): ConversationPlace | null {
  if (!text) return null
  try {
    return JSON.parse(text) as ConversationPlace
  } catch {
    return null
  }
}

const read = (row: Row): StartRow => ({
  id: row.id,
  project: row.project,
  module: row.module,
  asker: row.asker_module !== null && row.asker_session !== null ? { module: row.asker_module, session: row.asker_session } : null,
  agent: { module: row.agent, name: row.agent_name },
  title: row.title,
  place: placeOf(row.place),
  folder: row.folder,
  handle: row.handle,
  conversation: row.conversation,
  token: row.token,
  outcome: (OUTCOMES.has(row.outcome) ? row.outcome : 'unknown') as StartOutcome,
  why: row.why,
  at: row.at,
})

/** A start whose module has not said what became of it in all this time. */
const notSaid = (row: Pick<StartRow, 'outcome' | 'at'>, now: number): boolean => (row.outcome === 'starting' || row.outcome === 'accepted') && now - row.at > STARTING_MOST_MS

/** How far a start got, worked out on the read. */
export function phaseOf(row: Pick<StartRow, 'outcome' | 'at' | 'why' | 'agent'>, now: number): { phase: StartPhase; why: string } {
  if (notSaid(row, now)) return { phase: 'unknown', why: `${row.agent.name} has not said whether it started. Look in its container.` }
  if (row.outcome === 'starting' || row.outcome === 'accepted') return { phase: 'starting', why: '' }
  return { phase: row.outcome, why: row.why }
}

export class AgentStarts {
  /** Reports that came before the answer to the start they are about. */
  readonly #early = new Map<string, TasksReportParams>()

  constructor(
    private readonly db: Database,
    private readonly clock: () => number = Date.now,
  ) {
    ensureAgentStarts(db)
  }

  now(): number {
    return this.clock()
  }

  /** How many may be started, as the person has it now: read on every ask, so a change holds from the next one. */
  most(): StartsMost {
    return readStartsMost(this.db)
  }

  get(id: number): StartRow | null {
    const row = this.db.query<Row, [number]>('select * from agent_starts where id = ?').get(id)
    return row ? read(row) : null
  }

  #since(project: number, at: number): StartRow[] {
    return this.db.query<Row, [number, number]>('select * from agent_starts where project = ? and at > ? order by id').all(project, at).map(read)
  }

  /** The same start, made lately and neither failed nor given up on: the one a second press is about. */
  same(project: number, title: string, brief: string): StartRow | null {
    const now = this.clock()
    const row = this.db
      .query<Row, [number, string, number]>("select * from agent_starts where project = ? and same = ? and at > ? and outcome <> 'failed' order by id desc limit 1")
      .get(project, sameKey(title, brief), now - START_LIMITS.sameMs)
    return row ? read(row) : null
  }

  #insert(ask: StartAsk): StartRow {
    const now = this.clock()
    const { lastInsertRowid } = this.db
      .query(
        `insert into agent_starts (project, module, asker_module, asker_session, agent, agent_name, title, same, place, folder, outcome, at)
         values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'starting', ?)`,
      )
      .run(
        ask.project,
        ask.module,
        ask.asker?.module ?? null,
        ask.asker?.session ?? null,
        ask.agent.module,
        ask.agent.name,
        ask.title,
        sameKey(ask.title, ask.brief),
        ask.place ? JSON.stringify(ask.place) : null,
        ask.folder,
        now,
      )
    this.db.query('delete from agent_starts where id <= (select max(id) from agent_starts) - ?').run(KEPT)
    return this.get(Number(lastInsertRowid))!
  }

  /**
   * The person pressed Start: the row it is made under, or the same start made already, which is not
   * made again — unless nothing is known of that one and the person says so (`again`).
   */
  byPerson(ask: StartAsk, again = false): { row: StartRow; made: boolean } {
    return this.db.transaction(() => {
      const had = this.same(ask.project, ask.title, ask.brief)
      if (had && !(again && phaseOf(had, this.clock()).phase === 'unknown')) return { row: had, made: false }
      return { row: this.#insert(ask), made: true }
    })()
  }

  /**
   * A conversation's start, held to the limits in one step with the row that counts against them, so
   * that two at once cannot both be the last. The numbers are the person's, read here: one made smaller a
   * moment ago holds, and ends none that is at work. `atWork` is what was asked a moment ago of the ones that
   * may be at work: one not in it (made since) counts as one that is.
   */
  byConversation(ask: StartAsk & { asker: { module: string; session: string } }, atWork: ReadonlyMap<number, boolean>): { ok: true; row: StartRow } | Refused {
    return this.db.transaction((): { ok: true; row: StartRow } | Refused => {
      if (this.same(ask.project, ask.title, ask.brief)) return { ok: false, why: START_SAYS.same }
      const now = this.clock()
      const most = this.most()
      const { n } = this.db
        .query<{ n: number }, [number, number]>('select count(*) as n from agent_starts where project = ? and at > ? and asker_session is not null')
        .get(ask.project, now - START_LIMITS.hourMs)!
      if (n >= most.hour) return { ok: false, why: START_SAYS.hour(most.hour) }
      const running = this.maybeAtWork(ask.project).filter((row) => atWork.get(row.id) ?? true)
      if (running.length >= most.running) return { ok: false, why: START_SAYS.running(most.running) }
      return { ok: true, row: this.#insert(ask) }
    })()
  }

  /** The conversations other ones started in a project that may be at work: who is asked about. */
  maybeAtWork(project: number): StartRow[] {
    return this.#since(project, this.clock() - START_LIMITS.countsMs).filter((row) => row.asker !== null && row.outcome !== 'failed')
  }

  /** What conversations started in a project since then, oldest first. */
  startedByConversations(project: number, since: number): StartRow[] {
    return this.#since(project, since).filter((row) => row.asker !== null)
  }

  /* ---- what became of one ---- */

  /** The module answered `start`: accepted (a report follows) or running. A report that came first is taken now. */
  answered(id: number, handle: string, pending: boolean): void {
    this.db.query("update agent_starts set handle = ?, outcome = ?, conversation = ? where id = ?").run(handle, pending ? 'accepted' : 'started', pending ? null : handle, id)
    const row = this.get(id)
    const early = row ? this.#early.get(`${row.agent.module}\n${handle}`) : undefined
    if (!row || !early) return
    this.#early.delete(`${row.agent.module}\n${handle}`)
    this.#apply(row, early)
  }

  ended(id: number, outcome: 'failed' | 'unknown', why: string): void {
    this.db.query('update agent_starts set outcome = ?, why = ? where id = ?').run(outcome, why, id)
  }

  #apply(row: StartRow, report: TasksReportParams): void {
    const failed = reportSaid({ name: row.agent.name, title: row.title }, report)
    if (failed) this.ended(row.id, 'failed', failed)
    else this.db.query("update agent_starts set outcome = 'started', why = '', conversation = ? where id = ?").run(report.conversation ?? report.session, row.id)
  }

  /**
   * What became of an accepted start (`tasks.report`), from the module it was handed to: whichever run of
   * this host handed it. Null for one this host never handed it; kept for a moment when a start it was
   * handed has not been answered yet.
   */
  reported(module: string, report: TasksReportParams): StartRow | null {
    const row = this.db.query<Row, [string, string]>('select * from agent_starts where agent = ? and handle = ? order by id desc limit 1').get(module, report.session)
    if (row) {
      this.#apply(read(row), report)
      return this.get(row.id)
    }
    const waiting = this.db.query<{ n: number }, [string]>("select count(*) as n from agent_starts where agent = ? and outcome = 'starting' and handle is null").get(module)!.n
    if (!waiting) return null
    this.#early.set(`${module}\n${report.session}`, report)
    if (this.#early.size > 200) this.#early.delete(this.#early.keys().next().value!)
    return null
  }

  /* ---- is a conversation one that was started ---- */

  /** Whether a conversation was started by another one; `perhaps` while a start of its module has not said which conversation it became. */
  wasStarted(one: { module: string; conversation: string; token: string }): 'yes' | 'no' | 'perhaps' {
    const row = this.#of(one)
    if (row) {
      this.bound(row.id, one.token)
      return 'yes'
    }
    const made = this.db.query<{ made: number }, [string]>('select made from door_tokens where token = ?').get(one.token)?.made ?? this.clock()
    /* Its token was issued after a start of its module that nothing is known of yet: it may be that one. Past
       the hour, only one issued right after such a start may be: what it became was never said. */
    const unknown = this.db
      .query<{ n: number }, [string, number, number, number]>(
        `select count(*) as n from agent_starts where agent = ? and asker_session is not null and conversation is null and token is null
         and outcome <> 'failed' and at <= ? and (at > ? or at > ?)`,
      )
      .get(one.module, made, this.clock() - START_LIMITS.hourMs, made - RIGHT_AFTER_MS)!.n
    return unknown ? 'perhaps' : 'no'
  }

  #of(one: { module: string; conversation: string; token: string }): StartRow | null {
    const row = this.db
      .query<Row, [string, string, string, string]>('select * from agent_starts where asker_session is not null and (token = ? or (agent = ? and (conversation = ? or handle = ?))) order by id desc limit 1')
      .get(one.token, one.module, one.conversation, one.conversation)
    return row ? read(row) : null
  }

  /** A conversation was seen with its token: when it is one that was started, the token is kept, so that a new id of it is the same one. */
  saw(one: { module: string; conversation: string; token: string }): void {
    const row = this.#of(one)
    if (row && row.token !== one.token) this.bound(row.id, one.token)
  }

  bound(id: number, token: string): void {
    this.db.query('update agent_starts set token = ? where id = ?').run(token, id)
  }

  /** The tokens issued by an agent's module in a project since a start of it: where its conversation is looked for. */
  tokensSince(project: string, module: string, at: number): string[] {
    return this.db
      .query<{ token: string }, [string, string, number]>('select token from door_tokens where project_uid = ? and module = ? and made >= ? order by made limit 16')
      .all(project, module, at)
      .map((row) => row.token)
  }
}
