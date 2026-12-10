import { TRACKER_NOTICES_MODULE } from '../../src/shared/trackerNotices.ts'
import type { Door } from '../mcp/door.ts'
import type { Adoption } from './adoption.ts'

/**
 * Adopting at the door (`read_unadopted`, `adopt_item`, the `/kehikko-spaces` skill), as the server wires it: the
 * acts of `adoption.ts` on the host's own tracker items, so the person undoes each from its line. `idOf` is the item a
 * ref names in a project's notices (`TrackerNotices.idOfRef`).
 */
export function adoptionDoor(adoption: Adoption, idOf: (project: number, ref: string) => string | null): NonNullable<Door['adoption']> {
  return {
    unadopted: (project) => adoption.unadopted(project),
    idOf,
    adopt: (project, id, epic, parts, kehikko, also, space) => adoption.adopt(project, TRACKER_NOTICES_MODULE, id, epic, parts, kehikko, also, space),
    untrack: (project, id) => adoption.untrack(project, TRACKER_NOTICES_MODULE, id),
    move: (project, id, epic, parts, where) => adoption.move(project, id, epic, parts, where),
  }
}
