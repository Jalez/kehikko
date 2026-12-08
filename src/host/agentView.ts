import { SERVICE_SESSION, agentTaskView } from 'kehikot-module-protocol'

import type { AgentView } from '../shared/agentViews.ts'

export { VIEW_CONTRACT, keepsContract, type AgentView } from '../shared/agentViews.ts'

/**
 * Framing an agent module's own view of one conversation (protocol 2.121.0): a draft's conversation beneath its
 * module's container (`DraftConversation.tsx`). Pure, but for the one read of which modules have such a view.
 */

/** The most characters of a session id put in a view's address; a longer one is not framed. */
export const SESSION_MOST = 256

/** Whether a session id may be put in an address at all: some text, not too long, no control character. */
export function framableSession(session: string): boolean {
  return session.length > 0 && session.length <= SESSION_MOST && !/[\u0000-\u001f\u007f]/.test(session)
}

/**
 * The address of a module's view of one session: its `view` with the session URL-encoded where `{session}` is
 * (`agentTaskView`), on the module's entry — and only on that origin. Null for a view without `{session}`, a session
 * that cannot be framed, or an address that would leave the module's origin.
 */
export function viewAddress(entry: string, view: string, session: string): string | null {
  if (!view.includes(SERVICE_SESSION) || !framableSession(session)) return null
  try {
    const base = new URL(entry)
    const at = new URL(agentTaskView({ view }, session), base)
    return at.origin === base.origin ? at.toString() : null
  } catch {
    return null
  }
}

/** The line for a module whose view cannot be framed. */
export const cannotShow = (name: string): string => `${name} can't show this conversation here yet.`

/** The agent modules whose view the page can frame (`GET /host/agent-views`); null when not read. */
export async function fetchAgentViews(): Promise<AgentView[] | null> {
  try {
    const response = await fetch('/host/agent-views')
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
