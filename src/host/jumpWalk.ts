import { NOT_GREETED } from './conversation.ts'
import type { Presses, Walked } from './presses.ts'
import { TOLD_WHY_MAX, type Told } from '../shared/jump.ts'

/** Walking the frames on a kehikko to a step, after the jump `jump.ts` planned. */

/** Walk each of `ids` to the step, all at once, and hear what each said. A frame not standing is left out. */
export async function walkAll(presses: Pick<Presses, 'walk'>, ids: readonly string[], target: { epic: string; step: number }): Promise<Told[]> {
  const asked = ids.map((id) => [id, presses.walk(id, target)] as const)
  const out: Told[] = []
  for (const [module, walking] of asked) {
    if (!walking) continue
    const came: Walked = await walking.catch((): Walked => ({ found: false, why: 'it did not answer' }))
    out.push({ module, found: came.found, why: came.found ? '' : came.why.slice(0, TOLD_WHY_MAX) })
  }
  return out
}

/**
 * The walk after a jump: the frames of a kehikko just switched to are still
 * coming up, so a container that is not standing yet, or not yet greeted, is
 * asked again a moment later, a few times. `ids` answers null once the person
 * is somewhere else, which ends it.
 */
export async function walkSoon(
  presses: Pick<Presses, 'walk'>,
  ids: () => readonly string[] | null,
  target: { epic: string; step: number },
  { tries = 10, gapMs = 400, wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms)) } = {},
): Promise<Told[]> {
  const heard = new Map<string, Told>()
  const unheard = () => (ids() ?? []).filter((id) => !heard.has(id))
  for (let attempt = 0; attempt < tries; attempt++) {
    if (ids() === null) break
    const waiting = unheard()
    if (!waiting.length) break
    const came = await Promise.all(
      waiting.map(async (id) => [id, (await presses.walk(id, target)?.catch((): Walked => ({ found: false, why: 'it did not answer' }))) ?? null] as const),
    )
    for (const [module, walked] of came) {
      if (walked === null || (!walked.found && walked.why === NOT_GREETED)) continue
      heard.set(module, { module, found: walked.found, why: walked.found ? '' : walked.why.slice(0, TOLD_WHY_MAX) })
    }
    if (attempt < tries - 1 && unheard().length) await wait(gapMs)
  }
  for (const id of unheard()) heard.set(id, { module: id, found: false, why: 'it was not ready in time' })
  return [...heard.values()]
}
