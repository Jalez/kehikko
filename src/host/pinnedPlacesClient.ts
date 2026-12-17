import { z } from 'zod'
import type { PinEdit } from '../shared/pageEdits.ts'
import { pinnedPlaceSchema, type PinnedPlace } from '../shared/pinnedPlaces.ts'

/** The page's requests about pinned places. The rules are `pinnedPlaces.ts`. */

const answerSchema = z.object({ pinned: z.array(pinnedPlaceSchema) })

/** The pins, first first. */
export async function fetchPinned(signal?: AbortSignal): Promise<PinnedPlace[]> {
  const response = await fetch('/host/pinned-places', { signal, cache: 'no-store' })
  if (!response.ok) throw new Error(`pinned places: ${response.status}`)
  return answerSchema.parse(await response.json()).pinned
}

/** Make one change; answers the pins as they now are. */
export async function editPinned(edit: PinEdit): Promise<PinnedPlace[]> {
  const response = await fetch('/host/pinned-places', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(edit),
  })
  const body = (await response.json().catch(() => null)) as { pinned?: unknown; error?: unknown } | null
  if (!response.ok) throw new Error(typeof body?.error === 'string' ? body.error : `pinned places: ${response.status}`)
  return answerSchema.parse(body).pinned
}
