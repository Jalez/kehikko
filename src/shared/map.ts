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
}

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
