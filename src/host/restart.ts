import { decide } from './pageLog.ts'

/** Why a restart did not leave the module answering. `kept`: its registration says to keep it, and "Restart anyway" is the way on. */
export interface NotRestarted {
  why: string
  detail: string[]
  kept?: boolean
  /** What answers is somebody else's to stop (`STARTED_OUTSIDE`): pressing again changes nothing until they do. */
  external?: boolean
}

/** What `/host/start` and `/host/restart-anyway` answer a restart with: null when the module answers. */
async function restarted(response: Response): Promise<NotRestarted | null> {
  const body = (await response.json().catch(() => null)) as {
    ok?: boolean
    why?: string
    detail?: string[]
    kept?: boolean
    external?: boolean
    presence?: { condition?: string } | null
  } | null
  if (body?.ok && body.presence?.condition === 'ready') return null
  const detail = Array.isArray(body?.detail) ? body.detail : []
  if (body?.ok) return { why: 'It was started and has not answered yet.', detail }
  return {
    why: body?.why ?? 'it could not be restarted, and Kehikot did not say why',
    detail,
    ...(body?.kept === true ? { kept: true } : {}),
    ...(body?.external === true ? { external: true } : {}),
  }
}

/**
 * Start a module again after an update that could not — the retry on its row.
 * The same Start the canvas offers. Null when it answers; otherwise why not,
 * with the last it printed when the host has that.
 */
export async function restartModule(id: string): Promise<NotRestarted | null> {
  decide('press', `start ${id} pressed again after an update`)
  const response = await fetch('/host/start', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ module: id }),
  })
  const not = await restarted(response)
  decide('press', `start ${id}: ${not ? 'not done' : 'done'}`)
  return not
}

/** A first press the server is holding: what it says will be stopped and lost, and for how long it stands. */
export interface Armed {
  token: string
  sentence: string
  forMs: number
}

/**
 * The first press of "Restart anyway", on a module whose registration says to
 * keep it: the server names the process it would stop and stops nothing — see
 * `server/modules/anyway.ts`. A refusal is its sentence.
 */
export async function armRestartAnyway(id: string): Promise<{ armed: Armed } | NotRestarted> {
  const response = await fetch('/host/restart-anyway', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ module: id, press: 'arm' }),
  })
  const body = (await response.json().catch(() => null)) as { ok?: boolean; why?: string; kept?: boolean; armed?: Partial<Armed> } | null
  const armed = body?.armed
  if (body?.ok && armed && typeof armed.token === 'string' && typeof armed.sentence === 'string' && typeof armed.forMs === 'number') {
    return { armed: { token: armed.token, sentence: armed.sentence, forMs: armed.forMs } }
  }
  return {
    why: body?.why ?? 'Kehikot did not say whether it could be restarted',
    detail: [],
    ...(body?.kept === true ? { kept: true } : {}),
  }
}

/** The second press: stop the process the first one named and start the module again. Null when it answers. */
export async function confirmRestartAnyway(id: string, token: string): Promise<NotRestarted | null> {
  const response = await fetch('/host/restart-anyway', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ module: id, press: 'confirm', token }),
  })
  return restarted(response)
}
