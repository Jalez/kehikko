import { SPACE_ID } from 'kehikot-module-protocol'

import { heldSpaceOf, keyOf, type HeldSpace } from './spaces.ts'

/**
 * Which kehikko the person last looked at in each space, per project: what going back to a space
 * opens.
 *
 * ## What it was before
 *
 * The space and the kehikko were two facts with nothing between them (`host/context.ts`, "The epic
 * belongs to the project, not to the kehikko"): picking a space never changed the kehikko, so going
 * back to a space showed whatever kehikko the person had last been on anywhere in the project. And
 * the open kehikko was ONE id per browser (`writeOpen`), so a switch into another project found the
 * id of the project just left, not among its own, and opened that project's first kehikko: another
 * project and back always landed on the first.
 *
 * ## What it is
 *
 * The kehikko shown in a space, once the switch to it has been shown, is that space's memory — at
 * any depth, and "no space" (none, or "All spaces") is one more key, `NO_SPACE`. Going to a space
 * without naming a kehikko opens its memory: the space picker and its keyboard, a jump or a pinned
 * place that names none, an agent's jump or offer that names none, a switch into another project,
 * and the first kehikko of a load. Whatever names a kehikko wins and, once shown, is the memory: a
 * jump or Go back naming one, an Inbox item (its kehikko is where its module is), the person's own
 * pick of a kehikko. A module's `view.goto` naming no kehikko keeps the one it was pressed on, so
 * the module that asked stays in sight.
 *
 * A memory names a kehikko by its key; one that is gone, or is no longer in the project, is passed
 * over and today's rule stands, said nowhere. A space with no memory of its own does NOT take its
 * parent's: today's rule (stay where you are; into another project, the browser's last or the first)
 * is what a place never looked at gets, because a parent's kehikko is a guess about another place and
 * a wrong guess is a switch the person did not cause. The first look in it is its own memory.
 *
 * Kept in `frame.sqlite` (`server/projects/spaceKehikot.ts`), this machine's, never in the project:
 * the same in every window, the last choice made in any of them, and through a restart. Written only
 * by the page; no MCP tool writes it. Pure: the page and the server both read this.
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

/** The kehikko remembered for a space, by key; null when there is none. */
export function rememberedKey(memory: SpaceKehikot, project: number, space: string): string | null {
  return memory[String(project)]?.[space] ?? null
}

/**
 * The kehikko to open for a space: its memory, when that kehikko is still one of the project's.
 * Null when there is no memory, or the kehikko it names is gone or elsewhere: then today's rule.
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
