import {
  LIMITS,
  ORCHESTRATION,
  ORCHESTRATOR_SETTINGS,
  SPACE_RUNS_PROJECTS_MOST,
  inSubtree,
  spacesUnqueueParams,
  type StepRunState,
  type SpaceRun,
  type SpaceRunBy,
  type SpaceRunWaits,
  type SpaceRunsProject,
  type SpacesRunsResult,
  type SpacesUnqueueResult,
  type SpaceWaiting,
} from 'kehikot-module-protocol'

import type { ParentOf } from '../serviceCalls.ts'
import { startSpace, type AgentStarts } from '../agentStarts.ts'
import type { Project } from '../../projects/projects.ts'
import { budgetOf, RESTING, type Budget } from './budget.ts'
import type { Orchestration } from './orchestration.ts'
import type { ParentRow, ParentStore } from './store.ts'

/**
 * Space runs (protocol 2.161.0): the runs spaces started, at work and waiting, and the person's limits, as the host's
 * orchestration holds them, for a module to draw.
 *
 * - `spaces.runs { space? }`: that space and its whole subtree (`inSubtree`), `[]` or absent for Root, the whole
 *   project — one rule at every depth. At work is the parents' budget's count (`budgetOf`, `budget.ts`): a run spaces
 *   started whose last look (the watcher's, in memory) does not say it finished, sleeps, waits for the person or
 *   failed — the same count `read_orchestration` and the wake say. Read from what is held: the project's start rows of
 *   the last day (one indexed query), the watcher's last look, each parent's queue and the limits (indexed rows of
 *   `frame.sqlite`). No module is asked and no file is read on the way.
 * - `spaces.unqueue { id }`: the person's cancel of ONE waiting start. The same act as Take back on its "Queued …" item
 *   in the Inbox (`Orchestration.takeBack`): the start leaves its queue, the item leaves the Inbox as taken back, and
 *   the conversation that queued it is told once (the watcher's `taken-back`). Who may ask it is the press rule's
 *   (`spacePressRefusal`), held before it gets here: a page, on the person's fresh press (`spaceMapRoutes.ts`), never a
 *   module's server (`serverAsk.ts`).
 *
 * - `spaces.runs { everywhere: true }` (protocol 2.168.0): every project this host holds at once, each run and waiting
 *   start marked with its project's permanent id, and each project with any by name with its own limits (`everywhere`).
 *   Its news is `CONTENT_SPACES_EVERYWHERE`, moved in every project's content wherever `CONTENT_SPACES` is (`server.ts`).
 *   A cancel names a waiting start by its row, which no two projects share, so it is found in whichever project holds it.
 *
 * What either answers moves with `CONTENT_SPACES`: every change of a queue, a run or a limit calls the orchestration's
 * `changed` (a start queued, started, cancelled or refused, a limit changed), and a run ending turns the Inbox, which
 * tells it too (`inbox.onTurned` in `server.ts`). News only: nothing here runs on a timer.
 */

export interface SpaceRunsDeps {
  store: Pick<ParentStore, 'all' | 'queued' | 'settings' | 'dequeue' | 'addEvent' | 'logById' | 'now'>
  starts: Pick<AgentStarts, 'underParents' | 'parentStartsSince'>
  orchestration: Pick<Orchestration, 'of' | 'takeBack'>
  /** What the watcher's last look read of a run, by its start's id (`OrchestratorWatcher.runState`); undefined: not looked at yet. */
  runState(project: number, start: number): StepRunState | undefined
  /** Whether that look read a run stalled for its quiet (`OrchestratorWatcher.stalled`, #965): not at work. */
  stalled?(project: number, start: number): boolean
  /** The project this host holds at a folder, or null. */
  projectAt(root: string): Project | null
  /** Every project this host holds (and can find on disk): what `everywhere` reads. */
  projects(): Project[]
  /** A module's registered name, as the host says it. */
  nameOf(module: string): string
  /** Something of a project's runs changed: told as every change of the parents is (`CONTENT_SPACES`). */
  changed(project: number): void
}

/** A waiting start's id: its row in its parent's queue. A run's id is its start's, bare: the two never meet. */
const WAITING = /^q(\d{1,15})$/
const waitingId = (row: number): string => `q${row}`

const iso = (at: number): string => new Date(at).toISOString()
const shown = (id: string | null | undefined): string | null => (id ? id.slice(0, LIMITS.SHOW_ID) : null)
/** How many runs or waiting starts one answer lists at most (the protocol's own cap). */
const RUNS_MOST = 1_000
const clip = (text: string): string => (text.length <= LIMITS.TITLE ? text : `${text.slice(0, LIMITS.TITLE - 1)}…`)

/**
 * The watcher's look of one parent's runs, kept (`OrchestratorWatcher`), and whether any run's state moved since the
 * last: at work is counted from these states (`budgetOf`), so a run that finished, went to sleep or began to wait is a
 * change of `spaces.runs`, told as every other one is. Only whether each run counts is compared (`RESTING`): a run not
 * looked at before counted, so its first look is a change only when it rests. Pure but for keeping the look.
 */
export function keptLooks<T extends { looks: ReadonlyMap<number, { state: StepRunState }> }>(seen: Map<number, T>, parent: number, now: T): boolean {
  const before = seen.get(parent)?.looks
  seen.set(parent, now)
  const rests = (state: StepRunState | undefined) => state !== undefined && RESTING.has(state)
  return [...now.looks].some(([start, look]) => rests(before?.get(start)?.state) !== rests(look.state)) || [...(before ?? [])].some(([start, look]) => !now.looks.has(start) && !rests(look.state))
}

export const SPACE_RUNS_SAYS = {
  params: 'spaces.unqueue names one waiting start by the id spaces.runs gave it. Nothing was cancelled.',
} as const

export class SpaceRuns {
  constructor(private readonly deps: SpaceRunsDeps) {}

  /** `spaces.runs`: null for a folder this host holds no project at. */
  read(root: string, space: readonly string[] = []): SpacesRunsResult | null {
    const project = this.deps.projectAt(root)
    return project ? this.of(project, space) : null
  }

  /**
   * `spaces.runs { everywhere: true }`: every project's runs and waiting starts, marked with the project they are in; the
   * projects with any, by name, with their own limits; and `limits`, the open project's (`root`), or the defaults.
   * A project with no permanent id yet cannot be marked, so it is left out.
   */
  everywhere(root: string | null): SpacesRunsResult {
    const runs: SpaceRun[] = []
    const waiting: SpaceWaiting[] = []
    const projects: SpaceRunsProject[] = []
    for (const project of this.deps.projects()) {
      if (!project.uid || projects.length >= SPACE_RUNS_PROJECTS_MOST) continue
      const one = this.of(project)
      if (!one.runs.length && !one.waiting.length) continue
      const id = project.uid
      runs.push(...one.runs.map((run) => ({ ...run, project: id })))
      waiting.push(...one.waiting.map((start) => ({ ...start, project: id })))
      projects.push({ id, name: clip(project.name), limits: one.limits })
    }
    const open = root ? this.deps.projectAt(root) : null
    const limits = open
      ? this.of(open).limits
      : { atWork: ORCHESTRATOR_SETTINGS.atWork.default, startsAnHour: ORCHESTRATOR_SETTINGS.startsAnHour.default, depth: ORCHESTRATOR_SETTINGS.depth.default, queued: ORCHESTRATION.QUEUED }
    runs.sort((a, b) => a.since.localeCompare(b.since))
    return { runs: runs.slice(0, RUNS_MOST), waiting: waiting.slice(0, RUNS_MOST), limits, projects }
  }

  of(project: Project, space: readonly string[] = []): SpacesRunsResult {
    const { store, nameOf } = this.deps
    const parents = new Map(store.all(project.id).map((row) => [row.id, row]))
    const runs: SpaceRun[] = [...this.#budget(project.id, space).counted]
      .sort((a, b) => a.at - b.at || a.id - b.id)
      .filter((row) => startSpace(row).length > 0)
      .map((row) => ({
        id: String(row.id),
        space: startSpace(row),
        title: clip(row.title),
        module: row.agent.module,
        session: shown(row.conversation),
        since: iso(row.at),
        by: {
          module: row.asker?.module ?? null,
          session: shown(row.asker?.session),
          space: row.parent !== null ? [...(parents.get(row.parent)?.space ?? [])] : null,
          name: row.asker ? nameOf(row.asker.module) : '',
        },
      }))
    const waiting: SpaceWaiting[] = []
    /* Parents in their tree's order, so the queues read root first, each by place. */
    for (const row of [...parents.values()].sort((a, b) => a.space.join('/').localeCompare(b.space.join('/')))) {
      const queue = store.queued(row.id)
      if (!queue.length) continue
      const limits = this.deps.orchestration.of(row.id)
      const waits = limits ? this.#waits(project.id, limits) : { limit: 'at-work' as const, count: 0, of: 0 }
      const by = this.#by(row)
      queue.forEach((one, at) => {
        if (!one.start.space.length || !inSubtree([...space], one.start.space)) return
        waiting.push({ id: waitingId(one.id), space: [...one.start.space], title: clip(one.start.title), queue: [...row.space], place: at + 1, since: iso(one.at), waits, by })
      })
    }
    const settings = store.settings(project.id)
    return { runs, waiting, limits: { atWork: settings.atWork, startsAnHour: settings.startsAnHour, depth: settings.depth, queued: ORCHESTRATION.QUEUED } }
  }

  /**
   * Why a queue waits: the limit that is full under the topmost running parent it counts under, by the same counts the
   * budget line says. Depth never queues (a start too deep is refused). The start guard asks each run's module whether
   * it is at work and counts one it cannot ask; when neither count here is full, the guard's was: at work, as counted here.
   */
  #waits(project: number, limits: ParentOf): SpaceRunWaits {
    const budget = this.#budget(project, limits.top)
    const atWork = budget.counted.length
    if (atWork >= limits.atWork) return { limit: 'at-work', count: atWork, of: limits.atWork }
    if (budget.hour >= limits.startsAnHour) return { limit: 'starts-an-hour', count: budget.hour, of: limits.startsAnHour }
    return { limit: 'at-work', count: atWork, of: limits.atWork }
  }

  /** The parents' budget under `top` (`budgetOf`): its counted runs and its starts this hour. No parent's own share is read here. */
  #budget(project: number, top: readonly string[]): Budget {
    return budgetOf(this.deps.starts, { project, parent: 0, top, now: this.deps.store.now() }, (start) => this.deps.runState(project, start), (start) => this.deps.stalled?.(project, start) ?? false)
  }

  /** Who queued a start: the parent space's conversation as last seen acting there. */
  #by(row: ParentRow): SpaceRunBy {
    return { module: row.module, session: shown(row.session), space: [...row.space], name: row.module ? this.deps.nameOf(row.module) : '' }
  }

  /**
   * `spaces.unqueue`: the person's cancel of one waiting start, by THE Take back of its Inbox item. `unchanged` when it
   * no longer waits (it started, was cancelled, or a run's id was named). Its act's line kept no more (the log keeps
   * the last 500): taken out of the queue all the same, and its conversation told the same way.
   */
  async unqueue(project: Project, raw: unknown): Promise<SpacesUnqueueResult> {
    const asked = spacesUnqueueParams.safeParse(raw ?? {})
    if (!asked.success) return { outcome: 'declined', why: SPACE_RUNS_SAYS.params }
    const id = WAITING.exec(asked.data.id)
    /* In the open project, or (asked from a machine-wide list) in whichever project holds that row. */
    const holder = id ? [project, ...this.deps.projects().filter((one) => one.id !== project.id)].find((one) => this.#waiting(one.id, Number(id[1]))) : undefined
    const found = holder && id ? this.#waiting(holder.id, Number(id[1])) : null
    if (!found || !holder) return { outcome: 'unchanged', why: '' }
    project = holder
    const { store } = this.deps
    const line = found.log === null ? null : store.logById(found.log)
    if (line && line.takenBack === null) {
      const done = await this.deps.orchestration.takeBack(project, line.id)
      return done.ok ? { outcome: 'changed', why: '' } : { outcome: 'declined', why: done.why }
    }
    if (!store.dequeue(found.parent, found.id)) return { outcome: 'unchanged', why: '' }
    store.addEvent(found.parent, 'taken-back', { act: String(found.log ?? found.id), kind: 'start' })
    this.deps.changed(project.id)
    return { outcome: 'changed', why: '' }
  }

  /** A start still waiting in one of the project's queues, by its row. */
  #waiting(project: number, id: number): { parent: number; id: number; log: number | null } | null {
    for (const row of this.deps.store.all(project)) {
      const one = this.deps.store.queued(row.id).find((queued) => queued.id === id)
      if (one) return { parent: row.id, id: one.id, log: one.log }
    }
    return null
  }
}
