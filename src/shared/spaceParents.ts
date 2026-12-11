import { LIMITS, alsoUnderOf, eachSpace, nodeAt, reaches, rooted, type SpaceNode } from 'kehikot-module-protocol'

/**
 * A space with more than one parent (protocol 2.159.0, Jalez/kehikko#675), the page's half: where "Also show under…"
 * offers to list a space. The server's writer (`server/projects/spaceParents.ts`) judges every edit again; this only
 * leaves out what it would refuse, by the same rules, so the list offers nothing that fails. Pure.
 */

/**
 * Every space the space at `path` may also be listed under, in tree order, each by its ids and names: not Root (it
 * holds every space already), not its home parent, not one it is listed under already, not one whose id another space
 * shares, and none it would be its own ancestor through (`reaches`). Nothing while it has the most other parents.
 */
export function alsoUnderTargets(tree: readonly SpaceNode[], path: readonly string[]): { ids: string[]; names: string[] }[] {
  const node = nodeAt(tree, path)
  if (!node || !path.length) return []
  const listed = alsoUnderOf(node)
  if (listed.length >= LIMITS.SPACE_ALSO_UNDER) return []
  const root = rooted(tree)
  const home = path.slice(0, -1).join('/')
  const names = new Map<string, string>()
  const out: { ids: string[]; names: string[] }[] = []
  const all = eachSpace(tree)
  const counted = new Map<string, number>()
  for (const { node: one } of all) counted.set(one.id, (counted.get(one.id) ?? 0) + 1)
  for (const { node: one, path: ids } of all) {
    names.set(ids.join('/'), one.name || one.id)
    const key = ids.join('/')
    if (key === home || listed.includes(one.id) || counted.get(one.id) !== 1 || reaches(root, path, ids)) continue
    out.push({ ids, names: ids.map((_, at) => names.get(ids.slice(0, at + 1).join('/'))!) })
  }
  return out
}
