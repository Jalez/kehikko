import { Database } from 'bun:sqlite'
import { expect } from 'bun:test'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'
import { OrchestratorQuestions } from '../../server/agents/orchestrator/questions.ts'
import { OrchestratorWatcher } from '../../server/agents/orchestrator/watch.ts'
import { chooseParent, parentConversationOf } from '../../server/agents/orchestrator/parentIdentity.ts'
import { AgentStarts } from '../../server/agents/agentStarts.ts'
import { ParentStore } from '../../server/agents/orchestrator/store.ts'
import { repliesOf } from '../../server/agents/orchestrator/wiring.ts'
import { Inbox } from '../../server/inbox/inbox.ts'
import { AgentMessages } from '../../server/messages/agentMessages.ts'
import type { Kehikot } from '../harness/world.ts'

async function handedQuestions() {
  const db = new Database(':memory:')
  db.exec('create table projects(id integer primary key); insert into projects values (1)')
  const project = { id: 1, name: 'Test', path: '/test', epics: true, git: false, shared: false,
    missing: false, uid: null, followed: null, baseBranch: null }
  const store = new ParentStore(db)
  const inbox = new Inbox(db)
  const messages = new AgentMessages(db)
  const row = store.setOff(1, [], false)
  const parent = { module: 'test.agent', name: 'Alpha', session: 'parent', epic: null, parts: [], kehikko: null }
  const child = { module: parent.module, session: 'child' }
  const questions = new OrchestratorQuestions({
    entries: id => inbox.open(id), held: () => false, waits: async () => 'decision',
    replies: (id, self, to) => repliesOf(messages.all(id), self, to),
    answered: (...args) => !!inbox.answerBySpace(...args),
  }, store, (id, session, body) => messages.send(id, { ...parent, session: '' }, body, { session }, null), () => 'Alpha')
  inbox.report(1, child.module, 'Alpha', ['first', 'second'].map(label => ({
    id: 'child:decision:' + label, label, session: child.session, place: { epic: 'child', space: ['child'], parts: [] },
    state: 'attention', question: { text: label + '?', to: child },
  })))
  store.setSettings(1, { answersForMe: true })
  expect(await questions.look(project, row, parent, [], () => {})).toHaveLength(2)
  const other = { ...parent, session: 'other' }
  expect(await questions.look(project, row, other, [], () => { throw new Error('Private relay crossed sessions') })).toEqual([])
  // A paced wake is recomputed from persisted events after a handover.
  store.seen(row.id, parent.module, parent.session, 'before')
  const target = { module: other.module, session: other.session }
  const old = { module: parent.module, session: parent.session }
  store.watch(row.id, 'watch1', { space: ['child'] }, 'report', 'Watch', new Date(Date.now() + 60000).toISOString(), 1)
  const grant = { project: 1, space: [], from: old, to: target, queued: [], watches: ['watch1'] }
  expect(chooseParent(store, 1, [], [target, old], target, old, { ...grant, watches: [] }).ok).toBe(false)
  expect(chooseParent(store, 1, [], [target], target, old, grant).ok).toBe(true)
  store.seen(row.id, target.module, target.session, 'after')
  const restored = new ParentStore(db)
  const watcher = new OrchestratorWatcher({
    store: restored, starts: new AgentStarts(db), questions,
    orchestration: { drain: async () => 0, of: () => null, liveIn: () => [target], conversationOf: r => parentConversationOf(r, [target]) },
    projectById: () => project, tree: () => [{ id: 'child', name: 'Child', children: [] }],
    entries: () => [], nameOf: () => 'Agent', runs: async () => new Map(),
    spaces: async () => ({ state: new Map(), blockers: new Map() }), step: async () => null,
    links: () => [], reported: () => null, moduleUp: () => true, wakeModule: async () => true,
    say: () => { throw new Error('Old relay sent to successor') }, inbox: () => {}, changed: () => {}, rule: () => 'limits', quietMs: 0,
  })
  const looked = await watcher.look(1)
  watcher.close()
  expect(looked[0]?.to).toEqual(target)
  expect(looked[0]?.events.some(event => event.kind === 'question-for-person')).toBe(false)
  expect(restored.openWatches(row.id)).toHaveLength(1)
  expect(inbox.open(1)).toHaveLength(2)
  const relay = messages.all(1).find(one => one.body.includes('first?'))!
  const reply = (session: string) => messages.send(1, { ...parent, session }, 'Yes', { session: child }, null, { replyTo: relay.id })
  const check = (as = parent) => questions.answers(project, row, as, 'Root')
  return { db, inbox, store, reply, check, other }
}

export const parentReplySteps = defineSteps<Kehikot>((define) => {
  const cases = new WeakMap<Kehikot, Awaited<ReturnType<typeof handedQuestions>>>()
  define('I allow a parent to answer two questions from its child', async w => {
    cases.set(w, await handedQuestions())
  })
  define('a different session replies and then the parent replies to the first relay', w => {
    const { reply, store, check, other } = cases.get(w)!
    expect(reply('other').ok).toBe(true)
    expect(check(other)).toBe(0)
    expect(check()).toBe(0)
    expect(reply('parent').ok).toBe(true)
    store.setSettings(1, { answersForMe: false })
    expect(check()).toBe(0)
    store.setSettings(1, { answersForMe: true })
    expect(check()).toBe(1)
  })
  define('only the first question records the parent as answering', w => {
    const { db, inbox, check } = cases.get(w)!
    expect(check()).toBe(0)
    expect(inbox.entry(1, 'test.agent', 'child:decision:first')?.answered).toMatchObject({ by: 'space', space: 'Root' })
    expect(inbox.entry(1, 'test.agent', 'child:decision:second')?.answered).toBeUndefined()
    db.close()
  })
})
