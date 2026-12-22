import { stackLines } from '../../server/agents/stackRead.ts'
import { Database } from 'bun:sqlite'
import { expect } from 'bun:test'
import type { SessionAt, TrackerRow, ChecklistEvaluation } from 'kehikot-module-protocol'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'
import { Objectives, type Inputs } from '../../server/agents/objectives.ts'
import { DecisionAnswers, type Decision } from '../../server/agents/decisionAnswersStore.ts'
import { objectiveDoor } from '../../src/host/objectiveDoor.ts'
import { AgentMessages } from '../../server/messages/agentMessages.ts'
import { sendRepair, stackReport } from '../../server/agents/objectiveWiring.ts'
import { Inbox } from '../../server/inbox/inbox.ts'

const scope = { module: 'holder', space: ['build'], kehikko: '12345678' }
const owner = ['build', 'api']
class Maintenance {
  db = new Database(':memory:')
  scope = owner
  row = {
    kind: 'change',
    state: 'open',
    myRoles: ['author'],
    ref: '!1',
    readAt: '2026-12-01T00:00:00Z',
    pipeline: 'success',
    headSha: 'a',
    baseSha: 'b',
    pipelineSha: 'a',
    pipelineId: 'one',
    conflicts: false,
    discussions: { resolved: 0, unresolved: 0 },
  } as TrackerRow
  rows = [this.row]
  list: ChecklistEvaluation = { checklist: 'ready', items: [] }
  messages: string[] = []
  desk: AgentMessages
  clock = 0
  knocks = 0
  capacity = 1
  agent: SessionAt = {
    module: 'agent',
    session: 'first',
    place: { space: owner, epic: 'build', parts: ['api'] },
    facts: { running: true, working: false },
  }
  inputs: Inputs = {
    ready: async () => {},
    rows: () => this.rows,
    owners: () => new Map(this.rows.map((row) => [row.ref, this.scope])),
    evaluate: async () => this.list,
    sessions: async () => [this.agent],
    capacity: () => this.capacity,
    started: 0,
    refresh: () => {},
    now: () => this.clock,
    shown: (to, id) => this.desk.shown(1, to, id),
    send: (to, space, body) => {
      expect(space).toEqual(owner)
      expect(body).toContain('No grants, approvals, pushes')
      this.messages.push(to.session)
      const id = sendRepair(this.desk, 1, to, space, body)
      expect(id).toBeTruthy()
      expect(this.desk.one(1, id!)?.from.person).not.toBe(true)
      return id
    },
    notify: () => {
      this.knocks++
    },
    changed: () => {},
  }
  host: Objectives
  constructor() {
    this.db.exec('create table projects(id integer primary key); insert into projects values (1)')
    this.desk = new AgentMessages(this.db, () => this.clock)
    this.host = new Objectives(this.db, () => this.inputs)
  }
  restart() {
    this.host = new Objectives(this.db, () => this.inputs)
  }
  async check(change: Partial<TrackerRow> = {}) {
    Object.assign(this.row, change)
    await this.host.look(1)
    return this.host.status(1, scope).items[0]?.state
  }
  decisions() {
    const targets = new Map<string, Decision>()
    this.host.decisions(1, targets)
    return targets
  }
  async end() {
    this.db.close()
  }
}
async function checkRepairAfterRestart(w: Maintenance) {
  w.restart()
  w.inputs.started = Date.parse(w.row.readAt) + 1
  expect(await w.check()).toBe('unknown')
  expect(w.host.status(1, scope).checkedAt).toBe(w.row.readAt)
  w.row.readAt = '2026-12-01T00:01:00Z'
  await Promise.all([w.check(), w.check()])
  expect(w.messages).toEqual(['first'])
  expect(w.decisions().size).toBe(0)
  w.clock += 5 * 60_000
  await w.check()
  expect(w.knocks).toBe(2)
  const reader = { module: 'agent', session: 'first', epic: 'build', kehikko: null, space: owner }
  expect(w.desk.deliver(1, reader).messages).toHaveLength(1)
  expect(w.desk.deliver(1, reader).messages).toHaveLength(0)
  w.clock += 10 * 60_000
  expect(await w.check()).toBe('blocked')
  expect(w.messages).toEqual(['first'])
  expect(await w.check({ conflicts: false, headSha: 'd' })).toBe('unknown')
  expect(await w.check({ pipelineSha: 'd', pipelineId: 'three', pipeline: 'running' })).toBe('unknown')
  expect(await w.check({ pipelineId: 'two', pipeline: 'success' })).toBe('unknown')
  expect(await w.check({ pipelineId: 'three' })).toBe('met')
  expect(w.messages).toEqual(['first'])
}

async function checkAnswerAfterRestart(w: Maintenance) {
  const [id] = w.decisions().keys()
  expect(w.decisions().get(id!)!.item.detail).toContain('Recommend')
  expect(w.decisions().get(id!)!.item.detail).toContain('CI canceled')
  w.restart()
  await w.check({ pipelineId: 'six' })
  expect([...w.decisions().keys()]).toEqual([id!])
  const inbox = new Inbox(w.db)
  const module = 'kehikko.decisions'
  inbox.report(1, module, 'Kehikot', [w.decisions().get(id!)!.item], { origin: 'host' })
  const delivered: string[] = []
  let available = false
  const store = () =>
    new DecisionAnswers(w.db, {
      inbox,
      current: () => w.decisions(),
      changed: () => {},
      notify: () => {},
      sync: async () => true,
      recipients: async () => (available ? [{ module: 'agent', session: 'replacement', space: ['build', 'moved'], primary: true }] : []),
      send: (_p, d, to) => {
        delivered.push(to.session + ' ' + d.answer)
        return true
      },
    })
  expect((await store().answer(1, inbox.entry(1, module, id!)!, 'Inspect logs')).ok).toBe(true)
  await store().flush(1)
  w.scope = ['build', 'moved']
  await w.check()
  available = true
  await store().flush(1)
  await store().flush(1)
  expect(delivered).toEqual(['replacement Inspect logs'])
}

export const objectivesWorld = async () => new Maintenance()
function checkStackReports(w: Maintenance) {
  const space = [...owner, 'api']
  const run = { id: 11, session: 'current', agent: 'agent', since: 0 }
  const send = (session: string, ids = space) => {
    const from = { module: 'agent', name: 'Child', session, space: ids, epic: ids[0]!, parts: ids.slice(1, 2), kehikko: null }
    const result = w.desk.send(1, from, 'Progress', { session: { module: 'agent', session: 'first' } }, null, { kind: 'report' })
    if (!result.ok) throw new Error(result.why)
    return result.id
  }
  const current = send('current')
  send('older')
  send('current', [...space, 'descendant'])
  expect(stackReport(w.desk.all(1), w.agent, space, 0, run)).toBe(current)
  expect(stackReport(w.desk.all(1), w.agent, space, 0, { ...run, since: Date.now() + 1000 })).toBeUndefined()
}

async function checkFailedRetries(w: Maintenance) {
  const count = w.messages.length
  for (let i = 1; i <= 7; i++) {
    w.clock += 120000
    await w.check({ conflicts: false, pipeline: 'failed', pipelineId: 'retry' + i, pipelineAt: '2026-11-29T00:0' + i + ':00Z' })
    w.restart()
    await w.check()
    expect(w.messages).toHaveLength(count + i)
  }
  await w.check({ pipelineId: 'delayed', pipelineAt: undefined, pipeline: 'success' })
  expect(w.host.stack(1).steps[0]?.reason).toContain('Refresh tracker')
  expect(w.messages).toHaveLength(count + 7)
}

async function checkFreshApprovals(w: Maintenance) {
  await checkFailedRetries(w)
  const reviewedAt = '2026-11-30T00:00:00Z'
  await w.check({
    headSha: 'new',
    pipeline: 'success',
    pipelineId: 'green',
    pipelineAt: '2026-11-30T00:00:00Z',
    conflicts: false,
    pipelineSha: 'new',
    draft: false,
    review: 'approved',
    lastPushAt: reviewedAt,
    reviewers: [{ login: 'independent', state: 'approved', reviewedAt }],
  })
  expect(w.host.stack(1).steps[1]?.reason).toContain('Waiting for')
  expect(w.host.stack(1).steps[0]?.reason).toContain('review')
  await w.check({ authorLogin: 'author', lastPushAt: w.row.readAt })
  expect(w.host.stack(1).steps[0]?.reason).toContain('review')
  await w.check({ lastPushAt: reviewedAt })
  expect(w.host.stack(1).state).toBe('active')
  expect(w.host.stack(1).steps[0]?.reason).toContain('Reviewed')
  await w.check({ baseSha: 'new-base', pipelineId: 'two', pipelineAt: w.row.readAt })
  expect(w.host.stack(1).steps[0]?.reason).toContain('Obtain independent review')
  const held = { ...w.row, ref: '!2', baseSha: 'X' }
  w.rows.push(held)
  const before = w.messages.length
  await w.check()
  held.baseSha = 'Y'
  held.readAt = '2026-12-01T00:01:00Z'
  await w.check()
  expect(w.messages).toHaveLength(before)
  w.restart()
  await w.check({ reviewers: [{ login: 'independent', state: 'approved', reviewedAt: w.row.readAt }] })
  expect(w.host.stack(1).steps[1]?.reason).toContain('Waiting for CI')
  held.pipelineAt = '2026-12-01T00:02:00Z'
  held.readAt = held.pipelineAt
  held.pipelineId = 'three'
  await w.check()
  expect(w.host.stack(1).steps[1]?.reason).toContain('Obtain independent review')
  held.readAt = '2026-12-01T00:02:48Z'
  await w.check()
  held.baseSha = 'Z'
  held.readAt = '2026-12-01T00:03:00Z'
  held.pipelineId = 'four'
  held.pipelineAt = undefined
  await w.check()
  expect(w.host.stack(1).steps[1]?.reason).toContain('Refresh tracker')
  w.restart()
  held.reviewers = [{ login: 'independent', state: 'approved', reviewedAt: '2026-12-01T00:04:00Z' }]
  // A delayed green run newer than the last pipeline still predates the last confirmed Y reading.
  held.readAt = '2026-12-01T00:04:30Z'
  held.pipelineAt = '2026-12-01T00:02:30Z'
  held.pipelineId = 'delayed-green'
  await w.check()
  expect(w.host.stack(1).state).toBe('active')
  expect(w.host.stack(1).steps[1]?.reason).toContain('Refresh tracker')
  w.restart()
  held.pipelineId = 'four'
  held.readAt = held.pipelineAt = '2026-12-01T00:05:00Z'
  await w.check()
  expect(w.host.stack(1).state).toBe('met')
  const count = w.messages.length
  w.restart()
  await w.check({ conflicts: true })
  expect(w.messages).toHaveLength(count)
  expect(w.host.stack(1, { action: 'stop' }).state).toBe('off')
}

async function checkReturningCoordinator(w: Maintenance) {
  checkStackReports(w)
  w.inputs.report = () => 42
  w.capacity = 1
  w.agent.facts!.waits = 'permission'
  await w.check()
  delete w.agent.facts!.waits
  w.inputs.run = () => ({ id: 11, active: true })
  await w.check()
  w.inputs.run = () => ({ id: 11, stopped: true })
  await w.check()
  expect(w.messages).toEqual([])
  w.inputs.report = () => undefined
  w.inputs.run = () => ({ id: 11, pending: true })
  await w.check()
  w.clock += 15 * 60000
  w.restart()
  await w.check()
  expect(w.host.stack(1).steps[0]?.reason).toContain('Blocked. Inspect start 11')
  expect(w.messages).toEqual([])
  w.inputs.report = () => 42
  w.inputs.run = (_, __, since) => ({ id: since < 0 ? 11 : undefined })
  await w.check()
  w.restart()
  await Promise.all([w.check(), w.check()])
  expect(w.knocks).toBe(1)
  w.clock += 4 * 60000
  w.agent.session = 'replacement'
  w.agent.facts!.working = true
  await w.check()
  w.agent.facts!.working = false
  await w.check()
  w.restart()
  await w.check()
  expect(w.messages).toEqual(['first', 'replacement'])
  expect(w.knocks).toBe(2)
  w.agent.session = 'first'
  w.clock += 60000
  await w.check()
  await w.check()
  expect(w.knocks).toBe(3)
  expect(w.messages).toEqual(['first', 'replacement'])
  w.clock += 10 * 60000
  await w.check()
  expect(w.host.stack(1).steps[0]?.reason).toContain('Blocked')
  w.agent.session = 'replacement'
}

function stackSteps(define: Parameters<Parameters<typeof defineSteps<Maintenance>>[0]>[0]) {
  define('two dependent spaces have no change yet', async (w) => {
    w.rows = []
    w.capacity = 0
    w.inputs.owners = () => new Map(w.rows.map((r) => [r.ref, [...owner, r.ref === '!1' ? 'api' : 'ui']]))
    w.host.stack(1, {
      ...scope,
      space: owner,
      action: 'start',
      steps: [
        [...owner, 'api'],
        [...owner, 'ui'],
      ],
    })
    await Bun.sleep(0)
    expect(w.host.stack(1).steps[1]?.reason).toContain('Waiting for')
    expect(w.messages).toEqual([])
  })
  define('a report arrives twice across a restart', checkReturningCoordinator)
  define('one coordinator gets the handoff and a paused objective stays quiet', async (w) => {
    w.host.stack(1, { action: 'pause' })
    w.restart()
    expect(stackLines(w.db, 1, owner)[0]).toContain('paused')
    expect(stackLines(w.db, 1, [])).toEqual([])
    w.row.pipelineAt = '2026-11-29T00:00:00Z'
    w.rows = [w.row]
    await w.check({ conflicts: true })
    expect(w.messages).toEqual(['first', 'replacement'])
    w.host.stack(1, { action: 'resume' })
    await Bun.sleep(0)
    expect(w.messages).toEqual(['first', 'replacement', 'replacement'])
    expect(w.host.stack(1).steps[0]?.ref).toBe('!1')
  })
  define('only fresh approvals and green revisions complete both changes', checkFreshApprovals)
}
export const objectivesSteps = defineSteps<Maintenance>((define) => {
  stackSteps(define)
  define('I maintain my open changes under Build', async (w) => {
    const frame = {
      project: () => 1,
      place: () => ({ kehikko: scope.kehikko }),
      stands: () => ({ projectId: 'id', epic: 'build', parts: [], space: scope.space }),
    }
    expect((await objectiveDoor('holder', 'objective.control', { action: 'start' }, frame, true, false)).ok).toBe(false)
    expect((await objectiveDoor('holder', 'objective.status', {}, frame, false, true)).ok).toBe(false)
    w.host.status(1, scope, { action: 'start' })
    await Bun.sleep(0)
    expect(await w.check()).toBe('met')
    expect(await w.check({ headSha: undefined, baseSha: undefined, pipelineSha: undefined })).toBe('unknown')
    expect(await w.check({ headSha: 'a', baseSha: 'b', pipelineSha: 'a', pipelineId: 'two' })).toBe('met')
  })
  define('the target moves and my passing change develops a conflict', async (w) => {
    expect(await w.check({ baseSha: 'c' })).toBe('unknown')
    expect(await w.check({ conflicts: true })).toBe('working')
    expect(w.messages).toEqual(['first'])
  })
  define('one repair survives a restart and waits for a new green revision', checkRepairAfterRestart)
  define('maintenance follows new changes and ends when they leave Build', async (w) => {
    w.rows.push({ ...w.row, ref: '!2' }, { ...w.row, ref: '!3', myRoles: [] })
    await w.check({ state: 'merged' })
    expect(w.host.status(1, scope).items.map((i) => i.ref)).toEqual(['!2'])
    w.scope = ['elsewhere']
    expect(await w.check()).toBeUndefined()
    w.scope = owner
    w.rows[1]!.conflicts = true
    w.inputs.sessions = async () => []
    await w.check()
    w.clock += 30 * 60_000
    expect(await w.check()).toBe('blocked')
    expect(w.messages).toHaveLength(1)
    w.host.status(1, scope, { action: 'pause' })
    expect(w.decisions().size).toBe(0)
    expect(w.host.status(1, scope, { action: 'stop' }).state).toBe('off')
    expect(w.list.checklist).toBe('ready')
  })
  define('the agent lacks capacity or is waiting for permission', async (w) => {
    w.capacity = 0
    await w.check({ conflicts: true })
    w.capacity = 1
    w.agent.facts!.waits = 'permission'
    await w.check()
  })
  define('no work starts and a human judgment stays human', async (w) => {
    delete w.agent.facts!.waits
    w.list.items.push({ id: 'sign', state: 'human', reason: 'Review' })
    expect(await w.check({ conflicts: false })).toBe('human')
    expect(w.messages).toHaveLength(0)
    w.list.items = []
    await w.check()
  })
  define('successive current pipelines are canceled', async (w) => {
    expect(await w.check({ pipeline: 'canceled', pipelineId: 'three' })).toBe('working')
    await w.check()
    w.agent.session = 'second'
    await w.check()
    expect(w.messages).toEqual(['first', 'second'])
    await w.check({ pipelineId: 'four' })
    expect(await w.check({ pipelineId: 'five' })).toBe('blocked')
    expect(w.messages).toHaveLength(3)
  })
  define('one blocker survives restart and my answer reaches the replacement owner once', checkAnswerAfterRestart)
})
