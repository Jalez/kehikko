import { nodeAt, plansUnion, sameSpace, type StatusStep } from 'kehikot-module-protocol'

import { spaceStore } from '../base/spaceStore.ts'
import { epicsIn, readStepsAnswer } from './holdings.ts'
import { spaceTreeView } from './spaces.ts'

/**
 * `steps.list`'s answer for ONE space, at any depth (protocol 2.138.0, `steps.list { space }`): the loose steps of
 * every plan its planners keep for it — the plan in the space's own `modules/<m>/steps.json` (`readSpacePlans`), and,
 * for a top-level space, the older epic-keyed plans too (`readStepsAnswer`), which come first. Root (`[]`) is a space
 * like any other. Null when the project has no such space.
 */
export function readSpaceSteps(root: string, space: readonly string[]): Readonly<Record<string, unknown>> | null {
  /* Once per version of the project and space (`spaceStore.derive`): shared by every asker, never changed. */
  return spaceStore.derive(root, `space steps\n${space.join('/')}`, () => spaceStepsNow(root, space))
}

function spaceStepsNow(root: string, space: readonly string[]): Readonly<Record<string, unknown>> | null {
  const dir = epicsIn(root)
  const older = space.length === 1 && dir ? readStepsAnswer(dir, space[0]!) : null
  /* From the store of the tree (`plansUnder`), never a walk of the disk per ask (#611). */
  const own = spaceStore.plansUnder(root, space).filter((one) => sameSpace(one.ids, space) && one.module !== null)
  if (!own.length) {
    if (older) return older
    return space.length === 0 || nodeAt(spaceTreeView(root), [...space]) ? { steps: [], phases: [], providers: [] } : null
  }
  const union = plansUnion(own.map((one) => ({ module: one.module!, plan: one.plan })))
  if (!older || !Array.isArray(older.steps)) return union
  const had = new Set((Array.isArray(older.providers) ? older.providers : []).map((one) => (one as { module?: unknown }).module))
  const more = (list: readonly { module: string }[]) => list.filter((one) => !had.has(one.module))
  return {
    ...older,
    steps: [...(older.steps as unknown[]), ...more(union.steps)],
    phases: [...(Array.isArray(older.phases) ? older.phases : []), ...more(union.phases)],
    providers: [...(Array.isArray(older.providers) ? older.providers : []), ...more(union.providers)],
  }
}

/** The loose steps of one space's plans, as `steps.status` reads them; null when the project has no such space. */
export function spaceStepsOf(root: string, space: readonly string[]): StatusStep[] | null {
  const said = readSpaceSteps(root, space)
  if (said === null) return null
  return Array.isArray(said.steps) ? (said.steps as StatusStep[]) : []
}

/** The steps of one epic's plans, epic-keyed, as a step's record reads them; null when the project has none to read. */
export function epicStepsOf(root: string, epic: string): StatusStep[] | null {
  const dir = epicsIn(root)
  const said = dir ? readStepsAnswer(dir, epic) : null
  if (said === null) return null
  return Array.isArray(said.steps) ? (said.steps as StatusStep[]) : []
}
