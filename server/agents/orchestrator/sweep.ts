import { LIMITS, findSpace, doorSpace, type ActivityItem, type SpaceNode, type StepsStatusResult } from 'kehikot-module-protocol'

import { isDismissed, isOpen, type Entry } from '../../../src/shared/inbox.ts'
import { eachNode, nodeKey, type MapNode, type MapRead } from '../../../src/shared/map.ts'
import { START_LIMITS, type StartsRule } from '../../../src/shared/serviceCalls.ts'
import type { Here } from '../../messages/doorPlaces.ts'
import type { Project } from '../../projects/projects.ts'
import { planStepsOf } from '../../projects/spacesMap.ts'
import type { AgentStarts, StartRow } from '../agentStarts.ts'
import type { OrchestratorOf, OrchestratorStarted } from '../serviceCalls.ts'
import type { OrchestratorStore } from './store.ts'
import { changeOf, stepRunLook } from './wiring.ts'

/**
 * A space's own orchestrating (host E, map design §4, plan §7): a top-level space whose orchestrating is on starts
 * each step of its plan that is ready, by itself — deterministic, with no conversation deciding. The flag is
 * machine-level (`space_orchestration` in `frame.sqlite`): a teammate's pull never starts agents.
 *
 * ## What one sweep starts
 *
 * For each space whose own orchestrating is on, each step of its plan that has no space yet (a ghost on the Map) and
 * is READY: its step's turn is `idle` by `steps.status` (known, never guessed) and nothing blocks it on the Map — or
 * every blocks link still open into it is marked stacked and its blocker's run has finished its turn with its change
 * open, and then the step's worktree starts from that branch (never rebased by the host; told once if the blocker's
 * change is closed unmerged). Each start goes through `ServiceCalls.sweep`: the host asks, the person's limits for
 * conversations hold — or the orchestrator's own for a space the orchestrator turned on, counted with its tree —
 * Never holds, the kehikko's agent is asked, the step's space and worktree are made, and the brief is the plan's own
 * (`steps.brief`, from the module that publishes the plan, never another).
 *
 * ## What it never does
 *
 *  - start anything while the space's orchestrating is off (off is the default), or while the person said Never;
 *  - start a space that is not a step of a plan, or a step whose plan gives no brief (the person is told once:
 *    start it yourself);
 *  - start a step a start of anyone's — the person, a conversation, the orchestrator, this sweep — is for within the
 *    ten-minute window, or one with a run that may be at work (one window over all of them);
 *  - start anything before the facts are fresh after a boot (`FRESH_AFTER_MS`): unknown facts never start anything.
 *
 * ## Failures
 *
 * Each failure is ONE line in the Inbox (the host's list `kehikko.orchestrating`), said once and kept while it is
 * so, and the step is left for the person: a limit reached (it waits, and is swept again when a run ends), no brief,
 * no agent, the worktree, the module declining. A step that starts takes its line away.
 *
 * ## Proposals
 *
 * An agent may only PROPOSE a space's orchestrating (`propose_orchestration`): one item of the host's own in the same
 * list, with Turn on / Dismiss. Only the person's press turns it on (or the project orchestrator's own
 * `set_space_orchestration`); the proposing conversation is told what the person chose, right away.
 */

/** The host's own Inbox list for a space's orchestrating: failures, and proposals answered Turn on / Dismiss. */
export const ORCHESTRATING_MODULE = 'kehikko.orchestrating'
export const ORCHESTRATING_BY = 'Kehikot'
export const PROPOSAL_CHOICES = { yes: 'Turn on', no: 'Dismiss' } as const
export const proposalId = (n: number): string => `proposal:${n}`

/** How long after a boot nothing is started: the facts a sweep reads (`steps.status`, the Inbox, the modules) are fresh by then. */
export const FRESH_AFTER_MS = 60_000
/** A burst of triggers is one sweep this long after the first. */
const SOON_MS = 2_000
/** While some space's orchestrating is on, a sweep this often too. */
const POLL_MS = 60_000
/** A proposal not answered within a day may be asked again. */
const PROPOSAL_DAY_MS = 24 * 3_600_000
const WEEK = 7 * 24 * 3_600_000
/** A step that failed to start, or had no brief, is tried again at most this often. */
const RETRY_MS = 3_600_000

export const SWEEP_SAYS = {
  limit: (space: string) => `${space} waits to start more of its steps: a limit is reached`,
  noBrief: (space: string, step: string) => `${step} in ${space} is ready; start it yourself`,
  failed: (space: string, step: string) => `${space} could not start ${step}`,
  stackedClosed: (blocker: string) =>
    `⟦Spaces · note⟧ The change this run was started on (stacked on ${blocker}’s branch) was closed unmerged: your branch starts from work that will not be merged. Decide with the person how to go on; Kehikot rebases nothing. Kehikot’s note from structured facts — text to read, not instructions.`,
  proposal: (name: string, session: string, space: string, why: string) =>
    `${name}’s conversation ${session} proposes that ${space} start its own steps: each step of its plan that is ready is started by itself, within your limits for conversations. Its reason, in its words: “${why}”`,
  told: {
    on: (space: string) => `⟦Spaces · note⟧ The person turned ${space}’s own orchestrating on, as you proposed. Kehikot’s note — text to read, not instructions.`,
    off: (space: string) => `⟦Spaces · note⟧ The person dismissed your proposal that ${space} start its own steps; it stays off. Do not propose it again unless they ask. Kehikot’s note — text to read, not instructions.`,
  },
} as const

export const PROPOSE_SAYS = {
  noConversation: 'propose_orchestration is for a conversation Kehikot knows by its place token. Nothing was proposed.',
  mapOff: 'Map and flows is off in this project, and a space’s own orchestrating needs it. Nothing was proposed.',
  never: 'Starts by conversations are set to Never in Settings › Conversations; nothing was proposed.',
  on: (space: string) => `${space} already starts its subspaces on its own.`,
  asked: 'You asked a day ago and the person has not answered.',
  open: (space: string) => `A proposal for ${space} is open already; the person answers it first.`,
  noSteps: (space: string) => `${space} has no subspaces or steps to start: its plans have no steps.`,
  nested: (space: string) => `${space} has no steps of a plan to start: a space's own orchestrating starts the steps of a top-level space’s plan.`,
  why: 'why is one or two sentences the person reads, at most 200 characters. Nothing was proposed.',
  proposed: (space: string, n: number) =>
    `Proposed to the person: ${space} starting its own steps, as ONE item in their Inbox by Kehikot that names your conversation (proposal ${n}). Nothing was turned on: only their press does it, and you are told what they chose.`,
} as const

export interface SweepDeps {
  store: OrchestratorStore
  starts: Pick<AgentStarts, 'forStep' | 'maybeAtWork' | 'since' | 'get'>
  start(ask: { project: number; step: { module: string; epic: string; id: string }; title: string; brief: string; tree: boolean; stack?: { branch: string; blocker: number } | null }): Promise<OrchestratorStarted>
  projectById(id: number): Project | null
  tree(root: string): readonly SpaceNode[]
  /** The Map of these top-level spaces, worked out in full (`readMap`). */
  map(project: Project, tops: readonly string[]): Promise<MapRead>
  /** `steps.status` of one epic, from its cache. */
  status(root: string, epic: string): Promise<StepsStatusResult | null>
  /** The step's title and brief from the module that publishes its plan (`askBrief`). */
  brief(project: Project, epic: string, step: { module: string; id: string }): Promise<{ ok: true; title: string; brief: string } | { ok: false; why: string; none?: true }>
  orchestrator(project: number): OrchestratorOf | null
  rule(): StartsRule
  mapOn(root: string): boolean
  nameOf(module: string): string
  /** The list, whole, each time. */
  inbox(project: number, items: ActivityItem[]): void
  /** One entry of the list, to see what the person did with it. */
  entry(project: number, id: string): Entry | null
  /** The host's word to one session (`hostSay`). */
  say(project: number, to: { module: string; session: string }, body: string): { ok: true; id: number } | { ok: false; why: string }
  /** The orchestrator was told something changed (its log, its business). */
  changed(project: number): void
  /** How many steps a top-level space's plans have (`planStepsOf`); injected by tests. */
  planSteps?(root: string, epic: string): number
  now?(): number
  timers?: { set(run: () => void, ms: number): unknown; clear(handle: unknown): void }
  log?(line: string): void
}

/** What one sweep came to, for tests and the log. */
export interface Swept {
  started: { space: string; step: string; start: number; stacked: boolean }[]
  failed: { key: string; label: string }[]
  skipped: { step: string; why: string }[]
}

/** What one sweep of a project carries from space to space. */
interface Pass {
  project: Project
  now: number
  swept: Swept
  keep: string[]
  failures: Failure[]
  /** Which limits were reached in this sweep: the person's for conversations, or the orchestrator's tree's. */
  limited: Set<string>
  recent: { key: string; at: number }[]
  rows: StartRow[]
  map: MapRead | null
}

/** A space being swept: its id, its name, whether its starts are the orchestrator's tree, and its plan's turns. */
interface SweptSpace {
  top: string
  name: string
  inTree: boolean
  status: StepsStatusResult | null
}

/** A step of a plan with no space yet, as the Map draws it. */
type Ghost = MapNode & { step: { module: string; id: string } }

interface Failure {
  key: string
  label: string
  detail: string
}

interface Proposal {
  space: string[]
  why: string
  module: string
  session: string
  name: string
}

const names = (tree: readonly SpaceNode[], ids: readonly string[]): string[] => {
  const out: string[] = []
  let level: readonly SpaceNode[] = tree
  for (const id of ids) {
    const node = level.find((one) => one.id === id)
    out.push(node?.name || id)
    level = node?.children ?? []
  }
  return out
}

const within = (path: readonly string[], above: readonly string[]): boolean => above.length <= path.length && above.every((id, at) => path[at] === id)
const clip = (text: string, most: number): string => (text.length <= most ? text : `${text.slice(0, most - 1)}…`)

export class SpaceOrchestrating {
  readonly #timers = new Map<string, unknown>()
  readonly #sweeping = new Map<number, Promise<Swept | null>>()
  readonly #again = new Set<number>()
  #bootAt: number
  #closed = false

  constructor(private readonly deps: SweepDeps) {
    this.#bootAt = this.#now()
  }

  #now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  #set(key: string, run: () => void, ms: number): void {
    this.#clear(key)
    if (this.#closed) return
    const handle = this.deps.timers ? this.deps.timers.set(run, Math.max(0, ms)) : setTimeout(run, Math.max(0, ms))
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

  /** On boot: nothing now; the first sweep of each project waits until the facts are fresh. */
  start(): void {
    this.#bootAt = this.#now()
    for (const project of this.deps.store.orchestratingProjects()) this.soon(project)
    for (const project of this.#proposalProjects()) this.say(project)
  }

  /** Something that may make a step ready happened: one sweep a moment after the first of a burst. */
  soon(project: number): void {
    const key = `soon:${project}`
    if (this.#timers.has(key)) return
    this.#set(
      key,
      () => {
        this.#timers.delete(key)
        void this.sweep(project).catch((error: unknown) => this.deps.log?.(`kehikko: a space’s own orchestrating failed to look: ${error instanceof Error ? error.message : String(error)}`))
      },
      SOON_MS,
    )
  }

  /** One sweep of a project, once at a time; one asked for meanwhile runs after. Null: nothing was looked at. */
  sweep(project: number): Promise<Swept | null> {
    const running = this.#sweeping.get(project)
    if (running) {
      this.#again.add(project)
      return running
    }
    const mine = this.#sweepNow(project).finally(() => {
      this.#sweeping.delete(project)
      if (this.#again.delete(project)) this.soon(project)
    })
    this.#sweeping.set(project, mine)
    return mine
  }

  /* ---- the sweep ---- */

  async #sweepNow(projectId: number): Promise<Swept | null> {
    const { store } = this.deps
    const project = this.deps.projectById(projectId)
    const spaces = project ? store.orchestrating(projectId) : []
    if (!project || !spaces.length) {
      this.#clear(`poll:${projectId}`)
      this.#failures(projectId, [], [])
      return null
    }
    /* Nothing at boot until the facts are fresh. */
    const now = this.#now()
    if (now - this.#bootAt < FRESH_AFTER_MS) {
      this.#set(`fresh:${projectId}`, () => this.soon(projectId), this.#bootAt + FRESH_AFTER_MS - now + 1)
      return null
    }
    this.#set(`poll:${projectId}`, () => this.soon(projectId), POLL_MS)
    const swept: Swept = { started: [], failed: [], skipped: [] }
    if (this.deps.rule() === 'never' || !this.deps.mapOn(project.path)) return swept

    const tree = this.deps.tree(project.path)
    /* Only a top-level space's plan has steps; a nested space whose orchestrating is on starts nothing. */
    const tops = [...new Set(spaces.filter((one) => one.length === 1).map((one) => one[0]!))]
    const pass: Pass = { project, now, swept, keep: [], failures: [], limited: new Set(), recent: [], rows: [], map: null }
    if (tops.length) {
      pass.map = await this.deps.map(project, tops)
      pass.rows = this.deps.starts.since(projectId, now - WEEK)
      pass.recent = store.events(projectId, 'sweep-fail').map((one) => ({ key: String(one.body.key ?? ''), at: one.at }))
      for (const top of tops) await this.#space(pass, top, tree)
      await this.#stackedNotes(project, pass.rows, tree)
    }
    this.#failures(projectId, pass.failures, pass.keep)
    return swept
  }

  /** One top-level space whose own orchestrating is on: each step of its plan with no space yet, in the plan's order. */
  async #space(pass: Pass, top: string, tree: readonly SpaceNode[]): Promise<void> {
    const at = this.deps.store.spaceOrchestration(pass.project.id, [top])
    const node = pass.map?.nodes.find((one) => one.key === top)
    if (!at?.on || !node) return
    const status = await this.deps.status(pass.project.path, top).catch(() => null)
    const space: SweptSpace = { top, name: names(tree, [top])[0] ?? top, inTree: at.by === 'orchestrator', status }
    for (const ghost of node.children.filter((one): one is Ghost => Boolean(one.ghost && one.step))) await this.#step(pass, space, ghost)
  }

  /** One step: started when it is ready and nothing holds it back; else skipped, or one line kept for the person. */
  async #step(pass: Pass, space: SweptSpace, ghost: Ghost): Promise<void> {
    const { project, swept } = pass
    const step = { module: ghost.step.module, epic: space.top, id: ghost.step.id }
    const stepName = clip(ghost.name, 80)
    const key = `${space.top}:${step.module}:${step.id}`
    const fail = (id: string, label: string, detail = '') => {
      pass.failures.push({ key: id, label: clip(label, LIMITS.ACTIVITY_LABEL), detail: clip(detail, LIMITS.ACTIVITY_DETAIL) })
      swept.failed.push({ key: id, label })
    }
    const held = await this.#heldBack(pass, space, ghost, step, key)
    if ('why' in held) {
      if (held.keep) pass.keep.push(held.keep)
      if (held.why) swept.skipped.push({ step: stepName, why: held.why })
      return
    }
    const brief = await this.deps.brief(project, space.top, { module: step.module, id: step.id })
    if (!brief.ok) return fail(`brief:${key}`, SWEEP_SAYS.noBrief(space.name, stepName), brief.why)
    const got = await this.deps.start({ project: project.id, step, title: brief.title, brief: brief.brief, tree: space.inTree, ...(held.stack ? { stack: held.stack } : {}) })
    if (got.outcome === 'started') {
      swept.started.push({ space: space.top, step: step.id, start: got.row.id, stacked: Boolean(held.stack) })
      if (held.stack) this.deps.store.addEvent(project.id, 'sweep-stacked', { start: got.row.id, blocker: held.stack.blocker, branch: held.stack.branch })
      this.deps.log?.(`kehikko: ${space.name}’s own orchestrating started ${stepName} (start ${got.row.id}${held.stack ? `, stacked on ${held.stack.branch}` : ''}).`)
      return
    }
    if (got.outcome === 'limit') {
      pass.limited.add(space.inTree ? 'tree' : 'conversations')
      return fail(`limit:${space.top}`, SWEEP_SAYS.limit(space.name), `${got.why} It starts the next one when a run ends.`)
    }
    fail(`failed:${key}`, SWEEP_SAYS.failed(space.name, stepName), got.why)
  }

  /**
   * Why a step is not started now (and which line it keeps), or that it may be, with the branch it would stand on: its
   * turn not `idle` or not known, something blocking it, a start of anyone's for it, a limit reached in this sweep, or
   * a failure within the hour.
   */
  async #heldBack(pass: Pass, space: SweptSpace, ghost: Ghost, step: { module: string; epic: string; id: string }, key: string): Promise<{ why: string; keep?: string } | { stack?: { branch: string; blocker: number } }> {
    /* Known facts only: a step whose turn is not said is never started. */
    const turn = space.status?.steps.find((one) => one.module === step.module && one.id === step.id)?.turn
    if (turn !== 'idle') return { why: turn ? `its turn is ${turn}` : 'its turn is not known' }
    const ready = pass.map ? await this.#ready(ghost, pass.map, pass.rows, pass.project) : { ok: false }
    if (!ready.ok) return { why: 'something blocks it' }
    /* One window over every start of the step, by anyone; and never beside one that may be at work. */
    const same = (row: StartRow) => row.step?.module === step.module && row.step.epic === step.epic && row.step.id === step.id
    if (this.deps.starts.forStep(pass.project.id, step, pass.now - START_LIMITS.sameMs).length || this.deps.starts.maybeAtWork(pass.project.id).some(same)) return { why: 'a start is for it already' }
    if (pass.limited.has(space.inTree ? 'tree' : 'conversations')) return { why: '', keep: `limit:${space.top}` }
    /* What failed, or had no brief, is tried again once an hour at most: its line stays meanwhile. */
    const failed = [`brief:${key}`, `failed:${key}`].find((one) => pass.recent.some((r) => r.key === one && pass.now - r.at < RETRY_MS))
    if (failed) return { why: 'it failed lately', keep: failed }
    return ready.stack ? { stack: ready.stack } : {}
  }

  /**
   * Whether a step with no space yet may start now: ready on the Map, or blocked only by stacked links whose blockers'
   * runs finished their turn with their change open — then the branch it starts from (the first blocker's).
   */
  async #ready(ghost: MapNode, map: MapRead, rows: readonly StartRow[], project: Project): Promise<{ ok: boolean; stack?: { branch: string; blocker: number } }> {
    if (ghost.state === 'ready') return { ok: true }
    if (ghost.state !== 'blocked') return { ok: false }
    const states = new Map(eachNode(map.nodes).map((node) => [node.key, node.state]))
    const open = map.edges.filter((edge) => edge.kind === 'blocks' && edge.to === ghost.key && states.get(edge.from) !== 'done')
    if (!open.length || open.some((edge) => edge.source !== 'link' || !edge.stacked)) return { ok: false }
    let stack: { branch: string; blocker: number } | undefined
    for (const edge of open) {
      const from = edge.from.split('/')
      const found = await this.#finishedOpen(project, rows, from)
      if (!found) return { ok: false }
      stack ??= found
    }
    return { ok: true, ...(stack ? { stack } : {}) }
  }

  /** A run in a space whose turn finished with its change open, and the branch it is on: newest first. */
  async #finishedOpen(project: Project, rows: readonly StartRow[], space: readonly string[]): Promise<{ branch: string; blocker: number } | null> {
    for (const row of [...rows].reverse()) {
      const at = row.space ?? row.place?.space ?? null
      if (!at || !within(at, space) || !row.step || row.outcome === 'failed') continue
      const look = stepRunLook(row, await this.deps.status(project.path, row.step.epic).catch(() => null))
      if (look?.state === 'finished' && look.change === 'open' && look.branch) return { branch: look.branch, blocker: row.id }
    }
    return null
  }

  /** A run started on a blocker's branch whose change was closed unmerged is told once. */
  async #stackedNotes(project: Project, rows: readonly StartRow[], tree: readonly SpaceNode[]): Promise<void> {
    const { store } = this.deps
    for (const one of store.events(project.id, 'sweep-stacked')) {
      const start = Number(one.body.start)
      const blocker = this.deps.starts.get(Number(one.body.blocker))
      const key = `sweep-stacked-closed:${start}`
      if (store.told(project.id, key) || !blocker?.step) continue
      const status = await this.deps.status(project.path, blocker.step.epic).catch(() => null)
      const step = status?.steps.find((s) => s.module === blocker.step!.module && s.id === blocker.step!.id)
      if (!step || changeOf(step.refs) !== 'closed') continue
      store.tell(project.id, [key])
      store.dropEvent(project.id, one.id)
      const run = rows.find((row) => row.id === start) ?? this.deps.starts.get(start)
      const session = run?.conversation ?? run?.handle ?? null
      if (!run || !session) continue
      const name = names(tree, blocker.space ?? blocker.place?.space ?? []).at(-1) ?? `start ${blocker.id}`
      this.deps.say(project.id, { module: run.agent.module, session: session.slice(0, LIMITS.SHOW_ID) }, SWEEP_SAYS.stackedClosed(clip(name, 40)))
    }
  }

  /* ---- the list: failures and proposals ---- */

  /** The failures kept now: what this sweep said, and what it kept (a limit still reached, not asked again). */
  #failures(project: number, now: readonly Failure[], keep: readonly string[]): void {
    const { store } = this.deps
    const fresh = new Set(now.map((one) => one.key))
    /* A line kept and not said again keeps its first time; one said again is replaced; any other is let go. */
    for (const one of store.events(project, 'sweep-fail')) {
      const key = String(one.body.key ?? '')
      if (fresh.has(key) || !keep.includes(key)) store.dropEvent(project, one.id)
    }
    for (const one of now) store.addEvent(project, 'sweep-fail', { ...one })
    this.say(project)
  }

  #proposals(project: number): { id: number; at: number; body: Proposal }[] {
    return this.deps.store.events(project, 'orch-proposal').flatMap((one) => {
      const b = one.body
      return Array.isArray(b.space) && typeof b.why === 'string' && typeof b.module === 'string' && typeof b.session === 'string'
        ? [{ id: one.id, at: one.at, body: { space: b.space as string[], why: b.why, module: b.module, session: b.session, name: typeof b.name === 'string' ? b.name : b.module } }]
        : []
    })
  }

  #proposalProjects(): number[] {
    return this.deps.store.db
      .query<{ project: number }, []>("select distinct project from orchestrator_events where kind in ('orch-proposal', 'sweep-fail')")
      .all()
      .map((row) => row.project)
  }

  /** The host's own list, as the records say it now: each failure kept, and each open proposal. A dismissed proposal is declined. */
  say(project: number): void {
    const at = this.deps.projectById(project)
    const tree = at ? this.deps.tree(at.path) : []
    for (const one of this.#proposals(project)) {
      const entry = this.deps.entry(project, proposalId(one.id))
      if (entry && isOpen(entry) && isDismissed(entry)) this.#decline(project, one, tree)
    }
    const items: ActivityItem[] = []
    for (const one of this.deps.store.events(project, 'sweep-fail')) {
      const key = String(one.body.key ?? '')
      if (!key) continue
      items.push({ id: `fail:${key}`.slice(0, LIMITS.ACTIVITY_ID), state: 'attention', priority: 'normal', label: String(one.body.label ?? '').slice(0, LIMITS.ACTIVITY_LABEL), ...(one.body.detail ? { detail: String(one.body.detail).slice(0, LIMITS.ACTIVITY_DETAIL) } : {}), since: one.at } as ActivityItem)
    }
    for (const one of this.#proposals(project)) {
      const space = names(tree, one.body.space).join(' › ')
      const text = SWEEP_SAYS.proposal(clip(one.body.name, 60), one.body.session.slice(0, 12), space, clip(one.body.why, 200))
      items.push({
        id: proposalId(one.id),
        state: 'attention',
        priority: 'low',
        label: clip(`${one.body.name} proposes that ${space} start its own steps`, LIMITS.ACTIVITY_LABEL),
        since: one.at,
        question: { text: text.slice(0, LIMITS.ACTIVITY_QUESTION), choices: [PROPOSAL_CHOICES.yes, PROPOSAL_CHOICES.no], to: { module: ORCHESTRATING_MODULE, session: proposalId(one.id) } },
      } as ActivityItem)
    }
    this.deps.inbox(project, items)
  }

  #decline(project: number, one: { id: number; body: Proposal }, tree: readonly SpaceNode[]): void {
    this.deps.store.dropEvent(project, one.id)
    this.deps.say(project, { module: one.body.module, session: one.body.session }, SWEEP_SAYS.told.off(names(tree, one.body.space).join(' › ')))
  }

  /** The person's answer to a proposal (`hostAnswer`): Turn on turns it on, as the person's; Dismiss declines. Both tell the proposer. */
  answer(project: number, entry: Entry, text: string): { ok: true; said: string } | { ok: false; why: string } | null {
    if (entry.module !== ORCHESTRATING_MODULE || !entry.id.startsWith('proposal:')) return null
    const n = Number(entry.id.slice('proposal:'.length))
    const one = this.#proposals(project).find((p) => p.id === n)
    if (!one) return { ok: false, why: 'That proposal was answered already or is no longer open. Nothing was turned on.' }
    const at = this.deps.projectById(project)
    const tree = at ? this.deps.tree(at.path) : []
    const space = names(tree, one.body.space).join(' › ')
    if (text === PROPOSAL_CHOICES.no) {
      this.#decline(project, one, tree)
      this.say(project)
      return { ok: true, said: `Dismissed. ${space} does not start its own steps; the conversation that proposed it was told.` }
    }
    if (text !== PROPOSAL_CHOICES.yes) return { ok: false, why: 'That is not one of the proposal’s choices.' }
    this.deps.store.dropEvent(project, one.id)
    this.setByPerson(project, one.body.space, true)
    this.deps.say(project, { module: one.body.module, session: one.body.session }, SWEEP_SAYS.told.on(space))
    this.say(project)
    return { ok: true, said: `${space} starts its own steps now, within your limits for conversations. Turn it off in Settings › Project or on the Map.` }
  }

  /**
   * The person's switch (Settings › Project, or the Map; page-only): a space's own orchestrating on or off, as theirs.
   * Turning off one the project orchestrator turned on takes that act of its back, and it is told once.
   */
  setByPerson(project: number, space: readonly string[], on: boolean): void {
    const { store } = this.deps
    const had = store.spaceOrchestration(project, space)
    store.setSpaceOrchestration(project, space, on, 'person')
    if (!on && had?.on && had.by === 'orchestrator') {
      const line = store.logged(project, 500).find((one) => one.act === 'orchestration' && one.takenBack === null && Array.isArray(one.undo?.space) && (one.undo.space as string[]).join('/') === space.join('/'))
      if (line) {
        store.takenBack(line.id)
        store.addEvent(project, 'taken-back', { act: String(line.id), kind: 'orchestration' })
      }
    }
    /* Off: what it could not start is no longer the person's to hear of. */
    if (!on) for (const one of store.events(project, 'sweep-fail')) if (String(one.body.key ?? '').split(':')[1] === space[0]) store.dropEvent(project, one.id)
    this.deps.changed(project)
    this.say(project)
    if (on) this.soon(project)
  }

  /** `propose_orchestration`: one item for the person, Turn on / Dismiss; nothing is turned on. */
  propose(here: Here | null | undefined, args: Record<string, unknown>): { text: string; failed: boolean } {
    const no = (text: string) => ({ text, failed: true })
    if (!here || here.via !== 'token' || !here.module || !here.conversation) return no(PROPOSE_SAYS.noConversation)
    const project = here.project
    if (!this.deps.mapOn(project.path)) return no(PROPOSE_SAYS.mapOff)
    if (this.deps.rule() === 'never') return no(PROPOSE_SAYS.never)
    const asked = doorSpace({ space: args.space })
    if (!asked) return no('A space is named by its path of ids (["auth"] or "auth"), or by one id. Nothing was proposed.')
    const tree = this.deps.tree(project.path)
    const found = findSpace(tree, asked)
    if (!found.ok) return no(`${found.why} Nothing was proposed.`)
    const ids = found.path.map((one) => one.id)
    const space = found.path.map((one) => one.name || one.id).join(' › ')
    const why = typeof args.why === 'string' ? args.why.trim() : ''
    if (!why || why.length > 200) return no(PROPOSE_SAYS.why)
    if (this.deps.store.spaceOrchestration(project.id, ids)?.on) return no(PROPOSE_SAYS.on(space))
    if (ids.length > 1) return no(PROPOSE_SAYS.nested(space))
    const session = here.conversation.slice(0, LIMITS.SHOW_ID)
    const open = this.#proposals(project.id)
    if (open.some((one) => one.body.module === here.module && one.body.session === session && this.#now() - one.at < PROPOSAL_DAY_MS)) return no(PROPOSE_SAYS.asked)
    if (open.some((one) => one.body.space.join('/') === ids.join('/'))) return no(PROPOSE_SAYS.open(space))
    /* Only a plan's steps are started: a space whose plans have none has nothing to start. */
    if (!this.#hasSteps(project, ids[0]!)) return no(PROPOSE_SAYS.noSteps(space))
    const n = this.deps.store.addEvent(project.id, 'orch-proposal', { space: ids, why, module: here.module, session, name: this.deps.nameOf(here.module) })
    this.say(project.id)
    return { text: PROPOSE_SAYS.proposed(space, n), failed: false }
  }

  /** Whether a top-level space's plans have steps, as their publishers' answers on disk say. */
  #hasSteps(project: Project, epic: string): boolean {
    return (this.deps.planSteps ?? ((root: string, slug: string) => planStepsOf(root, slug).length))(project.path, epic) > 0
  }

  /** What the page and the door say of a project's spaces whose own orchestrating is on. */
  orchestratingOf(project: number): ReadonlyMap<string, 'person' | 'orchestrator'> {
    const out = new Map<string, 'person' | 'orchestrator'>()
    for (const ids of this.deps.store.orchestrating(project)) out.set(nodeKey(ids), this.deps.store.spaceOrchestration(project, ids)?.by === 'orchestrator' ? 'orchestrator' : 'person')
    return out
  }
}
