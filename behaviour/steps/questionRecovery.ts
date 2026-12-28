import { Inbox } from '../../server/inbox/inbox.ts'
import { OrchestratorQuestions } from '../../server/agents/orchestrator/questions.ts'
import { tellUnshown, UNSHOWN_TELL_MS } from '../../server/messages/decisionAnswers.ts'
import { Database } from 'bun:sqlite'
import { expect } from 'bun:test'
import { AgentMessages } from '../../server/messages/agentMessages.ts'
import { ParentStore } from '../../server/agents/orchestrator/store.ts'
import { questionDelivery } from '../../server/messages/questionDelivery.ts'

function fixture() {
  const db = new Database(':memory:')
  db.exec('create table projects(id integer primary key); insert into projects values (1)')
  let time = Date.now()
  let eligible: boolean | string = true
  const store = new ParentStore(db)
  const parent = store.setOff(1, [], false)
  const root = { module: 'test.agent', session: 'root' }
  store.seen(parent.id, root.module, root.session, 'token')
  const from = { ...root, session: 'worker', name: 'Alpha', epic: 'work', space: ['work'], parts: [], kehikko: null }
  const messages = new AgentMessages(db, () => time)
  const restart = () => questionDelivery({ store, messages, now: () => time, changed: () => {}, eligible: () => eligible })
  const delivery = restart()
  const sent = messages.send(1, from, 'Private', { session: root }, null, { kind: 'question' })
  if (!sent.ok) throw Error(sent.why)
  const id = sent.id
  const ticket = delivery.record(1, id)!
  delivery.set(ticket, 'knock accepted (batch: delivered)')
  return {
    db,
    id,
    delivery,
    root,
    from,
    messages,
    restart,
    advance: () => {
      time += 60_000
    },
    block: (value: boolean | string) => {
      eligible = value
    },
    replace: () => store.seen(parent.id, root.module, 'replacement', 'new-token'),
  }
}

export function questionRecoverySteps(define: (pattern: string, run: () => void | Promise<void>) => void) {
  define('one targeted wake survives restart without another copy', wakeOnce)
  define('replaced parent stays unavailable and open until original recipient answers the exact question', requireOriginalRecipient)
  define('no delivery claim state permits replay', respectClaims)
  define('a busy parent cannot be woken through recovery', skipBusy)
  define('reading or answering before the deadline cancels the wake', cancelWake)
  define('stalled recipient can receive one wake, a lost session cannot', checkRecipient)
  define('the reminder to the original sender carries status once without copying private text', remindSender)
  define('a replaced child during a wait and an expired relay cannot transfer a private question', protectRelay)
  define('accepted batch with no receipt produces one targeted wake and no second dispatch after restart', recoverBatch)
}

function wakeOnce() {
  const f = fixture()
  expect(f.delivery.recover(1, f.id)).toBeUndefined()
  f.advance()
  expect(f.delivery.pending(1)).toHaveLength(1)
  expect(f.delivery.recover(1, f.id)).toEqual(f.root)
  expect(f.restart().recover(1, f.id)).toBeUndefined()
  expect(f.delivery.pending()).toEqual([])
  expect(f.messages.count(1)).toBe(1)
  expect(f.delivery.questionStatus(1, f.id)?.said).toContain('No receipt')
  f.db.close()
}

function requireOriginalRecipient() {
  const f = fixture()
  f.advance()
  f.replace()
  expect(f.delivery.recover(1, f.id)).toBeUndefined()
  expect(f.delivery.questionStatus(1, f.id)?.said).toContain('unavailable')
  const answer = (session: string, replyTo?: number) =>
    f.messages.send(1, { ...f.from, session }, 'yes', { session: { module: f.from.module, session: f.from.session } }, null, { replyTo })
  answer('replacement', f.id)
  answer('root')
  expect(f.delivery.status(1)[0]).toMatchObject({ open: true, unavailable: true })
  answer('root', f.id)
  expect(f.delivery.status(1)[0]).toMatchObject({ open: false, unavailable: false })
  f.db.close()
}

function respectClaims() {
  for (const state of ['claimed', 'submitted', 'unknown', 'rejected', 'exhausted']) {
    const f = fixture()
    f.db.query("insert into agent_delivery_claims values(1,?,?,?,'claim',?,1)").run(f.root.module, f.root.session, f.id, state)
    f.advance()
    expect(f.delivery.recover(1, f.id)).toBeUndefined()
    f.db.close()
  }
}

function skipBusy() {
  const f = fixture()
  f.advance()
  f.block('parent working')
  expect(f.delivery.recover(1, f.id)).toBeUndefined()
  expect(f.delivery.questionStatus(1, f.id)?.said).toContain('at work')
  f.block(true)
  expect(f.delivery.lifted(1)).toEqual([f.root])
  expect(f.restart().recover(1, f.id)).toBeUndefined()
  f.db.close()
}

function cancelWake() {
  for (const action of ['read', 'reply']) {
    const f = fixture()
    if (action === 'read') {
      const reader = { ...f.root, epic: null, parts: [], kehikko: null }
      f.messages.read(1, reader, { unread: false, limit: 10 })
      expect(f.delivery.pending()).toHaveLength(1) // A provider preview gives no receipt.
      f.messages.read(1, reader, { unread: false, since: 0, limit: 10 })
    } else {
      f.messages.send(1, { ...f.from, ...f.root }, 'answer', { session: { module: f.from.module, session: f.from.session } }, null, { replyTo: f.id })
    }
    f.advance()
    expect(f.delivery.pending()).toEqual([])
    expect(f.delivery.recover(1, f.id)).toBeUndefined()
    expect(f.delivery.questionStatus(1, f.id)?.open).toBe(action === 'read')
    f.db.close()
  }
}

function checkRecipient() {
  for (const state of ['unavailable', 'stalled'] as const) {
    const f = fixture()
    const delivery = questionDelivery({
      store: new ParentStore(f.db),
      messages: f.messages,
      now: () => Date.now() + 61_000,
      eligible: () => true,
      recipient: () => state,
      changed: () => {},
    })
    expect(delivery.questionStatus(1, f.id)?.said).toContain(state)
    expect(delivery.recover(1, f.id)).toEqual(state === 'stalled' ? f.root : undefined)
    expect(delivery.recover(1, f.id)).toBeUndefined()
    f.db.close()
  }
}

function remindSender() {
  const f = fixture()
  f.replace()
  const notes: string[] = []
  const tell = () =>
    tellUnshown({
      db: f.db,
      messages: f.messages,
      questionStatus: f.delivery.questionStatus,
      now: () => Date.now() + UNSHOWN_TELL_MS + 1000,
      heard: () => null,
      nameOf: () => 'Alpha',
      say: (_, to, body) => {
        expect(to).toEqual({ module: f.from.module, session: f.from.session })
        notes.push(body)
        return { ok: true }
      },
    })
  expect(tell()).toBe(1)
  expect(tell()).toBe(0)
  expect(notes[0]).toContain('unavailable')
  expect(notes[0]).not.toContain('Private')
  f.db.close()
}

async function protectRelay() {
  const db = new Database(':memory:')
  db.exec('create table projects(id integer primary key); insert into projects values (1)')
  let time = Date.now()
  const store = new ParentStore(db, () => time)
  const row = store.setOff(1, [], false)
  store.setSettings(1, { answersForMe: true })
  const project = { id: 1, name: 'Test', path: '/test', epics: true, git: false, shared: false, missing: false, uid: null, followed: null, baseBranch: null }
  const self = { module: 'test.agent', session: 'parent' }
  const child = { ...self, session: 'child' }
  const inbox = new Inbox(db)
  inbox.report(1, child.module, 'Test', [{
    id: 'decision', label: 'Decision', session: child.session, state: 'attention',
    place: { epic: 'child', space: ['child'], parts: [] },
    question: { text: 'Private?', to: child },
  }])
  const entry = inbox.open(1)[0]!
  let entries = [entry]
  let replace = true
  const sent: string[] = []
  const questions = new OrchestratorQuestions(
    {
      entries: () => entries,
      held: () => false,
      replies: () => [],
      answered: () => false,
      waits: async () => {
        if (replace) entries = [{ ...entry, session: 'new-child' }]
        return 'decision'
      },
    },
    store,
    (_, to) => ({ ok: true, id: sent.push(to.session) }),
    () => 'Agent',
  )
  const look = (recipient = self) => questions.look(project, row, recipient, [], () => {})
  expect(await look()).toEqual([])
  entries = [entry]
  replace = false
  expect(await look()).toHaveLength(1)
  time += 8 * 86400_000
  const successor = { ...self, session: 'successor' }
  questions.answers(project, row, successor, 'Root')
  expect(await look(successor)).toEqual([])
  expect(await look()).toEqual([])
  expect(sent).toEqual(['parent'])
  db.close()
}

async function recoverBatch() {
  const f = fixture()
  const { deliveryKnocker } = await import('../../server/messages/doorMessages.ts')
  const timers: (() => void)[] = []
  const posted: unknown[] = []
  const knocker = deliveryKnocker({
    tracking: f.delivery,
    ledger: f.delivery,
    pathOf: () => '/fixture',
    issuersIn: () => [f.root.module],
    originOf: async () => 'http://fixture.invalid',
    deliverers: () => [
      { module: f.root.module, name: 'Alpha', placed: true, descriptor: { name: 'Alpha', program: 'Test', deliver: '/api/deliver', adopt: 'Use the token' } },
    ],
    setTimer: (run) => timers.push(run),
    fetch: (async (_url: unknown, init: RequestInit) => {
      posted.push(JSON.parse(String(init.body)))
      return Response.json({ outcome: 'later' })
    }) as typeof fetch,
  })
  knocker.checkQuestions!()
  knocker.checkQuestions!(1)
  expect(timers).toHaveLength(1)
  f.advance()
  timers[0]!()
  await Bun.sleep(0)
  expect(posted).toEqual([{ project: '/fixture', sessions: ['root'] }])
  expect(f.restart().pending()).toEqual([])
  expect(f.messages.count(1)).toBe(1)
  f.db.close()
}
