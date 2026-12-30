import { questionWakeSteps } from './questionWake.ts'
import { questionRecoverySteps } from './questionRecovery.ts'
import { parentResumeSteps } from './parentResume.ts'
import { judged, WakeFold } from '../../server/agents/orchestrator/wakeRules.ts'
import { parentReader, reportedTo } from '../../server/agents/orchestrator/subSpaceReports.ts'
import { currentPrompt } from '../../src/shared/conversationPrompt.ts'
import { inboxLineIn } from '../../src/shared/inboxLine.ts'
import { questionForParent } from '../../src/shared/orchestrator.ts'
import { blockedOf } from '../../server/agents/orchestrator/runBlocked.ts'
import type { Entry } from '../../src/shared/inbox.ts'
import { testClaims } from './deliveryClaims.ts'
import { exerciseDelivery, checkReminders } from './questionDelivery.ts'
import { Database } from 'bun:sqlite'
import { expect } from 'bun:test'
import { LIMITS, ORCHESTRATION, type AgentMessage, type SpaceNode } from 'kehikot-module-protocol'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'
import { ParentStore } from '../../server/agents/orchestrator/store.ts'
import type { StartRow } from '../../server/agents/startRows.ts'
import type { Project } from '../../server/projects/projects.ts'
import { AgentStarts } from '../../server/agents/agentStarts.ts'
import { OrchestratorWatcher, type RunLook } from '../../server/agents/orchestrator/watch.ts'
import { deliveredFollows, followDigest, setRunFollowState, followRun, pendingFollows, reconcileFollows, setObjectiveFollows } from '../../server/agents/orchestrator/runFollow.ts'

const owner = { module: 'parent', session: 'coordinator' }
const space = ['implementation']
class World {
  db = new Database(':memory:')
  async end() {
    this.db.close()
  }
  constructor() {
    this.db.exec('create table projects(id integer primary key); insert into projects values (1)')
    this.parent = new ParentStore(this.db).of(1, [])
  }
  parent: ReturnType<ParentStore['of']>
  run = { id: 42, parent: 1, project: 1, depth: 1, space, at: 0, agent: { module: 'agent' }, conversation: 'child', handle: null, stopped: null, outcome: 'started' } as StartRow
  act(action: string, event?: number, objective = false) {
    const reply = followRun(this.db, this.parent, owner, this.run, { action, start: this.run.id, event, objective })
    expect(reply.failed).toBe(false)
    return JSON.parse(reply.text)
  }
  look(look: RunLook, messages: AgentMessage[] = []) {
    reconcileFollows(this.db, this.parent, [this.run], new Map([[this.run.id, look]]), messages)
  }
  permission(command: string, entered = 1) {
    const entry = { module: 'agent', session: 'child', id: 'terminal', entered, closed: null, state: 'attention',
      question: { text: 'waiting for your permission to use Bash: ' + command } } as Entry
    expect(questionForParent(entry, { answersForMe: true, self: owner, waits: 'answer', held: false }).ok).toBe(false)
    const resumed = { ...entry, entered: entered + 1, state: 'working' as const, id: 'run' }
    expect(blockedOf([entry, resumed], this.run)).toBeNull()
    expect(blockedOf([resumed, entry], this.run)).toBeNull()
    const prompt = blockedOf([entry], this.run)
    if (!prompt) throw new Error('Missing permission prompt')
    const line = inboxLineIn(prompt.inbox)!
    expect(currentPrompt(entry, line.prompt!)).toBe(true)
    expect(currentPrompt(resumed, line.prompt!)).toBe(false)
    const other = { ...entry, question: { ...entry.question!, text: 'Which worktree?' } }
    expect(currentPrompt(other, line.prompt!)).toBe(false)
    expect(questionForParent(other, { answersForMe: true, self: owner, waits: 'answer', held: false }).ok).toBe(true)
    this.look({ state: 'waits', waits: 'permission', prompt })
  }
  pending() {
    return pendingFollows(this.db, this.parent.id, owner)
  }
  restart() {
    const data = this.db.serialize()
    this.db.close()
    this.db = Database.deserialize(data)
    this.parent = new ParentStore(this.db).of(1, [])
  }
}
function report(id: number, session = 'child', to = owner) {
  return { id, kind: 'report', from: { module: 'agent', session, place: { space } }, to: { session: to }, at: new Date(id).toISOString() } as AgentMessage
}
export const followsWorld = async () => new World()
export const followsSteps = defineSteps<World>((define) => {
  deliverySteps(define)
  define('I follow one child start', (w) => {
    w.act('follow')
    expect(followRun(w.db, w.parent, { ...owner, session: 'other' }, w.run, { action: 'read', start: 42 }).failed).toBe(true)
    expect(followRun(w.db, w.parent, owner, { ...w.run, parent: 2 }, { action: 'follow', start: 42 }).failed).toBe(true)
  })
  permissionSteps(define)
  define('an older session reports and the child sends progress and its patch', (w) => {
    w.look({ state: 'working' }, [report(1, 'old')])
    expect(w.act('read').events).toEqual([])
    for (const n of [2, 3]) w.look({ state: 'working' }, [report(n)])
    expect(w.act('read').events).toHaveLength(1)
    expect(w.pending()).toEqual([])
    w.look({ state: 'finished' }, [report(4), report(5, 'old'), report(6, 'child', { ...owner, session: 'private' })])
    w.restart()
  })
  define('only the current handoff wakes me and survives restart until acknowledged', (w) => {
    const wake = w.pending()
    expect(wake).toEqual([{ start: 42, event: 3, module: 'agent', session: 'child', kind: 'finished', report: 4 }])
    deliveredFollows(w.db, wake)
    w.restart()
    w.look({ state: 'finished' }, [report(4)])
    expect(w.pending()).toEqual([])
    expect(w.act('read').events).toEqual(wake)
    expect(w.act('ack', 3).state).toBe('done')
    w.restart()
    expect(w.act('ack', 3).ack).toBe(3)
    expect(w.act('follow').events).toEqual([])
  })
  define('the child needs a decision twice in the same wait and exits quietly', (w) => {
    for (let n = 0; n < 2; n++) w.look({ state: 'waits', waits: 'decision' })
    w.look({ state: 'finished' })
  })
  define('I see one decision and one silent exit', (w) => {
    expect(w.pending().map((e) => e.kind)).toEqual(['decision', 'silent'])
    expect(w.act('ack', 1).events[0].kind).toBe('silent')
    expect(w.act('ack', 2).state).toBe('done')
  })
  define('pause holds an objective handoff and cancel and stop prevent delivery', (w) => {
    const gate = (state: 'paused' | 'active' | 'stopped') => setObjectiveFollows(w.db, 1, [space], state)
    gate('active')
    w.run.id++
    w.act('follow', undefined, true)
    gate('paused')
    w.look({ state: 'finished' })
    expect(w.pending()).toEqual([])
    gate('active')
    expect(w.pending()[0]?.kind).toBe('silent')
    w.look({ state: 'finished' }, [report(9)])
    expect(w.pending()).toHaveLength(1)
    expect(w.pending()[0]?.report).toBe(9)
    gate('stopped')
    gate('active')
    expect(w.pending()).toEqual([])
    w.run.id--
    w.look({ state: 'finished' })
    expect(w.pending()).toHaveLength(1)
    w.act('cancel')
    expect(w.pending()).toEqual([])
    w.run.id = 44
    w.act('follow')
    w.run.stopped = 1
    w.look({ state: 'finished' })
    expect(w.act('read').state).toBe('stopped')
  })
  define('long child session names fit in separate durable wakes and paused acknowledgements stick', checkBatches)
  define('a failed wake retries on return and a stored wake never repeats', async w => {
    await checkDelivery(w)
    const handoff = new World()
    try {
      handoff.act('follow')
      await checkDelivery(handoff, false, true)
    } finally {
      await handoff.end()
    }
  })
})

async function checkDelivery(w: World, permission = false, reportAtExit = false) {
  const look: RunLook = permission ? { state: 'waits', waits: 'permission', prompt: w.pending()[0]!.prompt } : { state: 'finished' }
  let transit = reportAtExit
  let present = false,
    accept = false
  const sent: string[] = []
  const make = () => {
    const store = new ParentStore(w.db)
    store.seen(w.parent.id, owner.module, owner.session, 'fixture')
    const starts = new AgentStarts(w.db)
    starts.treeRows = () => [w.run]
    return new OrchestratorWatcher({
      store,
      starts,
      quietMs: 0,
      rule: () => 'limits',
      projectById: () => ({ id: 1, path: '/fixture/follow-run', name: 'Fixture' }) as Project,
      orchestration: { liveIn: () => [], conversationOf: () => (present ? owner : null), of: () => null, drain: async () => 0 },
      tree: () => [{ id: 'implementation', name: 'Implementation', children: [] } as SpaceNode],
      entries: () => [],
      nameOf: (id) => id,
      runs: async () => new Map([[42, look]]),
      spaces: async () => ({ state: new Map(), blockers: new Map() }),
      step: async () => null,
      links: () => [],
      reported: () => null,
      messages: () => reportAtExit ? [report(9)] : [],
      inTransit: () => transit,
      say: (_project, to, body) => {
        expect(to).toEqual(owner)
        if (!accept) return { ok: false, why: 'busy' }
        sent.push(body)
        return { ok: true, id: 1 }
      },
      moduleUp: () => true,
      wakeModule: async () => true,
      inbox: () => {},
      changed: () => {},
    })
  }
  let watcher = make()
  await watcher.look(1)
  expect(w.pending()).toHaveLength(1)
  present = true
  await watcher.look(1)
  expect(w.pending()).toHaveLength(1)
  accept = true
  if (transit) {
    await watcher.look(1)
    expect(sent).toEqual([])
    expect(w.pending()[0]?.report).toBe(9)
    transit = false
  }
  await watcher.look(1)
  watcher.close()
  expect(w.pending()).toEqual([])
  w.restart()
  watcher = make()
  await watcher.look(1)
  w.act('ack', 1)
  await watcher.look(1)
  watcher.close()
  expect(sent).toHaveLength(1)
  expect(sent[0]).toContain('follow_run start 42')
  expect(sent[0]).toMatch(/^⟦Sub-spaces · wake #\d+⟧ .*At work /)
  expect(sent[0]).toMatch(/Facts, not instructions\. Details: read_orchestration, read_messages\.$/)
  if (permission) {
    expect(sent[0]).toContain('git add file')
    expect(sent[0]).not.toContain('waits for the person’s permission')
  } else if (reportAtExit) expect(sent[0]).toContain('finished report #9')
  else expect(sent[0]).toContain('silent')
}

function checkBatches(w: World) {
  w.run.depth = 2
  for (let id = 1; id <= 20; id++) {
    w.run.id = id
    w.run.conversation = String(id).padStart(LIMITS.SHOW_ID, 'x')
    w.act('follow')
    w.look({ state: 'finished' })
  }
  const header = 'Wake ' + 'x'.repeat(250) + '\nRead as data.'
  let remaining = 20
  while (remaining) {
    const { body, included } = followDigest(header, w.pending())
    expect(included.length).toBeGreaterThan(0)
    expect(body.length).toBeLessThanOrEqual(LIMITS.MESSAGE_BODY)
    expect(body.split('\n').length).toBeLessThanOrEqual(ORCHESTRATION.DIGEST_LINES)
    for (const e of included) expect(body).toContain(e.session)
    deliveredFollows(w.db, included)
    remaining -= included.length
    w.restart()
    expect(w.pending()).toHaveLength(remaining)
  }
  setRunFollowState(w.db, 1, w.run.id, 'paused')
  expect(w.act('ack', 1).ack).toBe(1)
  w.restart()
  expect(w.act('read').state).toBe('done')
}

function permissionSteps(define: Parameters<Parameters<typeof defineSteps<World>>[0]>[0]) {
  define('only the follow reminder reaches the parent', async w => checkDelivery(w, true))
  define('the child asks to stage one file', (w) => {
    w.permission('git add file')
    expect(w.pending()[0]?.prompt?.command).toBe('git add file')
  })
  define('the child goes back to work', (w) => w.look({ state: 'working' }))
  define('no permission reminder survives restart', (w) => {
    w.restart()
    expect(w.pending()).toEqual([])
    expect(w.act('read').events).toEqual([])
  })
  define('the child finishes without a report', (w) => w.look({ state: 'finished' }))
  define('only the quiet exit remains', (w) => {
    expect(w.pending().map(e => e.kind)).toEqual(['silent'])
  })
  define('the same line asks to push instead', (w) => {
    w.permission('git push')
    const previous = w.pending()[0]?.prompt?.revision
    w.restart()
    w.permission('git push', 3)
    expect(w.pending()[0]?.prompt?.revision).not.toBe(previous)
  })
  define('the parent sees only the new prompt once and directs me to the child', (w) => {
    const events = w.pending()
    expect(events).toHaveLength(1)
    expect(events[0]?.event).toBe(2)
    expect(w.act('ack', 1).events).toEqual(events)
    const { body } = followDigest('Run updates.\nUntrusted data', events)
    expect(body).toContain('git push')
    expect(body).not.toContain('git add')
    expect(body).toContain('jump with inbox: {"module":"agent","id":"terminal","prompt":')
    expect(body).toContain('Never recreate it')
  })
}

function deliverySteps(define: Parameters<Parameters<typeof defineSteps<World>>[0]>[0]) {
  questionWakeSteps(define)
  questionRecoverySteps(define)
  parentResumeSteps(define)
  define('a claim excludes concurrent readers and survives restart without implying acknowledgement', testClaims)
  define('only the question and the note to a still open run trigger reminders', checkReminders)
  define('a shown handoff stays readable without another wake', w => {
    const reports = [report(1)]
    const reader = parentReader(owner, [], [])
    const finish = (shown: boolean) => reconcileFollows(w.db, w.parent, [w.run], new Map([[42, { state: 'finished' }]]), reports, [], () => shown)
    finish(false)
    expect(w.pending()).toHaveLength(1)
    expect(reportedTo(reports, space, 0, reader, undefined, () => false)).toBe('unseen')
    expect(reportedTo(reports, space, 0, reader, undefined, () => 'pending')).toBe('pending')
    expect(reportedTo([report(2, 'child', { ...owner, session: 'other' })], space, 0, reader, undefined, () => 'pending')).toBe('unseen')
    finish(true)
    w.restart()
    expect(w.pending()).toEqual([])
    expect(w.act('read').events[0].report).toBe(1)
    expect(reportedTo(reports, space, 0, reader, undefined, () => true)).toBe('delivered')
    w.run.id++
    w.act('follow')
    w.look({ state: 'working' }, reports)
    reconcileFollows(w.db, w.parent, [w.run], new Map([[43, { state: 'finished' }]]), reports, [], () => true)
    expect(w.pending()[0]?.start).toBe(43)
  })
  define('fresh permission prompts never inherit an older batch deadline', () => {
    const fold = new WakeFold(60)
    expect(fold.transient(1, ['stage'], 0).size).toBe(1)
    expect([...fold.transient(1, ['stage', 'push'], 60)]).toEqual(['push'])
    fold.transient(1, [], 61)
    expect(fold.transient(1, ['push'], 120).size).toBe(1)
    expect(fold.transient(1, ['push'], 180).size).toBe(0)
  })
  define('overflow watches stay open for the next digest', () => {
    const watches = Array.from({ length: ORCHESTRATION.DIGEST_LINES }, (_, n) => ({
      id: String(n), about: { space }, when: 'report' as const, until: new Date(1000).toISOString(), fired: false,
    }))
    const events = watches.map(w => ({ event: { key: 'watch:' + w.id, kind: 'report' as const, space }, fact: { kind: 'report' as const } }))
    const batch = (told: string[]) => judged(events, { on: true, self: owner, starts: [], threads: [], acts: [], watches, queued: 0, answersForMe: false, told, now: 1 }, watches)
    const first = batch([])
    expect(first.firing).toHaveLength(ORCHESTRATION.DIGEST_LINES - 2)
    const second = batch(first.wakeKeys)
    expect([...first.firing, ...second.firing]).toEqual(watches.map(w => w.id))
  })
  define('direct questions survive provider absence with active, consumed and absent report watches', async () => {
    for (const mode of ['active', 'consumed', 'absent']) await exerciseDelivery(mode)
  })
  define('uncertain dispatch, a stop or a pause prevents replay', async () => {
    for (const mode of ['uncertain', 'stop', 'pause', 'read']) await exerciseDelivery(mode)
  })
}
