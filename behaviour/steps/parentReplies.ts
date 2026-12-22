import { Database } from 'bun:sqlite'
import { expect } from 'bun:test'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'
import { OrchestratorQuestions } from '../../server/agents/orchestrator/questions.ts'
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
  const relay = messages.all(1).find(one => one.body.includes('first?'))!
  const reply = (session: string) => messages.send(1, { ...parent, session }, 'Yes', { session: child }, null, { replyTo: relay.id })
  const check = () => questions.answers(project, row, parent, 'Root')
  return { db, inbox, store, reply, check }
}

export const parentReplySteps = defineSteps<Kehikot>((define) => {
  const cases = new WeakMap<Kehikot, Awaited<ReturnType<typeof handedQuestions>>>()
  define('I allow a parent to answer two questions from its child', async w => {
    cases.set(w, await handedQuestions())
  })
  define('a different session replies and then the parent replies to the first relay', w => {
    const { reply, store, check } = cases.get(w)!
    expect(reply('other').ok).toBe(true)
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
