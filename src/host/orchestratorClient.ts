import type { OrchestratorChange, OrchestratorView } from '../shared/orchestrator.ts'
import { announceMapChanged } from './mapClient.ts'

/**
 * The page's side of the project orchestrator (protocol 2.122.0, `server/agents/orchestrator/routes.ts`): read it, and
 * the person's presses — the settings, binding, Stop, Resume and Take back. Every write is a page-only route. A read
 * answers null when the server could not be reached; a write answers what is in force after, or why not.
 */

export type OrchestratorDone = { ok: true; view: OrchestratorView; said?: string } | { ok: false; why: string }

export async function fetchOrchestrator(project: number): Promise<OrchestratorView | null> {
  try {
    const response = await fetch(`/host/orchestrator?project=${project}`)
    if (!response.ok) return null
    const got = (await response.json()) as { ok?: unknown; orchestrator?: unknown }
    return got.ok === true && got.orchestrator && typeof got.orchestrator === 'object' ? (got.orchestrator as OrchestratorView) : null
  } catch {
    return null
  }
}

async function post(path: string, project: number, body: Record<string, unknown> = {}): Promise<OrchestratorDone> {
  try {
    const response = await fetch(`/host/orchestrator/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ project, ...body }) })
    const got = (await response.json().catch(() => null)) as { ok?: unknown; orchestrator?: unknown; why?: unknown; error?: unknown; said?: unknown } | null
    if (got?.ok === true && got.orchestrator && typeof got.orchestrator === 'object') {
      announceMapChanged(project)
      return { ok: true, view: got.orchestrator as OrchestratorView, ...(typeof got.said === 'string' ? { said: got.said } : {}) }
    }
    return { ok: false, why: typeof got?.why === 'string' ? got.why : typeof got?.error === 'string' ? got.error : 'Kehikot did not answer.' }
  } catch {
    return { ok: false, why: 'Kehikot did not answer.' }
  }
}

export const saveOrchestrator = (project: number, change: OrchestratorChange): Promise<OrchestratorDone> => post('settings', project, change)
export const bindOrchestrator = (project: number, how: 'newest' | 'start'): Promise<OrchestratorDone> => post('bind', project, { how })
export const stopOrchestrator = (project: number): Promise<OrchestratorDone> => post('stop', project)
export const resumeOrchestrator = (project: number): Promise<OrchestratorDone> => post('resume', project)
export const takeBackAct = (project: number, id: number): Promise<OrchestratorDone> => post('take-back', project, { id })
/** The person's switch for a space's own orchestrating (host E). */
export const setOrchestrating = (project: number, space: readonly string[], on: boolean): Promise<OrchestratorDone> => post('space', project, { space: [...space], on })

/** Everything the page asks of the orchestrator's routes, injectable for tests. */
export const ORCHESTRATOR_DOOR = { load: fetchOrchestrator, save: saveOrchestrator, bind: bindOrchestrator, stop: stopOrchestrator, resume: resumeOrchestrator, takeBack: takeBackAct, orchestrating: setOrchestrating }
export type OrchestratorDoor = typeof ORCHESTRATOR_DOOR
