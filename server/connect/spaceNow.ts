/** A space of the live tree, as much of it as finding a path needs. */
export interface TreeNode {
  id: string
  name?: string
  deleted?: number
  children: readonly TreeNode[]
}

/** The space a path names now: the path itself, or — moved since — where its last id is now. Null when it is gone. */
export function spaceNow(tree: readonly TreeNode[], path: readonly string[]): string[] | null {
  if (!path.length) return []
  let level = tree
  const walked: string[] = []
  for (const id of path) {
    const node = level.find((one) => one.id === id && !one.deleted)
    if (!node) break
    walked.push(id)
    level = node.children
  }
  if (walked.length === path.length) return walked
  const last = path.at(-1)!
  const find = (nodes: readonly TreeNode[], above: string[]): string[] | null => {
    for (const node of nodes) {
      if (node.deleted) continue
      if (node.id === last) return [...above, node.id]
      const below = find(node.children, [...above, node.id])
      if (below) return below
    }
    return null
  }
  return find(tree, [])
}
