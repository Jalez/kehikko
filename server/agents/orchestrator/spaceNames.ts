import type { SpaceNode } from 'kehikot-module-protocol'

/** A space's path, root first, as the tree names it; `[]` is the root, which is no node. */
export function namesOf(tree: readonly SpaceNode[], ids: readonly string[]): string[] {
  const out: string[] = []
  let level: readonly SpaceNode[] = tree
  for (const id of ids) {
    const node = level.find((one) => one.id === id)
    out.push(node?.name || id)
    level = node?.children ?? []
  }
  return out
}
