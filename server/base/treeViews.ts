import { LIMITS, moduleFolder, partDocument, planIn, spaceOwnIn, type PartHoldings } from 'kehikot-module-protocol'
import type { SpaceHoldings, SpacePlan } from 'kehikot-module-protocol/serve'

import { key, type StoredSpace } from './treeReading.ts'

/* What the store of the tree (`spaceStore.ts`) derives from a snapshot's space folders, per version: the protocol's walk
   order, and every space's holdings and plans as the protocol's readers of the disk say them. Pure. */

type Spaces = { readonly spaces: ReadonlyMap<string, StoredSpace> }
/** What of a walk-ordered list is of the space at `from` or a space under it, in the same order. */
export function under<T extends { ids: readonly string[] }>(all: readonly T[], from: readonly string[]): T[] {
  return all.filter((one) => one.ids.length >= from.length && from.every((id, at) => one.ids[at] === id))
}

/** The space folders in the protocol's walk order (depth first, by name), bounded by `LIMITS.SPACES` as the walk is. */
export function found(snap: Spaces): StoredSpace[] {
  const children = new Map<string, StoredSpace[]>()
  for (const one of snap.spaces.values()) {
    if (!one.ids.length) continue
    const parent = key(one.ids.slice(0, -1))
    const list = children.get(parent)
    if (list) list.push(one)
    else children.set(parent, [one])
  }
  const top = snap.spaces.get('')
  if (!top) return []
  const out: StoredSpace[] = [top]
  const walk = (k: string): void => {
    const list = (children.get(k) ?? []).sort((a, b) => (a.ids.at(-1)! < b.ids.at(-1)! ? -1 : 1))
    for (const one of list) {
      if (out.length > LIMITS.SPACES) continue
      out.push(one)
      walk(key(one.ids))
    }
  }
  walk('')
  return out
}

/** The module folders of one space as the protocol's walk takes them: by name, at most `LIMITS.HOLDINGS_MODULES`. */
const moduleNames = (space: StoredSpace): string[] => [...space.modules.keys()].sort().slice(0, LIMITS.HOLDINGS_MODULES)

function listed(raw: unknown, one: (entry: unknown) => string | null, most: number): string[] {
  const into: string[] = []
  if (!Array.isArray(raw)) return into
  for (const entry of raw) {
    if (into.length >= most) break
    const said = one(entry)
    if (said !== null && !into.includes(said)) into.push(said)
  }
  return into
}

const refOf = (entry: unknown): string | null => {
  if (typeof entry !== 'string') return null
  const ref = entry.trim()
  return ref && ref.length <= LIMITS.REF ? ref : null
}

/**
 * What one space's `parts.json` holds, as the protocol's `partHoldings` reads it (not exported by the protocol; held
 * to the protocol's reader by `test/space-store.test.ts`, which compares this store with `readSpaceHoldings`).
 */
function partHoldingsOf(raw: Record<string, unknown> | null): PartHoldings | null {
  if (!raw) return null
  const held = { documents: listed(raw.documents, partDocument, LIMITS.PART_DOCUMENTS), refs: listed(raw.refs, refOf, LIMITS.PART_REFS) }
  return held.documents.length + held.refs.length > 0 ? held : null
}

/** Every space's holdings, as `readSpaceHoldings` says them. */
export function holdingsOf(snap: Spaces): SpaceHoldings[] {
  const out: SpaceHoldings[] = []
  for (const space of found(snap)) {
    for (const folder of moduleNames(space)) {
      const holdings = partHoldingsOf(space.modules.get(folder)!.parts)
      if (holdings) out.push({ ids: space.ids, folder, holdings })
    }
  }
  return out
}

/** Every space's plans, as `readSpacePlans` says them. */
export function plansOf(snap: Spaces): SpacePlan[] {
  const out: SpacePlan[] = []
  for (const space of found(snap)) {
    for (const folder of moduleNames(space)) {
      const raw = space.modules.get(folder)!.steps
      const own = raw ? spaceOwnIn(raw.own) : null
      const plan = raw ? (planIn(raw.plan) ?? (own ? { phases: [], steps: [] } : null)) : null
      if (!raw || !plan) continue
      let module: string | null = null
      try {
        if (typeof raw.module === 'string' && moduleFolder(raw.module) === folder) module = raw.module
      } catch {
        /* Not a module id: the file names no module. */
      }
      out.push({ ids: space.ids, folder, module, plan, own })
    }
  }
  return out
}
