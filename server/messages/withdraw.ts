import type { Database } from 'bun:sqlite'
import { LIMITS, messageWithdrawParams, messageWithdrawResult } from 'kehikot-module-protocol'

import { sessionIdOf, type SessionKey } from './agentMessages.ts'
import { issuerOf, type Here } from './doorPlaces.ts'

/** What an answer needs of the desk (`MessageDeps` in `messageRoutes.ts`), spelled here so neither file imports the other. */
interface Desk {
  db: Database
  resolve(token: string): Promise<{ here: Here | null }>
  changed(project: number, whom?: readonly never[]): void
}
type Asked = { ok: true; data: unknown } | { ok: false; refused: 'project'; error: string } | { ok: false; reason: 'failed'; error: string }

/**
 * `messages.withdraw` (protocol 2.194.0, Jalez/kehikko#1066): a module takes back its own notices to one session that
 * the session was not handed yet. A work queue told a session that its run ended; the session then read that result
 * itself; without this the notice waited for it and woke it later, about work it had long gone through.
 *
 * Handed means what `AgentMessages.shown` says: the session's cursor went past it, or a read listed it out of order
 * (`messageSeen.ts`). The check and the delete are one statement, so a delivery cannot slip between them. Only the
 * asking module's own notices (no session, not the person's), to this one session, can go; every other id stands.
 *
 * Answers the ids the session was not handed and will not be. One that is gone already counts, so a module whose call
 * was answered into the void (a restart, a reset) asks again and is told the same.
 */
export function withdrawNotices(db: Database, project: number, module: string, to: SessionKey, ids: readonly number[]): { withdrawn: number[]; gone: number } {
  const audience = JSON.stringify({ session: { module: to.module, session: to.session } })
  const take = db.query(
    `delete from agent_messages where project = ?1 and id = ?2 and from_module = ?3 and from_session = '' and person = 0 and to_json = ?4
       and not exists (select 1 from agent_delivery_claims where message=?2 and module=?5 and session=?6 and state!='rejected')
       and not exists (select 1 from agent_message_cursors where project = ?1 and module = ?5 and session = ?6 and last >= ?2)
       and not exists (select 1 from agent_message_seen where project = ?1 and module = ?5 and session = ?6 and message = ?2)`,
  )
  /* Was a message once, is none now, and the session was never handed it. */
  const absent = db.query<{ n: number }, [number, number, string, string]>(
    `select 1 as n where ?2 <= coalesce((select seq from sqlite_sequence where name = 'agent_messages'), 0)
       and not exists (select 1 from agent_messages where id = ?2)
       and not exists (select 1 from agent_message_cursors where project = ?1 and module = ?3 and session = ?4 and last >= ?2)
       and not exists (select 1 from agent_message_seen where project = ?1 and module = ?3 and session = ?4 and message = ?2)`,
  )
  const withdrawn: number[] = []
  let gone = 0
  db.transaction(() => {
    for (const id of new Set(ids)) {
      const took = take.run(project, id, module, audience, to.module, to.session).changes === 1
      if (took) gone += 1
      if (took || absent.get(project, id, to.module, to.session)) withdrawn.push(id)
    }
  })()
  return { withdrawn, gone }
}

/** `messages.withdraw`, from a module's server whose pass and grant were held already: its notices to the session `token` names. */
export async function withdrawAnswer(desk: Desk, says: { noSession: string; noPlace: string }, module: string, params: unknown): Promise<Asked> {
  const asked = messageWithdrawParams.safeParse(params ?? {})
  if (!asked.success) return { ok: false, reason: 'failed', error: `messages.withdraw: ${asked.error.issues[0]?.path.join('.') || 'params'} — ${asked.error.issues[0]?.message ?? 'malformed'}.`.slice(0, LIMITS.REASON) }
  const { token, ids } = asked.data
  if (!issuerOf(desk.db, token)) return { ok: false, refused: 'project', error: says.noSession }
  const { here } = await desk.resolve(token).catch(() => ({ here: null }))
  if (!here || here.via !== 'token' || !here.module) return { ok: false, reason: 'failed', error: says.noPlace }
  const { withdrawn, gone } = withdrawNotices(desk.db, here.project.id, module, { module: here.module, session: sessionIdOf(here.conversation, token) }, ids)
  /* Pages read the list again; there is nothing to deliver, so nobody is knocked on. */
  if (gone) desk.changed(here.project.id, [])
  return { ok: true, data: messageWithdrawResult.parse({ withdrawn }) }
}
