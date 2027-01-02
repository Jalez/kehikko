import { Database } from 'bun:sqlite'
import { expect } from 'bun:test'
import { DECISION_EVENT } from 'kehikot-module-protocol'
import { decisionSaid } from '../../server/messages/decisionAnswers.ts'
import { ParentStore } from '../../server/agents/orchestrator/store.ts'
import { deliveryWiring } from '../../server/agents/orchestrator/deliveryWiring.ts'
import { AgentMessages } from '../../server/messages/agentMessages.ts'
import { answerDoorMessage, deliveryKnocker } from '../../server/messages/doorMessages.ts'
import { ensureDoorPlaces, issue, type Here } from '../../server/messages/doorPlaces.ts'
import { messageDesk } from '../../server/messages/messageRoutes.ts'
import type { Project } from '../../server/projects/projects.ts'
import { CLEARING_ACTS } from '../../src/shared/clearing.ts'
import { rowKey, type Entry } from '../../src/shared/inbox.ts'

const project = { id: 1, uid: 'fixture', path: '/fixture', name: 'Fixture' } as Project
const module = 'test.agent'
const to = { session: { module, session: 'recipient' } }
const sender = 'synthetic-token-for-sender'
const recipient = 'synthetic-token-for-recipient'

function fixture() {
  const db = new Database(':memory:')
  db.exec("create table settings(key text primary key,value text); create table projects(id integer primary key, uid text); insert into projects values (1, 'fixture')")
  ensureDoorPlaces(db)
  const here = (token: string): Here => ({
    token, module, project, via: 'token', conversation: token === sender ? 'sender' : 'recipient', epic: null, parts: [], key: null, canvas: null,
  })
  for (const token of [sender, recipient]) {
    issue(db, token, module, project.uid!)
    db.query('update door_tokens set session=? where token=?').run(here(token).conversation, token)
  }
  const entries: Entry[] = []
  const acts = new Map<string, { act: string; at: number; by: string }>()
  const messages = new AgentMessages(db)
  const { delivery, options } = deliveryWiring(new ParentStore(db), {
    conversationOf: () => null, withheld: () => false, delegating: { settle: row => row },
  }, messages, { all: () => entries, clearedActs: () => acts }, () => {})
  const posts: string[][] = []
  const timers: (() => void)[] = []
  let online = true
  let time = Date.now()
  const knocker = deliveryKnocker({
    tracking: delivery, ledger: delivery, now: () => time, setTimer: run => timers.push(run),
    issuersIn: () => [module], pathOf: () => project.path, originOf: async () => online ? 'http://fixture.invalid' : null,
    deliverers: () => [{ module, name: 'Test', placed: true, descriptor: { name: 'Agent', program: 'Test', deliver: '/api/deliver', adopt: 'Use token' } }],
    fetch: (async (_url: unknown, init: RequestInit) => {
      const body = JSON.parse(String(init.body))
      expect(Object.keys(body).sort()).toEqual(['project', 'sessions'])
      posts.push(body.sessions)
      return Response.json({ outcome: 'later' })
    }) as typeof fetch,
  })
  const desk = messageDesk({
    ...options, db, nameOf: () => null, resolve: async token => ({ here: here(token) }),
    changed: (p, whom, id) => knocker.knock(p, 'messages', whom, id),
  })
  const host = (args: Record<string, unknown>) => answerDoorMessage('send_message', args, here(sender), {
    serverAnswer: (id, method, params) => desk.serverAnswer(id, method, params), outside: desk.outside, deliverers: () => [],
  })
  const claim = async () => {
    const result = await desk.serverAnswer(module, 'messages.read', { token: recipient, unread: false, delivery: { action: 'claim', ids: [1] } })
    if (!result.ok) throw Error(result.error)
    return (result.data as { messages: unknown[] }).messages.length
  }
  return { db, desk, host, messages, delivery, entries, acts, posts, claim, offline: () => { online = false },
    ready: (id: string) => { online = true; delivery.ready(id, knocker.wakeSession) },
    recover: () => { time += 5000; timers.shift()!() },
    release: () => delivery.lifted(1).forEach(target => knocker.wakeSession(1, target)) }
}

export async function directRoutes() {
  for (const kind of ['note', 'report', 'question']) {
    const f = fixture()
    f.entries.push({ ...to.session, state: 'working', closed: null } as Entry)
    expect((await f.host({ to, body: 'Private', kind })).failed).toBe(false)
    await Bun.sleep(0)
    expect(f.posts).toHaveLength(1)
    expect(f.delivery.status(1)).toEqual([])
    const decides = 'Private decision text?'
    f.entries[0] = { ...to.session, id: 'recipient:decision', state: 'attention', entered: 1, dismissed: null, closed: null, named: { id: DECISION_EVENT }, question: { text: decides } } as Entry
    expect(decisionSaid({ shown: false, decides })).not.toContain(decides)
    f.release()
    expect(await f.claim()).toBe(0)
    f.entries[0] = { ...f.entries[0]!, seen: 1 }
    expect(await f.claim()).toBe(0)
    f.entries[0] = { ...f.entries[0]!, dismissed: 1 }
    f.release()
    expect(await f.claim()).toBe(0)
    const key = rowKey(f.entries[0]!)
    f.acts.set(key, { act: CLEARING_ACTS.retired, at: 2, by: 'Parent' })
    expect(await f.claim()).toBe(0)
    if (kind === 'report') f.acts.set(key, { act: CLEARING_ACTS.wentOn, at: 3, by: 'its conversation' })
    else f.entries[0] = { ...f.entries[0]!, answered: { entered: 1, text: 'Proceed', at: 3 } }
    f.release()
    f.release()
    await Bun.sleep(0)
    expect(f.posts.slice(1)).toEqual([['recipient']])
    expect(await f.claim()).toBe(1)
    expect(await f.claim()).toBe(0)
    expect(f.delivery.pending()).toEqual([])
    f.db.close()
  }
}

export async function forwardedReply() {
  const f = fixture()
  f.offline()
  const send = (args: object) => f.desk.serverAnswer(module, 'messages.send', { token: sender, body: 'Reply', ...args })
  await f.desk.serverAnswer(module, 'messages.send', { token: recipient, body: 'News', to: { project: true } })
  expect(f.delivery.retries()).toEqual([])
  expect(f.posts).toEqual([])
  await send({ replyTo: 1 })
  await Bun.sleep(0)
  expect(f.delivery.retries().map(t => t.to)).toEqual([to.session])
  f.recover()
  await Bun.sleep(0)
  expect(f.posts).toEqual([])
  f.ready('other.agent')
  await Bun.sleep(0)
  expect(f.posts).toEqual([])
  f.ready(module)
  f.ready(module)
  await Bun.sleep(0)
  expect(f.posts).toEqual([['recipient']])
  expect(f.messages.count(1)).toBe(2)
  f.db.close()
}
