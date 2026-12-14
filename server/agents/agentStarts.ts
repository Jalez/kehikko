import { createHash } from 'node:crypto'
import type { Database } from 'bun:sqlite'
import { LIMITS, spaceWithin, taskDraftSchema, taskStepSchema, type ConversationPlace, type TaskDraft, type TaskStep, type TasksReportParams } from 'kehikot-module-protocol'

import { ORCHESTRATOR_START_SAYS, START_LIMITS, START_SAYS, STEP_SAYS, type StartsMost } from '../../src/shared/serviceCalls.ts'
import { readStartsMost } from '../settings/startsRule.ts'
import { reportSaid } from './agentSession.ts'
import { closedRuns } from './runCloses.ts'
import { neverStarted, phaseOf } from './startPhase.ts'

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
 * place token, by that token (`bound`) — a conversation carried on under a new id keeps its token. Every id
 * and token it was seen with is kept (`agent_start_names`), so it stays known by whichever it goes on under.
 *
 * ## Never a no for one that was
 *
 * A start may be a conversation nothing here names: its module has not said which yet, or reported a start
 * as failed whose program runs on (it waits for the person at a question of its own, or was only slow), or
 * the conversation has another id by the time it is heard of. Until it is known by a token, a conversation
 * whose token was issued while that start may have been given one is in doubt (`inDoubt`), and starts none.
 * When that was is said by the ORDER of the tokens (`tokens_at` at the start, `tokens_said` when its module
 * said what became of it), not by the clock alone, which may be set back between any two of them.
 */

/**
 * `making`: a start for a step whose space and worktree are being made, with nothing sent yet (`stepFolders.ts`).
 * Counted as at work, like `starting`. A host that stopped while making leaves it so: the next one to open the
 * database ends it as failed (`AgentStarts` constructor), since nothing was sent, while a making by a host that is
 * alive is left alone.
 */
export type StartOutcome = 'making' | 'starting' | 'accepted' | 'started' | 'failed' | 'unknown'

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
  /** The step of a plan it was started for (protocol 2.117.0); null for none. */
  step: TaskStep | null
  /** It only reads (protocol 2.126.0, `agent.tasks.start { prepare: true }`). */
  prepare: boolean
  /** The draft it prepares, when it was started for one (protocol 2.126.0); null for none. */
  draft: TaskDraft | null
  /** The space made for that step, by its path of ids, once it was had. */
  space: string[] | null
  /** The `space_checkouts` row of that space's worktree, once it was had; null for none (or no step). */
  checkout: number | null
  /** Where it works, in words, once that is known (`WORKTREE_SAYS.works`); '' before its space is had. */
  works: string
  /**
   * The parent space whose tree it is in (protocol 2.128.0): the `space_parents` row of the parent that asked for it,
   * or whose run asked for it; null for every other start. Counted against the person's limits for parents, under the
   * topmost running parent above its space (`underParents`), and against nobody else's.
   */
  parent: number | null
  /** How deep in that tree: 1 for what the parent's conversation asked for itself. 0 outside a tree. */
  depth: number
  /** When the person stopped its parent while this run may have been at work; null otherwise. */
  stopped: number | null
  /** What its module said to that Stop, in words (host slice H3): stopped, or why it could not be and is held instead; '' before. */
  stopSaid: string
}

export type StartAsk = Pick<StartRow, 'project' | 'module' | 'asker' | 'agent' | 'title' | 'place' | 'folder'> & {
  brief: string
  step?: TaskStep | null
  /** Where it works is made after the row that counts it (one start path, protocol 2.138.0): every start but one that only reads. Absent: for a step only. */
  making?: boolean
  /** The parent space it is started for, and how deep (protocol 2.128.0). */
  parent?: { id: number; depth: number } | null
  /** Protocol 2.126.0: what makes a start that only reads another start than one that writes with the same words (`preparedKey`). */
  prepared?: string | null
}

/**
 * The person's limits for parents, for a start a parent made: in place of the person's two numbers for conversations.
 * `top`: the topmost running parent above the start (`[]`, the root, for the whole project): every start a parent made
 * under it counts, so nested parents never multiply the budget.
 */
export interface TreeLimits {
  running: number
  hour: number
  top: readonly string[]
}

/** A conversation as its module's record names it, with the place token it was asked by. */
export interface Seen {
  module: string
  conversation: string
  token: string
}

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
  step: string | null
  prepare: number | null
  draft: string | null
  space: string | null
  checkout: number | null
  works: string | null
  maker: number | null
  tree: number | null
  parent?: number | null
  depth: number | null
  stopped: number | null
  stop_said?: string | null
}

/** How many rows are kept; the oldest go first. At the most a person can set that is two weeks of one project's (60 an hour), far past `countsMs`. */
const KEPT = 20_000
/** How soon after a start its module issues the new conversation's place token, at the latest. */
const RIGHT_AFTER_MS = 120_000
const OUTCOMES = new Set<string>(['making', 'starting', 'accepted', 'started', 'failed', 'unknown'])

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
    -- Every token (as it is) and id (after its module's) one was seen with.
    create table if not exists agent_start_names (
      name  text primary key,
      start integer not null references agent_starts(id) on delete cascade
    );
    create index if not exists agent_start_names_start on agent_start_names (start);
  `)
  /* The newest place token when it was started, and when its module last said what became of it: absent from an older file. */
  const columns = db.query<{ name: string }, []>('pragma table_info(agent_starts)').all()
  for (const column of ['tokens_at', 'tokens_said']) if (!columns.some((one) => one.name === column)) db.exec(`alter table agent_starts add column ${column} integer`)
  /*
   * A start for a step (stepFolders.ts): the step, its space, the space_checkouts row of that space's worktree, where it
   * works in words, and the process making them while it does. Absent from an older file; an older host ignores them.
   */
  for (const [column, type] of [['step', 'text'], ['space', 'text'], ['checkout', 'integer'], ['works', 'text'], ['maker', 'integer']] as const) {
    if (!columns.some((one) => one.name === column)) db.exec(`alter table agent_starts add column ${column} ${type}`)
  }
  /*
   * The tree (protocol 2.122.0): which, how deep, and when the person stopped it. Absent from an older file. `tree` was
   * the chosen orchestrator's project and is no longer read; `parent` (protocol 2.128.0) is the parent space's row.
   */
  for (const column of ['tree', 'depth', 'stopped', 'parent']) if (!columns.some((one) => one.name === column)) db.exec(`alter table agent_starts add column ${column} integer`)
  /* What its module said to the person's Stop, in words (host slice H3). Absent from an older file; an older host ignores it. */
  if (!columns.some((one) => one.name === 'stop_said')) db.exec('alter table agent_starts add column stop_said text')
  /* A start that only reads, and the draft it prepares (protocol 2.126.0). Absent from an older file; an older host ignores them. */
  if (!columns.some((one) => one.name === 'prepare')) db.exec('alter table agent_starts add column prepare integer')
  if (!columns.some((one) => one.name === 'draft')) db.exec('alter table agent_starts add column draft text')
}

/** The newest place token's number: tokens are numbered as they are issued, whatever the clock says. */
const NEWEST_TOKEN = '(select coalesce(max(rowid), 0) from door_tokens)'
/** A token `t(n, made)` was issued since the start `s` began: by its number, or by the clock (a number may be used again once its token is gone). */
const ISSUED_SINCE = '(t.made >= s.at or t.n > s.tokens_at)'
/**
 * It was issued while the start's conversation may have been given one: until its module said what became of
 * it; with nothing said, for an hour, and past that only right after the start.
 */
const ISSUED_WHILE = `case when s.outcome in ('started', 'failed') then coalesce(t.n <= s.tokens_said, t.made - s.at < ${RIGHT_AFTER_MS})
  else (s.at > $hourAgo or t.made - s.at < ${RIGHT_AFTER_MS}) end`
/** A start whose conversation is not known by a token. One that failed before any was accepted became none. */
const NOT_KNOWN = "s.asker_session is not null and s.token is null and not (s.outcome = 'failed' and s.handle is null)"
export const nameOfId = (module: string, id: string): string => `${module}\n${id}`

/** What says two starts are the same one: the title and the brief, as they are sent, and the step they are for when there is one. */
export const sameKey = (title: string, brief: string, step?: TaskStep | null, prepared?: string | null): string =>
  createHash('sha256')
    .update(JSON.stringify([...(step ? [title, brief, step.module, step.epic, step.id] : [title, brief]), ...(prepared ? ['prepare', prepared] : [])]))
    .digest('hex')

/** Protocol 2.126.0: the part of a start's sameness that says it only reads, and for which draft; null for one that writes. */
export const preparedKey = (body: Record<string, unknown>): string | null => {
  if (body.prepare === undefined) return null
  const draft = body.draft as { id?: unknown; epic?: unknown } | undefined
  return draft ? `${String(draft.epic ?? '')}/${String(draft.id ?? '')}` : '-'
}

function placeOf(text: string | null): ConversationPlace | null {
  if (!text) return null
  try {
    return JSON.parse(text) as ConversationPlace
  } catch {
    return null
  }
}

function draftOf(text: string | null | undefined): TaskDraft | null {
  if (!text) return null
  try {
    const draft = taskDraftSchema.safeParse(JSON.parse(text))
    return draft.success ? draft.data : null
  } catch {
    return null
  }
}

function stepOf(text: string | null): TaskStep | null {
  if (!text) return null
  try {
    const step = taskStepSchema.safeParse(JSON.parse(text))
    return step.success ? step.data : null
  } catch {
    return null
  }
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** The space a start works in, by ids: its step's space once made, else its place's; `[]` for none (the project). */
export const startSpace = (row: Pick<StartRow, 'space' | 'place'>): string[] => row.space ?? row.place?.space ?? []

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
  step: stepOf(row.step),
  prepare: row.prepare === 1,
  draft: draftOf(row.draft),
  space: row.space === null ? null : row.space === '' ? [] : row.space.split('/'),
  checkout: row.checkout,
  works: row.works ?? '',
  parent: row.parent ?? null,
  depth: row.depth ?? 0,
  stopped: row.stopped ?? null,
  stopSaid: row.stop_said ?? '',
})

/* How far a start got, worked out on the read, and whether it never started: `startPhase.ts`. */
export { phaseOf }

export class AgentStarts {
  /** Reports that came before the answer to the start they are about. */
  readonly #early = new Map<string, TasksReportParams>()
  /** Of rows that may be at work, those a restart of their module cut off, with when (`restartRuns.ts`, #790, #835); set by the wiring. */
  cutOff: (rows: readonly StartRow[]) => ReadonlyMap<number, number> = () => new Map()

  constructor(
    private readonly db: Database,
    private readonly clock: () => number = Date.now,
    isAlive: (pid: number) => boolean = alive,
  ) {
    ensureAgentStarts(db)
    this.#stopped(isAlive)
  }

  /** Starts a host left making when it stopped: nothing was sent, so they failed. A making by a host alive now is its own. */
  #stopped(isAlive: (pid: number) => boolean): void {
    const rows = this.db.query<{ id: number; maker: number | null }, []>("select id, maker from agent_starts where outcome = 'making'").all()
    for (const row of rows) {
      if (row.maker !== null && row.maker !== process.pid && isAlive(row.maker)) continue
      this.db.query("update agent_starts set outcome = 'failed', why = ?, maker = null where id = ? and outcome = 'making'").run(STEP_SAYS.stopped, row.id)
    }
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
  same(project: number, title: string, brief: string, step?: TaskStep | null, prepared?: string | null): StartRow | null {
    const now = this.clock()
    const row = this.db
      .query<Row, [number, string, number]>("select * from agent_starts where project = ? and same = ? and at > ? and outcome <> 'failed' order by id desc limit 1")
      .get(project, sameKey(title, brief, step, prepared), now - START_LIMITS.sameMs)
    return row ? read(row) : null
  }

  #insert(ask: StartAsk): StartRow {
    const now = this.clock()
    const { lastInsertRowid } = this.db
      .query(
        `insert into agent_starts (project, module, asker_module, asker_session, agent, agent_name, title, same, place, folder, outcome, at, tokens_at, step, maker, parent, depth)
         values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${NEWEST_TOKEN}, ?, ?, ?, ?)`,
      )
      .run(
        ask.project,
        ask.module,
        ask.asker?.module ?? null,
        ask.asker?.session ?? null,
        ask.agent.module,
        ask.agent.name,
        ask.title,
        sameKey(ask.title, ask.brief, ask.step, ask.prepared),
        ask.place ? JSON.stringify(ask.place) : null,
        ask.folder,
        /* A start is made under the row that counts it, and where it works after: its space's worktree (a step's own space first). */
        (ask.making ?? !!ask.step) ? 'making' : 'starting',
        now,
        ask.step ? JSON.stringify(ask.step) : null,
        (ask.making ?? !!ask.step) ? process.pid : null,
        ask.parent?.id ?? null,
        ask.parent?.depth ?? null,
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
      const had = this.same(ask.project, ask.title, ask.brief, ask.step, ask.prepared)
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
  byConversation(
    ask: StartAsk & { asker: { module: string; session: string } },
    atWork: ReadonlyMap<number, boolean>,
    /* A start a parent made is held to the person's limits for parents, counted under the topmost running parent. */
    limits?: TreeLimits,
  ): { ok: true; row: StartRow } | ({ limit: 'hour' | 'running' } & Refused) | Refused {
    return this.db.transaction((): { ok: true; row: StartRow } | ({ limit: 'hour' | 'running' } & Refused) | Refused => {
      if (this.same(ask.project, ask.title, ask.brief, ask.step, ask.prepared)) return { ok: false, why: START_SAYS.same }
      const now = this.clock()
      const parented = (ask.parent?.id ?? null) !== null && limits !== undefined
      const most = parented ? limits! : this.most()
      const n = parented ? this.parentStartsSince(ask.project, limits!.top, now - START_LIMITS.hourMs).length
        : this.db.query<{ n: number }, [number, number]>('select count(*) as n from agent_starts where project = ? and at > ? and asker_session is not null and parent is null').get(ask.project, now - START_LIMITS.hourMs)!.n
      if (n >= most.hour) return { ok: false, limit: 'hour', why: parented ? ORCHESTRATOR_START_SAYS.hour(most.hour) : START_SAYS.hour(most.hour) }
      const running = (parented ? this.underParents(ask.project, limits!.top) : this.maybeAtWork(ask.project, null)).filter((row) => atWork.get(row.id) ?? row.outcome !== 'failed')
      if (running.length >= most.running) return { ok: false, limit: 'running', why: parented ? ORCHESTRATOR_START_SAYS.running(most.running) : START_SAYS.running(most.running) }
      return { ok: true, row: this.#insert(ask) }
    })()
  }

  /** Started by conversations in a project, that may be at work: one accepted, then failed, may run on. `parent`: of its tree (its row), null: of none, absent: all. A restart's cut-off ones left out (#790). */
  maybeAtWork(project: number, parent?: number | null): StartRow[] {
    const rows = this.startedBy(project, parent)
    const cut = this.cutOff(rows)
    return rows.filter((row) => !cut.has(row.id))
  }

  /** The same with those a restart of their module cut off (`cutOff`): a parent's record of its runs, never forgotten for a restart (#835). */
  startedBy(project: number, parent?: number | null): StartRow[] {
    return this.#since(project, this.clock() - START_LIMITS.countsMs).filter((row) => row.asker !== null && !(row.outcome === 'failed' && row.handle === null) && (parent === undefined || row.parent === parent) && row.stopped === null)
  }

  /** The starts parents made that may be at work, in a space under `top` (`[]`: anywhere): what a parent's limits count. */
  underParents(project: number, top: readonly string[]): StartRow[] {
    const closed = closedRuns(this.db)
    /* Never one its parent closed, or one that never started: neither is load (#737). */
    return this.maybeAtWork(project).filter((row) => row.parent !== null && spaceWithin(top, startSpace(row)) && !closed.has(row.id) && !neverStarted(row, this.clock()))
  }

  /** The starts parents made since then under `top` that ran (a queued one makes no row; one that failed with nothing started is none, #697): a parent's hourly limit. */
  parentStartsSince = (project: number, top: readonly string[], since: number): StartRow[] => this.#since(project, since).filter((row) => row.asker !== null && row.parent !== null && !(row.outcome === 'failed' && row.handle === null) && spaceWithin(top, startSpace(row)))

  /** The rows of one parent's tree since then, oldest first. */
  treeRows(project: number, parent: number, since: number): StartRow[] {
    return this.#since(project, since).filter((row) => row.parent === parent)
  }

  /** The person stopped the orchestrator: these runs are held, and their lines say so. */
  stopped(ids: readonly number[]): void {
    const now = this.clock()
    for (const id of ids) this.db.query('update agent_starts set stopped = ? where id = ? and stopped is null').run(now, id)
  }

  /** What a run's module said to the person's Stop, in words: its line in the Inbox says it. */
  stopSaid(id: number, said: string): void {
    this.db.query('update agent_starts set stop_said = ? where id = ?').run(said.slice(0, LIMITS.REASON), id)
  }

  /** A parent was resumed: its tree's runs are no longer held. */
  unstopped(project: number, parent: number): void {
    this.db.query('update agent_starts set stopped = null, stop_said = null where project = ? and parent = ?').run(project, parent)
  }

  /** The start a conversation is, when it is one that was started: its row, for its tree and depth. */
  rowOf(one: Seen): StartRow | null {
    return this.#of(one)
  }

  /** What conversations started in a project since then, oldest first. */
  startedByConversations(project: number, since: number): StartRow[] {
    return this.#since(project, since).filter((row) => row.asker !== null)
  }

  /**
   * The starts for one step of a plan since then, by anyone — the person, a conversation, the orchestrator, a space's
   * own orchestrating — that did not fail: what one ten-minute window over all of them reads (host E).
   */
  /** Every start of a project since then, by anyone, oldest first. */
  since(project: number, at: number): StartRow[] {
    return this.#since(project, at)
  }

  forStep(project: number, step: { module: string; epic: string; id: string }, since: number): StartRow[] {
    return this.#since(project, since).filter((row) => row.outcome !== 'failed' && row.step?.module === step.module && row.step.epic === step.epic && row.step.id === step.id)
  }

  /* ---- what became of one ---- */

  /** The module answered `start`: accepted (a report follows) or running. A report that came first is taken now. */
  answered(id: number, handle: string, pending: boolean): void {
    this.db
      .query(`update agent_starts set handle = ?, outcome = ?, conversation = ?, tokens_said = case when ? then null else ${NEWEST_TOKEN} end where id = ?`)
      .run(handle, pending ? 'accepted' : 'started', pending ? null : handle, pending, id)
    const row = this.get(id)
    const early = row ? this.#early.get(`${row.agent.module}\n${handle}`) : undefined
    if (!row || !early) return
    this.#early.delete(`${row.agent.module}\n${handle}`)
    this.#apply(row, early)
  }

  ended(id: number, outcome: 'failed' | 'unknown', why: string): void {
    this.db.query('update agent_starts set outcome = ?, why = ?, maker = null where id = ?').run(outcome, why, id)
  }

  /**
   * A start for a step had its space and worktree: it is filed in that space, points at the worktree's row, and
   * says where it works. Starting from here, as one for no step is. False: it is not making any more (a host that
   * opened the database ended it), and nothing is sent.
   */
  made(id: number, had: { space: readonly string[]; checkout: number | null; place: ConversationPlace | null; works: string }): boolean {
    return (
      this.db
        .query("update agent_starts set outcome = 'starting', space = ?, checkout = ?, place = ?, works = ?, maker = null where id = ? and outcome = 'making'")
        .run(had.space.join('/'), had.checkout, had.place ? JSON.stringify(had.place) : null, had.works, id).changes > 0
    )
  }

  #apply(row: StartRow, report: TasksReportParams): void {
    const failed = reportSaid({ name: row.agent.name, title: row.title }, report)
    /* A failed one's id is kept too, when it is said: what failed may run on. */
    const conversation = report.conversation ?? (failed ? null : report.session)
    this.db
      .query(`update agent_starts set outcome = ?, why = ?, conversation = coalesce(?, conversation), tokens_said = ${NEWEST_TOKEN} where id = ?`)
      .run(failed ? 'failed' : 'started', failed ?? '', conversation, row.id)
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

  /** Whether a conversation was started by another one; `perhaps` while it may be a start of its module whose conversation is not known (`inDoubt`). */
  wasStarted(one: Seen): 'yes' | 'no' | 'perhaps' {
    if (this.saw(one)) return 'yes'
    return this.inDoubt(one).length ? 'perhaps' : 'no'
  }

  /** The starts a conversation may be: those of its module whose conversation is not known, and that its token may have been issued for. */
  inDoubt(one: Seen): StartRow[] {
    /* Its token is gone from the record: as one issued now. */
    return this.db
      .query<Row, { $token: string; $module: string; $now: number; $hourAgo: number }>(
        `with t(n, made) as (select (select rowid from door_tokens where token = $token), coalesce((select made from door_tokens where token = $token), $now))
         select s.* from agent_starts s, t where s.agent = $module and ${NOT_KNOWN} and ${ISSUED_SINCE} and ${ISSUED_WHILE} order by s.id desc`,
      )
      .all({ $token: one.token, $module: one.module, $now: this.clock(), $hourAgo: this.clock() - START_LIMITS.hourMs })
      .map(read)
  }

  #of(one: Seen): StartRow | null {
    const row = this.db
      .query<Row, { $token: string; $module: string; $conversation: string; $name: string }>(
        `select * from agent_starts where asker_session is not null and (token = $token or (agent = $module and (conversation = $conversation or handle = $conversation))
         or id in (select start from agent_start_names where name in ($token, $name))) order by id desc limit 1`,
      )
      .get({ $token: one.token, $module: one.module, $conversation: one.conversation, $name: nameOfId(one.module, one.conversation) })
    return row ? read(row) : null
  }

  /**
   * A conversation was seen with its token. When it is one that was started, the token and the id are kept,
   * so that it is the same one under a new id, or under a new token with an id it was seen with. Whether it is.
   */
  saw(one: Seen): boolean {
    const row = this.#of(one)
    if (!row) return false
    if (row.token !== one.token) this.bound(row.id, one.token)
    this.#keep(row.id, nameOfId(one.module, one.conversation))
    return true
  }

  /** A start that only reads, and the draft it prepares (protocol 2.126.0): marked on its row before anything is sent. */
  prepared(id: number, draft: TaskDraft | null): void {
    this.db.query('update agent_starts set prepare = 1, draft = ? where id = ?').run(draft ? JSON.stringify(draft) : null, id)
  }

  bound(id: number, token: string): void {
    this.db.query('update agent_starts set token = ? where id = ?').run(token, id)
    this.#keep(id, token)
  }

  #keep(id: number, name: string): void {
    if (this.db.query<{ name: string }, [string]>('select name from agent_start_names where name = ?').get(name)) return
    this.db.query('insert into agent_start_names (name, start) values (?, ?)').run(name, id)
  }

  /**
   * The tokens an agent's module issued in a project since a start of it, of no conversation that is known:
   * where its conversation is looked for. `whileIt`: only those it may have been given (`ISSUED_WHILE`).
   */
  tokensSince(project: string, row: Pick<StartRow, 'id'>, whileIt = false): string[] {
    return this.db
      .query<{ token: string }, { $id: number; $project: string; $hourAgo: number }>(
        `with t(n, made, token, module) as (select rowid, made, token, module from door_tokens where project_uid = $project)
         select t.token as token from agent_starts s, t where s.id = $id and t.module = s.agent and ${ISSUED_SINCE} and (${whileIt ? ISSUED_WHILE : '$hourAgo is not null'})
         and t.token not in (select token from agent_starts where token is not null) and t.token not in (select name from agent_start_names) order by t.n limit 16`,
      )
      .all({ $id: row.id, $project: project, $hourAgo: this.clock() - START_LIMITS.hourMs })
      .map((one) => one.token)
  }
}
