import type { Database } from 'bun:sqlite'
import { FinishedSpaces } from './checkoutCare.ts'
import {
  eachSpace,
  mapSpaces,
  linkKey,
  spaceAt,
  spaceStateOf,
  STALLED_EVENT,
  spaceLeftOf,
  type ParentMark,
  type PlanSpaceEdge,
  type PlanStepSpace,
  type SpaceLink,
  type SpaceLinkBy,
  type SpaceLinkKind,
  type SpaceNode,
  type SpacePlans,
  type SpaceSessionState,
  type SpaceState,
  type StepsStatusResult,
  type StepTurn,
  type SpaceLeft,
} from 'kehikot-module-protocol'

import { isDismissed, isLive, isOpen, type Entry } from '../../src/shared/inbox.ts'
import { keyOf, spaceOfPlace } from '../../src/shared/spaces.ts'
import { epicsIn, readStepsAnswer } from './holdings.ts'
import { LinkMarks } from './linkMarks.ts'
import { readSpaceLinksView, stackedOf } from './spaceLinks.ts'
import { spaceTreeView } from './spaces.ts'
import { SpacePlanKeys } from './spacePlanKeys.ts'
import { spaceStore } from '../base/spaceStore.ts'

/** How many top-level spaces one read works out in full (their steps' turns). */
export const UNFOLD_MOST = 8

/** The key of a step that has no space yet: under its top-level space, never an id a space can have (`~`). The Map module spells it the same. */
export const ghostKey = (epic: string, module: string, step: string): string => `${epic}/~${module}~${step}`

/** One space, in the state it is in — or a step of a plan that has no space yet (a ghost). */
export interface StateNode {
  /** Its own id: a space's id, or a ghost's last part. */
  id: string
  key: string
  /** Its space's path of ids; a ghost's is its top-level space's followed by its key's last part. */
  path: string[]
  name: string
  state: SpaceState
  why: string
  /** A step of a plan that has not started: no space, no folder yet. */
  ghost?: true
  /** The plan step it is, when it is one. */
  step?: { module: string; id: string }
  /** How many open watches of a parent space's conversation name it. Absent: none. */
  watched?: number
  /** A space that is the parent of its sub-spaces (protocol 2.128.0): whether it runs them. Absent: not a parent. */
  parent?: ParentMark
  /** How its conversations left it when nobody works on it (protocol 2.188.0, `spaceLeftOf`): paused or stalled. Absent: neither. */
  left?: SpaceLeft
  children: StateNode[]
}

/** One edge: a link from the file, or a step's order from its plan (`after`), drawn and never copied. */
export interface StateEdge {
  /** The link's key (`linkKey`); for a plan edge, `plan:<from>><to>`. */
  key: string
  from: string
  to: string
  kind: SpaceLinkKind
  source: 'link' | 'plan'
  /** For a plan edge: the plan's module, as the person reads it. */
  plan?: string
  /** For an agent's link: its module (absent, the person's). */
  by?: SpaceLinkBy
  /** For an agent's link made on this computer: the conversation and why, from the machine's own record. */
  mark?: { session: string | null; why: string | null }
  /** A blocks link marked "start on an unmerged branch". */
  stacked?: true
}

/** The states of one project's spaces, worked out now. */
export interface SpaceStates {
  project: number
  /** Why the links are off, when the file will not read. */
  links: { ok: true } | { ok: false; why: string }
  nodes: StateNode[]
  edges: StateEdge[]
  /** The top-level spaces worked out in full. */
  unfolded: string[]
  /** The spaces the person finished, by key (`checkoutCare.ts`). */
  finished: string[]
}

/** Every node of a forest, depth first: the protocol's one walk of a tree of spaces. */
export const eachStateNode = (nodes: readonly StateNode[]): StateNode[] => eachSpace(nodes).map((one) => one.node)

/** The top-level spaces a read should work out: the asked ones that exist, at most `UNFOLD_MOST`. */
export function unfoldedOf(asked: readonly string[], tops: readonly string[]): string[] {
  return [...new Set(asked)].filter((id) => tops.includes(id)).slice(0, UNFOLD_MOST)
}

/**
 * The state of every space of a project, worked out on every read and kept nowhere: the tree of spaces, each in the
 * state `spaceStateOf` says, the steps of the unfolded top-level spaces' plans that have no space yet (ghosts), and the
 * edges — the links in `space-links.json` and each plan's order (`after`) drawn from the plan, never copied. What the
 * protocol's `spaces.states` answers a module from (`server/answers/spaceMap.ts`), and what the parent spaces read
 * (`server/agents/orchestrator/wiring.ts`). The host draws no map of it.
 *
 * Read from what the host already holds: the Inbox record in memory (which conversations wait or work, by space),
 * the step turns `steps.status` answers from its own cache, only for the unfolded epics (at most
 * `UNFOLD_MOST`), the links file and the steps' spaces (the spaces' plan keys, `space_plan_keys`). It starts nothing and asks no module.
 */

/** A step of a plan as the steps answer gives it, enough of one for its state. */
interface PlanStepRead {
  module: string
  id: string
  title: string
  after: string[]
}

/** The steps of one epic's plans, by `readStepsAnswer`; `[]` when it has none or they are kept elsewhere. */
export function planStepsOf(root: string, epic: string): readonly Readonly<PlanStepRead>[] {
  /* Once per version of the tree (`spaceStore.derive`, #611): every view of the parents asks it of every top-level space. Shared: never changed. */
  return spaceStore.derive(root, `the plan steps of ${epic}`, () => {
    const dir = epicsIn(root)
    const said = dir ? readStepsAnswer(dir, epic) : null
    const steps = Array.isArray(said?.steps) ? (said.steps as Record<string, unknown>[]) : []
    return steps.flatMap((one) =>
      typeof one.module === 'string' && typeof one.id === 'string'
        ? [{ module: one.module, id: one.id, title: typeof one.title === 'string' ? one.title : one.id, after: Array.isArray(one.after) ? one.after.filter((a): a is string => typeof a === 'string') : [] }]
        : [],
    )
  })
}

/** Where each step of each epic is: its space's path when a start made one that is still in the tree, else its ghost. */
interface Placed {
  epic: string
  step: PlanStepRead
  space: string[] | null
  key: string
}

export function placeSteps(db: Database, uid: string | null, tree: readonly SpaceNode[], epic: string, steps: readonly PlanStepRead[]): Placed[] {
  const spaces = uid ? new SpacePlanKeys(db) : null
  return steps.map((step) => {
    const made = spaces?.get(uid!, { module: step.module, epic, id: step.id }) ?? null
    const space = made && spaceAt(tree, made) ? made : null
    return { epic, step, space, key: space ? keyOf(space) : ghostKey(epic, step.module, step.id) }
  })
}

/**
 * What every plan of the project says, for `linkRefusal` and the states: each plan's order as edges between the spaces
 * its steps were started in, and which spaces are steps of which plan. `nameOf` says a module as the person reads it.
 */
export function plansOf(db: Database, project: { path: string; uid: string | null }, tree: readonly SpaceNode[], nameOf: (module: string) => string): SpacePlans {
  const edges: PlanSpaceEdge[] = []
  const steps: PlanStepSpace[] = []
  for (const top of tree) {
    const placed = placeSteps(db, project.uid, tree, top.id, planStepsOf(project.path, top.id))
    for (const one of placed) {
      if (one.space) steps.push({ space: one.space, plan: `${one.step.module}/${top.id}`, said: `${top.name || top.id}'s plan in ${nameOf(one.step.module)}` })
      for (const before of one.step.after) {
        const from = placed.find((other) => other.step.module === one.step.module && other.step.id === before)
        if (from?.space && one.space) edges.push({ from: from.space, to: one.space })
      }
    }
  }
  return { edges, steps }
}

/**
 * What an Inbox entry says of its conversation, for `spaceStateOf`: a turn that stopped without finishing
 * (`STALLED_EVENT`, protocol 2.188.0) is `stalled`, apart from one that waits for an answer.
 */
export function sessionOf(entry: Pick<Entry, 'state' | 'named' | 'question'>): SpaceSessionState {
  if (entry.state === 'working') return 'working'
  if (entry.state === 'done') return 'finished'
  return entry.named?.id === STALLED_EVENT && !entry.question ? 'stalled' : 'waits'
}

/**
 * The live conversations' states by space key, from the Inbox record's open entries: each in the one space it is
 * placed in (`spaceOfPlace`), never in the parts it picked there (#672). `left` (protocol 2.188.0, for `spaceLeftOf`):
 * also a finished turn the person has seen and not put away — seeing it does not finish the space's work, so it stays
 * paused rather than going back to ready.
 */
export function sessionsBySpace(entries: readonly Entry[], left = false): Map<string, SpaceSessionState[]> {
  const out = new Map<string, SpaceSessionState[]>()
  for (const entry of entries) {
    const counts = left ? isOpen(entry) && !isDismissed(entry) : isLive(entry)
    const ids = counts ? spaceOfPlace(entry.place) : null
    if (!ids) continue
    const key = keyOf(ids)
    out.set(key, [...(out.get(key) ?? []), sessionOf(entry)])
  }
  return out
}

export interface StateDeps {
  db: Database
  project: { id: number; path: string; uid: string | null }
  /** The Inbox's open entries for the project. */
  entries: readonly Entry[]
  /** Whose turn each step of an epic is (`steps.status`), or null when it cannot be said. */
  turns?(root: string, epic: string): Promise<StepsStatusResult | null>
  /** A module as the person reads it. */
  nameOf(module: string): string
  /** How many open watches of parent spaces' conversations name each space, by its key. Absent: none. */
  watched?(project: number): ReadonlyMap<string, number>
  /** The parent spaces, by key, and whether each runs its sub-spaces (protocol 2.128.0). Absent: none marked. */
  parents?(project: number): ReadonlyMap<string, ParentMark>
}

/** The states of one project's spaces, with the top-level spaces `unfold` asks worked out in full. */
export async function readSpaceStates(deps: StateDeps, unfold: readonly string[]): Promise<SpaceStates> {
  const { db, project } = deps
  const tree = spaceTreeView(project.path)
  /* The shared tree and links (`spaceTreeView`, `readSpaceLinksView`): looked at here, never changed (#611). */
  const read = readSpaceLinksView(project.path)
  const links: readonly SpaceLink[] = read.ok ? read.file.links : []
  const stacked = read.ok ? stackedOf(read.file) : new Set<string>()
  const unfolded = unfoldedOf(unfold, tree.map((one) => one.id))
  const sessions = sessionsBySpace(deps.entries)
  const left = sessionsBySpace(deps.entries, true)
  const marks = project.uid ? new Map(new LinkMarks(db).all(project.uid).map((one) => [one.key, one])) : new Map()

  /* The steps of the unfolded epics, where they are, and whose turn each is. */
  const turns = new Map<string, StepTurn>()
  const ghosts = new Map<string, StateNode[]>()
  const edges: StateEdge[] = []
  for (const epic of unfolded) {
    const placed = placeSteps(db, project.uid, tree, epic, planStepsOf(project.path, epic))
    const status = deps.turns ? await deps.turns(project.path, epic).catch(() => null) : null
    for (const one of placed) {
      const turn = status?.steps.find((s) => s.module === one.step.module && s.id === one.step.id)?.turn
      if (turn) turns.set(one.key, turn)
      if (!one.space) {
        const list = ghosts.get(epic) ?? []
        list.push({ id: one.key.slice(epic.length + 1), key: one.key, path: [epic, one.key.slice(epic.length + 1)], name: one.step.title, state: 'idle', why: 'Not started: no space, no folder yet.', ghost: true, step: { module: one.step.module, id: one.step.id }, children: [] })
        ghosts.set(epic, list)
      }
      for (const before of one.step.after) {
        const from = placed.find((other) => other.step.module === one.step.module && other.step.id === before)
        if (from) edges.push({ key: `plan:${from.key}>${one.key}`, from: from.key, to: one.key, kind: 'blocks', source: 'plan', plan: deps.nameOf(one.step.module) })
      }
    }
  }
  for (const link of links) {
    const key = linkKey(link)
    const mark = marks.get(key)
    edges.push({
      key,
      from: keyOf(link.from),
      to: keyOf(link.to),
      kind: link.kind,
      source: 'link',
      ...(link.by ? { by: { ...link.by } } : {}),
      ...(link.by && mark ? { mark: { session: mark.session, why: mark.why ?? null } } : {}),
      ...(stacked.has(key) ? { stacked: true as const } : {}),
    })
  }

  const nodes = stateTree(tree, ghosts)
  const all = eachStateNode(nodes)
  const watched = deps.watched?.(project.id)
  if (watched) for (const node of all) if (watched.get(node.key)) node.watched = watched.get(node.key)
  const parents = deps.parents?.(project.id)
  if (parents) for (const node of all) if (!node.ghost && parents.get(node.key)) node.parent = parents.get(node.key)
  settleStates(all, edges, { sessions, left, turns })
  /* The spaces the person finished (`checkoutCare.ts`). */
  const finished = project.uid ? [...new FinishedSpaces(db).of(project.uid)] : []
  return { project: project.id, links: read.ok ? { ok: true } : { ok: false, why: read.why }, nodes, edges, unfolded, finished }
}

/** What `settleStates` reads per space key: the live conversations, every one not put away (`left`), and the steps' turns. */
interface StateFacts {
  sessions: ReadonlyMap<string, SpaceSessionState[]>
  left: ReadonlyMap<string, SpaceSessionState[]>
  turns: ReadonlyMap<string, StepTurn>
}

/**
 * Each node's own state, first without what it waits for, then with it: what is not done (or not known) holds. And how
 * its conversations left it (protocol 2.188.0, `spaceLeftOf`): a turn that ended is not the space done, so it is paused
 * (or stalled) until its work is.
 */
function settleStates(all: readonly StateNode[], edges: readonly StateEdge[], facts: StateFacts): void {
  const { sessions, left, turns } = facts
  const name = new Map(all.map((node) => [node.key, node.name]))
  const base = new Map<string, SpaceState>()
  for (const node of all) base.set(node.key, spaceStateOf({ sessions: sessions.get(node.key) ?? [], turn: turns.get(node.key) ?? null, waitsFor: [] }).state)
  for (const node of all) {
    const into = edges.filter((edge) => edge.kind === 'blocks' && edge.to === node.key)
    const open = into.filter((edge) => base.get(edge.from) !== 'done')
    const said = spaceStateOf({ sessions: sessions.get(node.key) ?? [], turn: turns.get(node.key) ?? null, waitsFor: open.map((edge) => name.get(edge.from) ?? edge.from), freed: into.length > 0 && open.length === 0 })
    node.state = said.state
    node.why = node.ghost && said.state !== 'blocked' ? `${said.why} Not started: no space, no folder yet.` : said.why
    const ended = spaceLeftOf(left.get(node.key) ?? [], said.state)
    if (ended) node.left = ended
  }
}

/** The tree of spaces as nodes not yet worked out, by the protocol's one walk; a top-level space's ghosts stand with its sub-spaces. */
function stateTree(tree: readonly SpaceNode[], ghosts: ReadonlyMap<string, StateNode[]>): StateNode[] {
  return mapSpaces(tree, (space, path, children: StateNode[]): StateNode => ({
    id: space.id,
    key: keyOf(path),
    path,
    name: space.name || space.id,
    state: 'idle',
    why: '',
    children: path.length === 1 ? [...children, ...(ghosts.get(space.id) ?? [])] : children,
  }))
}
