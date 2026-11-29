import { trashedSchema, unusedListSchema, type Trashed, type UnusedList } from '../shared/unusedFolders.ts'

/** The page's requests about unused folders. The shapes are `unusedFolders.ts`. */

async function said(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null
  return typeof body?.error === 'string' ? body.error : `Kehikot answered ${response.status}.`
}

/** Every folder Kehikot no longer uses, each checked now. Moves nothing. */
export async function fetchUnused(signal?: AbortSignal): Promise<UnusedList> {
  const response = await fetch('/host/unused-folders', { signal, cache: 'no-store' })
  if (!response.ok) throw new Error(await said(response))
  return unusedListSchema.parse(await response.json())
}

/** Move these to the Trash (each is checked again first, and one that fails is kept). */
export async function trashUnused(dirs: string[]): Promise<Trashed> {
  const response = await fetch('/host/unused-folders', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ trash: dirs }) })
  if (!response.ok) throw new Error(await said(response))
  return trashedSchema.parse(await response.json())
}
