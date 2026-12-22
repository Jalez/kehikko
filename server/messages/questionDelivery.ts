import type { AgentMessage } from 'kehikot-module-protocol'
import { inSubtree } from 'kehikot-module-protocol'
import type { ParentStore } from '../agents/orchestrator/store.ts'
import { senderSpace } from '../agents/orchestrator/subSpaceReports.ts'
import type { AgentMessages } from './agentMessages.ts'

type Session = { module: string; session: string }
type Ticket = { id: number; project: number; to: Session; retry: boolean }
type Dependencies = {
  store: ParentStore
  messages: AgentMessages
  eligible(project: number, parent: number, to: Session, message: AgentMessage): boolean
  changed(project: number): void
  now?: () => number
}

// Keep evidence on the original row, with the same retention and no copy of the body.
// Only an unavailable provider BEFORE fetch can leave a retryable ticket.
export function questionDelivery({ store, messages, eligible, changed, now = Date.now }: Dependencies) {
  const db = store.db
  // A crash before fetch left a scheduled row. The dispatch fence below
  // is committed before the provider can receive any bytes.
  db.run("update agent_messages set dispatch='retry scheduled' where dispatch='scheduled'")
  const update = db.query('update agent_messages set dispatch=? where project=? and id=? and dispatch=?')
  const answer = db.query<
    { id: number },
    [number, number, string, string, string, string]
  >(`select id from agent_messages where project=? and reply_to=? and from_module=? and from_session=? and person=0
    and json_extract(to_json,'$.session.module')=? and json_extract(to_json,'$.session.session')=? order by id limit 1`)
  function reply(project: number, m: AgentMessage, to: Session) {
    return answer.get(project, m.id, to.module, to.session, m.from.module, m.from.session ?? '')?.id
  }
  function record(project: number, id: number): Ticket | undefined {
    const m = messages.one(project, id)
    const to = m?.to.session
    if (!m || !to || !m.from.session || m.from.person || (m.kind !== 'question' && m.kind !== 'report')) return
    const space = senderSpace(m)
    if (!space) return
    const parent = store
      .all(project)
      .find((r) => r.module === to.module && r.session === to.session && r.space.length < space.length && inSubtree(r.space, space))
    if (!parent) return
    const watches = store.watches(parent.id).filter((w) => w.when === 'report' && 'space' in w.about && inSubtree(w.about.space, space))
    const watch = watches.some((w) => !w.fired && w.ended === null && Date.parse(w.until) > now())
      ? 'active'
      : watches.some((w) => w.fired)
        ? 'consumed'
        : 'absent or expired'
    const result = db
      .query("update agent_messages set dispatch='scheduled', receipt=? where project=? and id=? and dispatch is null")
      .run(JSON.stringify({ parent: parent.id, watch }), project, id)
    if (result.changes) return { project, id, to, retry: false }
  }
  function set(t: Ticket, state: string, from = t.retry ? 'retry scheduled' : 'scheduled') {
    const ok = update.run(state, t.project, t.id, from).changes > 0
    if (ok) changed(t.project)
    return ok
  }
  function retries(project?: number) {
    const rows = db
      .query<
        { project: number; id: number },
        [number | null, number | null]
      >("select project,id from agent_messages where dispatch='retry scheduled' and (? is null or project=?)")
      .all(project ?? null, project ?? null)
    return rows.flatMap((r) => {
      const to = messages.one(r.project, r.id)?.to.session
      return to ? [{ ...r, to, retry: true }] : []
    })
  }
  function allowed(t: Ticket) {
    const m = messages.one(t.project, t.id)
    if (!m) return false
    const row = db
      .query<{ parent: number }, [number]>("select json_extract(receipt,'$.parent') parent from agent_messages where id=? and dispatch='retry scheduled'")
      .get(t.id)
    if (!row) return false
    const parent = store.get(row.parent)
    const space = senderSpace(m) ?? []
    const held = db
      .query<{ space: string }, [number]>("select space from objective_follow_state where project=? and state!='active'")
      .all(t.project)
      .some((r) => inSubtree(JSON.parse(r.space), space))
    const why = held
      ? 'objective paused or stopped'
      : now() - Date.parse(m.at) > 60000
        ? 'retry expired'
        : messages.shown(t.project, t.to, t.id) || reply(t.project, m, t.to)
          ? 'already returned or answered'
          : !parent ||
              parent.off ||
              parent.stoppedAt !== null ||
              parent.module !== t.to.module ||
              parent.session !== t.to.session ||
              !eligible(t.project, row.parent, t.to, m)
            ? 'retry held by parent or session controls'
            : null
    if (why) set(t, why)
    return !why
  }
  function status(project: number, folded = false) {
    const rows = db
      .query<
        { id: number; dispatch: string; watch: string },
        [number]
      >("select id,dispatch,json_extract(receipt,'$.watch') watch from agent_messages where project=? and dispatch is not null " + (folded ? "and kind='question' " : '') + 'order by id desc')
      .all(project)
    return rows.flatMap((r) => {
      const m = messages.one(project, r.id)
      const to = m?.to.session
      if (!m || !to) return []
      const answered = reply(project, m, to)
      const open = m.kind === 'question' && !answered
      const summary = '#' + m.id + ' ' + m.from.session + ' → ' + to.session + ' · ' + m.body
      const state = [
        'Recorded',
        'report watch ' + r.watch + ' at receipt' + (m.kind === 'question' ? ' (questions bypass it)' : ''),
        r.dispatch === 'retry scheduled' ? 'provider unavailable, retry scheduled' : r.dispatch,
        messages.shown(project, to, m.id) ? 'returned by host read or notes' : 'no host read recorded',
        answered ? 'answered by #' + answered : 'delivery, turn start and seen unconfirmed',
      ].join(' · ')
      return [{ id: m.id, open, summary: open ? summary : '', state }]
    })
  }
  return { record, set, retries, allowed, status }
}
export type QuestionDelivery = ReturnType<typeof questionDelivery>
export type DeliveryTicket = Ticket
