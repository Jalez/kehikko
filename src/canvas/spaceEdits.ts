/** The edits the space picker asks of the spaces' one writer (`POST /host/spaces`), and what the server says back. */

export type SpaceEditAsked =
  | { create: { parent: string[]; name: string } }
  | { rename: { path: string[]; name: string } }
  | { remove: { path: string[]; confirm?: boolean } }
  | { move: { path: string[]; parent: string[] } }

/** What the server said to an edit: whether it changed, and its sentence when not. */
export interface SpaceEditAnswer {
  outcome: string
  why: string
  path: string[] | null
}
