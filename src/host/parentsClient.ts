import type { ParentChange, ParentsView } from '../shared/orchestrator.ts'
import { announceSpacesChanged } from './spacesNews.ts'

/**
 * The page's side of parent spaces (protocol 2.128.0, `server/agents/orchestrator/routes.ts`): read them, and the
 * person's presses — the limits and the answering switch, a space's switch, Stop, Resume and Take back, each for one
 * parent by its row id. Every write is a page-only route. A read answers null when the server could not be reached; a
 * write answers what is in force after, or why not.
 */

export type ParentsDone = { ok: true; view: ParentsView; said?: string } | { ok: false; why: string }

export async function fetchParents(project: number): Promise<ParentsView | null> {
  try {
    const response = await fetch(`/host/orchestrator?project=${project}`)
    if (!response.ok) return null
    const got = (await response.json()) as { ok?: unknown; parents?: unknown }
    return got.ok === true && got.parents && typeof got.parents === 'object' ? (got.parents as ParentsView) : null
  } catch {
    return null
  }
}

async function post(path: string, project: number, body: Record<string, unknown> = {}): Promise<ParentsDone> {
  try {
    const response = await fetch(`/host/orchestrator/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ project, ...body }) })
    const got = (await response.json().catch(() => null)) as { ok?: unknown; parents?: unknown; why?: unknown; error?: unknown; said?: unknown } | null
    if (got?.ok === true && got.parents && typeof got.parents === 'object') {
      announceSpacesChanged(project)
      return { ok: true, view: got.parents as ParentsView, ...(typeof got.said === 'string' ? { said: got.said } : {}) }
    }
    return { ok: false, why: typeof got?.why === 'string' ? got.why : typeof got?.error === 'string' ? got.error : 'Kehikot did not answer.' }
  } catch {
    return { ok: false, why: 'Kehikot did not answer.' }
  }
}

export const saveParents = (project: number, change: ParentChange): Promise<ParentsDone> => post('settings', project, change)
/** The person's switch of one space's running of its sub-spaces (`[]`: the project itself). */
export const switchParent = (project: number, space: readonly string[], off: boolean): Promise<ParentsDone> => post('switch', project, { space: [...space], off })
export const stopParent = (project: number, parent: number): Promise<ParentsDone> => post('stop', project, { parent })
export const resumeParent = (project: number, parent: number): Promise<ParentsDone> => post('resume', project, { parent })
export const takeBackAct = (project: number, parent: number, id: number): Promise<ParentsDone> => post('take-back', project, { parent, id })

/** Everything the page asks of the parents' routes, injectable for tests. */
export const PARENTS_DOOR = { load: fetchParents, save: saveParents, switch: switchParent, stop: stopParent, resume: resumeParent, takeBack: takeBackAct }
export type ParentsDoor = typeof PARENTS_DOOR
