import { LIMITS, messageMineParams, messageMineResult } from 'kehikot-module-protocol'

import type { AgentMessages, SessionKey } from './agentMessages.ts'
import { writersTo } from './endedSessions.ts'

/** Which of these sessions have ended, and when (`endedOf`). */
export type EndedOf = (project: number, writers: readonly SessionKey[]) => { module: string; session: string; at: string }[]

/** `messages.mine` (protocol 2.50.0): the module's own mail in a project, and which of its senders have ended (2.193.0). */
export function mineAnswer(messages: Pick<AgentMessages, 'mine'>, ended: EndedOf | undefined, project: number, module: string, params: unknown): { ok: true; data: unknown } | { ok: false; why: string } {
  const asked = messageMineParams.safeParse(params ?? {})
  if (!asked.success) return { ok: false, why: `messages.mine: ${asked.error.issues[0]?.path.join('.') || 'params'} — ${asked.error.issues[0]?.message ?? 'malformed'}.` }
  const { since, limit } = asked.data
  const read = messages.mine(project, module, { limit, ...(since !== undefined ? { since } : {}) })
  if (!ended) return { ok: true, data: messageMineResult.parse(read) }
  /* When every message was just read, they are not read again for who wrote them. */
  const whole = since === undefined && read.messages.length < limit ? read.messages : messages.mine(project, module, { limit: LIMITS.MESSAGES_KEPT }).messages
  return { ok: true, data: messageMineResult.parse({ ...read, ended: ended(project, writersTo(module, whole)) }) }
}
