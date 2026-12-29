import type { MessagePlace } from 'kehikot-module-protocol'
import { type MessageDeps, ORCHESTRATION_FROM } from './messageAddressing.ts'

/**
 * The host's own word to ONE session (a parent space's wake, the spaces' notes): kept
 * as a report to that session alone, stamped `ORCHESTRATION_FROM` with no session and no place, and then the
 * delivering modules are knocked on (`changed`), so its module types it in or resumes it. The body is built by the
 * caller from structured facts only (`parentDigest`). Bounded as a module's notices are, per receiving session.
 */
export function hostSay(deps: Pick<MessageDeps, 'changed'> & { messages: Pick<MessageDeps['messages'], 'send'> }, project: number, to: { module: string; session: string }, body: string): { ok: true; id: number } | { ok: false; why: string } {
  const sent = deps.messages.send(project, { ...ORCHESTRATION_FROM, session: '', epic: null, parts: [], kehikko: null }, body, { session: { module: to.module, session: to.session } }, null, { kind: 'report', notice: true })
  if (sent.ok) deps.changed(project, [to])
  return sent
}

export type HostTold = { ok: true; id: number } | { ok: false; why: string }

/** What the host says itself, kept once and folded by the minute: to a place, or to one `session` there, and then only it is knocked for. */
export function toldByHost(
  deps: Pick<MessageDeps, 'messages' | 'changed'>,
  wakeWhenDue: (project: number, from: string) => void,
  project: number,
  place: MessagePlace,
  body: string,
  from: { module: string; name: string },
  session?: { module: string; session: string },
): HostTold {
  const sent = deps.messages.tell(project, { ...from }, place, body, { kind: 'report', ...(session ? { session: { module: session.module, session: session.session } } : {}) })
  if (!sent.ok) return sent
  deps.changed(project, session ? [session] : undefined)
  wakeWhenDue(project, from.module)
  return sent
}

/**
 * The host's own note to ONE session that may come in a burst (the spaces' notes of a reorganization, `reorganize.ts`):
 * through the same record and fold as `messages.tell` — one copy a minute per session, the rest merged and the same
 * line said once — stamped `ORCHESTRATION_FROM`. No timer of its own: the minute's wake (`wakeWhenDue`).
 */
export const hostNote = (deps: Pick<MessageDeps, 'messages' | 'changed'>, wakeWhenDue: (project: number, from: string) => void, project: number, to: { module: string; session: string }, body: string): HostTold =>
  toldByHost(deps, wakeWhenDue, project, {}, body, ORCHESTRATION_FROM, to)
