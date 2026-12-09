import { z } from 'zod'

/**
 * The page's side of `server/git/feedback.ts`: a module's GitHub issues opened by
 * this person, and a new one. Refusals arrive as the server's sentence.
 */

const statusSchema = z.enum(['open', 'completed', 'not planned', 'closed'])

const itemSchema = z.object({
  number: z.number(),
  title: z.string(),
  status: statusSchema,
  url: z.string(),
  updatedAt: z.string(),
})

const listingSchema = z.object({ repo: z.string(), items: z.array(itemSchema) })

export type Status = z.infer<typeof statusSchema>
export type Item = z.infer<typeof itemSchema>
export type Listing = z.infer<typeof listingSchema>

/* The last listing per module, so a menu opened a second time draws at once
   while it asks again. */
const seen = new Map<string, Listing>()

export function cachedFeedback(module: string): Listing | null {
  return seen.get(module) ?? null
}

/**
 * A refusal, with the server's status: 404 and 409 mean there is no repository to send to (no such
 * module, or none known for it), which trying again will not change; anything else may pass.
 */
export class FeedbackRefused extends Error {
  readonly status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
  /** No repository is known for this module, so nothing can be sent. */
  get nowhere(): boolean {
    return this.status === 404 || this.status === 409
  }
}

export async function fetchFeedback(module: string, signal?: AbortSignal): Promise<Listing> {
  const response = await fetch(`/host/feedback?module=${encodeURIComponent(module)}`, { signal })
  if (!response.ok) throw new FeedbackRefused(await reason(response), response.status)
  const listing = listingSchema.parse(await response.json())
  seen.set(module, listing)
  return listing
}

export interface Draft {
  module: string
  title: string
  body: string
  kehikko: string | null
  /** The space the project is in, its ids joined by `/`; null for Root. */
  space: string | null
  /** The diagnostic lines the person kept, when they chose to add them; the server checks them again. */
  diagnostics?: string[]
}

/** The diagnostics a person may add about a module, already scrubbed by the host, line by line. */
export async function fetchDiagnostics(module: string, signal?: AbortSignal): Promise<string[]> {
  const response = await fetch(`/host/feedback/diagnostics?module=${encodeURIComponent(module)}`, { signal, cache: 'no-store' })
  if (!response.ok) throw new FeedbackRefused(await reason(response), response.status)
  return z.object({ lines: z.array(z.string()) }).parse(await response.json()).lines
}

/** File one issue; the new item is put at the top of the kept listing. */
export async function sendFeedback(draft: Draft): Promise<Item> {
  const response = await fetch('/host/feedback', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(draft),
  })
  if (!response.ok) throw new Error(await reason(response))
  const { repo, item } = z.object({ repo: z.string(), item: itemSchema }).parse(await response.json())
  const was = seen.get(draft.module)
  seen.set(draft.module, { repo, items: [item, ...(was?.items ?? []).filter((one) => one.number !== item.number)] })
  return item
}

async function reason(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null
  if (body && typeof body.error === 'string') return body.error
  return `Kehikot answered with error ${response.status}`
}
