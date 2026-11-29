import { z } from 'zod'
import { layoutContainerSchema, type Layout, type Shelves } from '../shared/layouts.ts'

/** The page's requests about saved layouts. The rules are `layouts.ts`. */

const layoutSchema = z.object({
  id: z.string(),
  from: z.enum(['builtin', 'project', 'mine']),
  name: z.string(),
  summary: z.string(),
  containers: z.array(layoutContainerSchema.extend({ optional: z.boolean().optional() })),
})

/** Every layout this page could start a kehikko from, for the open project. */
export async function fetchLayouts(project: number | null, signal?: AbortSignal): Promise<Shelves> {
  const response = await fetch(`/host/layouts${project === null ? '' : `?project=${project}`}`, { signal, cache: 'no-store' })
  if (!response.ok) throw new Error(await reason(response))
  return z
    .object({
      builtIn: z.array(layoutSchema),
      project: z.array(layoutSchema),
      mine: z.array(layoutSchema),
      trouble: z.array(z.string()).default([]),
    })
    .parse(await response.json())
}

/** Save a kehikko as a layout, on the project's shelf or the person's own. */
export async function saveLayout(body: {
  kehikko: number
  name: string
  summary?: string
  where: 'project' | 'mine'
}): Promise<Layout> {
  const response = await fetch('/host/layouts', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(await reason(response))
  return z.object({ layout: layoutSchema }).parse(await response.json()).layout
}

async function reason(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null
  if (body && typeof body.error === 'string') return body.error
  return `Kehikot answered with error ${response.status}`
}
