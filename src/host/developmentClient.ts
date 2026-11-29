import { developmentSchema, type Development, type DevelopmentChange } from '../shared/development.ts'

/** The page's requests about developing modules. The shapes and words are `development.ts`. */

async function said(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null
  return typeof body?.error === 'string' ? body.error : `Kehikot answered ${response.status}.`
}

/** The switch, every official module here and where it runs from, and how a switch is going. */
export async function fetchDevelopment(signal?: AbortSignal): Promise<Development> {
  const response = await fetch('/host/development', { signal, cache: 'no-store' })
  if (!response.ok) throw new Error(await said(response))
  return developmentSchema.parse(await response.json())
}

/** Turn the switch, or change one module; answers the state after it. Moving modules goes on after the answer. */
export async function changeDevelopment(change: DevelopmentChange): Promise<Development> {
  const response = await fetch('/host/development', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(change) })
  if (!response.ok) throw new Error(await said(response))
  return developmentSchema.parse(await response.json())
}
