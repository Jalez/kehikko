import { epicsIn, readStepsAnswer } from '../projects/holdings.ts'
import type { Door } from './door.ts'

/** How many steps whose turn is the person's are named, at most. */
export const YOURS_MOST = 8

/**
 * The steps of an epic whose turn is the person's (`steps.status`, protocol 2.119.0), in one line an agent
 * reads: at most `YOURS_MOST`, each with its title and why, and how many more. Worked out now, as every ask
 * of it is; nothing when no step is the person's, or it cannot be said (no epic, no way to ask).
 */
export async function turnWords(door: Pick<Door, 'stepTurns'>, root: string | null, epic: string | null): Promise<string> {
  if (!door.stepTurns || !root || !epic) return ''
  try {
    const said = await door.stepTurns.status(root, epic)
    const yours = said?.steps.filter((one) => one.turn === 'you') ?? []
    if (!yours.length) return ''
    const dir = epicsIn(root)
    const listed = dir ? readStepsAnswer(dir, epic) : null
    const titles = new Map<string, string>()
    for (const step of Array.isArray(listed?.steps) ? (listed.steps as { module?: unknown; id?: unknown; title?: unknown }[]) : []) {
      if (typeof step.module === 'string' && typeof step.id === 'string' && typeof step.title === 'string') titles.set(JSON.stringify([step.module, step.id]), step.title)
    }
    const named = yours.slice(0, YOURS_MOST).map((one) => `“${titles.get(JSON.stringify([one.module, one.id])) ?? one.id}” (${one.id}): ${one.why}`)
    const more = yours.length > YOURS_MOST ? ` And ${yours.length - YOURS_MOST} more.` : ''
    return `Steps of ${epic} whose turn is the person’s (worked out now, from the conversations, the plan and the tracker reading; never stored): ${named.join(' · ')}${more}`
  } catch {
    return ''
  }
}
