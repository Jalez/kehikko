import type { Database } from 'bun:sqlite'

import { keyOf } from '../../src/shared/spaces.ts'
import { listCanvases, type Canvas } from './canvases.ts'
import { copyKehikko } from './fromProject.ts'
import type { KehikkoPlan } from './newSpaceKehikko.ts'
import { SpaceKehikot } from './spaceKehikot.ts'

/**
 * A space's kehikko swapped by a parent space's conversation (Jalez/kehikko#726): to one of the project's kehikot, or to
 * a new one made from a template (`copyKehikko`, the writer `create_kehikko` with `from` and `edit_space` create use).
 * The swap itself is the person's writer, `SpaceKehikot.remember` — the one `POST /host/space-kehikot` reaches — so
 * module instances are settled the same way and there is no second path into `space_kehikot`. What was there before
 * (the space's own kehikko, or none: it used the one above it) is kept with the act, and Take back puts exactly that
 * back (`undoSwap`). No kehikko is ever renamed here: a template's copy takes the copy's own name.
 */

/** What Take back needs: the space, the key it had as its own before (null: none), and the key it was given. */
export interface SwapUndo {
  space: string
  before: string | null
  after: string
}

export type Swapped = { ok: true; canvas: Canvas; undo: SwapUndo; said: string } | { ok: false; why: string }

export const SWAP_SAYS = {
  same: (name: string) => `It uses the kehikko ${name} already; nothing was swapped.`,
  newEmpty: 'A swap names a kehikko: { use } one of this project’s, or { from: { kehikko }, take? } a new one made from it. Nothing was swapped.',
  noProject: 'There is no project with that id. Nothing was swapped.',
  gone: 'That kehikko swap cannot be taken back: the record of it is incomplete.',
  changed: (name: string) => `The space’s kehikko was changed again since (it is ${name} now), so it was left as it is.`,
  back: (name: string | null) => (name ? `The space uses the kehikko ${name} again.` : 'The space uses the kehikko of the space above it again.'),
} as const

/** A space's kehikko swapped as planned (`kehikkoPlanOf`), by the person's writer. */
export function swapSpaceKehikko(db: Database, project: number, space: readonly string[], plan: KehikkoPlan): Swapped {
  if (plan.kind === 'new') return { ok: false, why: SWAP_SAYS.newEmpty }
  const kept = new SpaceKehikot(db)
  const key = keyOf(space)
  const before = kept.ownOf(project, key)
  if (plan.kind === 'use' && before === plan.canvas.key) return { ok: false, why: SWAP_SAYS.same(plan.canvas.name) }
  let canvas: Canvas
  let said: string
  if (plan.kind === 'use') {
    canvas = plan.canvas
    said = `It uses the kehikko ${canvas.name} (key ${canvas.key}) now.`
  } else {
    const copied = copyKehikko(db, { from: plan.canvas.id, into: project, name: plan.name ?? '', take: plan.take })
    if (!copied.ok) return { ok: false, why: `${copied.why} Nothing was swapped.` }
    canvas = copied.canvas
    said = `It has a new kehikko, ${canvas.name} (key ${canvas.key}), made from ${plan.canvas.name}.`
  }
  if (!kept.remember(project, key, canvas.key)) return { ok: false, why: SWAP_SAYS.noProject }
  return { ok: true, canvas, undo: { space: key, before, after: canvas.key }, said }
}

/** What the log keeps of a swap, read back; null when it is not one. */
export function swapUndoOf(raw: Record<string, unknown> | null | undefined): SwapUndo | null {
  if (!raw || typeof raw.space !== 'string' || typeof raw.after !== 'string') return null
  if (raw.before !== null && typeof raw.before !== 'string') return null
  return { space: raw.space, before: raw.before as string | null, after: raw.after }
}

/** Every swap one act made: one space's (`SwapUndo` itself), or several made at once (`{ swaps: [...] }`). */
export function swapUndosOf(raw: Record<string, unknown> | null | undefined): SwapUndo[] {
  if (raw && Array.isArray(raw.swaps)) {
    const all = raw.swaps.map((one) => (one && typeof one === 'object' ? swapUndoOf(one as Record<string, unknown>) : null))
    return all.every((one) => one !== null) ? (all as SwapUndo[]) : []
  }
  const one = swapUndoOf(raw)
  return one ? [one] : []
}

/**
 * The person's Take back of a swap act: each space's own kehikko put back exactly as it was before — that kehikko, or
 * none (it uses the one above it again) — by the same writer. A space whose kehikko was changed again since is left
 * alone; the others are still put back.
 */
export function undoSwap(db: Database, project: number, raw: Record<string, unknown> | null | undefined): string {
  const undos = swapUndosOf(raw)
  if (!undos.length) return SWAP_SAYS.gone
  const kept = new SpaceKehikot(db)
  const theirs = listCanvases(db).filter((one) => one.project === project)
  const nameOf = (key: string | null) => (key === null ? null : (theirs.find((one) => one.key === key)?.name ?? key))
  const said: string[] = []
  let back = 0
  for (const undo of undos) {
    const now = kept.ownOf(project, undo.space)
    if (now !== undo.after) {
      said.push(undos.length === 1 ? SWAP_SAYS.changed(nameOf(now) ?? 'the one above it') : `${undo.space}: ${SWAP_SAYS.changed(nameOf(now) ?? 'the one above it')}`)
      continue
    }
    if (undo.before === null) kept.forget(project, undo.space)
    else kept.remember(project, undo.space, undo.before)
    back += 1
    if (undos.length === 1) said.push(SWAP_SAYS.back(nameOf(undo.before)))
  }
  return undos.length === 1 ? said.join(' ') : [`${back} of ${undos.length} spaces use the kehikko each had before again.`, ...said].join(' ')
}
