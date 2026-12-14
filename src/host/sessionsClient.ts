/**
 * The page's side of "Move to space…" (Jalez/kehikko#817, `server/agents/refile.ts`): the sessions of one module
 * that can be moved, with every space of the project, and the person's move. The move is the page's alone
 * (`/host/sessions/move`, `PAGE_ONLY`); the module that runs the session moves its record.
 */

export interface MovableSession {
  module: string
  name: string
  session: string
  label: string
  space: string[]
  where: string
}

export interface MoveTargets {
  sessions: MovableSession[]
  spaces: { ids: string[]; names: string[] }[]
}

const strings = (raw: unknown): string[] => (Array.isArray(raw) ? raw.filter((one): one is string => typeof one === 'string') : [])

/** The module's sessions open in the project's Inbox and the spaces they may go to; null when the host did not answer. */
export async function fetchMovable(project: number, module: string): Promise<MoveTargets | null> {
  try {
    const response = await fetch(`/host/sessions/movable?project=${project}&module=${encodeURIComponent(module)}`)
    if (!response.ok) return null
    const got = (await response.json()) as { ok?: unknown; sessions?: unknown; spaces?: unknown }
    if (got.ok !== true || !Array.isArray(got.sessions) || !Array.isArray(got.spaces)) return null
    const sessions = got.sessions.flatMap((one): MovableSession[] => {
      const it = one as Record<string, unknown>
      return typeof it.session === 'string' && typeof it.module === 'string'
        ? [{ module: it.module, name: String(it.name ?? it.module), session: it.session, label: String(it.label ?? it.session), space: strings(it.space), where: String(it.where ?? '') }]
        : []
    })
    const spaces = got.spaces.map((one) => ({ ids: strings((one as { ids?: unknown }).ids), names: strings((one as { names?: unknown }).names) }))
    return { sessions, spaces }
  } catch {
    return null
  }
}

/** The person's move: what it said, or why not. */
export async function postMove(project: number, module: string, session: string, space: string[]): Promise<{ ok: true; said: string } | { ok: false; why: string }> {
  try {
    const response = await fetch('/host/sessions/move', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ project, module, session, space }) })
    const got = (await response.json().catch(() => null)) as { ok?: unknown; said?: unknown; why?: unknown; error?: unknown } | null
    if (got?.ok === true) return { ok: true, said: String(got.said ?? '') }
    return { ok: false, why: String(got?.why ?? got?.error ?? `The host answered HTTP ${response.status}.`) }
  } catch {
    return { ok: false, why: 'The host did not answer, so nothing was moved.' }
  }
}
