import type { Database } from 'bun:sqlite'
import { LIMITS, HOST_CALLER, SERVICE_CALLER_HEADER, SERVICE_PASS_HEADER, type ActivityItem, type AgentSessionRef } from 'kehikot-module-protocol'
import { mintServerPass } from 'kehikot-module-protocol/serve'
import type { Entry, HostFields } from '../../src/shared/inbox.ts'
import type { Inbox } from '../inbox/inbox.ts'

export interface Decision {
  item: ActivityItem
  module: string
  space: string[]
  step: string
  gate: string
  question: string
}

type Saved = Decision & { answer: string }
type Row = { id: string; data: string; delivered: number; synced: number }
interface Delivery {
  inbox: Inbox
  current(project: number): Map<string, Decision>
  changed(project: number): void
  sync(project: number, saved: Saved): Promise<boolean>
  recipients(project: number): Promise<(AgentSessionRef & { space: string[] | null; primary: boolean })[]>
  send(project: number, saved: Saved, to: AgentSessionRef): boolean
  notify(project: number, to: AgentSessionRef): void
}

/** One host-owned record survives a planner restart and a missing conversation independently. */
export class DecisionAnswers {
  private busy = new Set<number>()

  constructor(private db: Database, private delivery: Delivery) {
    db.exec(`create table if not exists decision_answers (
      project integer not null references projects(id) on delete cascade,
      id text not null, data text not null, delivered integer not null default 0,
      synced integer not null default 0, primary key(project, id))`)
  }

  pending(project: number) {
    return !!this.db.query("select 1 from decision_answers where project=? and (synced=0 or delivered=0) limit 1").get(project)
  }

  private rows(project: number) {
    return this.db.query<Row, [number]>('select * from decision_answers where project = ?').all(project)
  }

  async answer(project: number, entry: Entry, answer: string) {
    const target = this.delivery.current(project).get(entry.id)
    if (!target || target.question !== entry.question?.text || target.step !== entry.question.to?.session) return { ok: false as const, why: 'That decision has changed. Read the step again.' }
    const saved = this.db.transaction(() => {
      const marked = this.delivery.inbox.answer(project, entry.module, entry.id, answer, { entered: entry.entered, text: target.question })
      if (!marked) return false
      this.db.query('insert or replace into decision_answers(project,id,data) values (?,?,?)')
        .run(project, entry.id, JSON.stringify({ ...target, answer }))
      return true
    })()
    if (!saved) return { ok: false as const, why: 'That decision was already answered.' }
    this.delivery.changed(project)
    return { ok: true as const, said: 'Answer saved.' }
  }

  /** Keep the same answered card while delivery waits, even if the planner has finished the gate. */
  overlay(project: number, items: Map<string, ActivityItem & HostFields>) {
    for (const row of this.rows(project)) {
      const saved = JSON.parse(row.data) as Saved
      const item = items.get(row.id)
      if (item && (item.question?.text !== saved.question || item.question?.to.session !== saved.step)) continue
      const entry = this.delivery.inbox.entry(project, saved.item.question!.to.module, row.id)
      if (!entry || entry.closed !== null || entry.answered?.entered !== entry.entered) continue
      if (!item && row.delivered) continue
      const status = row.delivered ? 'Answer sent to the conversation.' : 'Answer saved. Waiting for an available conversation.'
      items.set(row.id, { ...(item ?? saved.item), delivery: row.delivered ? 'delivered' : 'pending',
        detail: [status, item?.detail ?? saved.item.detail].join(' ').slice(0, LIMITS.ACTIVITY_DETAIL) })
    }
  }

  async flush(project: number) {
    if (this.busy.has(project)) return
    this.busy.add(project)
    try {
      const rows = this.rows(project).filter(row => !row.delivered || !row.synced)
      const sessions = rows.some(row => !row.delivered) ? await this.delivery.recipients(project).catch(() => []) : []
      for (const row of rows) {
        const saved = JSON.parse(row.data) as Saved
        if (!row.delivered) {
          const current = saved.module === 'kehikko.objectives' ? this.delivery.current(project).get(row.id) : saved
          const at = sessions.filter(one => current && JSON.stringify(one.space ?? []) === JSON.stringify(current.space))
          const recipient = at.find(one => one.primary) ?? at[0]
          if (recipient && current) this.deliver(project, row, {...saved,space:current.space}, { module: recipient.module, session: recipient.session })
        }
        if (!row.synced && await this.delivery.sync(project, saved)) {
          this.db.query('update decision_answers set synced=1 where project=? and id=? and data=?').run(project, row.id, row.data)
        }
      }
    } finally {
      this.busy.delete(project)
    }
  }

  private deliver(project: number, row: Row, saved: Saved, to: AgentSessionRef) {
    const sent = this.db.transaction(() => {
      const current = this.db.query('select 1 from decision_answers where project=? and id=? and data=? and delivered=0').get(project, row.id, row.data)
      if (!current || !this.delivery.send(project, saved, to)) return false
      this.db.query('update decision_answers set delivered=1 where project=? and id=?').run(project, row.id)
      return true
    })()
    if (sent) {
      this.delivery.notify(project, to)
      this.delivery.changed(project)
    }
  }
}

export async function syncDecision(origin: string, descriptor: unknown, project: string, saved: Saved): Promise<boolean> {
  const path = '/api/decision/answer'
  if (!descriptor || typeof descriptor !== 'object' || !('answer' in descriptor) || descriptor.answer !== path) return false
  const { space, step, gate, question, answer } = saved
  try {
    const response = await fetch(new URL(path, origin), {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
      headers: { 'content-type': 'application/json', [SERVICE_CALLER_HEADER]: HOST_CALLER, [SERVICE_PASS_HEADER]: mintServerPass() },
      body: JSON.stringify({ project, space, step, gate, question, answer }),
    })
    return response.ok && (await response.json() as { ok?: boolean }).ok === true
  } catch {
    return false
  }
}
