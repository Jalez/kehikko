import { nodeOf, readTrackerRef, unionOf, type SubtreeNode } from 'kehikot-module-protocol'

import { rootedOnce } from '../../src/shared/orchestrator.ts'
import { ownsHeld, type HeldNode } from '../../src/shared/spaceHeld.ts'
import { readEpic, readParts } from '../projects/holdings.ts'
import { spaceTree } from '../projects/spaces.ts'
import { spaceStore } from '../base/spaceStore.ts'

/**
 * The tracker refs of a space: what it holds itself AND what every space under it holds, at any depth (protocol
 * 2.137.0, `unionOf` over the space's subtree). The ONE reading of "which items belong here" for the tracker scope
 * (`tracker.get`/`tracker.refresh { space }`, `read_tracker`), what a removed space takes with it, and what the
 * project names as a whole. Root is the space `[]`: every space's refs. Nothing here knows an epic or a part
 * beyond where a space's own refs are kept today (`ownRefs`).
 */

/**
 * Every ref spelling an epic names, in `refs` and `related` arrays and `ref`/`issue`/`umbrella` fields at
 * any depth. `related` and `issue` are a published plan step's (protocol 2.21.0): the older record keeps
 * a step's prior art among its `refs`, a plan moves it to `related`, and the scope must be the same
 * before and after Journeys publishes. A gate's `waitsOn` is not read: the record never was.
 */
export function refsInEpic(epic: unknown): string[] {
  const out = new Set<string>()
  const walk = (v: unknown, depth: number) => {
    if (depth > 8 || v === null || typeof v !== 'object') return
    if (Array.isArray(v)) return v.forEach((one) => walk(one, depth + 1))
    for (const [key, value] of Object.entries(v)) {
      if ((key === 'refs' || key === 'related') && Array.isArray(value)) {
        for (const one of value) if (typeof one === 'string' && readTrackerRef(one.trim())) out.add(one.trim())
      } else if ((key === 'ref' || key === 'issue' || key === 'umbrella') && typeof value === 'string' && readTrackerRef(value.trim())) {
        out.add(value.trim())
      } else walk(value, depth + 1)
    }
  }
  walk(epic, 0)
  return [...out]
}

/** The refs an epic's own record names (not its parts' own): where tracker news about a ref is filed (`epicsByRef`). */
export function epicOwnRefs(root: string, slug: string): string[] {
  const epic = readEpic(root, slug)
  return epic ? refsInEpic(epic) : []
}

/** What one space holds ITSELF, read where it is kept today: the holding key it owns (an epic's record, a part's refs), or nothing. */
function ownRefs(root: string, tree: readonly HeldNode[], node: SubtreeNode, parts: (epic: string) => ReturnType<typeof readParts>): string[] {
  const key = node.ids.length ? ownsHeld(tree, node.ids) : null
  if (!key) return []
  if (key.part === undefined) return epicOwnRefs(root, key.epic)
  return parts(key.epic)?.find((one) => one.id === key.part)?.refs ?? []
}

/** Each epic's parts read once per call: a subtree holds many parts of one epic. */
function partsOnce(root: string): (epic: string) => ReturnType<typeof readParts> {
  const read = new Map<string, ReturnType<typeof readParts>>()
  return (epic) => {
    if (!read.has(epic)) read.set(epic, readParts(root, epic))
    return read.get(epic) ?? null
  }
}

/** The refs of the space at `ids` and every space under it, in tree order, each once. Null when there is no such space. */
export function refsOf(root: string, ids: readonly string[], tree?: readonly HeldNode[]): string[] | null {
  if (tree) return subtreeRefs(root, ids, tree)
  /* Once per version of the tree and space (`spaceStore.derive`, #611): every tracker read of the space on screen asked
     it, and each asking read every epic record and parts list of the subtree again, Journeys' record and the published
     plans with each — the bigger the subtree on screen, the longer. A copy: the kept one is shared. */
  const held = spaceStore.derive(root, `the refs under ${ids.join('/')}`, () => subtreeRefs(root, ids, spaceTree(root)))
  return held && [...held]
}

function subtreeRefs(root: string, ids: readonly string[], tree: readonly HeldNode[]): string[] | null {
  const node = nodeOf(rootedOnce(tree), ids)
  if (!node) return null
  const parts = partsOnce(root)
  return unionOf(node, (one) => ownRefs(root, tree, one, parts))
}

/** Every ref any space of the project holds: Root's subtree. */
export function projectRefs(root: string): string[] {
  return refsOf(root, []) ?? []
}
