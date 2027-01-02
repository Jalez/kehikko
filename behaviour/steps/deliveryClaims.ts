import { Database } from 'bun:sqlite'
import { expect } from 'bun:test'
import { LIMITS } from 'kehikot-module-protocol'
import { ParentStore } from '../../server/agents/orchestrator/store.ts'
import { deliveryWiring } from '../../server/agents/orchestrator/deliveryWiring.ts'
import { parentReader } from '../../server/agents/orchestrator/subSpaceReports.ts'
import { AgentMessages } from '../../server/messages/agentMessages.ts'
import { reachWords } from '../../server/messages/doorMessages.ts'
import { ensureDoorPlaces, issue } from '../../server/messages/doorPlaces.ts'
import { messageDesk } from '../../server/messages/messageRoutes.ts'
import type { DeliveryRequest } from '../../server/messages/deliveryClaims.ts'
import type { Project } from '../../server/projects/projects.ts'
import type { Entry } from '../../src/shared/inbox.ts'

const root = { module: 'test.agent', session: 'root' }
const child = { ...root, session: 'child', name: 'Alpha', epic: 'implementation', space: ['implementation'], kehikko: null, parts: [] }
const reader = parentReader(root, [], [])
const project = { id: 1, uid: 'fixture', path: '/fixture', name: 'Fixture' } as Project
const token = 'synthetic-token-for-coordinator'
function fixture(db: Database) {
  const store = new ParentStore(db)
  const parent = store.of(1, [])
  store.seen(parent.id, root.module, root.session, token)
  const messages = new AgentMessages(db)
  const worker = { module: root.module, session: 'worker', state: 'attention', closed: null, question: { text: 'Permission?' } } as Entry
  const entries = [worker]
  const { delivery, options } = deliveryWiring(store, { conversationOf: () => root, withheld: () => false, delegating: { settle: (row) => row } }, messages, { all: () => entries, clearedActs: () => new Map() }, () => {})
  const desk = messageDesk({
    ...options,
    db,
    changed: () => {},
    nameOf: () => null,
    resolve: async () => ({
      here: { via: 'token', token, project, module: root.module, conversation: root.session, epic: null, parts: [], key: null, canvas: null },
    }),
  })
  const claims = options.claims
  const read = (delivery: DeliveryRequest) => claims.read(1, reader, delivery)
  const send = (kind: 'question' | 'report', session = 'child') => {
    const row = messages.send(1, { ...child, session }, kind, { session: root }, null, { kind })
    if (!row.ok) throw Error(row.why)
    delivery.record(1, row.id)
    return row.id
  }
  return { store, parent, messages, entries, worker, delivery, desk, claims, read, send }
}
export async function testClaims() {
  let db = new Database(':memory:')
  db.exec("create table settings(key text primary key,value text); create table projects(id integer primary key, uid text); insert into projects values (1, 'fixture')")
  ensureDoorPlaces(db)
  issue(db, token, root.module, project.uid!)
  db.query('update door_tokens set session=? where token=?').run(root.session, token)
  let f = fixture(db)
  const ask = (delivery: DeliveryRequest, module = root.module) => f.desk.serverAnswer(module, 'messages.read', { token, unread: false, delivery })
  for (const n of [1, 9]) {
    for (let i = 0; i < n; i++) f.messages.send(1, { ...child, session: 'announcer-' + i }, 'broadcast', { project: true }, null)
    const id = f.send('question')
    expect(f.read({ action: 'preview' }).messages.map((m) => m.id)).toEqual([id])
    expect((await ask({ action: 'claim', ids: [id] }, 'wrong.module')).ok).toBe(false)
    f.entries.push({ ...f.worker, session: root.session, state: 'working' })
    expect(f.read({ action: 'preview' }).messages.map((m) => m.id)).toEqual([id])
    expect(f.read({ action: 'claim', ids: [id] }).messages).toEqual([])
    f.entries.pop()
    f.entries.push({ ...f.worker, session: root.session })
    expect(f.read({ action: 'claim', ids: [id] }).messages).toEqual([])
    f.entries.pop()
    const result = await ask({ action: 'claim', ids: [id] })
    if (!result.ok) throw Error(result.error)
    const claim = (result.data as { delivery: { claim: string } }).delivery.claim
    expect(claim).toBeTruthy()
    expect(f.read({ action: 'claim', ids: [id] }).messages).toEqual([])
    expect(f.messages.shown(1, reader, id)).toBe(false)
    const reach = f.desk.reach(project, id, null)!
    expect(reachWords(reach)).toContain('claimed')
    expect(reach.sessions[0]?.shown).toBe(false)
    expect(f.delivery.status(1)[0]?.state).toContain('submission unknown')
    expect(f.messages.unread(1, reader)).toHaveLength(n)
    const later = f.send('report', 'second')
    expect(f.messages.deliver(1, reader, 100).messages.map((m) => m.id)).toContain(later)
    expect(f.messages.unread(1, reader)).toEqual([])
    f.claims.read(1, { ...reader, session: 'other' }, { action: 'rejected', claim })
    expect(f.read({ action: 'preview' }).messages).toEqual([])
    await ask({ action: 'rejected', claim })
    const data = db.serialize()
    db.close()
    db = Database.deserialize(data)
    f = fixture(db)
    expect(f.messages.read(1, reader, { limit: 20, unread: false }).unread).toBe(1)
    const retry = f.read({ action: 'claim', ids: [id] })
    expect(retry.messages.map((m) => m.id)).toEqual([id])
    if (!('claim' in retry.delivery)) throw Error('Missing retry claim')
    await ask({ action: 'rejected', claim })
    await ask({ action: n === 1 ? 'submitted' : 'unknown', claim: String(retry.delivery.claim) })
    expect(f.messages.claimState(1, reader, id)).toBe(n === 1 ? 'submitted' : 'unknown')
    expect(f.read({ action: 'preview' }).messages).toEqual([])
    expect(f.delivery.status(1).find((r) => r.id === id)?.open).toBe(true)
    expect(f.messages.shown(1, reader, id)).toBe(false)
  }
  const exhausted = f.send('question')
  for (let attempt = 0; attempt < 2; attempt++) {
    const { delivery } = f.read({ action: 'claim', ids: [exhausted] })
    if (!('claim' in delivery)) throw Error('Missing claim')
    await ask({ action: 'rejected', claim: String(delivery.claim) })
  }
  expect(f.messages.claimState(1, reader, exhausted)).toBe('exhausted')
  expect(f.read({ action: 'claim', ids: [exhausted] }).messages).toEqual([])
  expect(f.delivery.status(1)[0]?.state).toContain('retry limit reached')
  checkReportClaims(f)
  const omitted = Array.from({ length: 2 * LIMITS.MESSAGES_READ + 1 }, (_, i) => f.send('report', 'coordinator-' + Math.floor(i / 5)))
  const last = f.send('question')
  const page = f.read({ action: 'preview', after: omitted.at(-2) })
  expect(page.messages.map((m) => m.id)).toEqual([omitted.at(-1)!, last])
  expect(f.read({ action: 'claim', ids: [last] }).messages).toEqual([])
  for (const ids of [[last, last], [last, omitted[0]!], [last + 1]]) expect(f.read({ action: 'claim', ids, filtered: true }).messages).toEqual([])
  expect(f.read({ action: 'claim', ids: [last], filtered: true }).messages.map((m) => m.id)).toEqual([last])
  expect(f.messages.unread(1, reader).map((m) => m.id)).toEqual(omitted)
  f.store.stop(f.parent.id)
  expect(f.read({ action: 'claim', ids: [omitted[0]!] }).messages).toEqual([])
  expect(f.read({ action: 'preview' }).messages).toEqual([])
  db.close()
}

function checkReportClaims(f: ReturnType<typeof fixture>) {
  for (const action of ['submitted', 'rejected', 'unknown'] as const) {
    const id = f.send('report', 'handoff-' + action)
    const state = () => f.messages.reportWake(1, reader, id)
    expect(state()).toBe('pending')
    const { delivery } = f.read({ action: 'claim', ids: [id] })
    if (!('claim' in delivery)) throw Error('Missing report claim')
    expect(state()).toBe('pending')
    f.read({ action, claim: String(delivery.claim) })
    expect(state()).toBe(action === 'submitted' ? 'covered' : 'fallback')
    if (action === 'rejected') f.messages.read(1, reader, { unread: true, limit: 1 })
  }
}
