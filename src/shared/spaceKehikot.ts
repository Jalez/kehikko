import { SPACE_ID } from 'kehikot-module-protocol'

import { heldSpaceOf, keyOf, type HeldSpace } from './spaces.ts'

/**
 * Which kehikko each space uses, per project: one space has one kehikko (the person, 8 Dec 2026: "one space
 * has one kehikko. You can change that kehikko to some other kehikko, but by default its only using one
 * kehikko at a time").
 *
 * ## What it was before
 *
 * The space and the kehikko were two facts with nothing between them, and then the kehikko last LOOKED AT
 * in a space: the header listed every kehikko of the project to pick between, in any space. Now that row is
 * the space's kehikko: going into a space shows it, and the header names it and offers to swap it.
 *
 * ## What it is
 *
 * One row per project and space, at any depth; the root space (the project: none, or "All spaces") is one
 * more key, `NO_SPACE`. A space's kehikko is set by:
 *  - whoever creates the space (`edit_space` create, the space picker's new space): an existing kehikko,
 *    one made from another, or a new empty one; none chosen, no row: it uses its parent's (`server/projects/newSpaceKehikko.ts`);
 *  - the person's swap in the header (`Canvases.tsx`), and a jump, pinned place or Inbox item the person
 *    takes that names another kehikko: once shown, it is the space's kehikko. A parent space's conversation
 *    swaps a sub-space's with `edit_space` swap, an act the person sees in the Inbox and takes back
 *    (`server/projects/swapSpaceKehikko.ts`); any other agent offers a jump (`offer_jump`) and never swaps.
 *
 * A space with no row of its own (one made before this, or by the older `create_epic`/`set_parts`, or by a
 * module) uses the nearest space above it that has one, up to the root (`kehikkoOfSpace`), until the person
 * swaps it. A row naming a kehikko that is gone is passed over the same way. With nothing at all, the page
 * stays where it is and the server takes the project's first. The first look in such a space is not written:
 * only a kehikko other than the one it would use becomes its own (`useSpaceKehikot`).
 *
 * Kept in `frame.sqlite` (`server/projects/spaceKehikot.ts`), this machine's, never in the project: a
 * teammate's pull never moves the person's canvas. Pure: the page and the server both read this.
 */

/** Project id → space key → the kehikko's key. */
export type SpaceKehikot = Readonly<Record<string, Readonly<Record<string, string>>>>

export const NO_SPACES: SpaceKehikot = {}

/** The key of "no space": none, or "All spaces". */
export const NO_SPACE = ''

/** The longest path of ids a key holds, as a visit's. */
const DEEPEST = 12

/** A kehikko's key, as `kehikko_settings` holds it. */
export const KEHIKKO_KEY = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/

/** The space a subject stands in, as a memory's key: its path of ids, or `NO_SPACE`. The children picked in it are aside. */
export function spaceKeyOf(subject: { epic: string | null; scope?: string; parts: readonly string[]; space?: HeldSpace }): string {
  return keyOf(heldSpaceOf(subject)?.ids ?? [])
}

/** The same, of a place a go is made to (`shared/jump.ts`): its space beside epic and parts when it has one. */
export function placeSpaceKey(place: { epic: string | null; scope?: string; parts: readonly string[]; space?: readonly string[]; spacePicked?: readonly string[] }): string {
  return spaceKeyOf({
    epic: place.epic,
    ...(place.scope ? { scope: place.scope } : {}),
    parts: place.parts,
    ...(place.space?.length ? { space: { ids: [...place.space], picked: [...(place.spacePicked ?? [])] } } : {}),
  })
}

/** Whether a string is a space key: `NO_SPACE`, or a path of ids. */
export function isSpaceKey(value: unknown): value is string {
  if (value === NO_SPACE) return true
  if (typeof value !== 'string' || value.length > 800) return false
  const ids = value.split('/')
  return ids.length <= DEEPEST && ids.every((id) => SPACE_ID.test(id))
}

/** What a page's POST names: a project, a space and the kehikko shown there; null for anything else. */
export function spaceKehikkoOf(body: unknown): { project: number; space: string; kehikko: string } | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null
  const { project, space, kehikko } = body as Record<string, unknown>
  if (typeof project !== 'number' || !Number.isInteger(project) || project <= 0) return null
  if (!isSpaceKey(space)) return null
  if (typeof kehikko !== 'string' || !KEHIKKO_KEY.test(kehikko)) return null
  return { project, space, kehikko }
}

/** The kehikko row of a space itself, by key; null when there is none. */
export function rememberedKey(memory: SpaceKehikot, project: number, space: string): string | null {
  return memory[String(project)]?.[space] ?? null
}

/**
 * The kehikko of a space's own row, when that kehikko is still one of the project's. Null when the space has
 * no row, or the kehikko it names is gone or elsewhere.
 */
export function rememberedIn<C extends { id: number; key?: string; project: number | null }>(
  memory: SpaceKehikot,
  project: number,
  space: string,
  canvases: readonly C[],
): C | null {
  const key = rememberedKey(memory, project, space)
  if (key === null) return null
  return canvases.find((one) => one.project === project && one.key === key) ?? null
}

/**
 * THE RULE: the kehikko a space uses. Its own row, else the nearest space above it with one, up to the root
 * (`NO_SPACE`), each passed over when the kehikko it names is gone. Null when none has one: the caller's
 * fallback (the page stays where it is, the server takes the project's first).
 */
export function kehikkoOfSpace<C extends { id: number; key?: string; project: number | null }>(
  memory: SpaceKehikot,
  project: number,
  space: string,
  canvases: readonly C[],
): C | null {
  const ids = space === NO_SPACE ? [] : space.split('/')
  for (let depth = ids.length; depth >= 0; depth--) {
    const found = rememberedIn(memory, project, ids.slice(0, depth).join('/'), canvases)
    if (found) return found
  }
  return null
}

/** The memory with one space's kehikko set. The same object when nothing changes. */
export function withRemembered(memory: SpaceKehikot, project: number, space: string, kehikko: string): SpaceKehikot {
  if (rememberedKey(memory, project, space) === kehikko) return memory
  const id = String(project)
  return { ...memory, [id]: { ...(memory[id] ?? {}), [space]: kehikko } }
}

/** A stored or answered memory, kept to what it may say. */
export function spaceKehikotFrom(value: unknown): SpaceKehikot {
  const out: Record<string, Record<string, string>> = {}
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return out
  for (const [project, spaces] of Object.entries(value)) {
    if (!/^[1-9][0-9]*$/.test(project) || typeof spaces !== 'object' || spaces === null || Array.isArray(spaces)) continue
    for (const [space, kehikko] of Object.entries(spaces)) {
      if (isSpaceKey(space) && typeof kehikko === 'string' && KEHIKKO_KEY.test(kehikko)) (out[project] ??= {})[space] = kehikko
    }
  }
  return out
}
