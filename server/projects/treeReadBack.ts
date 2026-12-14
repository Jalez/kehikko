import { createHash } from 'node:crypto'
import { lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

import type { HeldNode } from '../../src/shared/spaceHeld.ts'

/**
 * The move to the tree's read-back (`migrateTree`, step 2): the staged tree is the same tree as the one kept, and
 * every copied file has the bytes it had. Each check answers WHERE it failed — the level of the tree whose spaces
 * differ or the space that reads differently, or the copied file (relative to `.kehikot`, never its contents) — so a
 * refused move says what to look at. The same rule at every depth, the top level included: Root's order is read
 * back from Root's staged record like any space's order from its own.
 */

const sha = (file: string): string => createHash('sha1').update(readFileSync(file)).digest('hex')

/** Every regular file under a folder, relative to it, by hash. Links are not followed. */
export function hashes(dir: string, skip: (rel: string) => boolean = () => false): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (at: string): void => {
    let names: string[]
    try {
      names = readdirSync(at).sort()
    } catch {
      return
    }
    for (const name of names) {
      const full = join(at, name)
      const rel = relative(dir, full)
      if (skip(rel)) continue
      const found = lstatSync(full, { throwIfNoEntry: false })
      if (found?.isDirectory()) walk(full)
      else if (found?.isFile()) out[rel] = sha(full)
    }
  }
  walk(dir)
  return out
}

/** What a space's own record says that the move must keep: its name, stamp and mark. */
const own = (node: HeldNode): string => JSON.stringify([node.name || node.id, node.held ?? null, node.deleted ?? null])

/**
 * Where two trees first differ, as a clause, or null when they are the same tree (ids, order, names, stamps, marks):
 * a level whose ids or order differ ("the spaces at the top level …", "the spaces under a/b …"), or a space whose own
 * record reads differently ("the space a/b …").
 */
export function treeDiffers(kept: readonly HeldNode[], back: readonly HeldNode[], above: readonly string[] = []): string | null {
  const ids = (nodes: readonly HeldNode[]): string => JSON.stringify(nodes.map((node) => node.id))
  if (ids(kept) !== ids(back)) return `${above.length ? `the spaces under ${above.join('/')}` : 'the spaces at the top level'} are not the same or not in the same order`
  for (const [at, node] of kept.entries()) {
    const path = [...above, node.id]
    if (own(node) !== own(back[at]!)) return `the space ${path.join('/')} reads with another name, stamp or mark`
    const deeper = treeDiffers(node.children, back[at]!.children, path)
    if (deeper) return deeper
  }
  return null
}

/**
 * The first copied file (or file of a copied folder) that does not have the bytes it had, relative to `base` (the
 * project's `.kehikot`), or null when every one does.
 */
export function copyDiffers(copied: readonly (readonly [string, string])[], base: string): string | null {
  for (const [from, to] of copied) {
    if (lstatSync(from).isDirectory()) {
      const was = hashes(from)
      const now = hashes(to)
      const rel = [...new Set([...Object.keys(was), ...Object.keys(now)])].sort().find((one) => was[one] !== now[one])
      if (rel !== undefined) return relative(base, join(from, rel))
    } else if (lstatSync(to, { throwIfNoEntry: false })?.isFile() !== true || sha(from) !== sha(to)) {
      return relative(base, from)
    }
  }
  return null
}

/** Why a staged move did not read back, said for the log and the person, or null when it did. */
export function readBackFailure(kept: readonly HeldNode[], back: readonly HeldNode[], copied: readonly (readonly [string, string])[], base: string): string | null {
  const tree = treeDiffers(kept, back)
  if (tree) return `the tree did not read back: ${tree}`
  const file = copyDiffers(copied, base)
  if (file) return `a copied file did not read back: ${file}`
  return null
}
