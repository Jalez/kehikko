import { pathOfHeld } from '../../src/shared/spaceHeld.ts'
import { treeSwitched } from '../base/hostTree.ts'
import { spaceStore } from '../base/spaceStore.ts'

/**
 * The parts of an epic a ref may be filed under (`editEpicRef`): those its own record lists, and, in a project on the
 * tree, every space the tree holds under that epic's key. The tree is what read_canvas shows, and a space keeps its
 * holding key after any move (`src/shared/spaceHeld.ts`), so a space moved under another parent is still the part it
 * holds even where the epic's record has not been brought level with the tree (#701). Never throws.
 */
export function partHeld(root: string, epic: string, listed: readonly string[] | null): (part: string) => boolean {
  const known = new Set(listed ?? [])
  return (part) => {
    if (known.has(part)) return true
    if (!treeSwitched(root)) return false
    try {
      return pathOfHeld(spaceStore.folders(root), { epic, part }) !== null
    } catch {
      return false
    }
  }
}
