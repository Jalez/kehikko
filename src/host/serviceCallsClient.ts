import { callUnavailable, type ServicesCallResult } from 'kehikot-module-protocol'

import type { StartOffer, StartState } from '../shared/serviceCalls.ts'
import type { StandingAt } from './adoptClient.ts'

/**
 * The page's side of a module's call of another module's service (`server/agents/serviceCallRoutes.ts`):
 * what the dialog shows, the person's press on Start in it, and how one start stands. Never throws.
 */

export interface CallFrom {
  module: string
  project: number
  kehikko: string | null
  /** The call's params, as the module sent them: the server reads them again. */
  params: unknown
}

/** How long the page waits. The server answers a start within its own few seconds (`ANSWER_WITHIN_MS`) with how far it got. */
const WITHIN_MS = 10_000

const post = (path: string, body: unknown) =>
  fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(WITHIN_MS) })

const reason = (error: unknown): string => (error instanceof Error ? error.message : String(error))

export async function fetchOffer(call: CallFrom, from?: StandingAt): Promise<{ offer: StartOffer } | { result: ServicesCallResult }> {
  try {
    const response = await post('/host/service-calls/offer', from ? { ...call, from } : call)
    const body = (await response.json()) as { ok?: boolean; error?: string; offer?: StartOffer; result?: ServicesCallResult }
    if (body.offer) return { offer: body.offer }
    if (body.result) return { result: body.result }
    return { result: callUnavailable(body.error ?? `Kehikot answered HTTP ${response.status}. Nothing was started.`) }
  } catch (error) {
    return { result: callUnavailable(`Kehikot’s server could not be reached (${reason(error)}). Nothing was started.`) }
  }
}

export async function postStart(call: CallFrom, from: StandingAt, agent: { module: string; name: string }, again: boolean): Promise<StartState> {
  const no = (phase: 'failed' | 'unknown', why: string): StartState => ({ id: 0, agent, title: '', phase, why, where: null, session: null, at: Date.now() })
  try {
    const response = await post('/host/service-calls/start', { ...call, from, agent: agent.module, again })
    const body = (await response.json()) as { ok?: boolean; error?: string; start?: StartState }
    return body.start ?? no('failed', body.error ?? `Kehikot answered HTTP ${response.status}.`)
  } catch (error) {
    /* It may have been taken: said so, and pressed again it is the same start. */
    return no('unknown', `Kehikot did not answer (${reason(error)}), so it is not known whether it was started.`)
  }
}

export async function fetchStart(project: number, id: number): Promise<StartState | null> {
  try {
    const response = await fetch(`/host/service-calls/start?project=${project}&id=${id}`, { signal: AbortSignal.timeout(WITHIN_MS) })
    const body = (await response.json()) as { start?: StartState }
    return response.ok ? (body.start ?? null) : null
  } catch {
    return null
  }
}

/** A conversation that only reads for a module's draft (protocol 2.126.0), as `GET /host/service-calls/drafts` answers it. */
export interface DraftConversation {
  id: number
  module: string
  draft: { module: string; id: string; epic: string | null }
  agent: { module: string; name: string }
  session: string
}

/** The draft conversations open in a project; null when it could not be read (what was shown stays). */
export async function fetchDrafts(project: number): Promise<DraftConversation[] | null> {
  try {
    const response = await fetch(`/host/service-calls/drafts?project=${project}`, { signal: AbortSignal.timeout(WITHIN_MS) })
    const body = (await response.json()) as { drafts?: DraftConversation[] }
    return response.ok && Array.isArray(body.drafts) ? body.drafts : null
  } catch {
    return null
  }
}
