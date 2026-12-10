import { TRACKER_NOTICES_MODULE } from '../../src/shared/trackerNotices.ts'
import type { Adoption } from './adoption.ts'

/** A tracker act's parameters without the module, which is always the host's own tracker items. */
type WithoutModule<P extends unknown[]> = P extends [infer Project, unknown, ...infer Rest] ? [Project, ...Rest] : never

/**
 * Adopting at the door (`read_unadopted`, `adopt_item`, the `/kehikko-spaces` skill), as the server wires it: the
 * acts of `adoption.ts` on the host's own tracker items, so the person undoes each from its line. `idOf` is the item a
 * ref names in a project's notices (`TrackerNotices.idOfRef`). Its shape is the door's `adoption`, checked where the
 * server hands it over (agents/ imports nothing of mcp/).
 */
export function adoptionDoor(adoption: Adoption, idOf: (project: number, ref: string) => string | null) {
  return {
    unadopted: (project: number) => adoption.unadopted(project),
    idOf,
    adopt: (...[project, ...rest]: WithoutModule<Parameters<Adoption['adopt']>>) => adoption.adopt(project, TRACKER_NOTICES_MODULE, ...rest),
    untrack: (...[project, ...rest]: WithoutModule<Parameters<Adoption['untrack']>>) => adoption.untrack(project, TRACKER_NOTICES_MODULE, ...rest),
    move: (...args: Parameters<Adoption['move']>) => adoption.move(...args),
  }
}
