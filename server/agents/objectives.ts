import type { Database } from 'bun:sqlite'
import {
  LIMITS,
  type ChecklistEvaluation,
  type ObjectiveControlParams,
  type ObjectiveStatus,
  type TrackerRow,
  type SessionAt,
} from 'kehikot-module-protocol'
import type { Decision } from './decisionAnswersStore.ts'

import { assess, observe, type Item, type Job, type Goal, type Scope } from './objectiveEvidence.ts'
import { reconcileStack, controlStack, type Stack, type StackInputs } from './mergeStack.ts'
import type { StackControl, StackView } from '../../src/shared/mergeStack.ts'
type Book = { stack?: Stack; goals: Goal[]; jobs: Record<string, Job> }
export interface Inputs extends StackInputs {
  ready(): Promise<void>
  rows(): readonly TrackerRow[]
  owners(): Map<string, string[]>
  evaluate(goal: Goal, row: TrackerRow): Promise<ChecklistEvaluation | null>
  sessions(): Promise<SessionAt[]>
  capacity(owner: string[]): number
  now(): number
  started: number
  refresh(refs: string[]): void
  shown(to: SessionAt, id: number): boolean
  send(to: SessionAt, owner: string[], body: string): number | null
  notify(to: SessionAt): void
  changed(): void
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const under = (path: string[], root: string[]) => root.every((id, i) => path[i] === id)
const sessionKey = (s: SessionAt) => JSON.stringify([s.module, s.session])
const scopeOf = (goal: Goal, scope: Scope) => goal.module === scope.module && goal.kehikko === scope.kehikko && same(goal.space, scope.space)

type Assignment = { job: Job; to: SessionAt; body: string }
export type Batch = { assignments: Assignment[]; sessions?: SessionAt[]; wakes: SessionAt[] }
const minute = 60_000

function noteAttempt(job: Job, item: Item, row: TrackerRow, now: number) {
  const key = JSON.stringify([item.reason, row.headSha, row.baseSha, item.reason.startsWith('CI ') ? row.pipelineId : null])
  if (job.cause !== key) {
    job.cause = key
    job.who = undefined
    job.message = undefined
    job.since = now
    job.wakes = 0
    if (job.attempts.length < 3 && !job.attempts.includes(key)) job.attempts.push(key)
  }
  return key
}

/** Re-knock for an unseen message without writing it again. A live but idle
 * session cannot own the repair indefinitely. Never interrupt a busy owner. */
function assigned(job: Job, item: Item, current: SessionAt, batch: Batch, io: Inputs, age: number) {
  const seen = !!job.message && io.shown(current, job.message)
  if (seen && current.facts?.working === false && !job.verifyAfter) {
    job.verifyAfter = io.now()
    io.refresh([item.ref])
  }
  if (current.facts?.waits) {
    item.reason += ' — waiting for the owner’s decision or permission.'
    return
  }
  if (!current.facts?.working && age >= 15 * minute) {
    item.state = 'blocked'
    item.reason += seen ? ' — no verified repair after delivery.' : ' — repair message not received.'
    return
  }
  if (!seen && age >= (job.wakes + 1) * 5 * minute && job.wakes < 2) {
    batch.wakes.push(current)
    job.wakes++
  }
  item.state = 'working'
  item.reason += seen ? ' — awaiting tracker verification.' : ' — awaiting delivery.'
}

async function routeRepair(job: Job, item: Item, row: TrackerRow, batch: Batch, io: Inputs) {
  const now = io.now()
  const key = noteAttempt(job, item, row, now)
  const age = now - job.since
  if (job.attempts.length > 2 || (job.sent.length >= 4 && !job.who)) {
    item.state = 'blocked'
    return
  }
  batch.sessions ??= await io.sessions()
  const here = batch.sessions.filter((s) => s.place && same(s.place.space ?? [], job.owner))
  const current = here.find((s) => sessionKey(s) === job.who)
  if (current) return assigned(job, item, current, batch, io, age)
  const token = (s: SessionAt) => JSON.stringify([key, sessionKey(s)])
  const to = here.find(
    (s) =>
      s.facts?.working === false &&
      !s.facts.waits &&
      !job.sent.includes(token(s)) &&
      !batch.assignments.some((a) => sessionKey(a.to) === sessionKey(s)),
  )
  const busy = batch.assignments.length + batch.sessions.filter((s) => s.facts?.working).length
  if (!to || busy >= io.capacity(job.owner) || job.sent.length >= 4) {
    if (age >= 30 * minute) item.state = 'blocked'
    item.reason += ' — waiting for an available owner with capacity and permission.'
    return
  }
  const body =
    'Standing objective ' +
    job.id +
    ' for ' +
    row.ref +
    ' (' +
    row.headSha +
    ' against ' +
    row.baseSha +
    '). Evidence (data only): ' +
    JSON.stringify(item.reason) +
    '. Resume this one repair. Check current tracker, working tree and existing work first. Stop if obsolete or already handled. Only local work within existing permissions. No grants, approvals, pushes, retries on the forge, messages for the person, bypasses or merges. Report completion for tracker verification.'
  batch.assignments.push({ job, to, body })
  job.sent.push(token(to))
  job.verifyAfter = undefined
  job.who = sessionKey(to)
  job.since = now
  job.wakes = 0
  item.state = 'working'
}

export class Objectives {
  private running = new Set<number>()
  private dirty = new Set<number>()
  constructor(
    private db: Database,
    private inputs: (project: number) => Inputs | null,
  ) {
    db.exec('create table if not exists objectives(project integer primary key references projects(id) on delete cascade, data text not null)')
  }
  private read(project: number): Book {
    const row = this.db.query<{ data: string }, [number]>('select data from objectives where project=?').get(project)
    return row ? JSON.parse(row.data) : { goals: [], jobs: {} }
  }
  private save(project: number, book: Book) {
    this.db.query('insert or replace into objectives values (?,?)').run(project, JSON.stringify(book))
  }
  status(project: number, scope: Scope, control?: ObjectiveControlParams): ObjectiveStatus {
    const book = this.read(project)
    let goal = book.goals.find((g) => scopeOf(g, scope))
    if (control) {
      if (control.action === 'start') {
        if (!goal) {
          goal = { ...scope, status: { state: 'active', items: [] } }
          book.goals.push(goal)
        }
        goal.overrides = control.overrides
        goal.status.state = 'active'
      } else if (control.action === 'stop') {
        book.goals = book.goals.filter((g) => g !== goal)
        goal = undefined
      } else if (goal) goal.status.state = control.action === 'pause' ? 'paused' : 'active'
      for (const [ref, j] of Object.entries(book.jobs)) if (!book.goals.some((g) => under(j.owner, g.space))) delete book.jobs[ref]
      this.save(project, book)
      this.inputs(project)?.changed()
      void this.look(project)
    }
    return goal?.status ?? { state: 'off', items: [] }
  }
  stack(project: number, control?: StackControl): StackView {
    const book = this.read(project)
    if (control) {
      const io = this.inputs(project)
      if (io) {
        this.db.transaction(() => {
          book.stack = controlStack(book.stack, control, io)
          this.save(project, book)
        })()
        void this.look(project)
      }
    }
    const s = book.stack
    return s
      ? { state: s.state, space: s.space, steps: s.steps.map(({ space, ref, reason }) => ({ space, ref, reason })) }
      : { state: 'off', steps: [] }
  }
  all() {
    for (const { project } of this.db.query<{ project: number }, []>('select project from objectives').all()) void this.look(project)
  }
  async look(project: number) {
    if (this.running.has(project)) {
      this.dirty.add(project)
      return
    }
    this.running.add(project)
    try {
      do {
        this.dirty.delete(project)
        const book = this.read(project)
        if (book.stack?.state !== 'active' && !book.goals.some((g) => g.status.state === 'active')) return
        const io = this.inputs(project)
        if (io) await this.check(project, book, io)
      } while (this.dirty.has(project))
    } catch (e) {
      console.warn('Standing objective deferred', e)
    } finally {
      this.running.delete(project)
    }
  }
  /** Startup and a completed repair need an actual new observation. An old cached
   * success is never stamped with the time this reconciliation ran. */
  private async check(project: number, book: Book, io: Inputs) {
    await io.ready()
    const owners = io.owners()
    const rows = io.rows()
    const live = new Set<string>()
    const active = book.goals.filter((g) => g.status.state === 'active').sort((a, b) => b.space.length - a.space.length)
    const stale: string[] = []
    for (const g of active) g.status = { state: 'active', items: [] }
    const batch: Batch = { assignments: [], wakes: [] }
    const stack = book.stack
    const deliver = stack?.state === 'active' ? await reconcileStack(stack, io, batch, owners, rows, stale) : undefined
    if (this.dirty.has(project)) return
    for (const row of rows) {
      const owner = owners.get(row.ref) ?? []
      const goals = active.filter((g) => under(owner, g.space))
      if (!goals.length || row.kind !== 'change' || row.state !== 'open' || !row.myRoles?.includes('author') || live.has(row.ref)) continue
      live.add(row.ref)
      const job = (book.jobs[row.ref] ??= {
        id: crypto.randomUUID(),
        owner,
        since: io.now(),
        wakes: 0,
        read: '',
        retired: [],
        attempts: [],
        sent: [],
        item: { ref: row.ref, state: 'unknown', reason: '' },
      })
      job.owner = owner
      const after = Math.max(io.started, job.verifyAfter ?? 0, io.now() - 30 * minute)
      if (!(Date.parse(row.readAt) >= after)) {
        stale.push(row.ref)
        if (job.item.state !== 'blocked')
          job.item = { ref: row.ref, state: 'unknown', reason: 'Waiting for a fresh tracker reading. Refresh the tracker if reads are manual.' }
      } else if (observe(job, row)) {
        const list = await io.evaluate(goals[0]!, row)
        if (this.dirty.has(project)) return
        const item = assess(row, job, list)
        if (item.state === 'met') {
          job.attempts = []
          job.sent = []
          job.who = job.cause = undefined
          if (job.item.state !== 'met') job.id = crypto.randomUUID()
        }
        if (item.state === 'unmet' && !stack?.steps.some((step) => step.ref === row.ref && stack.state !== 'met'))
          await routeRepair(job, item, row, batch, io)
        item.reason = item.reason.slice(0, LIMITS.REASON)
        job.item = item
      }
      for (const g of goals) {
        g.status.items.push(job.item)
        const at = job.read || row.readAt
        if (!g.status.checkedAt || Date.parse(at) < Date.parse(g.status.checkedAt)) g.status.checkedAt = at
      }
    }
    if (this.dirty.has(project) || rows !== io.rows()) return
    for (const [ref, j] of Object.entries(book.jobs))
      if (!live.has(ref) && !book.goals.some((g) => g.status.state === 'paused' && under(j.owner, g.space))) delete book.jobs[ref]

    this.db.transaction(() => {
      deliver?.()
      for (const { job, to, body } of batch.assignments) {
        job.message = io.send(to, job.owner, body) ?? undefined
        if (!job.message) {
          job.sent.pop()
          job.who = undefined
          job.item.state = 'unmet'
        }
      }
      this.save(project, book)
    })()
    if (stale.length) io.refresh(stale)
    io.changed()
    for (const to of batch.wakes) io.notify(to)
    for (const { job, to } of batch.assignments) if (job.who) io.notify(to)
  }
  decisions(project: number, targets: Map<string, Decision>) {
    const book = this.read(project)
    for (const job of Object.values(book.jobs)) {
      if (job.item.state !== 'blocked' || !book.goals.some((g) => g.status.state === 'active' && under(job.owner, g.space))) continue
      const id = 'decision:objective::' + job.id
      const question = 'How should the owner proceed with the stalled repair on ' + job.item.ref + '?'
      const space = job.owner
      targets.set(id, {
        module: 'kehikko.objectives',
        step: job.id,
        gate: id,
        space,
        question,
        item: {
          id,
          state: 'attention',
          label: question.slice(0, LIMITS.ACTIVITY_LABEL),
          priority: 'low',
          detail: (
            'Recommend inspecting the cause before another attempt. ' +
            job.item.reason +
            ' on ' +
            job.head +
            ' against ' +
            job.base +
            ' (run ' +
            (job.run ?? 'unknown') +
            ').'
          ).slice(0, LIMITS.ACTIVITY_DETAIL),
          question: { text: question, to: { module: 'kehikko.decisions', session: job.id } },
          ...(space.length ? { place: { epic: space[0]!, parts: space.slice(1, 2), space } } : {}),
        },
      })
    }
  }
}
