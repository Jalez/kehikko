import { kehikkoChoiceIn, kehikkoPlanOf, type KehikkoPlan } from '../../projects/newSpaceKehikko.ts'
import { listCanvases } from '../../projects/canvases.ts'
import { SpaceKehikot } from '../../projects/spaceKehikot.ts'
import type { Door } from '../door.ts'
import { projectIn } from '../where.ts'
import { missingSaid } from '../words.ts'

/** The creator's kehikko choice, its `from.project` turned from a folder, name or id into one of this host's projects, and checked. */
export function planIn(door: Door, project: number, raw: unknown): { ok: true; plan: KehikkoPlan } | { ok: false; why: string } {
  let asked = raw
  const from = raw && typeof raw === 'object' ? (raw as { from?: unknown }).from : undefined
  if (from && typeof from === 'object' && (from as { project?: unknown }).project !== undefined && (from as { project?: unknown }).project !== null) {
    const found = projectIn(door.db, (from as { project: unknown }).project)
    if (!found.ok) return { ok: false, why: found.why }
    if (found.project.missing) return { ok: false, why: missingSaid(found.project) }
    asked = { ...(raw as object), from: { ...(from as object), project: found.project.id } }
  }
  const choice = kehikkoChoiceIn(asked)
  return choice.ok ? kehikkoPlanOf(door.db, project, choice.choice) : choice
}

/** Said of a space made with no kehikko chosen: it uses the one above it, and nothing was made. */
export function inheritedSaid(door: Door, project: number, path: readonly string[]): string {
  const uses = new SpaceKehikot(door.db).of(project, path) ?? listCanvases(door.db).find((one) => one.project === project) ?? null
  return uses
    ? ` It uses the kehikko of the space above it, ${uses.name} (key ${uses.key}); no kehikko was made. Give it its own with kehikko: { name? } or { from }, or swap it later (swap).`
    : ''
}
