import type { Database } from 'bun:sqlite'

import { keyOf } from '../../src/shared/spaces.ts'
import { createCanvas, listCanvases, type Canvas } from './canvases.ts'
import { copyKehikko } from './fromProject.ts'
import { keep } from './kehikot.ts'
import { SpaceKehikot } from './spaceKehikot.ts'

/**
 * The kehikko a new space starts with. One space has one kehikko (`src/shared/spaceKehikot.ts`), and whoever
 * creates a child space in its parent chooses it (the person, 8 Dec 2026: "Its parent decides a child is needed,
 * no? So the parent should by default also decide what kehikko it starts off with"): an existing kehikko of the
 * project, one made from another kehikko (`copyKehikko`, the writer `create_kehikko` with `from` uses), or a new
 * empty one. Nothing chosen: a new empty kehikko named as the space. There is no automatic copy of the parent's.
 *
 * Choosing at creation is not a swap: a parent space's conversation may do it through `edit_space` create, and
 * the person through the space picker's new space (`POST /host/spaces`). Swapping later is the person's, or a parent space's conversation's over a sub-space (`swapSpaceKehikko.ts`).
 * The choice is read and checked BEFORE the space is made (`kehikkoPlanOf`), so a bad one changes nothing; the
 * kehikko is made and assigned after (`giveSpaceKehikko`).
 */

/** What the creator asked for, as it came. */
export type KehikkoChoice =
  /** A new empty kehikko, named so, else as the space. */
  | { kind: 'new'; name: string | null }
  /** One of the project's kehikot: its key, its exact name, or its id. */
  | { kind: 'use'; kehikko: string | number }
  /** A new kehikko made from another: in `project` (an id; null: this project), by key, exact name or id. */
  | { kind: 'from'; project: number | null; kehikko: string | number; take: unknown; name: string | null }

/** What will be done, once the space is made. */
export type KehikkoPlan = { kind: 'new'; name: string | null } | { kind: 'use'; canvas: Canvas } | { kind: 'from'; canvas: Canvas; take: unknown; name: string | null }

/** The words of the choice, as `edit_space` and the page say it. */
export const CHOICE_SAYS =
  'kehikko, when given, is { use: a kehikko of this project (key, exact name or id) } | { from: { project?, kehikko }, take?, name? } (a new kehikko made from another) | { name? } (a new empty one). Left out: a new empty kehikko named as the space.'

const nameIn = (value: unknown): string | null | false => {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string' || value.trim().length > 60) return false
  return value.trim() || null
}

const whichIn = (value: unknown): string | number | null => (typeof value === 'number' && Number.isInteger(value)) || (typeof value === 'string' && value.trim() && value.length <= 200) ? (typeof value === 'string' ? value.trim() : value) : null

/**
 * The creator's choice from a request: `{ use }`, `{ from, take?, name? }`, `{ name? }`, or nothing. `from.project`
 * must already be a project id here; the door turns a folder or a name into one first (`projectIn`).
 */
export function kehikkoChoiceIn(raw: unknown): { ok: true; choice: KehikkoChoice } | { ok: false; why: string } {
  if (raw === undefined || raw === null) return { ok: true, choice: { kind: 'new', name: null } }
  if (typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, why: CHOICE_SAYS }
  const said = raw as Record<string, unknown>
  const name = nameIn(said.name)
  if (name === false) return { ok: false, why: `The kehikko's name is a line of at most 60 characters. ${CHOICE_SAYS}` }
  if (said.use !== undefined && said.from !== undefined) return { ok: false, why: `Name one of use and from. ${CHOICE_SAYS}` }
  if (said.use !== undefined) {
    const which = whichIn(said.use)
    return which === null ? { ok: false, why: CHOICE_SAYS } : { ok: true, choice: { kind: 'use', kehikko: which } }
  }
  if (said.from !== undefined) {
    const from = said.from as Record<string, unknown> | null
    const which = from && typeof from === 'object' ? whichIn(from.kehikko) : null
    const project = from?.project === undefined || from?.project === null ? null : typeof from.project === 'number' && Number.isInteger(from.project) ? from.project : undefined
    if (which === null || project === undefined) return { ok: false, why: CHOICE_SAYS }
    return { ok: true, choice: { kind: 'from', project, kehikko: which, take: said.take, name } }
  }
  return { ok: true, choice: { kind: 'new', name } }
}

/** A kehikko among `theirs` by its key, its exact name (case aside; one only) or its id. */
export function kehikkoNamed(theirs: readonly Canvas[], asked: string | number): Canvas | 'several' | null {
  if (typeof asked === 'number') return theirs.find((one) => one.id === asked) ?? null
  const keyed = theirs.find((one) => one.key === asked)
  if (keyed) return keyed
  const named = theirs.filter((one) => one.name.trim().toLowerCase() === asked.trim().toLowerCase())
  return named.length === 1 ? named[0]! : named.length > 1 ? 'several' : null
}

/** The choice checked against what there is, before anything is made: what will be done, or why not, in words. */
export function kehikkoPlanOf(db: Database, project: number, choice: KehikkoChoice): { ok: true; plan: KehikkoPlan } | { ok: false; why: string } {
  if (choice.kind === 'new') return { ok: true, plan: choice }
  const source = choice.kind === 'from' ? (choice.project ?? project) : project
  const theirs = listCanvases(db).filter((one) => one.project === source)
  const listed = theirs.length ? `Its kehikot: ${theirs.map((one) => `${one.id}: ${JSON.stringify(one.name)} (key ${one.key})`).join(', ')}.` : 'It has no kehikot.'
  const found = kehikkoNamed(theirs, choice.kehikko)
  if (found === 'several') return { ok: false, why: `More than one kehikko there is called ${choice.kehikko}; name it by its key. ${listed}` }
  if (!found) return { ok: false, why: `There is no kehikko ${JSON.stringify(choice.kehikko)} there. ${listed}` }
  return { ok: true, plan: choice.kind === 'use' ? { kind: 'use', canvas: found } : { kind: 'from', canvas: found, take: choice.take, name: choice.name } }
}

/**
 * The new space's kehikko made (or found) and made the space's own. Answers the kehikko and a sentence, or why it
 * could not be: then the space stands and uses the kehikko of the space above it until the person chooses one.
 */
export function giveSpaceKehikko(
  db: Database,
  project: number,
  space: readonly string[],
  spaceName: string,
  plan: KehikkoPlan,
): { ok: true; canvas: Canvas; said: string } | { ok: false; why: string } {
  let canvas: Canvas
  let said: string
  if (plan.kind === 'use') {
    canvas = plan.canvas
    said = `It uses the kehikko ${canvas.name} (key ${canvas.key}).`
  } else if (plan.kind === 'from') {
    const copied = copyKehikko(db, { from: plan.canvas.id, into: project, name: plan.name ?? '', take: plan.take })
    if (!copied.ok) return { ok: false, why: copied.why }
    canvas = copied.canvas
    said = `It has a new kehikko, ${canvas.name} (key ${canvas.key}), made from ${plan.canvas.name}.`
  } else {
    canvas = createCanvas(db, (plan.name ?? spaceName).slice(0, 60).trim() || 'kehikko', project)
    keep(db, project)
    said = `It has a new empty kehikko, ${canvas.name} (key ${canvas.key}).`
  }
  if (!new SpaceKehikot(db).remember(project, keyOf(space), canvas.key, { fresh: true })) return { ok: false, why: 'There is no project with that id.' }
  return { ok: true, canvas, said }
}
