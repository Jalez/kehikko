import { z } from 'zod'
import { canvasSchema, type Canvas } from '../shared/canvases.ts'
import type { CopyTake, ElsewhereProject } from '../shared/fromProject.ts'

/** The page's requests for starting a kehikko from another project's. The rules are `fromProject.ts`. */

const elsewhereSchema = z.object({
  projects: z.array(
    z.object({
      id: z.number(),
      name: z.string(),
      path: z.string(),
      visited: z.number().nullable(),
      missing: z.boolean().default(false),
      kehikot: z.array(
        z.object({
          id: z.number(),
          key: z.string(),
          name: z.string(),
          containers: z.array(z.object({ module: z.string(), x: z.number(), y: z.number(), w: z.number(), h: z.number() })),
          folded: z.number().default(0),
          skills: z.array(z.string()).default([]),
          primary: z.string().nullable().default(null),
          connections: z.boolean().default(false),
        }),
      ),
    }),
  ),
})

/** Every other project this host knows, recent first, with its kehikot. */
export async function fetchElsewhere(project: number | null, signal?: AbortSignal): Promise<ElsewhereProject[]> {
  const response = await fetch(`/host/kehikot/elsewhere${project === null ? '' : `?project=${project}`}`, { signal, cache: 'no-store' })
  if (!response.ok) throw new Error(await reason(response))
  return elsewhereSchema.parse(await response.json()).projects
}

/** Make a kehikko in `into` from kehikko `from` of another project. */
export async function copyKehikko(body: { from: number; into: number | null; name: string; take: CopyTake }): Promise<{ canvas: Canvas; said: string }> {
  const response = await fetch('/host/kehikot/copy', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(await reason(response))
  return z.object({ canvas: canvasSchema, said: z.string() }).parse(await response.json())
}

async function reason(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null
  if (body && typeof body.error === 'string') return body.error
  return `Kehikot answered with error ${response.status}`
}
