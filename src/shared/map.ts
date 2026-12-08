import { SPACE_STATE_WORDS, summaryStateOf, type SpaceLinkBy, type SpaceLinkKind, type SpaceState } from 'kehikot-module-protocol'

/**
 * The Spaces Map on the page and the server alike (protocol 2.121.0): what `GET /host/map` answers, and the rules
 * both halves read it by — which nodes a filter shows, what a folded space says, and how many epics one read
 * unfolds. Pure: no `window`, no `node:fs`, so every rule is a line in a test.
 */

/** How many top-level spaces one read works out in full (their steps' turns): the rest are said folded. */
export const MAP_UNFOLD_MOST = 8

/** A node's key: its path of ids joined by `/`; a step with no space yet is `<epic>/~<module>~<step>`. */
export const nodeKey = (path: readonly string[]): string => path.join('/')

/** The key of a step that has no space yet: under its epic, never an id a space can have (`~`). */
export const ghostKey = (epic: string, module: string, step: string): string => `${epic}/~${module}~${step}`

/** One node of the map: a space, or a step of a plan that has no space yet (a ghost). */
export interface MapNode {
  key: string
  /** Its space's path of ids; a ghost's is its epic's followed by its key's last part. */
  path: string[]
  name: string
  state: SpaceState
  why: string
  /** A step of a plan that has not started: no space, no folder yet. */
  ghost?: true
  /** The plan step it is, when it is one. */
  step?: { module: string; id: string }
  /** How many open watches of a parent space's conversation name it: the eye icon. Absent: none. */
  watched?: number
  /**
   * A space that is the parent of its sub-spaces (protocol 2.128.0; a top-level space, or one with sub-spaces): whether
   * it runs them (`on`), the person switched that off (`off`), or stopped it (`stopped`). Absent: not a parent.
   */
  parent?: ParentMark
  /** The name of the one kehikko the space uses (`shared/spaceKehikot.ts`). Absent: a ghost, or none known. */
  kehikko?: string
  children: MapNode[]
}

/** One edge: a link from the file, or a step's order from its plan (`after`), drawn and never copied. */
export interface MapEdge {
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
  /** A blocks link marked "start on an unmerged branch" (stacked starts, host slice H2): drawn with a stack icon. */
  stacked?: true
}

/** What a stacked line's icon says, as its tooltip and spoken name. */
export const STACKED_SAID = 'Stacked: the later may start on the earlier’s unmerged branch once its run finished its turn; never rebased by Kehikot.'

/** What a node's eye says: its parent space's conversation watches it (`watch`), with how many watches. */
export const watchedSaid = (n: number): string => `Its parent space’s conversation watches this (${n} open watch${n === 1 ? '' : 'es'}); remove one in that space’s log.`

/** Whether a parent space runs its sub-spaces, as the Map marks it. */
export type ParentMark = 'on' | 'off' | 'stopped'

/** What a parent space's switch on the Map says, and what pressing it does. */
export const parentSaid = (mark: ParentMark, name: string): { label: string; title: string } =>
  mark === 'off'
    ? { label: 'Sub-spaces: with you', title: `${name}’s sub-spaces work with you directly; its conversation does not run them. Press to let it run them.` }
    : mark === 'stopped'
      ? { label: 'Sub-spaces: stopped', title: `You stopped ${name}’s running of its sub-spaces. Resume it from the bar’s line. Press to switch its running off.` }
      : { label: 'Sub-spaces: run by it', title: `${name}’s conversation runs its sub-spaces: they report to it and it works them through with you. Press to have them work with you directly.` }

/** What `GET /host/map` answers. */
export interface MapRead {
  project: number
  /** Map and flows on in this project; off, the page hides the Map. */
  on: boolean
  /** Why the links are off, when the file will not read. */
  links: { ok: true } | { ok: false; why: string }
  nodes: MapNode[]
  edges: MapEdge[]
  /** The top-level spaces worked out in full. */
  unfolded: string[]
  /** The spaces the person finished, by key (`checkoutCare.ts`): folded under one "Finished" line. Absent from an older host. */
  finished?: string[]
}

/** The three filters, each off by default. */
export interface MapFilters {
  needsMe: boolean
  blocked: boolean
  hideDone: boolean
}

export const NO_FILTERS: MapFilters = { needsMe: false, blocked: false, hideDone: false }

/** Whether a node is shown at all under the filters: only Hide done hides one; the others dim what they leave out. */
export const shownUnder = (filters: MapFilters, node: Pick<MapNode, 'state'>): boolean => !(filters.hideDone && node.state === 'done')

/** Whether a shown node is dimmed: Needs me keeps `you`, Blocked keeps `blocked`, both keep either. */
export function dimmedUnder(filters: MapFilters, node: Pick<MapNode, 'state'>): boolean {
  if (!filters.needsMe && !filters.blocked) return false
  return !((filters.needsMe && node.state === 'you') || (filters.blocked && node.state === 'blocked'))
}

/** What a folded space says in one line: how many of its sub-spaces are in each state, and its state. */
export function foldedSaid(node: Pick<MapNode, 'children'>): { state: SpaceState; line: string } {
  const states = node.children.map((one) => one.state)
  const count = (state: SpaceState) => states.filter((one) => one === state).length
  const parts = [
    count('you') ? `${count('you')} ${SPACE_STATE_WORDS.you}` : '',
    count('working') ? `${count('working')} working` : '',
    count('blocked') ? `${count('blocked')} blocked` : '',
    states.length ? `${count('done')}/${states.length} done` : 'no sub-spaces',
  ].filter(Boolean)
  return { state: summaryStateOf(states), line: parts.join(' · ') }
}

/**
 * The map less the finished spaces (and what is under each), and the finished ones in map order: what the Map folds
 * under its one "Finished" line, as the space picker does. A space under a finished one folds with it. Pure.
 */
export function foldFinishedNodes(nodes: readonly MapNode[], finished: ReadonlySet<string>): { open: MapNode[]; finished: MapNode[] } {
  if (!finished.size) return { open: [...nodes], finished: [] }
  const out: MapNode[] = []
  const walk = (list: readonly MapNode[]): MapNode[] =>
    list.flatMap((node) => {
      if (!node.ghost && finished.has(node.key)) {
        out.push(node)
        return []
      }
      return [{ ...node, children: walk(node.children) }]
    })
  return { open: walk(nodes), finished: out }
}

/** Every node of a forest, depth first. */
export function eachNode(nodes: readonly MapNode[]): MapNode[] {
  const out: MapNode[] = []
  const walk = (list: readonly MapNode[]) => {
    for (const node of list) {
      out.push(node)
      walk(node.children)
    }
  }
  walk(nodes)
  return out
}

/** The top-level spaces a read should work out: the asked ones that exist, at most `MAP_UNFOLD_MOST`. */
export function unfoldedOf(asked: readonly string[], tops: readonly string[]): string[] {
  return [...new Set(asked)].filter((id) => tops.includes(id)).slice(0, MAP_UNFOLD_MOST)
}

/* ------------------------------------------------------------------------ *
 * Laying out an unfolded space, and its lines
 * ------------------------------------------------------------------------ */

/** A box's size and the gaps between them, in CSS pixels. Fixed, so the lines are known without measuring. */
export const BOX = { width: 210, height: 104, gapX: 72, gapY: 28, pad: 16 } as const

/** One line between two boxes of an unfolded space: its edge, its SVG path and where its label sits. */
export interface MapLine {
  edge: MapEdge
  d: string
  /** The middle of the line, where its label is. */
  mid: { x: number; y: number }
}

export interface SpaceLayout {
  boxes: Map<string, { x: number; y: number }>
  width: number
  height: number
  lines: MapLine[]
}

/** The child of a space a node key is, or is under; null when it is none of them. */
function childOf(children: readonly MapNode[], key: string): MapNode | null {
  return children.find((child) => key === child.key || key.startsWith(`${child.key}/`)) ?? null
}

/**
 * The boxes of an unfolded space's sub-spaces, laid out in layers by what blocks what: a sub-space stands one column
 * right of the last one it waits for (a link's blocks, or the plan's `after`), so every blocks line runs left to right;
 * siblings in one column keep their order. Shares do not move a box. Then one line per edge whose two ends are boxes
 * here (an edge to a space elsewhere is said only in words). A loop, which the host refuses, is cut. Pure.
 */
export function layoutSpace(children: readonly MapNode[], edges: readonly MapEdge[]): SpaceLayout {
  const ends = edges
    .map((edge) => ({ edge, from: childOf(children, edge.from), to: childOf(children, edge.to) }))
    .filter((one): one is { edge: MapEdge; from: MapNode; to: MapNode } => one.from !== null && one.to !== null && one.from !== one.to)
  const layer = new Map(children.map((child) => [child.key, 0]))
  /* Longest path, at most one pass per box: enough for any order, and a loop cannot run away. */
  for (let pass = 0; pass < children.length; pass += 1) {
    let moved = false
    for (const { edge, from, to } of ends) {
      if (edge.kind !== 'blocks') continue
      const want = layer.get(from.key)! + 1
      if (want > layer.get(to.key)! && want < children.length) {
        layer.set(to.key, want)
        moved = true
      }
    }
    if (!moved) break
  }
  const rows = new Map<number, number>()
  const boxes = new Map<string, { x: number; y: number }>()
  for (const child of children) {
    const column = layer.get(child.key)!
    const row = rows.get(column) ?? 0
    rows.set(column, row + 1)
    boxes.set(child.key, { x: BOX.pad + column * (BOX.width + BOX.gapX), y: BOX.pad + row * (BOX.height + BOX.gapY) })
  }
  const columns = Math.max(1, ...[...layer.values()].map((one) => one + 1))
  const deepest = Math.max(1, ...rows.values())
  const lines = ends.map(({ edge, from, to }) => lineBetween(edge, boxes.get(from.key)!, boxes.get(to.key)!))
  return { boxes, width: BOX.pad * 2 + columns * BOX.width + (columns - 1) * BOX.gapX, height: BOX.pad * 2 + deepest * BOX.height + (deepest - 1) * BOX.gapY + BOX.gapY * 2, lines }
}

/** One line: rightward from the side of one box to the side of the next, or a loop under both when they share a column or run back. */
function lineBetween(edge: MapEdge, a: { x: number; y: number }, b: { x: number; y: number }): MapLine {
  if (b.x > a.x) {
    const x1 = a.x + BOX.width
    const y1 = a.y + BOX.height / 2
    const x2 = b.x
    const y2 = b.y + BOX.height / 2
    const mx = (x1 + x2) / 2
    return { edge, d: `M${x1} ${y1} C${mx} ${y1} ${mx} ${y2} ${x2} ${y2}`, mid: { x: mx, y: (y1 + y2) / 2 } }
  }
  const x1 = a.x + BOX.width / 2
  const x2 = b.x + BOX.width / 2
  const y1 = a.y + BOX.height
  const y2 = b.y + BOX.height
  const dip = Math.max(y1, y2) + BOX.gapY * 1.5
  return { edge, d: `M${x1} ${y1} C${x1} ${dip} ${x2} ${dip} ${x2} ${y2}`, mid: { x: (x1 + x2) / 2, y: dip - BOX.gapY * 0.4 } }
}
