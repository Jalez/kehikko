import { ROOT_SPACE_NAME, nodeAt, sameSpace, type SpacesStatesResult } from 'kehikot-module-protocol'

import { spaceTreeView } from '../projects/spaces.ts'
import type { Door } from './door.ts'

/** How many child spaces whose turn is the person's are named, at most. */
export const YOURS_MOST = 8

/**
 * The child spaces of a space whose turn is the person's, in one line an agent reads (protocol 2.138.0): a step is a
 * child space, and whose turn it is comes from `spaces.states` — each child's own facts and what is live, through
 * `spaceTurnOf` / `spaceStateOf` — the same at every depth, Root (`[]`) included; then the space's loose steps (its
 * plans' steps no start made a space of yet) from the same answer. At most `YOURS_MOST`, each with its
 * name and why, and how many more. Worked out now, as every ask of it is; nothing when no child is the person's, or it
 * cannot be said.
 */
export async function turnWords(door: Pick<Door, 'spaceStates'>, root: string | null, space: readonly string[] | null): Promise<string> {
  if (!door.spaceStates || !root || space === null) return ''
  try {
    const said: SpacesStatesResult | null = await door.spaceStates.states(root, space)
    const depth = space.length + 1
    const children = (said?.states ?? []).filter((row) => row.space.length === depth && sameSpace(row.space.slice(0, space.length), space))
    const tree = spaceTreeView(root)
    const yours = [
      ...children.filter((row) => row.turn === 'you').map((row) => `“${nodeAt(tree, row.space)?.name || row.space.at(-1)}” (${row.space.join('/')}): ${row.turnWhy || row.why}`),
      /* The space's loose steps, which no start made a space of yet: whose turn is read the same way, from its plan. */
      ...(said?.steps ?? []).filter((row) => row.state === 'you' && row.space === null && sameSpace(row.parent ?? [], space)).map((row) => `“${row.title || row.id}” (${row.id}): ${row.why}`),
    ]
    if (!yours.length) return ''
    const named = yours.slice(0, YOURS_MOST)
    const more = yours.length > YOURS_MOST ? ` And ${yours.length - YOURS_MOST} more.` : ''
    const where = space.length ? (nodeAt(tree, [...space])?.name ?? space.join('/')) : ROOT_SPACE_NAME
    return `Sub-spaces of ${where} whose turn is the person’s (worked out now, from each one’s conversations, its own marks and its links; never stored): ${named.join(' · ')}${more}`
  } catch {
    return ''
  }
}
