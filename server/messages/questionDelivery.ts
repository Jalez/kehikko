import type { AgentMessages } from './agentMessages.ts'
import type { AgentMessage } from 'kehikot-module-protocol'
import { inSubtree } from 'kehikot-module-protocol'
import type { Database } from 'bun:sqlite'
import type { WatchAbout } from 'kehikot-module-protocol'
type Parent = { id: number; space: string[]; module: string | null; session: string | null; off: boolean; stoppedAt: number | null }
type ParentStore = {
  db: Database
  all(project: number): Parent[]
  get(id: number): Parent | null
  watches(id: number): { when: string; about: WatchAbout; fired: boolean; ended: number | null; until: string }[]
}
export const senderSpace = (one: AgentMessage): string[] | null =>
  one.from.place.space?.length ? [...one.from.place.space] : one.from.place.epic ? [one.from.place.epic, ...one.from.place.parts.slice(0, 1)] : null

type Session = { module: string; session: string }
type Ticket = { id: number; project: number; to: Session; retry: boolean; preview?: boolean }
type Dependencies = {
  store: ParentStore
  messages: AgentMessages
  eligible(project: number, parent: number, to: Session, message: AgentMessage, preview: boolean): boolean | string
  changed(project: number): void
  now?: () => number
}

function reportWatch(store: ParentStore, parent: number, space: string[], now: () => number) {
  const watches = store.watches(parent).filter((w) => w.when === 'report' && 'space' in w.about && inSubtree(w.about.space, space))
  return watches.some((w) => !w.fired && w.ended === null && Date.parse(w.until) > now())
    ? 'active'
    : watches.some((w) => w.fired)
      ? 'consumed'
      : 'absent or expired'
}

const HOLD = 'update agent_messages set hold_reason=?1 where project=?2 and id=?3 and hold_reason is not ?1'

// Keep evidence on the original row, with the same retention and no copy of the body.
// Only an unavailable provider BEFORE fetch can leave a retryable ticket.
export function questionDelivery(deps: Dependencies) {
  const { store, messages, changed, now = Date.now } = deps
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
  const hold = db.query(HOLD)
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
    const watch = reportWatch(store, parent.id, space, now)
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
  function canClaim(project: number, m: AgentMessage, to: Session, preview = false) {
    const row = db
      .query<{ parent: number | null }, [number, number]>("select json_extract(receipt,'$.parent') parent from agent_messages where project=? and id=?")
      .get(project, m.id)
    if (!row?.parent) return true
    const reason = blocked({ id: m.id, project, to, retry: false, preview }, m, row.parent)
    if (reason !== 'already returned or answered') {
      if (hold.run(reason, project, m.id).changes) changed(project)
    }
    return !reason
  }
  function allowed(t: Ticket) {
    const m = messages.one(t.project, t.id)
    if (!m) return false
    const row = db
      .query<{ parent: number }, [number]>("select json_extract(receipt,'$.parent') parent from agent_messages where id=? and dispatch='retry scheduled'")
      .get(t.id)
    if (!row) return false
    const why = blocked(t, m, row.parent)
    if (why) set(t, why)
    return !why
  }
  function blocked(t: Ticket, m: AgentMessage, parentId: number) {
    return heldReason(deps, reply, t, m, parentId)
  }
  function status(project: number, folded = false) {
    return describe(deps, reply, project, folded)
  }
  return { canClaim, record, set, retries, allowed, lifted: (project: number) => lifted(deps, reply, project), status }
}
export type QuestionDelivery = ReturnType<typeof questionDelivery>
export type DeliveryTicket = Ticket

type Reply = (project: number, m: AgentMessage, to: Session) => number | undefined
function heldReason({ store, eligible, now = Date.now, messages }: Dependencies, reply: Reply, t: Ticket, m: AgentMessage, parentId: number) {
  const db = store.db
  const parent = store.get(parentId)
  const space = senderSpace(m) ?? []
  const held = db
    .query<{ space: string }, [number]>("select space from objective_follow_state where project=? and state!='active'")
    .all(t.project)
    .some((r) => inSubtree(JSON.parse(r.space), space))
  if (held) return 'objective paused or stopped'
  if (t.retry && now() - Date.parse(m.at) > 60000) return 'retry expired'
  if (messages.consumed(t.project, t.to, t.id) || reply(t.project, m, t.to)) return 'already returned or answered'
  if (!parent || parent.module !== t.to.module || parent.session !== t.to.session) return 'parent changed'
  if (parent.off || parent.stoppedAt !== null) return 'parent stopped or switched off'
  const result = eligible(t.project, parentId, t.to, m, t.preview === true)
  return typeof result === 'string' ? result : result ? null : 'held by session controls'
}
/**
 * The conversations whose held questions nothing holds any more: each is knocked on once, as the reason is let go here.
 * Asked when something that holds one moved (an Inbox turn, a parent's switch), never on a timer (#1169). A reason that
 * became another one is kept as that one, so the person reads what holds it now.
 */
function lifted(deps: Dependencies, reply: Reply, project: number): Session[] {
  const { messages, changed } = deps
  const { db } = deps.store
  const rows = db
    .query<
      { id: number; parent: number; reason: string },
      [number]
    >("select id, json_extract(receipt,'$.parent') parent, hold_reason reason from agent_messages where project=? and hold_reason is not null and kind='question'")
    .all(project)
  const out = new Map<string, Session>()
  for (const { id, parent, reason } of rows) {
    const m = messages.one(project, id)
    const to = m?.to.session
    if (!m || !to) continue
    const now = heldReason(deps, reply, { id, project, to, retry: false }, m, parent)
    if (now === reason) continue
    db.query(HOLD).run(now === 'already returned or answered' ? null : now, project, id)
    changed(project)
    if (!now) out.set(to.module + '\n' + to.session, to)
  }
  return [...out.values()]
}

/** What holds a question, for the person: each with the way on. */
const HELD_SAYS: Record<string, string> = {
  'objective paused or stopped': 'the objective it is about is paused or stopped. Resume it.',
  'parent changed': 'another conversation hands out that space’s work now. Choose the one it asked again in that space’s header, or have it asked there.',
  'parent stopped or switched off': 'the space is stopped or switched off. Start it in its header.',
  'running or delivery stopped': 'its run was stopped, or agents may not start work (Settings › Conversations).',
  'parent unavailable': 'its conversation is not open in that space. Open it there.',
  'parent waiting for the person': 'its conversation waits for you. Answer it, and this comes next.',
  'parent working': 'its conversation is at work. It comes when that turn ends.',
}

/** Where a message stands, in one line for the person: held and why, on its way, delivered, seen, answered. */
function standing(one: { answered: boolean; seen: boolean; claim?: string; held: string | null; question: boolean }): string {
  const left = one.question ? ', not answered yet.' : '.'
  if (one.answered) return 'Answered.'
  if (one.seen) return 'Seen' + left
  if (one.claim === 'submitted') return 'Delivered' + left
  if (one.claim === 'exhausted') return 'Not delivered: its conversation refused it twice. Open that conversation and ask it to read its messages.'
  if (one.claim === 'claimed' || one.claim === 'unknown') return 'Handed over, but it is not known whether it arrived. Look in that conversation.'
  if (one.held) return 'Not delivered yet: ' + (HELD_SAYS[one.held] ?? one.held + '.')
  return 'Recorded, not delivered yet.'
}

function describe({ store: { db }, messages }: Dependencies, reply: Reply, project: number, folded = false) {
  const rows = db
    .query<
      { id: number; dispatch: string; watch: string; hold_reason: string | null },
      [number]
    >("select id,dispatch,hold_reason,json_extract(receipt,'$.watch') watch from agent_messages where project=? and dispatch is not null " + (folded ? "and kind='question' " : '') + 'order by id desc')
    .all(project)
  return rows.flatMap((r) => {
    const m = messages.one(project, r.id)
    const to = m?.to.session
    if (!m || !to) return []
    const answered = reply(project, m, to)
    const open = m.kind === 'question' && !answered
    const summary = '#' + m.id + ' ' + m.from.session + ' → ' + to.session + ' · ' + m.body
    const claim = messages.claimState(project, to, m.id)
    const submission =
      claim === 'submitted'
        ? 'provider submitted input'
        : claim === 'exhausted'
          ? 'input rejected twice, retry limit reached'
          : claim === 'claimed'
            ? 'claimed, submission unknown'
            : claim === 'unknown'
              ? 'submission unknown'
              : claim === 'rejected'
                ? 'input rejected before write'
                : null
    const shown = messages.shown(project, to, m.id)
    const said = standing({ answered: !!answered, seen: shown, claim, held: r.hold_reason, question: m.kind === 'question' })
    const state = [
      'Recorded',
      'report watch ' + r.watch + ' at receipt' + (m.kind === 'question' ? ' (questions bypass it)' : ''),
      ...(r.hold_reason && !submission && !answered ? ['held: ' + r.hold_reason] : []),
      submission ?? (r.dispatch === 'retry scheduled' ? 'provider unavailable, retry scheduled' : r.dispatch),
      ...(claim && claim !== 'rejected' ? [] : [shown ? 'returned by host read or notes' : 'no host read recorded']),
      answered ? 'answered by #' + answered : claim === 'submitted' ? 'turn start and seen unconfirmed' : 'delivery, turn start and seen unconfirmed',
    ].join(' · ')
    return [{ id: m.id, open, summary: open ? summary : '', said, state }]
  })
}
