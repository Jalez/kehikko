import { RepeatTurns } from './repeatTurns.ts'
import {
  LIMITS,
  ORCHESTRATION,
  concernsOf,
  heartbeatAfterMs,
  linkKey,
  nextUpLine,
  parentDigest,
  spaceWithin,
  wakePace,
  type ActivityItem,
  type DigestFact,
  type OrchestrationEvent,
  type OrchestrationStep,
  type OrchestratorBusiness,
  type OrchestratorWatch,
  type RunWaits,
  type SpaceChain,
  type SpaceNode,
  type SpaceState,
  type StepRunState,
  type StepTurn,
} from 'kehikot-module-protocol'

import { isLive, type Entry } from '../../../src/shared/inbox.ts'
export { PARENT_INBOX_BY, PARENT_INBOX_MODULE } from '../../../src/shared/orchestrator.ts'
import { familyOnce, nextUpItem } from '../../../src/shared/orchestrator.ts'
import type { StartsRule } from '../../../src/shared/serviceCalls.ts'
import { keyOf as nodeKey, spaceOfPlace } from '../../../src/shared/spaces.ts'
import type { Project } from '../../projects/projects.ts'
import type { AgentStarts, StartRow } from '../agentStarts.ts'
import { NEXT_UP_TOLD, type Orchestration } from './orchestration.ts'
import type { OrchestratorQuestions } from './questions.ts'
import type { ParentRow, ParentStore, WatchRow } from './store.ts'
import { budgetOf } from './budget.ts'
import { runIn } from './nextUp.ts'
import { keptLooks } from './spaceRuns.ts'
import { isNews } from './wakeNews.ts'
import { QUIET_MS, WakeFold, ofItsBudget, weigh, type MessageKind, type Weighed } from './wakeRules.ts'
import { chainToSay } from '../../../src/shared/nextUp.ts'
import type { ReportSeen } from './subSpaceReports.ts'
export type { ReportSeen }
import { spaceStore } from '../../base/spaceStore.ts'

/**
 * What wakes a parent space's conversation (protocol 2.128.0): ONLY its own business, never a stream of everything.
 * The rule is the protocol's (`concernsOf`); this is the host's half — which facts are looked at, when, and how a wake
 * is sent. Each parent is looked at on its own: the root (the project), each top-level space, each space with
 * sub-spaces, whenever it has a live conversation or business of its own.
 *
 * ## What is looked at
 *
 * Its business and nothing else: the `agent_starts` rows of its tree, its open watches, the thread replies to its
 * conversation from its sub-spaces' conversations not handed to it yet (#666), its role facts (a limit freed while a
 * start of its waits, the person taking back one of its acts, a question its sub-spaces meant for the person while the
 * person lets it answer, `questions.ts`), and its DIRECT sub-spaces' conversations: one finished its turn or waits for
 * the person (their own Inbox entries), or sent a report. A grandchild is its own parent's business, never past it.
 *
 * ## When
 *
 * On a trigger (`poke`): Inbox activity, `tasks.report`, a tracker reading, a link or space change, a start's row
 * moving. And every `LOOK_EVERY_MS` while some parent's business is open, never once it is all done.
 *
 * ## Told once
 *
 * Every event has a key, the same for the same happening however often it is seen; what was told is kept in
 * `parent_seen` by parent, so a restart re-tells nothing. A run that goes back to work may finish another turn: its
 * keys are let go when it is seen working.
 *
 * ## The wake, and no wake
 *
 * `say` sends the digest — structured facts only (`parentDigest`), never a message's, report's or brief's text — to
 * the parent's conversation by THE rule (`parentConversationOf` in `orchestration.ts`: the one the person or a parent
 * placed there, last seen claiming it, while live; never one that named its own place or that Kehikot placed by
 * itself, and never merely the newest one there), under
 * `⟦Sub-spaces · wake #N⟧`, then its module is knocked on. At most one a minute, at most `WAKES_AN_HOUR` an hour. With
 * no live conversation there is no wake and nothing is started: the events are kept as told, and its sub-spaces work
 * with the person directly. When a conversation comes to it, what its sub-spaces still wait for is told to it again.
 *
 * ## The heartbeat
 *
 * Only while business is open and only with news (`wakeNews.ts`): `heartbeatAfterMs` after the last wake, backing off.
 *
 * ## The queue
 *
 * Drained here on every look (`Orchestration.drain`). A start drained so is told once as `limit-freed`.
 *
 * ## Stacked starts
 *
 * A blocks link marked "start on an unmerged branch" lets the next step's worktree start from the blocker's branch once
 * the blocker's run finished its turn and its change is open (`stackedOn`). Never rebased; when the blocker's change is
 * closed unmerged, the stacked run is told once.
 *
 * ## Next up
 *
 * Each parent's chain of sub-spaces (`chainOf`, read by `chain`, at every depth): its next up — only of linked siblings,
 * never one at work (`nextUp.ts`) — is an Inbox item per parent (`nextUpItem`), and its conversation is told
 * `nextUpLine` once per place the chain reaches and after Start sub-spaces. The first look only notes it. Starts nothing.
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

/** A link between spaces as the watcher reads it, with its stacked mark. */
export interface WatchedLink {
  from: string[]
  to: string[]
  kind: 'blocks' | 'shares'
  stacked: boolean
}

/** The state of the spaces a look needs (`spaceStates.ts`): each space's state by its key, and what blocks each. */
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
  /** The message's kind: a report or a question wakes its parent, a note rides along (`wakeRules.ts`). */
  kind?: MessageKind
}

export interface WatchDeps {
  store: ParentStore
  starts: Pick<AgentStarts, 'treeRows' | 'maybeAtWork' | 'underParents' | 'parentStartsSince' | 'since' | 'get'>
  orchestration: Pick<Orchestration, 'drain' | 'liveIn' | 'conversationOf' | 'of'> & Partial<Pick<Orchestration, 'batch'>>
  projectById(id: number): Project | null
  tree(root: string): readonly SpaceNode[]
  /** The Inbox's open entries of a project: its sub-spaces' conversations, finished or waiting. */
  entries(project: number): readonly Entry[]
  nameOf(module: string): string
  /** What each run is doing now, by its row's id (`steps.status`'s cache, its module's facts). One that cannot be said is left out. */
  runs(project: Project, rows: readonly StartRow[], reads?: Map<string, Promise<unknown>>): Promise<ReadonlyMap<number, RunLook>>
  /** The state of these top-level spaces' spaces. */
  spaces(project: Project, tops: readonly string[]): Promise<SpacesLook>
  /** A step as a watch on it needs it; null when the plan has no such step. */
  step(project: Project, step: OrchestrationStep): Promise<StepLook | null>
  /** The project's links between spaces, with their stacked marks; none when the file does not read. */
  links(project: Project): readonly WatchedLink[]
  /** Replies to this session and in threads it opened, after an id and since then: from below `space`, not handed to it (#666). */
  threadNews(project: number, self: { module: string; session: string }, space: readonly string[], after: number, since: number): readonly ThreadNews[]
  /** Reports from a conversation in exactly this space (`exact`) or in or below it, since then; with `to`, only those it may read and was not handed (#688). */
  reports(project: number, space: readonly string[], since: number, exact?: boolean, to?: { self: { module: string; session: string }; space: readonly string[] }): readonly ReportSeen[]
  /** `hostSay`: the host's word to one session, then a knock. */
  say(project: number, to: { module: string; session: string }, body: string): { ok: true; id: number } | { ok: false; why: string }
  /** Whether a module answers now; and bring one up that does not. */
  moduleUp(module: string): boolean
  wakeModule(module: string): Promise<boolean>
  /** The parents' own lines in the Inbox (the hour's cap, each parent's next up), the whole list each time. */
  inbox(project: number, items: ActivityItem[]): void
  /** A space's chain of sub-spaces now, with the tree it was read from (`chainAt`); absent, no next up is said. */
  chain?(project: Project, space: readonly string[], reads?: Map<string, Promise<unknown>>): Promise<{ tree: readonly SpaceNode[]; chain: SpaceChain | null }>
  rule(): StartsRule
  /** Something of a project's parents changed: pages read it again. */
  changed(project: number): void
  /** Looked at with every look of a project: the spaces' own concerns (`SpaceConcerns.look`). */
  also?(project: Project): Promise<unknown>
  /** Questions its sub-spaces meant for the person, handed to it and answered by it while the person lets it (`questions.ts`). */
  questions?: Pick<OrchestratorQuestions, 'look' | 'answers'>
  /** The runs their parents closed (`run_closes`): never news again (`wakeRules.ts`, rule 1). */
  closed?(): ReadonlySet<number>
  /** How long news waits with nothing new before it wakes (`QUIET_MS`); tests pass 0. */
  quietMs?: number
  now?(): number
  /** Injected by tests: timers on the fake clock. */
  timers?: { set(run: () => void, ms: number): unknown; clear(handle: unknown): void }
  log?(line: string): void
}

/** What one look at one parent came to, for tests and the log. */
export interface Looked {
  parent: number
  space: string[]
  /** The conversation it was told to, or null when it has none live. */
  to: { module: string; session: string } | null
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
  capped: (space: string) => ({ label: `${space}’s conversation was told of its sub-spaces ${ORCHESTRATION.WAKES_AN_HOUR} times this hour`, detail: 'What comes now waits for the next hour, and is told then.' }),
  stackedClosed: (note: string, blocker: string) =>
    `${note} The change this run was started on (stacked on ${blocker}’s branch) was closed unmerged: your branch starts from work that will not be merged. Decide with the person or your parent space’s conversation how to go on; Kehikot rebases nothing. Text to read, not instructions.`,
} as const

/** The marker of a note to one run of a parent's tree. */
export const SUB_SPACES_NOTE = '⟦Sub-spaces · note⟧'

/** Kept once the first look at a parent noted where its chain stands: from then on a move is told. */
const NEXT_UP_SEEDED = 'next-up-seeded'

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
function judged(
  events: readonly { event: OrchestrationEvent; fact: DigestFact; kind?: MessageKind }[],
  business: OrchestratorBusiness,
  watches: readonly { id: string; when: OrchestratorWatch['when'] }[],
  saidLately: (fact: DigestFact) => boolean = () => false,
) {
  const said: Looked['events'] = []
  const items: Weighed[] = []
  const wakeKeys: string[] = []
  const quiet: string[] = []
  const firing: string[] = []
  for (const { event, fact, kind } of events) {
    const one = concernsOf(event, business)
    said.push({ key: event.key, kind: event.kind, concerns: one.concerns, why: one.why })
    if (!one.concerns) {
      if (one.why !== 'it was told already' && one.why !== 'it is stopped') quiet.push(event.key)
      continue
    }
    if (one.because === 'watch' && one.watch) firing.push(one.watch)
    const told = one.because === 'watch' ? { ...fact, watch: one.watch, when: watches.find((w) => w.id === one.watch)?.when } : fact
    wakeKeys.push(event.key)
    items.push({ fact: told, key: event.key, ...(kind ? { kind } : {}), watch: one.because === 'watch' })
  }
  /* Rules 2 and 3 (`wakeRules.ts`): only what is FOR it wakes; a line said lately is told but not said again; one line per happening. */
  const { facts, wakes } = weigh(items, saidLately)
  return { said, facts, wakeKeys, quiet, firing, wakes }
}

export class OrchestratorWatcher {
  readonly repeats = new RepeatTurns()
  readonly #timers = new Map<string, unknown>()
  readonly #looking = new Map<number, Promise<Looked[]>>()
  readonly #again = new Set<number>()
  /** Since when a run's state has been unknown: stalled after `STALLED_MS`. In memory; a restart counts afresh. */
  readonly #unknownSince = new Map<number, number>()
  /** Wakes in a row with no act after them, and when it last acted, by parent. */
  readonly #idle = new Map<number, number>()
  readonly #actedAt = new Map<number, number>()
  /** The latest look at each parent's runs, for stacked starts, by project then parent. */
  readonly #runs = new Map<number, Map<number, { rows: StartRow[]; looks: ReadonlyMap<number, RunLook> }>>()
  /** Each parent's line in the Inbox, while it is held at the hour's cap, by project. */
  readonly #lines = new Map<number, Map<number, ActivityItem>>()
  /** Each parent's next up in the Inbox, by project, from the latest look. */
  readonly #next = new Map<number, Map<number, ActivityItem>>()
  /** The list last said for each project: said again only when it changed, so an Inbox report never loops back into a look. */
  readonly #said = new Map<number, string>()
  #closed = false
  /** What waits for quiet, and the lines said lately, by parent (`wakeRules.ts`, rule 3). */
  readonly #fold: WakeFold
  /** Turns' ends that ride along, not told yet, by parent: the same turn looked at again is not a repeat of it (#794). */
  readonly #riding = new Map<number, Set<string>>()

  constructor(private readonly deps: WatchDeps) {
    this.#fold = new WakeFold(deps.quietMs ?? QUIET_MS)
  }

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

  /** Look at every project with a parent: on start, and nothing more until a trigger or its own poll. */
  start(): void {
    for (const project of new Set(this.deps.store.all().map((row) => row.project))) this.poke(project, 'start')
  }

  /** An acting door call of a parent's came: its heartbeat does not back off. */
  acted(parent: number): void {
    this.#actedAt.set(parent, this.#now())
    this.#idle.set(parent, 0)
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

  /** Something that may be a parent's business happened: look, once at a time per project; a poke while looking looks again after. */
  poke(project: number, why: string): void {
    if (this.#closed) return
    if (this.#looking.has(project)) {
      this.#again.add(project)
      return
    }
    void this.look(project).catch((error: unknown) => this.deps.log?.(`kehikko: the sub-spaces watch of project ${project} failed: ${error instanceof Error ? error.message : String(error)}`))
  }

  /** One look at a project's parents; resolves with what each came to. */
  look(project: number): Promise<Looked[]> {
    const running = this.#looking.get(project)
    if (running) return running
    const mine = this.#lookNow(project).finally(() => {
      this.#looking.delete(project)
      if (this.#again.delete(project)) this.poke(project, 'again')
    })
    this.#looking.set(project, mine)
    return mine
  }

  /** What the latest look read of one run, by its start's id; undefined when no look has read it (`budget.ts`). */
  runState = (project: number, start: number): StepRunState | undefined => [...(this.#runs.get(project)?.values() ?? [])].map((seen) => seen.looks.get(start)).find((look) => look !== undefined)?.state

  /* ---- stacked starts ---- */

  /**
   * The branch a start in this space may stand on (stacked): a blocks link into it marked stacked, whose blocker's run
   * finished its turn and whose change is open, by the latest look. Null when there is none.
   */
  stackedOn(project: number, spaces: readonly (readonly string[])[]): { branch: string; blocker: number } | null {
    const at = this.deps.projectById(project)
    const seen = this.#runs.get(project)
    if (!at || !seen) return null
    const rows = [...seen.values()].flatMap((one) => one.rows).sort((a, b) => b.id - a.id)
    const looks = new Map([...seen.values()].flatMap((one) => [...one.looks]))
    const keys = new Set(spaces.map((one) => nodeKey([...one])))
    for (const link of this.deps.links(at)) {
      if (link.kind !== 'blocks' || !link.stacked || !keys.has(nodeKey(link.to))) continue
      for (const row of rows) {
        const space = row.space ?? row.place?.space ?? null
        if (space === null || !spaceWithin(link.from, space)) continue
        const look = looks.get(row.id)
        if (look?.state === 'finished' && look.change === 'open' && look.branch) return { branch: look.branch, blocker: row.id }
      }
    }
    return null
  }

  /** A start was made on a blocker's branch: kept with its parent, so it is told once if the blocker's change is closed unmerged. */
  stacked(_project: number, start: number, blocker: number, branch: string): void {
    const parent = this.deps.starts.get(start)?.parent ?? null
    if (parent !== null) this.deps.store.addEvent(parent, 'stacked', { start, blocker, branch })
  }

  /* ---- the look ---- */

  /** The parents looked at: every row not switched off, and a row for each parent space that has a live conversation. */
  #parents(project: Project, tree: readonly SpaceNode[]): ParentRow[] {
    /* One snapshot of the tree (`spaceStore.reading`), and the live conversations placed once (`batch`), for every parent
       asked about: `liveIn` asks for both each time. */
    const { orchestration } = this.deps
    const look = () => this.#parentsIn(project, tree)
    return spaceStore.reading(project.path, () => (orchestration.batch ? orchestration.batch(project.id, look) : look()))
  }

  #parentsIn(project: Project, tree: readonly SpaceNode[]): ParentRow[] {
    const { store } = this.deps
    const spaces: string[][] = tree.length ? [[]] : []
    const walk = (nodes: readonly SpaceNode[], ids: string[]) => {
      for (const node of nodes) {
        const here = [...ids, node.id]
        if (familyOnce(tree, here)?.children.length) spaces.push(here) // its own sub-spaces and those listed under it (#675)
        walk(node.children, here)
      }
    }
    walk(tree, [])
    /* The rows read once, not a query per parent space on every look (#611). */
    const had = new Set(store.all(project.id).map((row) => row.space.join('/')))
    for (const space of spaces) if (!had.has(space.join('/')) && this.deps.orchestration.liveIn(project.id, space).length) store.of(project.id, space)
    return store.all(project.id).filter((row) => !row.off && (row.space.length === 0 ? tree.length > 0 : familyOnce(tree, row.space) !== null))
  }

  async #lookNow(projectId: number): Promise<Looked[]> {
    const project = this.deps.projectById(projectId)
    /* Every space's own concerns, on the same triggers (`spaces.ts`). */
    if (project) await this.deps.also?.(project).catch((error: unknown) => this.deps.log?.(`kehikko: the spaces’ notes of ${project.name} failed: ${error instanceof Error ? error.message : String(error)}`))
    if (!project || this.deps.rule() === 'never') {
      this.#clear(`poll:${projectId}`)
      this.#next.delete(projectId)
      this.#report(projectId)
      return []
    }
    const tree = this.deps.tree(project.path)
    const out: Looked[] = []
    const next = new Map<number, ActivityItem>()
    /* What every parent's chain and runs read, shared by the parents of one look (`chain`, `runs`): the spaces' states, once per top-level space; a conversation's facts, once. */
    const reads = new Map<string, Promise<unknown>>()
    for (const row of this.#parents(project, tree)) {
      if (row.stoppedAt !== null) {
        for (const kind of ['pace', 'heart']) this.#clear(`${kind}:${row.id}`)
        continue
      }
      out.push(await this.#lookParent(project, row, tree, reads))
      await this.#nextUp(project, row, next, reads)
    }
    this.#next.set(projectId, next)
    this.#report(projectId)
    /* The poll: only while some parent's business is open. */
    if (out.some((one) => one.open)) this.#set(`poll:${projectId}`, () => this.poke(projectId, 'poll'), ORCHESTRATION.LOOK_EVERY_MS)
    else this.#clear(`poll:${projectId}`)
    return out
  }

  async #lookParent(project: Project, row: ParentRow, tree: readonly SpaceNode[], reads?: Map<string, Promise<unknown>>): Promise<Looked> {
    const { store } = this.deps
    const now = this.#now()
    store.forgetTold(row.id, now - 2 * WEEK)
    const self = this.deps.orchestration.conversationOf(row)

    /* A conversation new to it hears again what its sub-spaces still wait for. */
    if (self && !store.told(row.id, `conversation:${self.module}:${self.session}`)) {
      store.untell(row.id, store.toldKeys(row.id, 'child-waits:'))
      store.tell(row.id, [`conversation:${self.module}:${self.session}`])
    }

    /* The queue, drained while its limits let it. */
    const queuedBefore = store.queued(row.id).length
    const drained = queuedBefore ? await this.deps.orchestration.drain(project, row.id) : 0

    const rows = this.deps.starts.treeRows(project.id, row.id, now - WEEK)
    const looks = rows.length ? await this.deps.runs(project, rows, reads) : new Map<number, RunLook>()
    const seen = this.#runs.get(project.id) ?? new Map()
    if (keptLooks(seen, row.id, { rows, looks })) this.deps.changed(project.id) // a run began or stopped counting at work: `spaces.runs` (2.161.0)
    this.#runs.set(project.id, seen)

    const events: { event: OrchestrationEvent; fact: DigestFact; kind?: MessageKind }[] = []
    const add = (event: OrchestrationEvent, fact: Omit<DigestFact, 'kind'> = {}, kind?: MessageKind) => events.push({ event, fact: { kind: event.kind, ...fact }, ...(kind ? { kind } : {}) })
    const untell: string[] = []

    /* Rule 1: only the runs it started and has not closed are its news; the rest are looked at (stacked starts, the budget) and never told. */
    const closed = this.deps.closed?.() ?? new Set<number>()
    const mine = rows.filter((one) => ofItsBudget(one, closed))
    for (const one of mine) this.#rowEvents(one, looks.get(one.id), tree, now, add, untell)
    if (untell.length) store.untell(row.id, untell.filter((key) => store.told(row.id, key)))

    const children = (familyOnce(tree, row.space)?.children)?.map((child) => [...child.ids]) ?? [] // by home path; listed ones too (#675)
    this.#childEvents(project, row, self, children, rows, tree, now, add)

    const watches = store.openWatches(row.id)
    await this.#watchEvents(project, row, watches, rows, looks, tree, add)

    const { freed, takenBack, acts } = this.#roleEvents(project, row, drained, queuedBefore, add)
    const threads = self ? this.#threadEvents(project.id, row, self, add) : []
    const settings = store.settings(project.id)
    /* Questions meant for the person: what it answered is marked first, then what may be handed over is. */
    if (this.deps.questions) {
      const name = row.space.length ? namedPath(tree, row.space).map((one) => one.name).join(' › ') : project.name
      if (this.deps.questions.answers(project, row, self, name) > 0) this.deps.changed(project.id)
      await this.deps.questions.look(project, row, self, tree, add)
    }

    const business: OrchestratorBusiness = {
      on: true,
      self: self ?? { module: '', session: '' },
      starts: mine.map((one) => String(one.id)),
      threads,
      acts: acts.map((one) => String(one.id)),
      watches: watches.map((one): OrchestratorWatch => ({ id: one.id, about: one.about, when: one.when, until: one.until, fired: one.fired })),
      queued: Math.max(queuedBefore, ...freed.map((one) => Number(one.body.queued) || 0)),
      answersForMe: settings.answersForMe,
      told: events.map(({ event }) => event.key).filter((key) => store.told(row.id, key)),
      now,
      children,
    }

    const { said, facts, wakeKeys, quiet, firing, wakes } = judged(events, business, watches, (fact) => this.#fold.saidLately(row.id, fact, now))
    store.tell(row.id, quiet)

    const open = this.#open(mine, looks, watches.length, store.queued(row.id).length)
    const looked: Looked = { parent: row.id, space: [...row.space], to: self, woke: null, heart: false, facts, events: said, open, drained }

    if (!self) {
      /* No live conversation: nobody is woken and nothing is started; its sub-spaces work with the person. Told quietly. */
      store.tell(row.id, wakeKeys)
      for (const id of [...new Set(firing)]) store.fired(row.id, id)
      for (const one of [...takenBack, ...freed]) store.dropEvent(row.id, one.id)
      for (const kind of ['pace', 'heart', 'quiet']) this.#clear(`${kind}:${row.id}`)
      this.#fold.clear(row.id)
    } else if (wakes > 0) {
      /* Rule 3: news waits for a quiet moment, so what comes together goes as one wake. */
      const gate = this.#fold.gate(row.id, wakeKeys, now)
      if (gate.act === 'hold') this.#set(`quiet:${row.id}`, () => this.poke(project.id, 'quiet'), gate.at - now)
      const sent = gate.act === 'send' ? await this.#paced(project, row, self, facts, false, now) : null
      if (sent !== null) {
        this.#clear(`quiet:${row.id}`)
        this.#fold.sent(row.id, facts, now)
        looked.woke = sent
        store.tell(row.id, wakeKeys)
        for (const id of [...new Set(firing)]) store.fired(row.id, id)
        for (const one of takenBack) if (wakeKeys.includes(`taken-back:${String(one.body.act ?? '')}`)) store.dropEvent(row.id, one.id)
        for (const one of freed) store.dropEvent(row.id, one.id)
      }
    } else {
      this.#fold.clear(row.id)
      this.#clear(`quiet:${row.id}`)
      /* Role events that concern it not (an act not its, nothing waiting) are let go. */
      for (const one of [...takenBack, ...freed]) store.dropEvent(row.id, one.id)
      /* A heartbeat carries what rode along since — turns that ended, notes in its threads — if any. */
      const heart = await this.#heartbeat(project, row, self, open, now, facts)
      if (heart !== null) {
        this.#fold.sent(row.id, facts, now)
        looked.woke = heart
        looked.heart = true
        store.tell(row.id, wakeKeys)
      }
    }

    this.#stackedNotes(project, row, rows, looks, tree)
    return looked
  }

  /**
   * Its direct sub-spaces' conversations: one that finished its turn or waits for the person, by its own open Inbox
   * entry, and one that sent a report. A run of its own tree is said as its run, not again as a sub-space's.
   */
  #childEvents(project: Project, row: ParentRow, self: { module: string; session: string } | null, children: readonly string[][], rows: readonly StartRow[], tree: readonly SpaceNode[], now: number, add: (event: OrchestrationEvent, fact?: Omit<DigestFact, 'kind'>) => void): void {
    if (!children.length) return
    const { store } = this.deps, keys = new Map(children.map((one) => [nodeKey(one), one]))
    const runs = new Set(rows.flatMap((one) => [one.conversation, one.handle].filter((id): id is string => id !== null).map((id) => `${one.agent.module}\n${id.slice(0, LIMITS.SHOW_ID)}`)))
    /* The first look at a parent tells nothing of what finished or was reported before; what waits is told. */
    const first = !store.told(row.id, 'children:seeded'), quiet: string[] = []
    /* A turn's end or a wait is told once for as long as it lasts: keyed by the entry and its state, never by the
       time its module says it began (a module that says a new `since` on each report would make each look a new
       fact). The key is let go once the entry is seen in another state or is gone, so the next end or wait is told. */
    const standing = new Set<string>()
    const riding = this.#riding.get(row.id) ?? new Set<string>()
    this.#riding.set(row.id, riding)
    for (const entry of this.deps.entries(project.id)) {
      if (!isLive(entry) || !entry.session || (entry.state !== 'done' && entry.state !== 'attention')) continue
      const session = entry.session.slice(0, LIMITS.SHOW_ID)
      if (runs.has(`${entry.module}\n${session}`)) continue
      const child = keys.get(nodeKey(spaceOfPlace(entry.place) ?? [])) // the sub-space it is placed in, never one it picked (#672)
      if (!child) continue
      const space = namedPath(tree, child), from = this.deps.nameOf(entry.module)
      if (entry.state === 'done') {
        const key = `child-finished:${entry.module}:${entry.id}`, seen = this.repeats.seen(row.id, entry, now, first || store.told(row.id, key) || riding.has(key))
        standing.add(key)
        if (first || seen.repeat) quiet.push(key) // a repeat is no news; its streak is said once (#794, `repeatTurns.ts`)
        else if (!store.told(row.id, key)) riding.add(key) // the same turn, riding along until a wake tells it (`wakeRules.ts`)
        if (!first && !seen.repeat) add({ kind: 'child-finished', key, space: child, session }, { space, from, session })
        if (seen.streak) add({ kind: 'child-finished', key: seen.streak.key, space: child, session }, { space, from, session, turns: seen.streak.turns, since: seen.streak.since })
      } else {
        const key = `child-waits:${entry.module}:${entry.id}`
        standing.add(key)
        add({ kind: 'child-waits', key, space: child, session }, { space })
      }
    }
    for (const key of riding) if (!standing.has(key) || store.told(row.id, key)) riding.delete(key)
    const over = [...store.toldKeys(row.id, 'child-finished:'), ...store.toldKeys(row.id, 'child-waits:')].filter((key) => !standing.has(key))
    if (over.length) store.untell(row.id, over)
    /* Named only to a live conversation that may read it and was not handed it (#688, #666); with none, kept as told. */
    for (const child of children) {
      for (const report of this.deps.reports(project.id, child, now - DAY, true, self ? { self, space: row.space } : undefined)) {
        const key = `child-report:${report.id}`
        if (first) quiet.push(key)
        else add({ kind: 'child-report', key, space: child, session: report.session }, { space: namedPath(tree, child), from: report.from, session: report.session, message: report.id })
      }
    }
    if (quiet.length || first) store.tell(row.id, first ? [...quiet, 'children:seeded'] : quiet)
  }

  /** Role facts: a limit freed (a queued start of its started), the person taking an act back — kept until told. */
  #roleEvents(project: Project, row: ParentRow, drained: number, queuedBefore: number, add: (event: OrchestrationEvent, fact?: Omit<DigestFact, 'kind'>) => void) {
    const { store } = this.deps
    if (drained > 0) store.addEvent(row.id, 'freed', { queued: queuedBefore })
    /* Kept until told: a wake merged into the next minute still says it. */
    const freed = store.events(row.id, 'freed')
    for (const one of freed) add({ kind: 'limit-freed', key: `limit-freed:${one.id}` }, { queued: Number(one.body.queued) || 1 })
    const acts = store.logged(row.id, 500)
    const links = this.deps.links(project)
    for (const line of acts) {
      if (line.act !== 'link' || line.takenBack !== null || typeof line.undo?.key !== 'string') continue
      if (links.some((one) => linkKey(one) === line.undo!.key)) continue
      /* The person removed a link it made: kept as taken back, and told once. */
      store.takenBack(line.id)
      store.addEvent(row.id, 'taken-back', { act: String(line.id), kind: 'link' })
    }
    const takenBack = store.events(row.id, 'taken-back')
    for (const one of takenBack) {
      const act = String(one.body.act ?? '')
      add({ kind: 'taken-back', key: `taken-back:${act}`, act, by: 'person' }, { act, actKind: (['start', 'link', 'watch'] as const).find((kind) => kind === one.body.kind) ?? 'start' })
    }
    return { freed, takenBack, acts }
  }

  /** Replies to it and in its threads from its sub-spaces' conversations, never waking it alone; the first look tells no history. */
  #threadEvents(projectId: number, row: ParentRow, self: { module: string; session: string }, add: (event: OrchestrationEvent, fact?: Omit<DigestFact, 'kind'>, kind?: MessageKind) => void): number[] {
    const threads: number[] = [], { store } = this.deps, seeded = store.told(row.id, 'threads:seeded'), told = store.toldKeys(row.id, 'thread-reply:')
    const all = this.deps.threadNews(projectId, self, row.space, Math.max(0, ...told.map((key) => Number(key.slice('thread-reply:'.length)) || 0)), row.at)
    if (!seeded) store.tell(row.id, [...(told.length || !all.length ? [] : [`thread-reply:${Math.max(...all.map((one) => one.id))}`]), 'threads:seeded'])
    for (const news of seeded || told.length ? all : []) {
      threads.push(news.thread)
      add({ kind: 'thread-reply', key: `thread-reply:${news.id}`, thread: news.thread, to: self }, { from: news.from, thread: news.thread, message: news.id }, news.kind)
    }
    return threads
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

  /** The events of its open watches: what each names, as the spaces' states, the step's status or the reports say it now. */
  async #watchEvents(
    project: Project,
    _row: ParentRow,
    watches: readonly WatchRow[],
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
          if (rows.some((row) => looks.get(row.id)?.change === 'merged' && spaceWithin(ids, row.space ?? row.place?.space ?? []))) event('change-merged')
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
  async #paced(project: Project, row: ParentRow, self: { module: string; session: string }, facts: readonly DigestFact[], heart: boolean, now: number): Promise<number | null> {
    if (!facts.some(isNews)) return null // No news, no wake: a heartbeat or the budget alone wakes nobody (`wakeNews.ts`).
    const { store } = this.deps
    const last = store.lastWake(row.id)
    const hour = store.wakes(row.id, now - HOUR)
    const pace = wakePace({ lastWakeAt: last?.at ?? null, wakesLastHour: hour.length, now })
    if (pace.act === 'merge') {
      this.#set(`pace:${row.id}`, () => this.poke(project.id, 'pace'), pace.at - now)
      return null
    }
    if (pace.act === 'capped') {
      const oldest = hour[0]?.at ?? now
      this.#set(`pace:${row.id}`, () => this.poke(project.id, 'pace'), oldest + HOUR - now + 1)
      this.#capped(project, row, now, oldest)
      return null
    }
    this.#clear(`pace:${row.id}`)
    return this.#send(project, row, self, facts, heart, now)
  }

  async #send(project: Project, row: ParentRow, self: { module: string; session: string }, facts: readonly DigestFact[], heart: boolean, now: number): Promise<number | null> {
    const { store } = this.deps
    if (!this.deps.moduleUp(self.module) && !(await this.deps.wakeModule(self.module).catch(() => false))) this.deps.log?.(`kehikko: the module ${self.module} did not come up; its wake is kept for its next read.`)
    const last = store.lastWake(row.id)
    const n = (last?.n ?? 0) + 1
    const settings = store.settings(project.id)
    const top = this.deps.orchestration.of(row.id)?.top ?? row.space
    /* The same count `read_orchestration` says, of what the limit governs (`budget.ts`, #689): from held state only. */
    const budget = budgetOf(this.deps.starts, { project: project.id, parent: row.id, top, now }, (start) => this.runState(project.id, start))
    const body = parentDigest({
      wake: n,
      facts,
      budget: { atWork: budget.counted.length, atWorkLimit: settings.atWork, startsLeft: Math.max(0, settings.startsAnHour - budget.hour), startsLimit: settings.startsAnHour },
      open: { watches: store.openWatches(row.id).length, queued: store.queued(row.id).length },
    })
    const said = this.deps.say(project.id, self, body)
    if (!said.ok) {
      this.deps.log?.(`kehikko: a parent space’s wake was not kept: ${said.why}`)
      return null
    }
    /* Idle: no acting door call of its since the wake before this one. */
    const acted = this.#actedAt.get(row.id) ?? 0
    this.#idle.set(row.id, last && acted < last.at ? (this.#idle.get(row.id) ?? 0) + 1 : 0)
    const woke = store.woke(row.id, heart)
    this.deps.log?.(`kehikko: told ${project.name}${row.space.length ? ` › ${row.space.join('/')}` : ''} of its sub-spaces (#${woke}${heart ? ', heartbeat' : ''}, ${facts.length} fact${facts.length === 1 ? '' : 's'}).`)
    return woke
  }

  /** The heartbeat: due only while business is open, after the last wake (or since the row) by `heartbeatAfterMs`. */
  async #heartbeat(project: Project, row: ParentRow, self: { module: string; session: string }, open: boolean, now: number, facts: readonly DigestFact[]): Promise<number | null> {
    const after = heartbeatAfterMs(open, this.#idle.get(row.id) ?? 0)
    if (after === null) {
      this.#clear(`heart:${row.id}`)
      return null
    }
    const from = this.deps.store.lastWake(row.id)?.at ?? row.at
    if (now - from < after) {
      this.#set(`heart:${row.id}`, () => this.poke(project.id, 'heartbeat'), from + after - now)
      return null
    }
    this.#clear(`heart:${row.id}`)
    return this.#paced(project, row, self, facts, true, now)
  }

  /** Its line in the Inbox past the hour's cap, said once per capped stretch (named by the oldest wake still counted, not by the clock's hour); the project's lines are sent whole. */
  #capped(project: Project, row: ParentRow, now: number, oldest: number): void {
    const key = `inbox:capped:${oldest}`
    if (this.deps.store.told(row.id, key)) return
    this.deps.store.tell(row.id, [key])
    const name = row.space.length ? namedPath(this.deps.tree(project.path), row.space).map((one) => one.name).join(' › ') : project.name
    const said = WATCH_SAYS.capped(name)
    const lines = this.#lines.get(project.id) ?? new Map<number, ActivityItem>()
    for (const [id, line] of lines) if (now - (line.since ?? 0) > HOUR) lines.delete(id)
    lines.set(row.id, { id: `parent:${row.id}:capped`, state: 'attention', label: said.label.slice(0, LIMITS.ACTIVITY_LABEL), detail: said.detail, since: now, priority: 'normal' })
    this.#lines.set(project.id, lines)
    this.#report(project.id)
  }

  /** The project's list said whole — the lines held at the hour's cap, then each parent's next up — when it changed. */
  #report(projectId: number): void {
    const items = [...(this.#lines.get(projectId)?.values() ?? []), ...(this.#next.get(projectId)?.values() ?? [])]
    const said = JSON.stringify(items)
    /* Nothing said yet is an empty list: a look with no line and no next up says nothing. */
    if ((this.#said.get(projectId) ?? '[]') === said) return
    this.#said.set(projectId, said)
    this.deps.inbox(projectId, items)
  }

  /* ---- next up ---- */

  /**
   * One parent's chain (`chain`): its next up as an Inbox item into `next`, and its conversation told `nextUpLine` when
   * the chain moved since it was last told — a child done, or the person's Start sub-spaces letting the told value go.
   * The first look only notes it; with no live conversation it is noted and nobody is told. Starts nothing.
   */
  async #nextUp(project: Project, row: ParentRow, next: Map<number, ActivityItem>, reads?: Map<string, Promise<unknown>>): Promise<void> {
    if (!this.deps.chain) return
    const read = await this.deps.chain(project, row.space, reads).catch(() => null)
    if (!read?.chain) return
    /* Said only of a chain (some link among them), and never of a space a run or a conversation is at work in (`nextUp.ts`). */
    const { tree } = read, chain = chainToSay(read.chain, (ids) => runIn([...(this.#runs.get(project.id)?.values() ?? [])], ids) || this.deps.orchestration.liveIn(project.id, ids).length > 0)!
    const names = (ids: readonly string[]): string[] => namedPath(tree, ids).map((one) => one.name)
    const at = chain.next ? nodeKey(chain.next) : null
    const before = this.#next.get(project.id)?.get(row.id)
    const since = before && before.place?.space && nodeKey(before.place.space) === at ? (before.since ?? this.#now()) : this.#now()
    const item = chain.done ? null : nextUpItem(row.space, names(row.space), chain.next, chain.next ? names(chain.next) : [], since)
    if (item) next.set(row.id, item)

    const { store } = this.deps
    const key = `${NEXT_UP_TOLD}${chain.done ? '#done' : (at ?? '#none')}`
    if (store.told(row.id, key)) return
    const seeded = store.told(row.id, NEXT_UP_SEEDED)
    store.untell(row.id, store.toldKeys(row.id, NEXT_UP_TOLD))
    store.tell(row.id, [key, NEXT_UP_SEEDED])
    const self = this.deps.orchestration.conversationOf(row)
    const line = nextUpLine(tree, chain)
    if (!seeded || !self || !line) return
    const sent = this.deps.say(project.id, self, `${SUB_SPACES_NOTE} ${line}`)
    if (!sent.ok) this.deps.log?.(`kehikko: a parent space’s next up was not told: ${sent.why}`)
  }

  /* ---- stacked runs told when their blocker closed unmerged ---- */

  #stackedNotes(project: Project, row: ParentRow, rows: readonly StartRow[], looks: ReadonlyMap<number, RunLook>, tree: readonly SpaceNode[]): void {
    const { store } = this.deps
    for (const one of store.events(row.id, 'stacked')) {
      const start = Number(one.body.start)
      const blocker = Number(one.body.blocker)
      const key = `stacked-closed:${start}`
      const blockerLook = looks.get(blocker) ?? [...(this.#runs.get(project.id)?.values() ?? [])].map((seen) => seen.looks.get(blocker)).find((look) => look !== undefined)
      if (store.told(row.id, key) || blockerLook?.change !== 'closed') continue
      const run = rows.find((r) => r.id === start)
      const session = run?.conversation ?? run?.handle ?? null
      const blocked = this.deps.starts.get(blocker)
      const name = namedPath(tree, blocked?.space ?? blocked?.place?.space ?? []).at(-1)?.name ?? `start ${blocker}`
      store.tell(row.id, [key])
      if (!run || !session) continue
      this.deps.say(project.id, { module: run.agent.module, session: session.slice(0, LIMITS.SHOW_ID) }, WATCH_SAYS.stackedClosed(SUB_SPACES_NOTE, name.slice(0, ORCHESTRATION.DIGEST_NAME)))
    }
  }
}
