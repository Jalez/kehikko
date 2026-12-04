import type { MapRead } from '../shared/map.ts'
import type { AgentView } from './sessionPanel.ts'

/**
 * The page's side of the Spaces Map (protocol 2.121.0, `server/projects/mapRoutes.ts`): read a project's map, its
 * Map and flows setting, turn that on or off, and press Take back or Keep on an agent's link. Every call answers
 * `null` (or `false`) when the server could not be reached or refused.
 */

export async function fetchMap(project: number, unfold: readonly string[]): Promise<MapRead | null> {
  try {
    const response = await fetch(`/host/map?project=${project}&unfold=${encodeURIComponent(unfold.join(','))}`)
    if (!response.ok) return null
    const got = (await response.json()) as { ok?: unknown; map?: unknown }
    return got.ok === true && got.map && typeof got.map === 'object' ? (got.map as MapRead) : null
  } catch {
    return null
  }
}

/** The agent modules whose view the Map's side panel can frame (`GET /host/map/views`); null when not read. */
export async function fetchMapViews(): Promise<AgentView[] | null> {
  try {
    const response = await fetch('/host/map/views')
    if (!response.ok) return null
    const got = (await response.json()) as { ok?: unknown; views?: unknown }
    if (got.ok !== true || !Array.isArray(got.views)) return null
    return got.views.filter(
      (one): one is AgentView =>
        typeof one === 'object' && one !== null && typeof one.module === 'string' && typeof one.name === 'string' && typeof one.view === 'string' && typeof one.current === 'boolean',
    )
  } catch {
    return null
  }
}

export async function fetchMapSetting(project: number): Promise<boolean | null> {
  try {
    const response = await fetch(`/host/map/setting?project=${project}`)
    if (!response.ok) return null
    const got = (await response.json()) as { ok?: unknown; on?: unknown }
    return got.ok === true && typeof got.on === 'boolean' ? got.on : null
  } catch {
    return null
  }
}

/** The person's switch in Settings (the page's alone). Answers what is in force after, or why not. */
export async function postMapSetting(project: number, on: boolean): Promise<{ ok: true; on: boolean } | { ok: false; why: string }> {
  try {
    const response = await fetch('/host/map/setting', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ project, on }) })
    const got = (await response.json().catch(() => null)) as { ok?: unknown; on?: unknown; why?: unknown; error?: unknown } | null
    if (got?.ok === true && typeof got.on === 'boolean') {
      announceMapChanged(project)
      return { ok: true, on: got.on }
    }
    return { ok: false, why: typeof got?.why === 'string' ? got.why : typeof got?.error === 'string' ? got.error : 'Kehikot did not answer.' }
  } catch {
    return { ok: false, why: 'Kehikot did not answer.' }
  }
}

/** The person's press on an agent's link: Take back removes it, Keep makes it theirs. */
/** The person's presses on a link: an agent's taken back or kept, a blocks link stacked or not (host slice H2). */
export type LinkAct = 'take-back' | 'keep' | 'stack' | 'unstack'

export async function pressLink(project: number, key: string, act: LinkAct): Promise<{ ok: true } | { ok: false; why: string }> {
  try {
    const response = await fetch('/host/map/link', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ project, key, act }) })
    const got = (await response.json().catch(() => null)) as { ok?: unknown; why?: unknown; error?: unknown } | null
    if (got?.ok === true) {
      announceMapChanged(project)
      return { ok: true }
    }
    return { ok: false, why: typeof got?.why === 'string' ? got.why : typeof got?.error === 'string' ? got.error : 'Kehikot did not answer.' }
  } catch {
    return { ok: false, why: 'Kehikot did not answer.' }
  }
}

/**
 * The host said a project's map changed (`{ map: N }` on `/host/watch`): every reader reads again. A window event,
 * like the messages' one, so nothing above the map holds it.
 */
const MAP_CHANGED = 'kehikot:map-changed'
export function announceMapChanged(project: number): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent<{ project: number }>(MAP_CHANGED, { detail: { project } }))
}
export function onMapChanged(then: (project: number) => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const heard = (event: Event) => {
    const project = (event as CustomEvent<{ project?: unknown }>).detail?.project
    if (typeof project === 'number') then(project)
  }
  window.addEventListener(MAP_CHANGED, heard)
  return () => window.removeEventListener(MAP_CHANGED, heard)
}
