import { kehikkoChoiceIn, kehikkoPlanOf, type KehikkoPlan } from '../../projects/newSpaceKehikko.ts'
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
