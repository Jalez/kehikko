import type { Database } from 'bun:sqlite'
import { randomUUID } from 'node:crypto'
import {
  LIMITS,
  nextRecordAt,
  recordAddParams,
  recordAfter,
  inSubtree,
  recordKey,
  recordKeyOf,
  recordKept,
  recordReadParams,
  recordRowOf,
  recordRowSchema,
  sameStep,
  sectionView,
  sectionsFor,
  type RecordAddResult,
  type RecordEntry,
  type RecordReadResult,
  type RecordRow,
  type StatusStep,
  type StepSection,
  type TaskStep,
} from 'kehikot-module-protocol'

import { json, routes, type Desk, type RouteTable } from '../base/routes.ts'
import { stepStartsOf } from './stepStatus.ts'

/**
 * A step's RECORD (protocol 2.124.0, `record.add` / `record.read`): one timeline per step, kept by this host
 * in `frame.sqlite`, per project id, never in the project — as the Inbox is. Any module adds a row; nobody
 * keeps a copy of their own.
 *
 * - **Stamped here**: `id`, `at` (strictly growing within one record, `nextRecordAt`) and `by.module` (the
 *   caller), with `recordRowOf`. At least `LIMITS.RECORD_KEPT` rows are kept per step (`recordKept`): the
 *   oldest past it go.
 * - **`unknown`** for a step no plan publishes in the project (`steps.list`'s union).
 * - **A token** (the place token of the conversation the row comes from): the row is added only when this
 *   host's own record of that conversation's start (`agent.tasks.start { step }`, the `agent_starts` row the
 *   token or `tasks.report` linked it to) names THIS step, and `by.session` is that conversation. Otherwise
 *   `declined`, in words. A module's own word for the step (its recorded place) is never asked.
 * - **The host's own `state` rows**: started (a start for the step that its module said started), set aside,
 *   taken up again, closed — read from `agent_starts` and from the plan's `aside` and `marked` (2.119.0). Each is
 *   said once: the row keeps a `mark` only this file reads.
 * - **The news**: `content.changed` with `CONTENT_STEP_RECORD`, at most once a second per project (`StepNews`).
 */

/** The host's own id, as `by.module` on the rows it adds. */
const HOST = 'kehikko'

/** A step's place token, as the host's own record of the start names it: the step, the conversation, the project. */
export interface CallerStart {
  step: TaskStep
  session: string | null
  project: number
}

export function ensureStepRecords(db: Database): void {
  db.exec(`
    create table if not exists step_records (
      n        integer primary key autoincrement,
      project  integer not null,
      step     text not null,
      epic     text not null,
      at       text not null,
      row      text not null,
      mark     text
    );
    create index if not exists step_records_of on step_records (project, step, n);
  `)
}

/**
 * The step a place token's conversation was started for, from this host's own record of the start
 * (`agent_starts`, written by `agent.tasks.start { step }`): the row the token was bound to, a token it was
 * seen with (`agent_start_names`), or — when the token's own module says which conversation it is — the row
 * whose conversation `tasks.report` (or the start's answer) said is that one. A failed start names none.
 * Never what the module's record says the step is. Null when nothing here names one.
 */
export function startOfToken(db: Database, token: string | null | undefined, said: { module: string | null; conversation: string | null } | null = null): CallerStart | null {
  if (!token) return null
  type Row = { step: string; conversation: string | null; handle: string | null; project: number }
  const byToken = db
    .query<Row, { $token: string }>(
      `select step, conversation, handle, project from agent_starts where step is not null and outcome != 'failed'
       and (token = $token or id in (select start from agent_start_names where name = $token)) order by id desc limit 1`,
    )
    .get({ $token: token })
  const row =
    byToken ??
    (said?.module && said.conversation
      ? db
          .query<Row, { $agent: string; $conversation: string }>(
            `select step, conversation, handle, project from agent_starts where step is not null and outcome != 'failed'
             and agent = $agent and (conversation = $conversation or handle = $conversation) order by id desc limit 1`,
          )
          .get({ $agent: said.module, $conversation: said.conversation })
      : null)
  if (!row) return null
  const step = stepIn(row.step)
  return step ? { step, session: row.conversation ?? row.handle ?? null, project: row.project } : null
}

/**
 * The start a door call's place is (`/host/place`, the proxied doors' `tools/list`): `startOfToken` for the token,
 * with the conversation its module's record says, and only in the place's own project.
 */
export function placeStepOf(db: Database, here: { token: string | null; module: string | null; conversation: string | null; project: { id: number } }): CallerStart | null {
  let found: CallerStart | null
  try {
    found = startOfToken(db, here.token, { module: here.module, conversation: here.conversation })
  } catch {
    /* A database that has never had a start (no `agent_starts` yet) names no step. */
    return null
  }
  return found && found.project === here.project.id ? found : null
}

/**
 * The space this host started a place token's conversation in (protocol 2.138.0, `DoorPlace.startedIn`): the space of
 * the start the token was bound to or seen with, or whose conversation its module says it is — at any depth, `[]`
 * being Root — from this host's own record of the start, never a module's word. What a caller-space tool acts on.
 * Null when this host started it in no space (a start that only reads, one still making, or none at all).
 */
export function startedInOf(db: Database, here: { token: string | null; module: string | null; conversation: string | null; project: { id: number } }): string[] | null {
  if (!here.token) return null
  type Row = { space: string; project: number }
  try {
    const row =
      db
        .query<Row, { $token: string }>(
          `select space, project from agent_starts where space is not null and outcome not in ('failed', 'making')
           and (token = $token or id in (select start from agent_start_names where name = $token)) order by id desc limit 1`,
        )
        .get({ $token: here.token }) ??
      (here.module && here.conversation
        ? db
            .query<Row, { $agent: string; $conversation: string }>(
              `select space, project from agent_starts where space is not null and outcome not in ('failed', 'making')
               and agent = $agent and (conversation = $conversation or handle = $conversation) order by id desc limit 1`,
            )
            .get({ $agent: here.module, $conversation: here.conversation })
        : null)
    if (!row || row.project !== here.project.id) return null
    return row.space === '' ? [] : row.space.split('/')
  } catch {
    /* A database that has never had a start names no space. */
    return null
  }
}

function stepIn(text: string): TaskStep | null {
  try {
    const said = JSON.parse(text) as Record<string, unknown>
    const ok = (value: unknown) => typeof value === 'string' && value.length > 0 && value.length <= 80
    return said && ok(said.module) && ok(said.epic) && ok(said.id) ? { module: said.module as string, epic: said.epic as string, id: said.id as string } : null
  } catch {
    return null
  }
}

/** The words a refusal says. Each says nothing was added, and why. */
export const RECORD_SAYS = {
  unknown: 'No plan in this project publishes that step, so nothing was added.',
  noProject: 'This host holds no project there, so there is no record to add to.',
  tokenUnknown: 'Kehikot started no conversation for a step under that token, so nothing was added. Leave the token out, or add the row from the conversation the step was started for.',
  notThisStep: (step: TaskStep) => `That token is the conversation of another step than ${step.id} in ${step.epic}, so nothing was added.`,
  /** Protocol 2.138.0: the record is one per space. */
  noSpace: 'There is no such space in this project, so nothing was added.',
  notThisSpace: 'That token is the conversation of a space that is not this one or above it, so nothing was added.',
} as const

/** Where one record is kept (protocol 2.138.0): the key it is written under, the keys it is read from, and the epic its news is said for. */
interface RecordKeys {
  write: string
  read: string[]
  epic: string
}

export interface StepRecordDeps {
  db: Database
  /** The project this host holds at a folder, by id; null for none. */
  projectOf(root: string): number | null
  /** The steps `steps.list` answers for the epic, in its order; null when there is no such epic. */
  stepsOf(root: string, epic: string): StatusStep[] | null
  /** The project's top-level spaces (epics), for a sync that names none. */
  epicsOf?(root: string): string[]
  /** The start a place token's conversation is, from this host's own record (`startOfToken`). */
  callerOf(token: string): Promise<CallerStart | null> | CallerStart | null
  /** A record of this epic has new rows. */
  moved?(root: string, epic: string): void
  /** Protocol 2.138.0. The space a step is, by its plan key (`SpacePlanKeys`), while it is in the tree; null for none. */
  spaceOf?(root: string, step: TaskStep): string[] | null
  /** The step a space is, by its plan key; null for none. */
  stepOf?(root: string, space: readonly string[]): TaskStep | null
  /** Whether the project has this space now (Root always). */
  spaceThere?(root: string, space: readonly string[]): boolean
  /** The space this host started a place token's conversation in, with its conversation and project (`startedInOf`). */
  callerSpaceOf?(token: string): Promise<{ space: string[]; session: string | null; project: number } | null> | { space: string[]; session: string | null; project: number } | null
  /** How many rows a step keeps; `LIMITS.RECORD_KEPT` unless a test says. */
  kept?: number
  now?(): Date
}

export class StepRecords {
  constructor(private readonly deps: StepRecordDeps) {
    ensureStepRecords(deps.db)
  }

  #now(): Date {
    return this.deps.now?.() ?? new Date()
  }

  /** A step's rows, oldest first: its own, and its space's when a start made it one (`root`). */
  rows(project: number, step: TaskStep, root?: string): RecordRow[] {
    return this.#rowsOf(project, root ? this.#keys(root, { step }).read : [recordKey(step)])
  }

  /**
   * Where a record is (protocol 2.138.0): a space's is `recordKeyOf({ space })`, read together with the rows its step had
   * before it was a space (its plan key's), so nothing kept under the step is lost; a step a start made a space of is
   * that space's; a step not started yet keeps its own.
   */
  #keys(root: string, target: { space: readonly string[] } | { step: TaskStep }): RecordKeys {
    const space = 'space' in target ? [...target.space] : (this.deps.spaceOf?.(root, target.step) ?? null)
    if (space === null) {
      const step = (target as { step: TaskStep }).step
      return { write: recordKey(step), read: [recordKey(step)], epic: step.epic }
    }
    const write = recordKeyOf({ space })
    const step = 'step' in target ? target.step : (this.deps.stepOf?.(root, space) ?? null)
    return { write, read: step ? [write, recordKey(step)] : [write], epic: space[0] ?? '' }
  }

  #rowsOf(project: number, keys: readonly string[]): RecordRow[] {
    const marks = keys.map(() => '?').join(', ')
    return this.deps.db
      .query<{ row: string }, (string | number)[]>(`select row from step_records where project = ? and step in (${marks}) order by n`)
      .all(project, ...keys)
      .flatMap((one) => {
        try {
          const read = recordRowSchema.safeParse(JSON.parse(one.row))
          return read.success ? [read.data] : []
        } catch {
          return []
        }
      })
  }

  #lastAt(project: number, keys: readonly string[]): string | null {
    const marks = keys.map(() => '?').join(', ')
    return this.deps.db.query<{ at: string }, (string | number)[]>(`select at from step_records where project = ? and step in (${marks}) order by n desc limit 1`).get(project, ...keys)?.at ?? null
  }

  /** Write one row: stamped, kept to `kept`. */
  #write(project: number, keys: RecordKeys, entry: RecordEntry, stamp: { module: string; session?: string | null; basis?: Date; mark?: string }): RecordRow {
    const now = this.#now()
    const basis = stamp.basis && stamp.basis.getTime() < now.getTime() ? stamp.basis : now
    const at = nextRecordAt(this.#lastAt(project, keys.read), basis)
    const row = recordRowOf(entry, { id: randomUUID(), at, module: stamp.module, session: stamp.session ?? null })
    const key = keys.write
    const { db } = this.deps
    db.query('insert into step_records (project, step, epic, at, row, mark) values (?, ?, ?, ?, ?, ?)').run(project, key, keys.epic, at, JSON.stringify(row), stamp.mark ?? null)
    const kept = Math.max(1, this.deps.kept ?? LIMITS.RECORD_KEPT)
    db.query(
      `delete from step_records where project = ?1 and step = ?2 and n < (select n from step_records where project = ?1 and step = ?2 order by n desc limit 1 offset ?3)`,
    ).run(project, key, kept - 1)
    return row
  }

  #published(root: string, step: TaskStep): StatusStep | null {
    return this.deps.stepsOf(root, step.epic)?.find((one) => one.module === step.module && one.id === step.id) ?? null
  }

  /** `record.add` from `module`, in the project at `root`. Params as the protocol's schema reads them. */
  async add(root: string, module: string, params: unknown): Promise<RecordAddResult> {
    const read = recordAddParams.safeParse(params)
    if (!read.success) throw new Error(`That is not a row: ${read.error.issues[0]?.message ?? 'malformed'}.`)
    const { step, space, token, ...entry } = read.data
    const project = this.deps.projectOf(root)
    if (project === null) return { outcome: 'declined', id: null, why: RECORD_SAYS.noProject }
    let session: string | null = null
    if (space !== undefined) {
      /* Protocol 2.138.0: one record per space, at any depth. A token's conversation adds only to the space it was started in or one below it. */
      if (token !== undefined) {
        const start = this.deps.callerSpaceOf ? await this.deps.callerSpaceOf(token) : null
        if (!start || start.project !== project) return { outcome: 'declined', id: null, why: RECORD_SAYS.tokenUnknown }
        if (!inSubtree(start.space, space)) return { outcome: 'declined', id: null, why: RECORD_SAYS.notThisSpace }
        session = start.session
      }
      if (space.length && !(this.deps.spaceThere?.(root, space) ?? false)) return { outcome: 'unknown', id: null, why: RECORD_SAYS.noSpace }
      const keys = this.#keys(root, { space })
      const row = this.#write(project, keys, entry as RecordEntry, { module, session })
      this.deps.moved?.(root, keys.epic)
      return { outcome: 'added', id: row.id, why: '' }
    }
    const asked = step!
    if (token !== undefined) {
      const start = await this.deps.callerOf(token)
      if (!start || start.project !== project) return { outcome: 'declined', id: null, why: RECORD_SAYS.tokenUnknown }
      if (!sameStep(start.step, asked)) return { outcome: 'declined', id: null, why: RECORD_SAYS.notThisStep(asked) }
      session = start.session
    }
    if (!this.#published(root, asked)) return { outcome: 'unknown', id: null, why: RECORD_SAYS.unknown }
    const keys = this.#keys(root, { step: asked })
    const row = this.#write(project, keys, entry as RecordEntry, { module, session })
    this.deps.moved?.(root, asked.epic)
    return { outcome: 'added', id: row.id, why: '' }
  }

  /** `record.read`: the rows after `since`, oldest first, at most `LIMITS.RECORD_READ`. The host's own rows are brought up to date first. */
  read(root: string, params: unknown): RecordReadResult {
    const read = recordReadParams.safeParse(params)
    if (!read.success) throw new Error('Name the space: { space: [ids], since? } (or, older, the step: { step: { module, epic, id } }).')
    const project = this.deps.projectOf(root)
    if (project === null) return { rows: [], more: false }
    const target = read.data.space !== undefined ? { space: read.data.space } : { step: read.data.step! }
    const keys = this.#keys(root, target)
    const step = 'step' in target ? target.step : (this.deps.stepOf?.(root, target.space) ?? null)
    if (step) this.sync(root, step.epic)
    return recordAfter(this.#rowsOf(project, keys.read), read.data.since)
  }

  /**
   * The host's own `state` rows, brought up to date for one epic (or every epic): a start for a step its module
   * said started, the plan's `aside` and `marked`, and their taking off. Each is added once. Answers how many.
   */
  sync(root: string, epic: string | null): number {
    const project = this.deps.projectOf(root)
    if (project === null) return 0
    const epics = epic !== null ? [epic] : (this.deps.epicsOf?.(root) ?? [])
    let added = 0
    for (const one of epics) {
      const steps = this.deps.stepsOf(root, one) ?? []
      if (!steps.length) continue
      const starts = stepStartsOf(this.deps.db, project, one).reverse()
      let moved = false
      for (const step of steps) {
        const at: TaskStep = { module: step.module, epic: one, id: step.id }
        const n = this.#syncStep(project, this.#keys(root, { step: at }), step, starts.filter((start) => start.step.module === step.module && start.step.id === step.id))
        if (n) moved = true
        added += n
      }
      if (moved) this.deps.moved?.(root, one)
    }
    return added
  }

  #syncStep(project: number, keys: RecordKeys, plan: StatusStep, starts: ReturnType<typeof stepStartsOf>): number {
    const marks = this.deps.db
      .query<{ mark: string }, (string | number)[]>(`select mark from step_records where project = ? and step in (${keys.read.map(() => '?').join(', ')}) and mark is not null order by n`)
      .all(project, ...keys.read)
      .map((one) => one.mark)
    const had = new Set(marks)
    const last = (...kinds: string[]) => [...marks].reverse().find((mark) => kinds.some((kind) => mark.startsWith(`${kind}:`)))?.split(':')[0] ?? null
    let added = 0
    const say = (mark: string, text: string, extra: { session?: string | null; basis?: Date } = {}) => {
      if (had.has(mark)) return
      had.add(mark)
      marks.push(mark)
      this.#write(project, keys, { kind: 'state', text }, { module: HOST, mark, ...extra })
      added += 1
    }
    for (const start of starts) {
      if (start.outcome !== 'started') continue
      say(`started:${start.id}`, `${oneLine(start.agent.name) || 'An agent'} was started on it.`, { session: start.conversation, basis: new Date(start.at) })
    }
    if (plan.aside) say(`aside:${plan.aside.at}`, 'Set aside.', { basis: new Date(plan.aside.at) })
    else if (last('aside', 'resumed') === 'aside') say(`resumed:${this.#now().toISOString()}`, 'Taken up again.')
    if (plan.marked) say(`closed:${plan.marked.at}`, plan.marked.says ? oneLine(`Closed: ${plan.marked.says}`) : 'Closed.', { basis: new Date(plan.marked.at) })
    else if (last('closed', 'reopened') === 'closed') say(`reopened:${this.#now().toISOString()}`, 'Taken up again.')
    return added
  }
}

/** One line of at most `LIMITS.RECORD_TEXT` characters. */
function oneLine(text: string): string {
  const flat = text.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim()
  return flat.length > LIMITS.RECORD_TEXT ? `${flat.slice(0, LIMITS.RECORD_TEXT - 1)}…` : flat
}

/* ------------------------------------------------------------------------ *
 * The step's own page (the canvas's), read by this host's page
 * ------------------------------------------------------------------------ */

/** What the page's step page is answered. */
export interface StepPageRead {
  step: TaskStep & { title: string; n: number }
  rows: RecordRow[]
  /** There are older rows than these. */
  earlier: boolean
  /** The sections the modules contribute, laid out (`sectionsFor('step', …)`), each view filled for this step (`sectionView`). */
  sections: { module: string; id: string; title: string; view: string }[]
  /** What the tracker reading says of each `link` row's ref, by ref. A ref it has not read is left out. */
  links: Record<string, { title: string; state: string }>
}

/** How many rows the page is handed at first: the newest. */
export const PAGE_ROWS = 200

/** `GET /host/step-record?project=<id>&module=&epic=&id=` (or `&n=<1-based number>` for the epic's nth step). */
export const STEP_RECORD_ROUTES = {
  read: { method: 'GET', path: '/host/step-record' },
} as const satisfies RouteTable

export interface StepPageDeps {
  records: StepRecords
  /** A project this host holds, by id: its folder; null for none (or one whose folder is gone). */
  rootOf(project: number): string | null
  stepsOf(root: string, epic: string): (StatusStep & { title?: string })[] | null
  /** The manifests of the modules this host runs, with the sections each contributes. */
  modules(): readonly { id: string; sections?: readonly StepSection[] | null }[]
  /** What the tracker reading holds of these refs; starts no read of a repository that is not the project's. */
  links?(root: string, refs: readonly string[]): Promise<Record<string, { title: string; state: string }>>
}

export function stepPageDesk(deps: StepPageDeps): Desk {
  return routes(STEP_RECORD_ROUTES, {
    read: async (_request, url) => {
      const asked = Number(url.searchParams.get('project') ?? '')
      const root = Number.isInteger(asked) ? deps.rootOf(asked) : null
      if (root === null) return json({ error: 'There is no project with that id here.' }, 404)
      const epic = url.searchParams.get('epic') ?? ''
      const steps = deps.stepsOf(root, epic)
      if (!steps) return json({ ok: false, why: 'There is no space here under that name.' })
      const nth = Number(url.searchParams.get('n') ?? '')
      const index = Number.isInteger(nth) && nth >= 1 ? nth - 1 : steps.findIndex((one) => one.module === url.searchParams.get('module') && one.id === url.searchParams.get('id'))
      const found = steps[index]
      if (!found) return json({ ok: false, why: 'No plan here publishes that step.' })
      const step: TaskStep = { module: found.module, epic, id: found.id }
      const project = asked
      deps.records.sync(root, epic)
      const all = deps.records.rows(project, step, root)
      const since = url.searchParams.get('since')
      const rows = since ? recordAfter(all, since, LIMITS.RECORD_READ).rows : recordKept(all, PAGE_ROWS)
      const refs = [...new Set(rows.flatMap((row) => (row.kind === 'link' && row.ref ? [row.ref] : [])))]
      const links = refs.length && deps.links ? await deps.links(root, refs).catch(() => ({})) : {}
      const sections = sectionsFor('step', deps.modules()).map((one) => ({ module: one.module, id: one.id, title: one.title, view: sectionView(one.view, step) }))
      const read: StepPageRead = {
        step: { ...step, title: typeof found.title === 'string' ? found.title : found.id, n: index + 1 },
        rows,
        earlier: !since && all.length > rows.length,
        sections,
        links,
      }
      return json({ ok: true, ...read })
    },
  })
}
