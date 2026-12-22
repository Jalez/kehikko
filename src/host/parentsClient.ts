import { parentActOf, type ParentChange, type ParentsView, type SubSpacesAsk } from '../shared/orchestrator.ts'
import { announceSpacesChanged } from './spacesNews.ts'

/**
 * The page's side of parent spaces (protocol 2.128.0, `server/agents/orchestrator/routes.ts`): read them, and the
 * person's presses — the limits and the answering switch, a space's switch, Start sub-spaces, Stop, Plan sub-spaces and
 * Organize in a space's header, and Take back on an act's Inbox item. Every write is a page-only route. A read answers null when the server could not be reached; a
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
/** Start sub-spaces in a space's header (`[]`: Root). */
export const startParent = (project: number, space: readonly string[]): Promise<ParentsDone> => post('start', project, { space: [...space] })
export const stopParent = (project: number, parent: number): Promise<ParentsDone> => post('stop', project, { parent })
/** Plan sub-spaces or Organize in a space's header (`[]`: Root), on the kehikko open: its conversation is asked to propose a shape. */
export const askParent = (project: number, space: readonly string[], kind: SubSpacesAsk, kehikko: string | null): Promise<ParentsDone> =>
  post('ask', project, { space: [...space], kind, kehikko })
/** Cancel beside "Planning sub-spaces…" (`[]`: Root): the request in hand taken back, or its conversation told. */
export const cancelAsk = (project: number, space: readonly string[]): Promise<ParentsDone> => post('cancel', project, { space: [...space] })

/** Everything the page asks of the parents' routes, injectable for tests. */
type Address = { module: string; session: string }
const choose = (project: number, space: string[], next: Address, expected: Address | null, transfer?: { project: number; space: string[]; from: Address | null; to: Address; queued: number[]; watches: string[] }) => post('choose', project, { space, next, expected, transfer })
export const PARENTS_DOOR = { choose, load: fetchParents, save: saveParents, switch: switchParent, start: startParent, stop: stopParent, ask: askParent, cancel: cancelAsk }

type Done = { outcome: 'done' | 'declined'; changed: number; why: string }

/** What the Inbox door is handed (`InboxDoor.parents`): Take back on a parent's act, by its item, in the open project unless another is named. */
export const parentActsDoor = (open: number | null) => ({
  takeBack: async (key: { module: string; id: string }, project?: number): Promise<Done> => {
    const id = parentActOf(key.id)
    if (id === null) return { outcome: 'declined', changed: 0, why: 'That item is not an act that can be taken back.' }
    const got = await post('take-back', project ?? open ?? 0, { id })
    return got.ok ? { outcome: 'done', changed: 1, why: '' } : { outcome: 'declined', changed: 0, why: got.why }
  },
})
export type ParentsDoor = typeof PARENTS_DOOR
