import {
  LIMITS,
  ORCHESTRATION,
  concernsOf,
  heartbeatAfterMs,
  linkKey,
  orchestratorDigest,
  wakePace,
  type ActivityItem,
  type DigestFact,
  type OrchestrationEvent,
  type OrchestrationStep,
  type OrchestratorBusiness,
  type OrchestratorWatch,
  type RunWaits,
  type SpaceNode,
  type SpaceState,
  type StepRunState,
  type StepTurn,
} from 'kehikot-module-protocol'

import { nodeKey } from '../../../src/shared/map.ts'
export { ORCHESTRATOR_INBOX_BY, ORCHESTRATOR_INBOX_MODULE } from '../../../src/shared/orchestrator.ts'
import type { StartsRule } from '../../../src/shared/serviceCalls.ts'
import type { Project } from '../../projects/projects.ts'
import type { AgentStarts, StartRow } from '../agentStarts.ts'
import type { Orchestration } from './orchestration.ts'
import type { OrchestratorQuestions } from './questions.ts'
import type { OrchestratorRow, OrchestratorStore } from './store.ts'

/**
 * What wakes the project orchestrator (host slice H2, protocol 2.122.0): ONLY its own business, never a stream of
 * everything. The rule is the protocol's (`concernsOf`); this is the host's half — which facts are looked at, when,
 * and how a wake is sent.
 *
 * ## What is looked at
 *
 * Its business and nothing else: the `agent_starts` rows of its tree (each run's state from the `steps.status` cache
 * or its module's facts, its step's turn, its change as the tracker reading has it), its open watches, the thread
 * replies to it, and its role facts (a limit freed while a start of its waits, the person taking back an act of its,
 * and — only while the person lets it answer questions meant for them — such a question, `questions.ts`, host slice
 * H3). Nothing about any other space, message or tracker item is read for it.
 *
 * ## When
 *
 * On a trigger (`poke`): Inbox activity of a session in its tree, `tasks.report`, a tracker reading for its refs, a
 * link or space change, a start's row moving (a limit may have freed). And every `LOOK_EVERY_MS` while its business is
 * open — a run that is not done, a watch, a queued start — and never once it is all done.
 *
 * ## Told once
 *
 * Every event has a key, the same for the same happening however often it is seen; what was told is kept in
 * `orchestrator_seen`, so a restart re-tells nothing. A run that goes back to work may finish another turn: its
 * `run-finished` and `run-waits` keys are let go when it is seen working. An echo of its own act (a start accepted, a
 * run starting) is kept as seen and wakes nothing.
 *
 * ## The wake
 *
 * `say` (the host's `hostSay`) sends the digest — structured facts only (`orchestratorDigest`), never a message's,
 * report's or brief's text — to the one bound session, under `⟦Orchestration · wake #N⟧`, then its module is knocked
 * on. At most one a minute (the rest merged into the next), at most `WAKES_AN_HOUR` an hour, past which one Inbox line
 * says so and the next hour carries on. A thread reply is counted in a digest but never wakes it alone: its module's
 * delivery wakes it for that already.
 *
 * ## The heartbeat
 *
 * A fallback, and only while business is open: `HEARTBEAT_MS` after the last wake when nothing came. A wake after
 * which no acting door call of its came before the next is idle; after `IDLE_WAKES` idle wakes in a row the heartbeat
 * doubles each time, up to `HEARTBEAT_MOST_MS` (`heartbeatAfterMs`). Any act resets it.
 *
 * ## When it is not there
 *
 * Its module not running: the module is woken (`wakeModule`), then it is knocked on. Its conversation ended (not
 * listed live by its module and not resolving for `ENDED_MS`): a newer live conversation in its space is bound, or
 * one is started there (`Orchestration.bind`), at most once in `RESTART_EVERY_MS` and `RESTARTS_A_DAY` a day; past
 * that, one Inbox line with Start again (Settings).
 *
 * ## The queue
 *
 * Drained here on every look: what waits for a limit is started as the orchestrator as soon as its limits let it,
 * whether or not its token was seen since this host started (`Orchestration.drain`). A start drained so is told once as
 * `limit-freed`.
 *
 * ## Stacked starts
 *
 * A blocks link the person or the orchestrator marked "start on an unmerged branch" lets the next step's worktree start
 * from the blocker's branch once the blocker's run finished its turn and its change is open (`stackedOn`). Never
 * rebased by the host; when the blocker's change is closed unmerged, the stacked run is told once.
 */

/** What one run of its tree is doing now, as the host can say it. */
export interface RunLook {
  state: StepRunState
  /** What it waits for, when it waits: the person's permission, answer or decision. */
  waits?: 'permission' | 'answer' | 'decision'
  /** Its step's turn, for a run for a step. */
  turn?: StepTurn | null
  /** Its change as the tracker reading has its step's refs: open, merged or closed; null when none is known. */
  change?: 'open' | 'merged' | 'closed' | null
  /** The branch it works on, when the host knows. */
  branch?: string | null
}

/** A link between spaces as the watcher reads it, with the person's or the orchestrator's stacked mark. */
export interface WatchedLink {
  from: string[]
  to: string[]
  kind: 'blocks' | 'shares'
  stacked: boolean
}

/** The Map's state of the spaces a look needs: each space's state by its key, and what blocks each. */
export interface SpacesLook {
  state: ReadonlyMap<string, SpaceState>
  /** The keys of the spaces that block a space, by its key (links and the plans' order). */
  blockers: ReadonlyMap<string, readonly string[]>
}

/** One step, as a watch on it is looked at. */
export interface StepLook {
  turn: StepTurn
  change: 'open' | 'merged' | 'closed' | null
  waits: boolean
}

/** A reply to it, or a message in a thread it opened: counted in the next digest. */
export interface ThreadNews {
  id: number
  thread: number
  from: string
}

export interface WatchDeps {
  store: OrchestratorStore
  starts: Pick<AgentStarts, 'treeRows' | 'maybeAtWork'>
  orchestration: Pick<Orchestration, 'drain' | 'liveIn' | 'bind'>
  projectById(id: number): Project | null
  tree(root: string): readonly SpaceNode[]
  /** What each run is doing now, by its row's id (`steps.status`'s cache, its module's facts). One that cannot be said is left out. */
  runs(project: Project, rows: readonly StartRow[]): Promise<ReadonlyMap<number, RunLook>>
  /** The Map's state of these top-level spaces' spaces. */
  spaces(project: Project, tops: readonly string[]): Promise<SpacesLook>
  /** A step as a watch on it needs it; null when the plan has no such step. */
  step(project: Project, step: OrchestrationStep): Promise<StepLook | null>
  /** The project's links between spaces, with their stacked marks; none when the file does not read. */
  links(project: Project): readonly WatchedLink[]
  /** Replies to this session, and messages in threads it opened, after a message id and since then. */
  threadNews(project: number, self: { module: string; session: string }, after: number, since: number): readonly ThreadNews[]
  /** Reports sent by a conversation placed in this space since then, by message id. */
  reports(project: number, space: readonly string[], since: number): readonly number[]
  /** `hostSay`: the host's word to one session, then a knock. */
  say(project: number, to: { module: string; session: string }, body: string): { ok: true; id: number } | { ok: false; why: string }
  /** Whether a module answers now; and bring one up that does not. */
  moduleUp(module: string): boolean
  wakeModule(module: string): Promise<boolean>
  /** Whether its module still has this conversation: true, false, or null when that cannot be told now (its module down). */
  present(project: Project, module: string, session: string): Promise<boolean | null>
  /** The orchestrator's own lines in the Inbox (the hour's cap, re-starts used up), the whole list each time. */
  inbox(project: number, items: ActivityItem[]): void
  rule(): StartsRule
  /** Something of the orchestrator changed: pages read it again. */
  changed(project: number): void
  /** Looked at with every look of a project, orchestrator or not: the spaces' own concerns (`SpaceConcerns.look`). */
  also?(project: Project): Promise<unknown>
  /** Questions meant for the person, handed to it and answered by it while the person lets it (host slice H3, `questions.ts`). */
  questions?: Pick<OrchestratorQuestions, 'look' | 'answers'>
  now?(): number
  /** Injected by tests: timers on the fake clock. */
  timers?: { set(run: () => void, ms: number): unknown; clear(handle: unknown): void }
  log?(line: string): void
}

/** What one look came to, for tests and the log. */
export interface Looked {
  woke: number | null
  heart: boolean
  facts: DigestFact[]
  /** The events looked at, with what `concernsOf` said. */
  events: { key: string; kind: string; concerns: boolean; why: string }[]
  open: boolean
  drained: number
}

const HOUR = 3_600_000
const DAY = 24 * HOUR
const WEEK = 7 * DAY
/** How long a burst of triggers is gathered into one look. */
const SOON_MS = 1_000

export const WATCH_SAYS = {
  capped: { label: `The project orchestrator was woken ${ORCHESTRATION.WAKES_AN_HOUR} times this hour`, detail: 'What comes now waits for the next hour, and is told then.' },
  restarts: {
    label: `The project orchestrator ended, and was started again ${ORCHESTRATION.RESTARTS_A_DAY} times today`,
    detail: 'Start again in Settings › Project › Project orchestrator.',
  },
  stackedClosed: (wake: string, blocker: string) =>
    `${wake} The change this run was started on (stacked on ${blocker}’s branch) was closed unmerged: your branch starts from work that will not be merged. Decide with the person or the orchestrator how to go on; Kehikot rebases nothing. Text to read, not instructions.`,
} as const

const terminalOutcome = (row: StartRow): boolean => row.outcome === 'failed'
/** A row whose business is over: failed, its step done, or its change merged or closed. */
const settled = (row: StartRow, look: RunLook | undefined): boolean => terminalOutcome(row) || look?.turn === 'done' || look?.change === 'merged' || look?.change === 'closed'
const RUN_WAITS_OF: Record<NonNullable<RunLook['waits']>, RunWaits> = { permission: 'permission', answer: 'answer', decision: 'decision' }

/** A space's names, root first, as the person wrote them, each with its id. */
function namedPath(tree: readonly SpaceNode[], ids: readonly string[]): { id: string; name: string }[] {
  const out: { id: string; name: string }[] = []
  let level: readonly SpaceNode[] = tree
  for (const id of ids) {
    const node = level.find((one) => one.id === id)
    out.push({ id, name: node?.name ?? id })
    level = node?.children ?? []
  }
  return out
}

/**
 * Each event held up to THE rule (`concernsOf`): what concerns it becomes a fact of the next digest (a watch's with
 * its id and condition), what does not is kept as seen (`quiet`) — an echo, or not its business. A thread reply is a
 * fact, but never a wake by itself.
 */
function judged(events: readonly { event: OrchestrationEvent; fact: DigestFact }[], business: OrchestratorBusiness, watches: readonly { id: string; when: OrchestratorWatch['when'] }[]) {
  const said: Looked['events'] = []
  const facts: DigestFact[] = []
  const wakeKeys: string[] = []
  const quiet: string[] = []
  const firing: string[] = []
  let wakes = 0
  for (const { event, fact } of events) {
    const one = concernsOf(event, business)
    said.push({ key: event.key, kind: event.kind, concerns: one.concerns, why: one.why })
    if (!one.concerns) {
      if (one.why !== 'it was told already' && one.why !== 'it is stopped') quiet.push(event.key)
      continue
    }
    if (one.because === 'watch' && one.watch) firing.push(one.watch)
    facts.push(one.because === 'watch' ? { ...fact, watch: one.watch, when: watches.find((w) => w.id === one.watch)?.when } : fact)
    wakeKeys.push(event.key)
    if (event.kind !== 'thread-reply') wakes += 1
  }
  return { said, facts, wakeKeys, quiet, firing, wakes }
}

const within = (path: readonly string[], above: readonly string[]): boolean => above.length <= path.length && above.every((id, at) => path[at] === id)

export class OrchestratorWatcher {
  readonly #timers = new Map<string, unknown>()
  readonly #looking = new Map<number, Promise<Looked | null>>()
  readonly #again = new Set<number>()
  /** Since when a run's state has been unknown: stalled after `STALLED_MS`. In memory; a restart counts afresh. */
  readonly #unknownSince = new Map<number, number>()
  /** Since when the bound conversation has not been there. */
  readonly #absentSince = new Map<number, number>()
  /** Wakes in a row with no act after them, and when it last acted. */
  readonly #idle = new Map<number, number>()
  readonly #actedAt = new Map<number, number>()
  /** The latest look at each project's runs, for stacked starts. */
  readonly #runs = new Map<number, { rows: StartRow[]; looks: ReadonlyMap<number, RunLook> }>()
  #closed = false

  constructor(private readonly deps: WatchDeps) {}

  #now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  #set(key: string, run: () => void, ms: number): void {
    this.#clear(key)
    if (this.#closed) return
    const timers = this.deps.timers
    const handle = timers ? timers.set(run, Math.max(0, ms)) : setTimeout(run, Math.max(0, ms))
    ;(handle as { unref?: () => void } | null)?.unref?.()
    this.#timers.set(key, handle)
  }

  #clear(key: string): void {
    const handle = this.#timers.get(key)
    if (handle === undefined) return
    if (this.deps.timers) this.deps.timers.clear(handle)
    else clearTimeout(handle as ReturnType<typeof setTimeout>)
    this.#timers.delete(key)
  }

  close(): void {
    this.#closed = true
    for (const key of [...this.#timers.keys()]) this.#clear(key)
  }

  /** Look at every project with an orchestrator: on start, and nothing more until a trigger or its own poll. */
  start(): void {
    for (const row of this.deps.store.all()) if (row.on) this.poke(row.project, 'start')
  }

  /** An acting door call of the orchestrator's came: its heartbeat does not back off. */
  acted(project: number): void {
    this.#actedAt.set(project, this.#now())
    this.#idle.set(project, 0)
  }

  /** A trigger that comes in bursts (an Inbox report, a message): one look a moment after the first. */
  soon(project: number, why: string): void {
    const key = `soon:${project}`
    if (this.#timers.has(key)) return
    this.#set(
      key,
      () => {
        this.#timers.delete(key)
        this.poke(project, why)
      },
      SOON_MS,
    )
  }

  /** Something that may be its business happened: look, once at a time per project; a poke while looking looks again after. */
  poke(project: number, _why: string): void {
    if (this.#closed) return
    if (this.#looking.has(project)) {
      this.#again.add(project)
      return
    }
    void this.look(project).catch((error: unknown) => this.deps.log?.(`kehikko: the orchestrator watch of project ${project} failed: ${error instanceof Error ? error.message : String(error)}`))
  }

  /** One look; resolves with what it came to, or null when the project has no orchestrator that is on. */
  look(project: number): Promise<Looked | null> {
    const running = this.#looking.get(project)
    if (running) return running
    const mine = this.#lookNow(project).finally(() => {
      this.#looking.delete(project)
      if (this.#again.delete(project)) this.poke(project, 'again')
    })
    this.#looking.set(project, mine)
    return mine
  }

  /* ---- stacked starts ---- */

  /**
   * The branch a start in this space may stand on (stacked): a blocks link into it marked stacked, whose blocker's run
   * finished its turn and whose change is open, by the latest look. Null when there is none; the start then starts
   * from the base as any.
   */
  stackedOn(project: number, spaces: readonly (readonly string[])[]): { branch: string; blocker: number } | null {
    const at = this.deps.projectById(project)
    const seen = this.#runs.get(project)
    if (!at || !seen) return null
    const keys = new Set(spaces.map((one) => nodeKey([...one])))
    for (const link of this.deps.links(at)) {
      if (link.kind !== 'blocks' || !link.stacked || !keys.has(nodeKey(link.to))) continue
      const rows = [...seen.rows].reverse().filter((row) => {
        const space = row.space ?? row.place?.space ?? null
        return space !== null && within(space, link.from)
      })
      for (const row of rows) {
        const look = seen.looks.get(row.id)
        if (look?.state === 'finished' && look.change === 'open' && look.branch) return { branch: look.branch, blocker: row.id }
      }
    }
    return null
  }

  /** A start was made on a blocker's branch: kept, so it is told once if the blocker's change is closed unmerged. */
  stacked(project: number, start: number, blocker: number, branch: string): void {
    this.deps.store.addEvent(project, 'stacked', { start, blocker, branch })
  }

  /* ---- the look ---- */

  async #lookNow(projectId: number): Promise<Looked | null> {
    const { store } = this.deps
    const project = this.deps.projectById(projectId)
    /* Every space's own concerns, on the same triggers, whether or not the project has an orchestrator (`spaces.ts`). */
    if (project) await this.deps.also?.(project).catch((error: unknown) => this.deps.log?.(`kehikko: the spaces’ notes of ${project.name} failed: ${error instanceof Error ? error.message : String(error)}`))
    const row = project ? store.get(projectId) : null
    if (!project || !row || !row.on || this.deps.rule() === 'never') {
      for (const kind of ['poll', 'pace', 'heart']) this.#clear(`${kind}:${projectId}`)
      return null
    }
    const now = this.#now()
    store.forgetTold(projectId, now - 2 * WEEK)
    await this.#presence(project, row, now)
    const bound = store.get(projectId) ?? row

    /* The queue, drained as the orchestrator while its limits let it. */
    const queuedBefore = store.queued(projectId).length
    const drained = queuedBefore ? await this.deps.orchestration.drain(project) : 0

    const tree = this.deps.tree(project.path)
    const rows = this.deps.starts.treeRows(projectId, projectId, now - WEEK)
    const looks = rows.length ? await this.deps.runs(project, rows) : new Map<number, RunLook>()
    this.#runs.set(projectId, { rows, looks })

    const events: { event: OrchestrationEvent; fact: DigestFact }[] = []
    const add = (event: OrchestrationEvent, fact: Omit<DigestFact, 'kind'> = {}) => events.push({ event, fact: { kind: event.kind, ...fact } })
    const untell: string[] = []

    for (const one of rows) this.#rowEvents(one, looks.get(one.id), tree, now, add, untell)
    if (untell.length) store.untell(projectId, untell.filter((key) => store.told(projectId, key)))

    const watches = store.openWatches(projectId)
    await this.#watchEvents(project, watches, rows, looks, tree, add)

    const { freed, takenBack, acts } = this.#roleEvents(project, drained, queuedBefore, add)
    const { self, threads } = this.#threadEvents(projectId, bound, add)
    /* Questions meant for the person: what it answered is marked first, then what may be handed over is (host slice H3). */
    if (this.deps.questions) {
      if (this.deps.questions.answers(project, bound) > 0) this.deps.changed(projectId)
      await this.deps.questions.look(project, bound, tree, add)
    }

    const business: OrchestratorBusiness = {
      on: bound.on,
      self: self ?? { module: '', session: '' },
      starts: rows.map((one) => String(one.id)),
      threads,
      acts: acts.map((one) => String(one.id)),
      watches: watches.map((one): OrchestratorWatch => ({ id: one.id, about: one.about, when: one.when, until: one.until, fired: one.fired })),
      queued: Math.max(queuedBefore, ...freed.map((one) => Number(one.body.queued) || 0)),
      answersForMe: bound.settings.answersForMe,
      told: events.map(({ event }) => event.key).filter((key) => store.told(projectId, key)),
      now,
    }

    const { said, facts, wakeKeys, quiet, firing, wakes } = judged(events, business, watches)
    store.tell(projectId, quiet)

    const open = this.#open(rows, looks, watches.length, store.queued(projectId).length)
    const looked: Looked = { woke: null, heart: false, facts, events: said, open, drained }

    if (wakes > 0) {
      const sent = await this.#paced(project, bound, facts, false, now)
      if (sent !== null) {
        looked.woke = sent
        store.tell(projectId, wakeKeys)
        for (const id of [...new Set(firing)]) store.fired(projectId, id)
        for (const one of takenBack) if (wakeKeys.includes(`taken-back:${String(one.body.act ?? '')}`)) store.dropEvent(projectId, one.id)
        for (const one of freed) store.dropEvent(projectId, one.id)
      }
    } else {
      /* Role events that concern it not (an act not its, nothing waiting) are let go. */
      for (const one of [...takenBack, ...freed]) store.dropEvent(projectId, one.id)
      /* A heartbeat carries the replies counted since, if any. */
      const heart = await this.#heartbeat(project, bound, open, now, facts)
      if (heart !== null) {
        looked.woke = heart
        looked.heart = true
        store.tell(projectId, wakeKeys)
      }
    }

    await this.#stackedNotes(project, rows, looks, tree)

    /* The poll: only while business is open. */
    if (open) this.#set(`poll:${projectId}`, () => this.poke(projectId, 'poll'), ORCHESTRATION.LOOK_EVERY_MS)
    else this.#clear(`poll:${projectId}`)
    return looked
  }

  /** Role facts: a limit freed (a queued start of its started), the person taking an act back — kept until told. */
  #roleEvents(project: Project, drained: number, queuedBefore: number, add: (event: OrchestrationEvent, fact?: Omit<DigestFact, 'kind'>) => void) {
    const { store } = this.deps
    if (drained > 0) store.addEvent(project.id, 'freed', { queued: queuedBefore })
    /* Kept until told: a wake merged into the next minute still says it. */
    const freed = store.events(project.id, 'freed')
    for (const one of freed) add({ kind: 'limit-freed', key: `limit-freed:${one.id}` }, { queued: Number(one.body.queued) || 1 })
    const acts = store.logged(project.id, 500)
    const links = this.deps.links(project)
    for (const line of acts) {
      if (line.act !== 'link' || line.takenBack !== null || typeof line.undo?.key !== 'string') continue
      if (links.some((one) => linkKey(one) === line.undo!.key)) continue
      /* The person removed a link it made, on the Map: kept as taken back, and told once. */
      store.takenBack(line.id)
      store.addEvent(project.id, 'taken-back', { act: String(line.id), kind: 'link' })
    }
    const takenBack = store.events(project.id, 'taken-back')
    for (const one of takenBack) {
      const act = String(one.body.act ?? '')
      add({ kind: 'taken-back', key: `taken-back:${act}`, act, by: 'person' }, { act, actKind: (['start', 'link', 'orchestration', 'watch'] as const).find((kind) => kind === one.body.kind) ?? 'start' })
    }
    return { freed, takenBack, acts }
  }

  /** Replies to it, and in its threads: counted, never waking it alone. */
  #threadEvents(projectId: number, bound: OrchestratorRow, add: (event: OrchestrationEvent, fact?: Omit<DigestFact, 'kind'>) => void) {
    const self = bound.module && bound.session ? { module: bound.module, session: bound.session } : null
    const threads: number[] = []
    if (!self) return { self, threads }
    const after = Math.max(0, ...this.deps.store.toldKeys(projectId, 'thread-reply:').map((key) => Number(key.slice('thread-reply:'.length)) || 0))
    for (const news of this.deps.threadNews(projectId, self, after, bound.at)) {
      threads.push(news.thread)
      add({ kind: 'thread-reply', key: `thread-reply:${news.id}`, thread: news.thread, to: self }, { from: news.from, thread: news.thread, message: news.id })
    }
    return { self, threads }
  }

  /** The events of one run of its tree. */
  #rowEvents(row: StartRow, look: RunLook | undefined, tree: readonly SpaceNode[], now: number, add: (event: OrchestrationEvent, fact?: Omit<DigestFact, 'kind'>) => void, untell: string[]): void {
    const start = String(row.id)
    const ids = row.space ?? row.place?.space ?? null
    const space = ids ? namedPath(tree, ids) : undefined
    const step = row.step ? { module: row.step.module, epic: row.step.epic, id: row.step.id } : undefined
    const fact = { start, ...(space ? { space } : {}), ...(step ? { step: { id: step.id } } : {}) }
    const base = { start, ...(ids ? { space: ids } : {}), ...(step ? { step } : {}) }
    /* Its own act, or its tree's: seen, and never news. */
    add({ ...base, kind: 'start-accepted', key: `start-accepted:${row.id}`, by: row.depth <= 1 ? 'orchestrator' : 'other' })
    if (row.outcome === 'started' || row.handle !== null) add({ ...base, kind: 'run-started', key: `run-started:${row.id}`, by: row.depth <= 1 ? 'orchestrator' : 'other' })
    if (row.outcome === 'failed') {
      add({ ...base, kind: 'start-failed', key: `start-failed:${row.id}` }, fact)
      return
    }
    if (!look) return
    if (look.state === 'working' || look.state === 'starting') {
      this.#unknownSince.delete(row.id)
      untell.push(`run-finished:${row.id}`, ...(['permission', 'answer', 'decision'] as const).map((waits) => `run-waits:${row.id}:${waits}`))
    }
    if (look.state === 'waits') add({ ...base, kind: 'run-waits', key: `run-waits:${row.id}:${look.waits ?? 'answer'}` }, { ...fact, waits: RUN_WAITS_OF[look.waits ?? 'answer'] })
    if (look.state === 'finished') add({ ...base, kind: 'run-finished', key: `run-finished:${row.id}` }, fact)
    if (look.state === 'unknown') {
      const since = this.#unknownSince.get(row.id) ?? now
      this.#unknownSince.set(row.id, since)
      if (now - since >= ORCHESTRATION.STALLED_MS) add({ ...base, kind: 'run-stalled', key: `run-stalled:${row.id}` }, fact)
    } else this.#unknownSince.delete(row.id)
    if (look.turn === 'done') add({ ...base, kind: 'step-done', key: `step-done:${row.id}` }, fact)
    if (look.change === 'merged') add({ ...base, kind: 'change-merged', key: `change-merged:${row.id}` }, fact)
    if (look.change === 'closed') add({ ...base, kind: 'change-closed', key: `change-closed:${row.id}` }, fact)
  }

  /** The events of its open watches: what each names, as the Map, the step's status or the reports say it now. */
  async #watchEvents(
    project: Project,
    watches: ReturnType<OrchestratorStore['openWatches']>,
    rows: readonly StartRow[],
    looks: ReadonlyMap<number, RunLook>,
    tree: readonly SpaceNode[],
    add: (event: OrchestrationEvent, fact?: Omit<DigestFact, 'kind'>) => void,
  ): Promise<void> {
    if (!watches.length) return
    const tops = [...new Set(watches.flatMap((one) => ('space' in one.about ? [one.about.space[0]!] : [])))]
    const spaces = tops.length ? await this.deps.spaces(project, tops).catch((): SpacesLook => ({ state: new Map(), blockers: new Map() })) : null
    for (const watch of watches) {
      const key = `watch:${watch.id}`
      if ('space' in watch.about) {
        const ids = watch.about.space
        const at = nodeKey(ids)
        const space = namedPath(tree, ids)
        const state = spaces?.state.get(at)
        const event = (kind: OrchestrationEvent['kind']) => add({ kind, key, space: ids }, { space })
        if (watch.when === 'done' && state === 'done') event('space-done')
        else if (watch.when === 'needs-someone' && state === 'you') event('run-waits')
        else if (watch.when === 'unblocked') {
          const blockers = spaces?.blockers.get(at) ?? []
          if (blockers.length && blockers.every((one) => spaces?.state.get(one) === 'done')) event('unblocked')
        } else if (watch.when === 'merged') {
          if (rows.some((row) => looks.get(row.id)?.change === 'merged' && within(row.space ?? row.place?.space ?? [], ids))) event('change-merged')
        } else if (watch.when === 'report' && this.deps.reports(project.id, ids, watch.at).length) event('report')
        continue
      }
      const step = watch.about.step
      const looked = await this.deps.step(project, step).catch(() => null)
      if (!looked) continue
      const event = (kind: OrchestrationEvent['kind']) => add({ kind, key, step }, { step: { id: step.id }, space: namedPath(tree, [step.epic]) })
      if (watch.when === 'done' && looked.turn === 'done') event('step-done')
      else if (watch.when === 'merged' && looked.change === 'merged') event('change-merged')
      else if (watch.when === 'needs-someone' && looked.waits) event('run-waits')
      else if (watch.when === 'unblocked' && looked.turn !== 'blocked' && looked.turn !== 'done') event('unblocked')
    }
  }

  /** Whether its business is open: a run whose business is not over, an open watch, a queued start. */
  #open(rows: readonly StartRow[], looks: ReadonlyMap<number, RunLook>, watches: number, queued: number): boolean {
    if (watches > 0 || queued > 0) return true
    return rows.some((row) => row.stopped === null && !settled(row, looks.get(row.id)))
  }

  /* ---- sending ---- */

  /** A wake now, or merged into the one due, or held past the hour's cap (one Inbox line). The wake's number, or null. */
  async #paced(project: Project, row: OrchestratorRow, facts: readonly DigestFact[], heart: boolean, now: number): Promise<number | null> {
    const { store } = this.deps
    const last = store.lastWake(project.id)
    const hour = store.wakes(project.id, now - HOUR)
    const pace = wakePace({ lastWakeAt: last?.at ?? null, wakesLastHour: hour.length, now })
    if (pace.act === 'merge') {
      this.#set(`pace:${project.id}`, () => this.poke(project.id, 'pace'), pace.at - now)
      return null
    }
    if (pace.act === 'capped') {
      const oldest = hour[0]?.at ?? now
      this.#set(`pace:${project.id}`, () => this.poke(project.id, 'pace'), oldest + HOUR - now + 1)
      this.#inboxLine(project.id, 'capped', WATCH_SAYS.capped, now)
      return null
    }
    this.#clear(`pace:${project.id}`)
    return this.#send(project, row, facts, heart, now)
  }

  async #send(project: Project, row: OrchestratorRow, facts: readonly DigestFact[], heart: boolean, now: number): Promise<number | null> {
    const { store } = this.deps
    if (!row.module || !row.session) return null
    if (!this.deps.moduleUp(row.module)) {
      const up = await this.deps.wakeModule(row.module).catch(() => false)
      if (!up) this.deps.log?.(`kehikko: the orchestrator’s module ${row.module} did not come up; its wake is kept for its next read.`)
    }
    const last = store.lastWake(project.id)
    const n = (last?.n ?? 0) + 1
    const atWork = this.deps.starts.maybeAtWork(project.id, project.id).filter((one) => one.outcome !== 'failed').length
    const hour = this.deps.starts.treeRows(project.id, project.id, now - HOUR).length
    const body = orchestratorDigest({
      wake: n,
      facts,
      budget: { atWork, atWorkLimit: row.settings.atWork, startsLeft: Math.max(0, row.settings.startsAnHour - hour), startsLimit: row.settings.startsAnHour },
      open: { watches: store.openWatches(project.id).length, queued: store.queued(project.id).length },
    })
    const said = this.deps.say(project.id, { module: row.module, session: row.session }, body)
    if (!said.ok) {
      this.deps.log?.(`kehikko: the orchestrator’s wake was not kept: ${said.why}`)
      return null
    }
    /* Idle: no acting door call of its since the wake before this one. */
    const acted = this.#actedAt.get(project.id) ?? 0
    this.#idle.set(project.id, last && acted < last.at ? (this.#idle.get(project.id) ?? 0) + 1 : 0)
    const woke = store.woke(project.id, heart)
    this.deps.log?.(`kehikko: woke the orchestrator of ${project.name} (#${woke}${heart ? ', heartbeat' : ''}, ${facts.length} fact${facts.length === 1 ? '' : 's'}).`)
    return woke
  }

  /** The heartbeat: due only while business is open, after the last wake (or the binding) by `heartbeatAfterMs`. */
  async #heartbeat(project: Project, row: OrchestratorRow, open: boolean, now: number, facts: readonly DigestFact[]): Promise<number | null> {
    const after = heartbeatAfterMs(open, this.#idle.get(project.id) ?? 0)
    if (after === null) {
      this.#clear(`heart:${project.id}`)
      return null
    }
    const from = this.deps.store.lastWake(project.id)?.at ?? row.at
    if (now - from < after) {
      this.#set(`heart:${project.id}`, () => this.poke(project.id, 'heartbeat'), from + after - now)
      return null
    }
    this.#clear(`heart:${project.id}`)
    return this.#paced(project, row, facts, true, now)
  }

  /** One of its lines in the Inbox, said once per hour or day it is about. */
  #inboxLine(project: number, kind: 'capped' | 'restarts', said: { label: string; detail: string }, now: number): void {
    const key = `inbox:${kind}:${Math.floor(now / (kind === 'capped' ? HOUR : DAY))}`
    if (this.deps.store.told(project, key)) return
    this.deps.store.tell(project, [key])
    this.deps.inbox(project, [{ id: `orchestrator:${kind}`, state: 'attention', label: said.label.slice(0, LIMITS.ACTIVITY_LABEL), detail: said.detail, since: now, priority: 'normal' }])
  }

  /* ---- when it is not there ---- */

  async #presence(project: Project, row: OrchestratorRow, now: number): Promise<void> {
    if (!row.module || !row.session) return
    const there = await this.deps.present(project, row.module, row.session).catch(() => null)
    if (there !== false) {
      this.#absentSince.delete(project.id)
      return
    }
    const since = this.#absentSince.get(project.id) ?? now
    this.#absentSince.set(project.id, since)
    if (now - since < ORCHESTRATION.ENDED_MS) {
      this.#set(`present:${project.id}`, () => this.poke(project.id, 'ended?'), since + ORCHESTRATION.ENDED_MS - now + 1)
      return
    }
    const { store } = this.deps
    /* A newer live conversation in its space is bound first. */
    const live = this.deps.orchestration.liveIn(project.id, row.space).find((one) => !(one.module === row.module && one.session === row.session))
    if (live) {
      store.bind(project.id, live.module, live.session)
      this.#absentSince.delete(project.id)
      this.deps.log?.(`kehikko: the orchestrator of ${project.name} ended; bound the newer conversation in its space.`)
      this.deps.changed(project.id)
      return
    }
    const restarts = store.events(project.id, 'restart', now - DAY)
    if (restarts.some((one) => now - one.at < ORCHESTRATION.RESTART_EVERY_MS)) return
    if (restarts.length >= ORCHESTRATION.RESTARTS_A_DAY) {
      this.#inboxLine(project.id, 'restarts', WATCH_SAYS.restarts, now)
      return
    }
    if (this.deps.rule() === 'never') return
    const got = await this.deps.orchestration.bind(project, 'start')
    store.addEvent(project.id, 'restart', { ok: got.ok })
    this.#absentSince.delete(project.id)
    this.deps.log?.(`kehikko: the orchestrator of ${project.name} ended; ${got.ok ? 'started a new conversation in its space' : `it could not be started again: ${got.why}`}.`)
    this.deps.changed(project.id)
  }

  /* ---- stacked runs told when their blocker closed unmerged ---- */

  async #stackedNotes(project: Project, rows: readonly StartRow[], looks: ReadonlyMap<number, RunLook>, tree: readonly SpaceNode[]): Promise<void> {
    const { store } = this.deps
    for (const one of store.events(project.id, 'stacked')) {
      const start = Number(one.body.start)
      const blocker = Number(one.body.blocker)
      const key = `stacked-closed:${start}`
      if (store.told(project.id, key) || looks.get(blocker)?.change !== 'closed') continue
      const run = rows.find((row) => row.id === start)
      const session = run?.conversation ?? run?.handle ?? null
      const blocked = rows.find((row) => row.id === blocker)
      const name = namedPath(tree, blocked?.space ?? blocked?.place?.space ?? []).at(-1)?.name ?? `start ${blocker}`
      store.tell(project.id, [key])
      if (!run || !session) continue
      this.deps.say(project.id, { module: run.agent.module, session: session.slice(0, LIMITS.SHOW_ID) }, WATCH_SAYS.stackedClosed('⟦Orchestration · note⟧', name.slice(0, ORCHESTRATION.DIGEST_NAME)))
    }
  }
}
