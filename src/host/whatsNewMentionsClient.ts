import type { Release } from '../shared/whatsNewMentions.ts'

/** The page's request about mentions in release notes. The rules are `whatsNewMentions.ts`. */

/** Ask the host to look at these releases' notes for the person's handle. Never throws. */
export async function postMentions(project: number, releases: readonly Release[]): Promise<{ told: number } | null> {
  if (!releases.length) return null
  try {
    const response = await fetch('/host/whats-new/mentions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ project, releases }),
    })
    if (!response.ok) return null
    const body = (await response.json()) as { told?: unknown }
    return { told: typeof body.told === 'number' ? body.told : 0 }
  } catch {
    return null
  }
}
