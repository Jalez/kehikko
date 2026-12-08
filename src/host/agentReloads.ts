import type { AgentRule, ReloadMark } from '../shared/frameReload.ts'

/**
 * Whether agents may reload a module's page: the person's rule, read and changed at the host, which
 * keeps it for this computer (`server/modules/agentReloads.ts`). Null: it could not be read or kept.
 */
const ruleIn = (said: unknown): boolean | null => {
  const reload = (said as { reload?: unknown } | null)?.reload
  return reload === 'yes' ? true : reload === 'never' || reload === 'ask' ? false : null
}

export async function fetchMayReload(module: string): Promise<boolean | null> {
  try {
    const response = await fetch(`/host/agent-reload?module=${encodeURIComponent(module)}`, { cache: 'no-store' })
    return response.ok ? ruleIn(await response.json()) : null
  } catch {
    return null
  }
}

export async function setMayReload(module: string, may: boolean): Promise<boolean | null> {
  try {
    const response = await fetch('/host/agent-reload', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ module, reload: may ? 'yes' : 'never' }),
    })
    return response.ok ? ruleIn(await response.json()) : null
  } catch {
    return null
  }
}

/* ---- restarting a module (`src/shared/agentRestart.ts`) ---- */


/** What the person lets agents do about restarting a module. Null: it could not be read or kept. */
export interface RestartRule {
  restart: AgentRule
  overWork: boolean
}

const restartRuleIn = (said: unknown): RestartRule | null => {
  const { restart, overWork } = (said ?? {}) as { restart?: unknown; overWork?: unknown }
  return (restart === 'never' || restart === 'ask' || restart === 'yes') && typeof overWork === 'boolean' ? { restart, overWork } : null
}

export async function fetchRestartRule(module: string): Promise<RestartRule | null> {
  try {
    const response = await fetch(`/host/agent-restart?module=${encodeURIComponent(module)}`, { cache: 'no-store' })
    return response.ok ? restartRuleIn(await response.json()) : null
  } catch {
    return null
  }
}

export async function setRestartRule(module: string, change: Partial<RestartRule>): Promise<RestartRule | null> {
  try {
    const response = await fetch('/host/agent-restart', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ module, ...change }),
    })
    return response.ok ? restartRuleIn(await response.json()) : null
  } catch {
    return null
  }
}

/** The marks of agents' restarts nobody has taken off, per module; only what is a mark is kept. */
export function restartMarksIn(said: unknown): Record<string, ReloadMark> {
  const marks = (said as { marks?: unknown } | null)?.marks
  if (typeof marks !== 'object' || marks === null) return {}
  const out: Record<string, ReloadMark> = {}
  for (const [module, mark] of Object.entries(marks as Record<string, unknown>)) {
    const { by, reason, id } = (mark ?? {}) as { by?: unknown; reason?: unknown; id?: unknown }
    if (typeof by === 'string' && typeof reason === 'string' && typeof id === 'number') out[module] = { by, reason, did: 'restarted', id }
  }
  return out
}

export async function fetchRestartMarks(): Promise<Record<string, ReloadMark> | null> {
  try {
    const response = await fetch('/host/agent-restarts', { cache: 'no-store' })
    return response.ok ? restartMarksIn(await response.json()) : null
  } catch {
    return null
  }
}

/** The person took a restart's mark off: on every page, not only this one. */
export async function restartMarkSeen(id: number): Promise<void> {
  await fetch('/host/agent-restarts/seen', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id }) }).catch(() => undefined)
}

const RESTARTS_CHANGED = 'kehikot:agent-restarts-changed'
/** The host said the marks of agents' restarts changed. */
export function announceAgentRestartsChanged(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(RESTARTS_CHANGED))
}
export function onAgentRestartsChanged(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  window.addEventListener(RESTARTS_CHANGED, listener)
  return () => window.removeEventListener(RESTARTS_CHANGED, listener)
}
