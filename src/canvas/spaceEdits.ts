/** The edits the space picker asks of the spaces' one writer (`POST /host/spaces`), and what the server says back. */

/**
 * A new space's one kehikko, as the person chose it beside its name (`server/projects/newSpaceKehikko.ts`): one of
 * the project's kehikot, a new one made from one of them, or (left out) a new empty kehikko named as the space.
 */
/** `{}`: a new empty one. Left out of a create: its parent's (Jalez/kehikko#731). */
export type NewSpaceKehikko = { use: string } | { from: { kehikko: string } } | Record<string, never>

export type SpaceEditAsked =
  /* Protocol 2.159.0: every new space says what it provides (`summary`); `describe` changes it. */
  | { create: { parent: string[]; name: string; summary: string; kehikko?: NewSpaceKehikko } }
  | { rename: { path: string[]; name: string } }
  | { describe: { path: string[]; summary: string } }
  | { remove: { path: string[]; confirm?: boolean } }
  | { move: { path: string[]; parent: string[] } }
  /* Protocol 2.159.0 (#675): "Also show under…" and "Remove from here" (`SpaceAlsoUnder.tsx`). */
  | { addParent: { path: string[]; parent: string[] } }
  | { removeParent: { path: string[]; parent: string[] } }

/** What the server said to an edit: whether it changed, and its sentence when not. */
export interface SpaceEditAnswer {
  outcome: string
  why: string
  path: string[] | null
}
