import { nodeOf, spaceSaid, type SpaceNode } from 'kehikot-module-protocol'

import type { SpaceEdit } from '../../projects/spaces.ts'

/**
 * `edit_space`'s three edits of where a space is listed (protocol 2.159.0, Jalez/kehikko#675; the writer's half is
 * `server/projects/spaceParents.ts`): what the tool advertises and what it answers. A space has one home and may be
 * listed under other parents as the same space.
 */

const PATH = { type: 'array', items: { type: 'string' } } as const

/** The properties spread into edit_space's input schema. */
export const PARENTS_PROPERTIES = {
  addParent: {
    type: 'object',
    description: 'List the space at path under one more parent as well, as the same space (never a copy); its home, folder and worktree stay where they are.',
    properties: { path: PATH, parent: PATH },
    required: ['path', 'parent'],
  },
  removeParent: {
    type: 'object',
    description: 'Unlink the space at path from one of its other parents; nothing else changes. Never its home (rehome first).',
    properties: { path: PATH, parent: PATH },
    required: ['path', 'parent'],
  },
  rehome: {
    type: 'object',
    description: 'Make one of the parents the space is also listed under its home: it moves there with everything filed under it, and its old home becomes one of its other parents.',
    properties: { path: PATH, parent: PATH },
    required: ['path', 'parent'],
  },
} as const

/** The sentence in edit_space's description. */
export const PARENTS_SAID =
  'A space has ONE home (its folder, worktree and path) and may also be listed under other parents as the same space, shown as a sub-space in each: '
  + 'addParent: { path, parent } lists it under one more; removeParent: { path, parent } unlinks it there only; rehome: { path, parent } makes one of those its home. '
  + 'Every path may go through any of its parents and names the one space. Removing a space from its home while others list it is refused until one is its home; '
  + 'a parent it would be its own ancestor through, by any path, is refused.'

/** What a written edit of where a space is listed answers, or null for an edit of another kind. */
export function parentsDone(edit: SpaceEdit, tree: readonly SpaceNode[], path: readonly string[] | null): string | null {
  const said = (ids: readonly string[]): string => {
    const node = ids.length ? nodeOf(tree, ids) : null
    return ids.length ? (node ? `${spaceSaid(node.path)} (${node.ids.join('/')})` : ids.join('/')) : 'Root'
  }
  if ('addParent' in edit) return `Done: ${said(edit.addParent.path)} is now also under ${said(edit.addParent.parent)}, as the same space; its home stays ${said(edit.addParent.path.slice(0, -1))}.`
  if ('removeParent' in edit) return `Done: ${said(edit.removeParent.path)} is no longer listed under ${said(edit.removeParent.parent)}; nothing else changed.`
  if ('rehome' in edit && path) {
    const was = edit.rehome.path.slice(0, -1)
    const old = was.length ? `${said(was)} lists it as one of its other parents` : 'it is no longer a top-level space (Root holds every space anyway)'
    return `Done: ${said(path)} has its home in ${said(edit.rehome.parent)} now (its folder and worktree key moved with it); ${old}.`
  }
  return null
}
