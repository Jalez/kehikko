import { holdingsSpoken, readHoldings, readPlans, type ProjectHoldings, type PublishedPlans } from 'kehikot-module-protocol/serve'
import { LIMITS, type HoldingKind } from 'kehikot-module-protocol'

import { heldAt } from '../../src/shared/spaceHeld.ts'
import { treeSwitched } from '../base/hostTree.ts'
import { spaceStore } from '../base/spaceStore.ts'

/**
 * What modules publish for the host, read in both layouts while modules move (protocol 2.136.0): the old flat
 * folders (`.kehikot/<m>/parts.json`, `steps.json`, keyed by epic and part) and, in a project on the tree, each
 * space's own (`<space>/modules/<m>/parts.json`, `steps.json`, about THAT space). A space's file is joined under the
 * epic and part the space holds (`heldAt`), so everything that reads by epic and part reads both the same way. A
 * module that has not moved keeps working unchanged; one that has is read from its spaces.
 *
 * Every host reader of holdings and plans goes through here, never the protocol's flat readers directly.
 */

/** Every space file of the tree, with the epic and part its space holds. */
function heldSpaces<T extends { ids: string[] }>(root: string, found: readonly T[]): (T & { epic: string; part?: string })[] {
  if (!found.length) return []
  const tree = spaceStore.folders(root)
  return found.flatMap((one) => {
    const held = heldAt(tree, one.ids)
    return held ? [{ ...one, epic: held.epic, ...(held.part !== undefined ? { part: held.part } : {}) }] : []
  })
}

/* Every space's holdings and plans with what each space holds, from the store of the tree, once per version (a listing
   asks for them once per epic). Shared: never changed here. */
const spaceHoldingsNow = (root: string) => spaceStore.derive(root, 'heldHoldings', () => heldSpaces(root, spaceStore.holdings(root)))
const spacePlansNow = (root: string) => spaceStore.derive(root, 'heldPlans', () => heldSpaces(root, spaceStore.plans(root)))
/** The epics some space's file speaks for. */
const spokenEpics = (root: string) => spaceStore.derive(root, 'spokenEpics', () => new Set(spaceHoldingsNow(root).map((one) => one.epic)))

/** What every module holds per epic and part, both layouts joined. */
export function allHoldings(root: string): ProjectHoldings {
  const out = structuredClone(flatHoldings(root))
  if (!treeSwitched(root)) return out
  for (const one of spaceHoldingsNow(root)) {
    /* Holdings were per part: a space holding an epic itself has no part slot here. Read by space once the readers
       are recursive (the subtree core); until then an epic's own space's file is read only by its module. */
    if (one.part === undefined) continue
    const part = one.part
    const epic = (out[one.epic] ??= {})
    const was = epic[part] ?? { documents: [], refs: [] }
    epic[part] = {
      documents: [...new Set([...was.documents, ...one.holdings.documents])].slice(0, LIMITS.PART_DOCUMENTS),
      refs: [...new Set([...was.refs, ...one.holdings.refs])].slice(0, LIMITS.PART_REFS),
    }
  }
  return out
}

/** Which kinds anybody has published for an epic, both layouts: a space's file speaks for both kinds of its space. */
export function allHoldingsSpoken(root: string, epic: string): Record<HoldingKind, boolean> {
  const flat = { ...spaceStore.derive(root, `spoken\n${epic}`, () => holdingsSpoken(root, epic)) }
  if (!treeSwitched(root)) return flat
  const spoke = spokenEpics(root).has(epic)
  return { documents: flat.documents || spoke, refs: flat.refs || spoke }
}

/** Every module's published plans, both layouts: a space's plan is the plan of the epic its space holds as its own. */
export function allPlans(root: string): PublishedPlans[] {
  const out = structuredClone(spaceStore.derive(root, 'flatPlans', () => readPlans(root)))
  if (!treeSwitched(root)) return out
  for (const one of spacePlansNow(root)) {
    if (one.part !== undefined) continue
    const listed = out.find((plans) => plans.folder === one.folder)
    if (listed) listed.epics[one.epic] = structuredClone(one.plan)
    else out.push({ folder: one.folder, module: one.module, epics: { [one.epic]: structuredClone(one.plan) } })
  }
  return out
}

/*
 * The old flat folders (`.kehikot/<m>/parts.json`, `steps.json`), read once per version of the project: the store of
 * the tree moves its version on every change under `.kehikot/` it hears or this host makes, these files included.
 */
const flatHoldings = (root: string): ProjectHoldings => spaceStore.derive(root, 'flatHoldings', () => readHoldings(root))
