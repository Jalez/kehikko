/**
 * A space was moved or removed, said by whoever wrote it (`editSpaces`, `deleteEpic`, `editParts`), so that
 * what this host keeps of a space by its path goes with it, whoever asked for the edit.
 *
 * Said after the write, and it never fails it. A file edited by hand, or a branch that has not the space, says
 * nothing here: a space that is only not there now may be there again.
 */
export type SpaceChange =
  /** Its path, and that of every space under it, is another. */
  | { moved: { from: readonly string[]; to: readonly string[] } }
  /** It was removed, and every space under it. */
  | { removed: readonly string[] }

type Listener = (root: string, change: SpaceChange) => void

let listener: Listener | null = null

/** Who is told. The server passes the store; `null` puts back nobody. */
export function setSpaceChanges(next: Listener | null): void {
  listener = next
}

export function spaceChanged(root: string, change: SpaceChange): void {
  try {
    listener?.(root, change)
  } catch (error) {
    console.warn(`kehikko: what is kept of the spaces of ${root} could not follow a change: ${(error as Error).message}`)
  }
}
