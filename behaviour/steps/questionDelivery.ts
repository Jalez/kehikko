import { Database } from 'bun:sqlite'
import { expect } from 'bun:test'
import { AgentMessages } from '../../server/messages/agentMessages.ts'
import { deliveryKnocker } from '../../server/messages/doorMessages.ts'
import { questionDelivery } from '../../server/messages/questionDelivery.ts'
import { ParentStore } from '../../server/agents/orchestrator/store.ts'
import { parentReader, reportedTo } from '../../server/agents/orchestrator/subSpaceReports.ts'
import { setObjectiveFollows } from '../../server/agents/orchestrator/runFollow.ts'

function provider(mode: string, agent: string) {
  let available = mode === 'uncertain'
  const posts: string[][] = []
  const timers: (() => void)[] = []
  const setup = (tracking: ReturnType<typeof questionDelivery>) =>
    deliveryKnocker({
      tracking,
      issuersIn: () => [agent],
      pathOf: () => '/fixture',
      originOf: async () => 'http://fixture.invalid',
      deliverers: () =>
        available
          ? [{ module: agent, name: 'Alpha', placed: true, descriptor: { name: 'Alpha', program: 'Test', deliver: '/api/deliver', adopt: 'Use the token' } }]
          : [],
      setTimer: (run) => timers.push(run),
      fetch: (async (_url: unknown, init: RequestInit) => {
        posts.push(JSON.parse(String(init.body)).sessions)
        if (mode === 'uncertain') throw Error('response lost')
        return Response.json({ outcome: 'delivered', delivered: 1 })
      }) as typeof fetch,
    })
  return { setup, posts, timers, enable: () => { available = true } }
}

export async function exerciseDelivery(mode: string) {
  let db = new Database(':memory:')
  db.exec('create table projects(id integer primary key); insert into projects values (1)')
  let store = new ParentStore(db)
  const parent = store.setOff(1, [], false)
  const root = { module: 'test.agent', session: 'root' }
  store.seen(parent.id, root.module, root.session, 'token')
  const space = ['implementation']
  const sibling = { session: 'worker', state: 'permission' }
  const coordinator = { ...root, session: 'first', name: 'Alpha', epic: space[0]!, space, parts: [], kehikko: null }
  const other = { ...coordinator, session: 'second' }
  let messages = new AgentMessages(db)
  const track = () => questionDelivery({ store, messages, eligible: (_project, _parent, to) => to.session !== sibling.session, changed: () => {} })
  let tracking = track()
  const { setup, posts, timers, enable } = provider(mode, root.module)
  let desk = setup(tracking)
  const send = (from: typeof coordinator, kind: 'question' | 'report') => {
    const sent = messages.send(1, from, kind, { session: root }, null, { kind })
    if (!sent.ok) throw Error(sent.why)
    return sent.id
  }
  if (mode === 'active' || mode === 'consumed') {
    store.watch(parent.id, 'report', { space }, 'report', 'progress', new Date(Date.now() + 60000).toISOString(), 1)
    if (mode === 'consumed') {
      send(other, 'report')
      expect(reportedTo(messages.all(1), space, 0, parentReader(root, [], []))).toBe('delivered')
      store.fired(parent.id, 'report')
    }
  }
  const id = send(coordinator, 'question')
  desk.knock(1, 'messages', [root], id)
  await Bun.sleep(0)
  expect(tracking.status(1)[0]?.open).toBe(true)
  expect(tracking.status(1)[0]?.state).toContain(mode === 'active' || mode === 'consumed' ? mode : 'absent')
  if (mode === 'uncertain') {
    expect(posts, JSON.stringify(tracking.status(1))).toEqual([['root']])
    expect(tracking.status(1)[0]?.state).toContain('uncertain')
    expect(tracking.retries()).toEqual([])
  } else {
    expect(posts).toEqual([])
    expect(tracking.retries()).toHaveLength(1)
    const snapshot = db.serialize()
    db.close()
    db = Database.deserialize(snapshot)
    store = new ParentStore(db)
    messages = new AgentMessages(db)
    tracking = track()
    desk = setup(tracking)
    enable()
    if (mode === 'stop') store.stop(parent.id)
    if (mode === 'pause') setObjectiveFollows(db, 1, [space], 'paused')
    if (mode === 'read') messages.read(1, parentReader(root, [], []), { since: 0, unread: false, limit: 10 })
    desk.recover(1)
    timers.at(-1)!()
    await Bun.sleep(0)
    expect(tracking.retries()).toEqual([])
    if (['stop', 'pause', 'read'].includes(mode)) expect(posts).toEqual([])
    else {
      expect(posts, JSON.stringify(tracking.status(1))).toEqual([['root']])
      expect(tracking.status(1)[0]?.state).toContain('turn start and seen unconfirmed')
      messages.send(1, { ...coordinator, ...root }, 'Go', { session: { module: other.module, session: other.session } }, null, { replyTo: id })
      expect(tracking.status(1)[0]?.open).toBe(true)
      messages.send(1, { ...coordinator, ...root }, 'Go', { session: { module: coordinator.module, session: coordinator.session } }, null, { replyTo: id })
      expect(tracking.status(1)[0]?.open).toBe(false)
    }
    send(other, 'report')
    expect(reportedTo(messages.all(1), space, 0, parentReader(root, [], []))).toBe('delivered')
  }
  db.close()
}
