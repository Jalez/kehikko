import type { Database } from 'bun:sqlite'
import { FinishedSpaces } from './checkoutCare.ts'
import {
  linkKey,
  spaceAt,
  spaceStateOf,
  type PlanSpaceEdge,
  type PlanStepSpace,
  type SpaceLink,
  type SpaceNode,
  type SpacePlans,
  type SpaceSessionState,
  type SpaceState,
  type StepsStatusResult,
  type StepTurn,
} from 'kehikot-module-protocol'

import { isLive, type Entry } from '../../src/shared/inbox.ts'
import { ghostKey, nodeKey, unfoldedOf, type MapEdge, type MapNode, type MapRead, type ParentMark } from '../../src/shared/map.ts'
import { spacesOfPlace } from '../../src/shared/spaces.ts'
import { kehikkoOfSpace } from '../../src/shared/spaceKehikot.ts'
import { listCanvases } from './canvases.ts'
import { SpaceKehikot } from './spaceKehikot.ts'
import { mapAndFlowsOn } from '../git/baseBranch.ts'
import { epicsIn, readStepsAnswer } from './holdings.ts'
import { LinkMarks } from './linkMarks.ts'
import { readSpaceLinks, stackedOf } from './spaceLinks.ts'
import { spaceTree } from './spaces.ts'
import { SpacePlanKeys } from './spacePlanKeys.ts'

/**
 * The Spaces Map, worked out on every read and kept nowhere (protocol 2.121.0): the project's tree of spaces, each
 * in the state `spaceStateOf` says, the steps of the unfolded epics' plans that have no space yet (ghosts), and the
 * edges — the links in `space-links.json` and each plan's order (`after`) drawn from the plan, never copied.
 *
 * Read from what the host already holds: the Inbox record in memory (which conversations wait or work, by space),
 * the step turns `steps.status` answers from its own cache, only for the unfolded epics (at most
 * `MAP_UNFOLD_MOST`), the links file and the steps' spaces (the spaces' plan keys, `space_plan_keys`). It starts nothing and asks no module.
 */

/** A step of a plan as the steps answer gives it, enough of one for the map. */
interface PlanStepRead {
  module: string
  id: string
  title: string
  after: string[]
}

/** The steps of one epic's plans, by `readStepsAnswer`; `[]` when it has none or they are kept elsewhere. */
export function planStepsOf(root: string, epic: string): PlanStepRead[] {
  const dir = epicsIn(root)
  const said = dir ? readStepsAnswer(dir, epic) : null
  const steps = Array.isArray(said?.steps) ? (said.steps as Record<string, unknown>[]) : []
  return steps.flatMap((one) =>
    typeof one.module === 'string' && typeof one.id === 'string'
      ? [{ module: one.module, id: one.id, title: typeof one.title === 'string' ? one.title : one.id, after: Array.isArray(one.after) ? one.after.filter((a): a is string => typeof a === 'string') : [] }]
      : [],
  )
}

/** Where each step of each epic is on the map: its space's path when a start made one that is still in the tree, else its ghost. */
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
    return { epic, step, space, key: space ? nodeKey(space) : ghostKey(epic, step.module, step.id) }
  })
}

/**
 * What every plan of the project says, for `linkRefusal` and the map: each plan's order as edges between the spaces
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

/** What a live Inbox entry says of its conversation, for `spaceStateOf`. */
const SESSION_OF: Record<Entry['state'], SpaceSessionState> = { attention: 'waits', working: 'working', done: 'finished' }

/** The live conversations' states by space key, from the Inbox record's open entries. */
export function sessionsBySpace(entries: readonly Entry[]): Map<string, SpaceSessionState[]> {
  const out = new Map<string, SpaceSessionState[]>()
  for (const entry of entries) {
    if (!isLive(entry)) continue
    for (const ids of spacesOfPlace(entry.place)) {
      const key = nodeKey(ids)
      out.set(key, [...(out.get(key) ?? []), SESSION_OF[entry.state]])
    }
  }
  return out
}

export interface MapDeps {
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

/** The map of one project, with the top-level spaces `unfold` asks worked out in full. */
export async function readMap(deps: MapDeps, unfold: readonly string[]): Promise<MapRead> {
  const { db, project } = deps
  const tree = spaceTree(project.path)
  const read = readSpaceLinks(project.path)
  const links: SpaceLink[] = read.ok ? read.file.links : []
  const stacked = read.ok ? stackedOf(read.file) : new Set<string>()
  const unfolded = unfoldedOf(unfold, tree.map((one) => one.id))
  const sessions = sessionsBySpace(deps.entries)
  const marks = project.uid ? new Map(new LinkMarks(db).all(project.uid).map((one) => [one.key, one])) : new Map()

  /* The steps of the unfolded epics, where they are, and whose turn each is. */
  const turns = new Map<string, StepTurn>()
  const ghosts = new Map<string, MapNode[]>()
  const edges: MapEdge[] = []
  for (const epic of unfolded) {
    const placed = placeSteps(db, project.uid, tree, epic, planStepsOf(project.path, epic))
    const status = deps.turns ? await deps.turns(project.path, epic).catch(() => null) : null
    for (const one of placed) {
      const turn = status?.steps.find((s) => s.module === one.step.module && s.id === one.step.id)?.turn
      if (turn) turns.set(one.key, turn)
      if (!one.space) {
        const list = ghosts.get(epic) ?? []
        list.push({ key: one.key, path: [epic, one.key.slice(epic.length + 1)], name: one.step.title, state: 'idle', why: 'Not started: no space, no folder yet.', ghost: true, step: { module: one.step.module, id: one.step.id }, children: [] })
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
      from: nodeKey(link.from),
      to: nodeKey(link.to),
      kind: link.kind,
      source: 'link',
      ...(link.by ? { by: link.by } : {}),
      ...(link.by && mark ? { mark: { session: mark.session, why: mark.why ?? null } } : {}),
      ...(stacked.has(key) ? { stacked: true as const } : {}),
    })
  }

  /* Each node's own state, first without what it waits for, then with it: what is not done (or not known) holds. */
  const nodes = build(tree, [], ghosts)
  const all = flat(nodes)
  const watched = deps.watched?.(project.id)
  if (watched) for (const node of all) if (watched.get(node.key)) node.watched = watched.get(node.key)
  const parents = deps.parents?.(project.id)
  if (parents) for (const node of all) if (!node.ghost && parents.get(node.key)) node.parent = parents.get(node.key)
  nameKehikot(db, project.id, all)
  const name = new Map(all.map((node) => [node.key, node.name]))
  const base = new Map<string, SpaceState>()
  for (const node of all) base.set(node.key, spaceStateOf({ sessions: sessions.get(node.key) ?? [], turn: turns.get(node.key) ?? null, waitsFor: [] }).state)
  const blocking = (key: string) => edges.filter((edge) => edge.kind === 'blocks' && edge.to === key)
  for (const node of all) {
    const into = blocking(node.key)
    const open = into.filter((edge) => base.get(edge.from) !== 'done')
    const said = spaceStateOf({ sessions: sessions.get(node.key) ?? [], turn: turns.get(node.key) ?? null, waitsFor: open.map((edge) => name.get(edge.from) ?? edge.from), freed: into.length > 0 && open.length === 0 })
    node.state = said.state
    node.why = node.ghost && said.state !== 'blocked' ? `${said.why} Not started: no space, no folder yet.` : said.why
  }
  /* The spaces the person finished fold away on the Map as in the picker (`checkoutCare.ts`). */
  const finished = project.uid ? [...new FinishedSpaces(db).of(project.uid)] : []
  return { project: project.id, on: mapAndFlowsOn(project.path), links: read.ok ? { ok: true } : { ok: false, why: read.why }, nodes, edges, unfolded, finished }
}

/** Each space's one kehikko, by name: the Spaces Map is the only map, and says which kehikko each space uses. */
function nameKehikot(db: Database, project: number, nodes: readonly MapNode[]): void {
  const memory = new SpaceKehikot(db).all()
  const theirs = listCanvases(db).filter((one) => one.project === project)
  for (const node of nodes) {
    const kehikko = node.ghost ? null : kehikkoOfSpace(memory, project, node.key, theirs)
    if (kehikko) node.kehikko = kehikko.name
  }
}

function build(tree: readonly SpaceNode[], above: readonly string[], ghosts: ReadonlyMap<string, MapNode[]>): MapNode[] {
  return tree.map((space) => {
    const path = [...above, space.id]
    const children = build(space.children, path, ghosts)
    if (above.length === 0) children.push(...(ghosts.get(space.id) ?? []))
    return { key: nodeKey(path), path, name: space.name || space.id, state: 'idle' as SpaceState, why: '', children }
  })
}

function flat(nodes: readonly MapNode[]): MapNode[] {
  return nodes.flatMap((node) => [node, ...flat(node.children)])
}
