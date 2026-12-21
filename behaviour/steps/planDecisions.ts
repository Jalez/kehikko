import { Database } from 'bun:sqlite'
import { expect } from 'bun:test'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'
import { inboxItemSchema, type StatusStep } from 'kehikot-module-protocol'
import { DecisionAnswers, type Decision } from '../../server/agents/decisionAnswersStore.ts'
import { DECISIONS_MODULE, decisionItems, type DecisionSources } from '../../server/agents/planDecisions.ts'
import { inboxDesk } from '../../server/inbox/inboxRoutes.ts'
import { Inbox } from '../../server/inbox/inbox.ts'
import { answerInbox, itemOf, type InboxDoor } from '../../src/host/inboxDoor.ts'
import { foundKey, isAskable } from '../../src/shared/inbox.ts'
import type { Kehikot } from '../harness/world.ts'

function waiting() {
  const db = new Database(':memory:')
  db.exec('create table projects (id integer primary key); insert into projects values (1)')
  const gate = { kind: 'decision' as const, id: 'name', title: 'What name should we use?', note: 'Shown on invoices', done: false, waitsOn: [] as string[], ref: undefined as string | undefined }
  const steps: StatusStep[] = ['first', 'second'].map(id => ({ id, title: 'Choose a name', module: 'test.plan', gates: [gate], refs: [], after: [] }))
  const sources: DecisionSources = {
    db, tree: () => [{ id: 'parent', name: 'Parent', children: [{ id: 'child', name: 'Child', children: [] }] }],
    stepsOf: (_, space) => space.length === 2 ? steps : [], refStates: () => new Map(),
  }
  const sessions: { module: string; session: string; space: string[]; primary: boolean }[] = []
  const sent: string[] = []
  const synced: string[] = []
  function load() {
    const inbox = new Inbox(db)
    const report = () => inbox.report(1, DECISIONS_MODULE, 'Kehikot', decisionItems(sources, 1, '/project'), { origin: 'host' })
    const answers = new DecisionAnswers(db, {
      inbox, changed: report, notify: () => {},
      current() {
        const targets = new Map<string, Decision>()
        decisionItems(sources, 1, '/project', targets)
        return targets
      },
      recipients: async () => sessions,
      sync: async (_, saved) => { synced.push(saved.step); return true },
      send: (_, saved, to) => { sent.push(to.module + ' ' + saved.answer); return true },
    })
    sources.answers = answers
    report()
    return { inbox, answers, report }
  }
  return { db, gate, sessions, sent, synced, load, ...load() }
}

export const planDecisionSteps = defineSteps<Kehikot>((define) => {
  const cases = new WeakMap<Kehikot, ReturnType<typeof waiting>>()
  define('two steps share a decision in a nested space without a conversation', w => {
    const one = waiting()
    cases.set(w, one)
    const items = one.inbox.open(1)
    expect(items).toHaveLength(1)
    expect(items[0]?.question?.text).toBe(one.gate.title)
    expect(items[0]?.detail).toContain(one.gate.note)
    expect(items[0]?.place?.space).toEqual(['parent', 'child'])
  })
  define('I answer the waiting step and the host reloads', async w => {
    const one = cases.get(w)!
    const entry = one.inbox.open(1)[0]!
    const desk = inboxDesk({
      inbox: one.inbox, known: () => [], pathOf: () => '/project', changed: () => {},
      hostAnswer: (project, at, text) => one.answers.answer(project, at, text),
    })
    const answer = async (pressed: boolean, entered: number) => {
      const url = new URL('http://localhost/host/inbox/answer')
      const body = JSON.stringify({ project: 1, module: entry.module, item: entry.id, answer: 'Birch', pressed, entered })
      return (await desk.route(new Request(url, { method: 'POST', body }), url))?.status
    }
    expect(await answer(false, entry.entered)).toBe(403)
    expect(await answer(true, entry.entered - 1)).toBe(409)
    expect(await answer(true, entry.entered)).toBe(200)
    expect(await answer(true, entry.entered)).toBe(409)
    await one.answers.flush(1)
    expect(one.synced).toEqual(['first'])
    one.gate.done = true
    Object.assign(one, one.load())
  })
  define('one saved answer waits and reaches the fallback when the primary is offline', async w => {
    const one = cases.get(w)!
    const items = one.inbox.open(1)
    expect(items).toHaveLength(1)
    expect(items[0]?.answered?.text).toBe('Birch')
    const names = { epic: () => null, part: () => null, kehikko: () => null }
    const wire = inboxItemSchema.parse(itemOf(items[0]!, names, { space: [] }, null))
    expect(wire.question).toMatchObject({ answered: 'Birch', delivery: 'pending', text: one.gate.title })
    expect(isAskable(items[0]!)).toBe(false)
    one.sessions.push({ module: 'test.primary', session: 'elsewhere', space: ['parent'], primary: true },
      { module: 'test.fallback', session: 'available', space: ['parent', 'child'], primary: false })
    await Promise.all([one.answers.flush(1), one.answers.flush(1)])
    await one.load().answers.flush(1)
    expect(one.sent).toEqual(['test.fallback Birch'])
    expect(one.synced).toEqual(['first'])
    expect(one.inbox.open(1)).toHaveLength(0)
    one.db.close()
  })
  define('Next cannot open the external action and a visit does not answer the step', async w => {
    const one = cases.get(w)!
    one.gate.ref = 'gh:demo/project#9'
    one.report()
    const entry = one.inbox.open(1)[0]!
    expect(entry.action).toBe('external')
    expect(entry.question).toBeUndefined()
    const opened: unknown[] = []
    const door: Partial<InboxDoor> = { projectId: () => 1, entries: () => [entry], open: (_entry, _project, target) => opened.push(target) }
    const params = { module: entry.module, id: entry.id, target: 'action' }
    const told = { module: 'test.reader', key: foundKey({ project: 1, entry }), at: Date.now() }
    await answerInbox('inbox.open', params, false, door as InboxDoor, told)
    expect(opened).toEqual([])
    await answerInbox('inbox.open', params, true, door as InboxDoor)
    expect(opened).toEqual(['action'])
    expect(one.inbox.open(1)).toHaveLength(1)
    one.db.close()
  })
})
