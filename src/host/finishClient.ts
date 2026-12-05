/**
 * The page's way to Finish and Reopen a space, and to which spaces are finished (`server/projects/checkoutCare.ts`).
 * The two writes are the page's alone (`PAGE_ONLY`), on the person's press in the space picker.
 */

export type Finished = { ok: true; said: string[] } | { ok: false; why: string }

export interface FinishDoor {
  finished(project: number): Promise<string[]>
  finish(project: number, space: readonly string[]): Promise<Finished>
  reopen(project: number, space: readonly string[]): Promise<Finished>
}

async function post(path: string, project: number, space: readonly string[]): Promise<Finished> {
  try {
    const response = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ project, space }) })
    const body = (await response.json().catch(() => null)) as { ok?: boolean; said?: string[]; error?: string } | null
    return response.ok && body?.ok ? { ok: true, said: body.said ?? [] } : { ok: false, why: body?.error ?? 'Kehikot did not answer. Try again in a moment.' }
  } catch {
    return { ok: false, why: 'Kehikot did not answer. Try again in a moment.' }
  }
}

export const finishDoor: FinishDoor = {
  async finished(project) {
    try {
      const response = await fetch(`/host/spaces/finished?project=${project}`, { cache: 'no-store' })
      const body = (await response.json()) as { finished?: unknown }
      return Array.isArray(body.finished) ? body.finished.filter((one): one is string => typeof one === 'string') : []
    } catch {
      return []
    }
  },
  finish: (project, space) => post('/host/spaces/finish', project, space),
  reopen: (project, space) => post('/host/spaces/reopen', project, space),
}
