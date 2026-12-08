import type { ListedPart, PartsSetResult } from 'kehikot-module-protocol'

import type { PartsEdit } from '../../src/shared/parts.ts'
import { heldAt, pathOfHeld, type HeldNode } from '../../src/shared/spaceHeld.ts'
import { epicsIn, listEpics } from './holdings.ts'
import { spaceTree, type SpaceEdit, type SpaceEdited } from './spaces.ts'

/**
 * The older words for an edit of the spaces — an epic's parts (`parts.set`, `set_parts`) — as the one edit of the
 * tree they are, so they reach the one writer (`editSpaces`) and are told like every other edit: removing a part is
 * the same restorable mark as removing any space, and a reorganization is told the same way.
 *
 * An epic is named by its id and a part by its id under it, which say what a space HOLDS (`spaceHeld.ts`), not
 * where it now sits: each is turned into the path of the space holding it, in the tree as it is shown.
 */

const NO_EPIC = 'There is no such epic in the open project.'

/** The path of the child of `under` holding `epic`'s part `part`, or null. */
function childHolding(tree: readonly HeldNode[], under: readonly string[], epic: string, part: string): string[] | null {
  const at = pathOfHeld(tree, { epic, part })
  return at && at.length === under.length + 1 && under.every((id, i) => at[i] === id) ? at : null
}

/** `after` (a part id, null for first, absent for last) as the id of a sibling under `under`, or false when it names none. */
function afterIn(tree: readonly HeldNode[], under: readonly string[], epic: string, after: string | null | undefined): string | null | undefined | false {
  if (after === undefined || after === null) return after
  const at = childHolding(tree, under, epic, after)
  return at ? at[at.length - 1]! : false
}

/**
 * A parts edit as an edit of the tree, read against `tree` (the shown tree). `confirm` is a remove's: the same as
 * `edit_space`'s. A refusal is the protocol's outcome and a sentence.
 */
export function spaceEditOfParts(
  tree: readonly HeldNode[],
  epic: string,
  edit: PartsEdit,
  confirm: boolean,
): { ok: true; edit: SpaceEdit } | { ok: false; outcome: 'declined' | 'no-such-part'; why: string } {
  const top = pathOfHeld(tree, { epic })
  if (!top || heldAt(tree, top)?.part !== undefined) return { ok: false, outcome: 'declined', why: NO_EPIC }
  const noPart = { ok: false as const, outcome: 'no-such-part' as const, why: `An id or an after names no part of ${epic}.` }
  if ('add' in edit) {
    const after = afterIn(tree, top, epic, edit.add.after)
    return after === false ? noPart : { ok: true, edit: { create: { parent: top, name: edit.add.name, after } } }
  }
  const id = 'rename' in edit ? edit.rename.id : 'move' in edit ? edit.move.id : edit.remove.id
  const path = pathOfHeld(tree, { epic, part: id })
  if (!path) return noPart
  if ('rename' in edit) return { ok: true, edit: { rename: { path, name: edit.rename.name } } }
  if ('remove' in edit) return { ok: true, edit: { remove: { path, confirm } } }
  /* A move is in the order among its siblings, wherever the part now sits. */
  const after = afterIn(tree, path.slice(0, -1), epic, edit.move.after)
  return after === false ? noPart : { ok: true, edit: { move: { path, after } } }
}

/** An epic's parts as they are listed now, its deleted ones left out (`listEpics`), for `parts.set`'s answer. */
export function partsListed(root: string, epic: string): ListedPart[] {
  const dir = epicsIn(root)
  const row = dir ? listEpics(dir).find((one) => one.slug === epic) : undefined
  return (row?.parts ?? []).map((part) => ({ id: part.id, name: part.heading || part.id }))
}

/** What the one writer did, said as `parts.set`'s result: the outcome, the epic's list as it then stands, and the part. */
export function partsResultOf(root: string, epic: string, edit: PartsEdit, done: SpaceEdited): PartsSetResult {
  const parts = partsListed(root, epic)
  const id = 'add' in edit ? (done.outcome === 'changed' ? (done.path?.at(-1) ?? null) : null) : 'rename' in edit ? edit.rename.id : 'move' in edit ? edit.move.id : edit.remove.id
  if (done.outcome === 'changed' || done.outcome === 'unchanged') return { outcome: done.outcome, parts, id, why: '' }
  if (done.outcome === 'no-such-space') return { outcome: 'no-such-part', parts, id: null, why: done.why }
  return { outcome: 'declined', parts, id: null, why: done.why }
}

/**
 * A module's `parts.set`, made by the one writer: translated, handed to `edited` (the server's `spacesEdited`, which
 * writes through `editSpaces` and tells), and answered in the protocol's shape. A remove is the restorable mark; the
 * module's call is the person's press inside it, and the protocol has no second press to ask for.
 */
export function partsSetBy<P extends { path: string }>(project: P, epic: string, edit: PartsEdit, edited: (project: P, edit: SpaceEdit) => SpaceEdited): PartsSetResult {
  const asked = spaceEditOfParts(spaceTree(project.path), epic, edit, true)
  if (!asked.ok) return { outcome: asked.outcome, parts: partsListed(project.path, epic), id: null, why: asked.why }
  return partsResultOf(project.path, epic, edit, edited(project, asked.edit))
}
