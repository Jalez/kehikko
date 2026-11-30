import { z } from 'zod'

import { checkoutsSchema, type Checkouts } from '../shared/checkouts.ts'

const answerSchema = z.object({ checkouts: checkoutsSchema.nullable() })

/** A project's git checkouts by space, as the host works them out now; null where the project has no repository. */
export async function fetchCheckouts(project: number, signal?: AbortSignal): Promise<Checkouts | null> {
  const response = await fetch(`/host/checkouts?project=${project}`, { signal, cache: 'no-store' })
  if (!response.ok) throw new Error(`The checkouts could not be read (${response.status}).`)
  return answerSchema.parse(await response.json()).checkouts
}
