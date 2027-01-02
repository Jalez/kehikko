/**
 * `features/delegating.feature`: a space's primary agent hands out its work and gets the reports; its secondary does
 * while the primary is out of usage. A real host, the two agents stand-in modules that start agents (`STANDIN_TASKS`)
 * and declare the event a module says its limit with.
 */
import { Database } from 'bun:sqlite'
import { expect } from 'bun:test'
import { join } from 'node:path'
import type { SpaceNode } from 'kehikot-module-protocol'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import { AgentStarts } from '../../server/agents/agentStarts.ts'
import { withLimited } from '../../server/agents/orchestrator/outOfUsage.ts'
import { ParentStore } from '../../server/agents/orchestrator/store.ts'
import { OrchestratorWatcher } from '../../server/agents/orchestrator/watch.ts'
import type { Project } from '../../server/projects/projects.ts'
import { WHICH_WORDS, type DelegateAsks } from '../../src/shared/delegating.ts'
import { OPEN_EVENT } from '../../src/shared/agentSettings.ts'
import type { ParentLine } from '../../src/shared/orchestrator.ts'
import type { Screens } from '../harness/page.ts'
import { Agent, type InboxItem } from '../harness/screens.ts'
import type { Kehikot } from '../harness/world.ts'

const ALPHA = 'kehikot.alpha'
const BETA = 'kehikot.beta'
const NAME: Record<string, string> = { [ALPHA]: 'Alpha', [BETA]: 'Beta' }
const EVENTS = JSON.stringify([{ id: 'needs-decision', says: 'Needs a decision', state: 'attention' }, { id: 'out-of-usage', says: 'Out of usage', state: 'attention' }])
const AUTH = { epic: 'auth', space: ['auth'] }
const LOGIN = { epic: 'auth', parts: ['login'], space: ['auth', 'login'] }

type Item = Parameters<ReturnType<Kehikot['person']['inbox']>['moduleSays']>[2][number]

/** What each module's page says to the Inbox now, by module: it says its whole list each time. */
const listOf = (w: Kehikot, module: string): Map<string, Item> => {
  const key = `list:${module}`
  if (!w.kept.has(key)) w.kept.set(key, new Map<string, Item>())
  return w.kept.get(key) as Map<string, Item>
}
const tell = (w: Kehikot, module: string) => w.person.inbox().moduleSays(module, NAME[module]!, [...listOf(w, module).values()])

const agentOf = (w: Kehikot, session: string): Agent => {
  const agent = w.kept.get(`agent:${session}`)
  if (!agent) throw new Error(`no conversation ${session}`)
  return agent as Agent
}

async function chat(w: Kehikot, module: string, session: string, label: string): Promise<Agent> {
  const token = `${session}-${'x'.repeat(24)}`
  await w.host.placeConversation(module, token, session, ['auth'])
  listOf(w, module).set(session, { id: session, state: 'working', label, session, place: AUTH })
  await tell(w, module)
  const agent = new Agent(w.host, token)
  w.kept.set(`agent:${session}`, agent)
  return agent
}

async function auth(w: Kehikot): Promise<ParentLine> {
  const project = await w.person.project()
  const read = (await (await w.host.fetch(`/host/orchestrator?project=${project.id}`)).json()) as { parents: { parents: ParentLine[] } }
  return read.parents.parents.find((one) => one.ids.join('/') === 'auth')!
}
const asked = async (w: Kehikot): Promise<DelegateAsks | undefined> => (await auth(w)).asks

async function eventually<T>(what: string, look: () => Promise<T | null | undefined | false>): Promise<T> {
  const until = Date.now() + 15_000
  for (;;) {
    const got = await look()
    if (got) return got
    if (Date.now() > until) throw new Error(`never: ${what}`)
    await Bun.sleep(100)
  }
}

/** Kehikot's own words to one conversation that name a turn. */
async function told(w: Kehikot, session: string, marker: string): Promise<string[]> {
  const project = await w.person.project()
  const { messages } = (await (await w.host.fetch(`/host/messages?project=${project.id}`)).json()) as { messages: { body: string; to: { session?: { session: string } | null } }[] }
  return messages.filter((one) => one.to.session?.session === session && one.body.includes(marker)).map((one) => one.body)
}
const toldOnce = async (w: Kehikot, session: string, marker: string): Promise<string> => {
  await eventually(`${session} told ${marker}`, async () => (await told(w, session, marker)).length > 0)
  await w.person.inbox().items()
  const all = await told(w, session, marker)
  expect(all).toHaveLength(1)
  return all[0]!
}

/** The wakes the space's conversation gets of what the host holds now, looked at twice, without the minute the host waits for more news. */
async function wakesOf(w: Kehikot): Promise<string[]> {
  const held = new Database(join(w.host.root, 'frame.sqlite'))
  const bytes = held.serialize()
  held.close()
  /* A copy in memory has no write-ahead log: its header says so (bytes 18 and 19), or it does not open. */
  bytes[18] = bytes[19] = 1
  const db = Database.deserialize(bytes)
  const project = (await w.person.project()) as unknown as Project
  const starts = new AgentStarts(db)
  const said: string[] = []
  const watcher = new OrchestratorWatcher({
    store: new ParentStore(db), starts, quietMs: 0, rule: () => 'limits', projectById: () => project,
    orchestration: { liveIn: () => [], conversationOf: (row) => (row.module && row.session ? { module: row.module, session: row.session } : null), of: () => null, drain: async () => 0 },
    tree: () => [{ id: 'auth', name: 'Auth', children: [{ id: 'login', name: 'Login', children: [] }] }] as unknown as SpaceNode[],
    entries: () => [], nameOf: (id) => NAME[id] ?? id, runs: async (_project, rows) => new Map(rows.map((row) => [row.id, { state: 'finished' as const }])),
    spaces: async () => ({ state: new Map(), blockers: new Map() }), step: async () => null, links: () => [], reported: () => null,
    describeBlocked: (_project, body) => withLimited(body, (start) => starts.get(Number(start))?.outOfUsage),
    say: (_project, to, body) => {
      expect(to).toEqual({ module: BETA, session: 'beta-1' })
      said.push(body)
      return { ok: true, id: said.length }
    },
    moduleUp: () => true, wakeModule: async () => true, inbox: () => {}, changed: () => {},
  })
  await watcher.look(project.id)
  await watcher.look(project.id)
  watcher.close()
  db.close()
  return said
}

const turnLines = (items: InboxItem[]): InboxItem[] => items.filter((one) => one.module === 'kehikko.orchestrator' && one.id.startsWith('out:'))

const limit = (w: Kehikot, session: string, place: Item['place']): Promise<void> => {
  listOf(w, ALPHA).set('limit', { id: 'limit', state: 'attention', label: 'Usage limit reached', session, event: 'out-of-usage', place })
  return tell(w, ALPHA)
}

const NO_PARENT = /parent conversation|Project settings|kehikot\.|alpha-|beta-/i

const choose = async (w: Kehikot, transfer: boolean): Promise<{ ok: boolean; why?: string }> => {
  const project = await w.person.project()
  const which = (await asked(w))!.which!
  const to = which.chats.find((one) => one.title === 'Plan the release')!
  const next = { module: to.module, session: to.session }
  const moves = { project: project.id, space: ['auth'], from: which.owner, to: next, queued: which.waiting.queued.map((one) => one.id), watches: which.waiting.watches.map((one) => one.id) }
  return (await (await w.person.post('/host/orchestrator/choose', { project: project.id, space: ['auth'], next, expected: which.owner, ...(transfer ? { transfer: moves } : {}) })).json()) as { ok: boolean; why?: string }
}

const setupSteps = defineSteps<Kehikot>((define) => {
  define('Alpha reports starts asynchronously', (w) => { w.kept.set('pending-starts', true) })
  define('Alpha is the primary agent and Beta is on the kehikko beside it', async (w) => {
    for (const module of [ALPHA, BETA]) {
      const pending: Record<string, string> = w.kept.get('pending-starts') && module === ALPHA ? { STANDIN_PENDING_TASKS: '1' } : {}
      await w.host.addModule(module, NAME[module]!, { STANDIN_AGENT: '1', STANDIN_TASKS: '1', STANDIN_EVENTS: EVENTS, ...pending })
    }
    await w.person.newKehikko('Build')
    await w.person.useKehikko(['auth'], 'Build')
    await w.person.useKehikko(['auth', 'login'], 'Build')
    const kehikko = (await w.person.kehikot()).find((one) => one.name === 'Build')!
    w.kept.set('kehikko', kehikko.id)
    const placements = [ALPHA, BETA].map((i, n) => ({ i, x: n * 6, y: 0, w: 6, h: 8 }))
    const placed = await w.host.fetch(`/host/canvases/${kehikko.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json', origin: w.host.pageOrigin }, body: JSON.stringify({ placements }) })
    expect(placed.ok).toBe(true)
    /* The host counts a module among the agents once it has read its manifest. */
    for (const space of ['auth', 'auth/login']) await eventually('Alpha is primary', async () => (await w.person.post('/host/kehikko-settings', { space, kehikko: kehikko.id, primary: ALPHA })).ok)
    await eventually('Beta is an agent there', async () => ((await (await w.host.fetch(`/host/kehikko-settings?kehikko=${kehikko.id}`)).json()) as { agents: unknown[] }).agents.length === 2)
  })
  define('Beta is the secondary agent', async (w) => {
    for (const space of ['auth', 'auth/login']) expect((await w.person.post('/host/kehikko-settings', { space, kehikko: w.kept.get('kehikko'), secondary: BETA })).ok).toBe(true)
  })
  define('Beta has a conversation in Auth, which hands out its work', async (w) => {
    await (await chat(w, BETA, 'beta-1', 'Sort out sign-in')).must('read_orchestration')
  })
  define('Alpha and Beta each have a conversation in Auth, and Alpha watches Login', async (w) => {
    const alpha = await chat(w, ALPHA, 'alpha-1', 'Fix the login page')
    await alpha.must('read_orchestration')
    await alpha.must('watch', { about: { space: ['auth', 'login'] }, when: 'done', why: 'The release needs it' })
    await (await chat(w, BETA, 'beta-1', 'Sort out sign-in')).call('my_place')
  })
})

const turnSteps = defineSteps<Kehikot>((define) => {
  define('Alpha opens a conversation in Auth', async (w) => void (await chat(w, ALPHA, 'alpha-1', 'Fix the login page')))
  define("Alpha's conversation reads what Auth has open and hands out its work", async (w) => {
    await agentOf(w, 'alpha-1').must('read_orchestration')
    const said = await agentOf(w, 'alpha-1').must('start_in_space', { space: ['auth', 'login'], title: 'Fix sign-in', brief: 'Sign-in fails twice.' })
    expect(said).toContain('with Alpha')
    expect(said).toContain('Alpha is the primary agent there')
  })
  define("Beta's conversation is refused in words that name Alpha as the primary agent and no setting of a parent", async (w) => {
    const { text, failed } = await agentOf(w, 'beta-1').call('read_orchestration')
    expect(failed).toBe(true)
    expect(text).toContain('Alpha, the primary agent, hands out Auth’s work')
    expect(text).toContain('make Beta the primary agent')
    expect(text).not.toMatch(NO_PARENT)
  })
  define('Beta alone has a conversation in Auth', async (w) => void (await chat(w, BETA, 'beta-1', 'Sort out sign-in')))
  define("Beta's conversation is told that Alpha hands out the work and has no conversation there", async (w) => {
    const { text, failed } = await agentOf(w, 'beta-1').call('read_orchestration')
    expect(failed).toBe(true)
    expect(text).toContain('Alpha, the primary agent, hands out Auth’s work and has no conversation there')
    expect(text).toContain('make Beta the primary agent')
    expect(text).not.toMatch(NO_PARENT)
  })
  define('the header of Auth asks me nothing', async (w) => expect(await asked(w)).toBeUndefined())

  define('Alpha says it is out of usage', (w) => limit(w, 'alpha-1', AUTH))
  define("Beta's conversation is told once that it takes over from Alpha", async (w) => {
    expect(await toldOnce(w, 'beta-1', '⟦Sub-spaces · you take over⟧')).toContain('Alpha, the primary agent in Auth, is out of usage')
  })
  define('my Inbox says once that Beta takes over', async (w) => {
    const lines = await eventually('the Inbox says it', async () => {
      const found = turnLines(await w.person.inbox().items())
      return found.length ? found : null
    })
    expect(lines.map((one) => one.label)).toEqual(['Beta takes over while Alpha is out of usage'])
  })
  define('work Beta starts in Login runs with Beta, and it is told why', async (w) => {
    const said = await agentOf(w, 'beta-1').must('start_in_space', { space: ['auth', 'login'], title: 'Fix sign-in', brief: 'Sign-in fails twice.' })
    expect(said).toContain('with Beta')
    expect(said).toContain('Beta, the secondary agent there, does it while Alpha is out of usage')
    expect((await agentOf(w, 'alpha-1').call('start_in_space', { space: ['auth', 'login'], title: 'Another', brief: 'x' })).text).toContain('Alpha, the primary agent, is out of usage, so Beta, the secondary agent, hands out')
  })
  define("Alpha's watch stays with Alpha, and the header of Auth offers me to move it", async (w) => {
    expect(await agentOf(w, 'beta-1').must('read_orchestration')).toContain('Open watches (0 of')
    const left = (await asked(w))!.left!
    expect(left.waiting.agent).toBe('Alpha')
    expect(left.waiting.watches.map((one) => one.about)).toEqual(['Auth › Login, when done'])
    expect(left.to.title).toBe('Sort out sign-in')
    expect(left.returns).toBe(true)
  })
  define("Alpha's limit resets", async (w) => {
    listOf(w, ALPHA).delete('limit')
    await tell(w, ALPHA)
  })
  define("Alpha's conversation hands out the work of Auth again and still has its watch", async (w) => {
    expect(await agentOf(w, 'alpha-1').must('read_orchestration')).toContain('Open watches (1 of')
    expect((await agentOf(w, 'beta-1').call('read_orchestration')).failed).toBe(true)
  })
  define('both conversations are told once that it was handed back', async (w) => {
    await toldOnce(w, 'beta-1', '⟦Sub-spaces · handed back⟧')
    await toldOnce(w, 'alpha-1', '⟦Sub-spaces · yours again⟧')
    expect(turnLines(await w.person.inbox().items())).toEqual([])
  })
})

const terminal = ':c4bad930-330d-45d7-88bf-8110932acdce'
const release = ':legacy-1234'
const request = (label: string, suffix = terminal): Item => ({
  id: 'alpha-run-1:decision' + suffix, session: 'alpha-run-1', place: LOGIN, since: 1234,
  label, event: 'needs-decision', state: 'attention',
  question: { text: label, to: { module: ALPHA, session: 'alpha-run-1' } },
})
const revision = async (w: Kehikot, suffix = terminal) => {
  const read = await agentOf(w, 'alpha-1').must('read_orchestration')
  const line = read.split('\n').find(row => row.includes(request('', suffix).id + '"'))
  return /retire ([a-f0-9]{64})/.exec(line ?? '')![1]!
}
const obsolete = (w: Kehikot, retire: string) => ({ start: w.kept.get('start'), retire, why: 'Work reassigned' })

const runSteps = defineSteps<Kehikot>((define) => {
  define('Alpha started “Fix sign-in” in Login', async (w) => {
    const said = await agentOf(w, 'alpha-1').must('start_in_space', { space: ['auth', 'login'], title: 'Fix sign-in', brief: 'Sign-in fails twice.' })
    w.kept.set('start', Number(/start (\d+)/.exec(said)![1]))
  })
  define('Login waits with a turn question and a program permission prompt too', async w => {
    const list = listOf(w, ALPHA)
    list.set('turn', request('Which build?', ''))
    list.set('prompt', { ...request('Waiting for your permission to use Bash: build'), id: 'alpha-run-1', event: undefined })
    list.set('other', request('Unrecognized?', ':other'))
    await tell(w, ALPHA)
  })
  define('the parent retires the legacy release question and the turn question separately', async w => {
    const parent = agentOf(w, 'alpha-1')
    const read = await parent.must('read_orchestration')
    expect(read).toContain('blocked on a permission prompt')
    expect(read.match(/retire [a-f0-9]{64}/g)).toHaveLength(3)
    const turn = await revision(w, '')
    await parent.must('close_run', obsolete(w, await revision(w, release)))
    expect((await w.person.inbox().item('Which build?')).dismissed).toBeNull()
    await parent.must('close_run', obsolete(w, turn))
  })
  define('the terminal question and program permission still wait', async w => {
    const box = w.person.inbox()
    for (const label of ['Release?', 'Which build?']) {
      const item = await box.item(label)
      expect(item.dismissed).toBe(item.entered!)
      expect(item.answered).toBeUndefined()
    }
    for (const label of ['Terminal?', 'Waiting for your permission to use Bash: build', 'Unrecognized?'])
      expect((await box.item(label)).dismissed).toBeNull()
    expect(await revision(w)).toBe(String(w.kept.get('revision')))
  })
})

const obsoleteSteps = defineSteps<Kehikot>((define) => {
  define('Login asks for a terminal and separately asks about release timing', async w => {
    listOf(w, ALPHA).set('decision', request('Terminal?'))
    listOf(w, ALPHA).set('timing', request('Release?', release))
    await tell(w, ALPHA)
    w.kept.set('revision', await revision(w))
  })
  define('the child has no host connection', async w => {
    const project = (await w.person.project()).id
    expect((await w.person.post('/host/inbox/report', { project, module: ALPHA, name: 'Alpha', silent: true })).ok).toBe(true)
  })
  define('the parent retires the obsolete child request after reassigning the work', async w => {
    const args = obsolete(w, String(w.kept.get('revision')))
    const parent = agentOf(w, 'alpha-1')
    const beta = agentOf(w, 'beta-1')
    expect((await beta.call('read_orchestration')).text).not.toContain(args.retire)
    const refused = await beta.call('close_run', args)
    expect(refused.failed).toBe(true)
    expect(refused.text).not.toContain('Terminal?')
    expect((await parent.call('close_run', { ...args, project: 99999 })).failed).toBe(true)
    expect((await parent.call('close_run', { ...args, start: 99999 })).failed).toBe(true)
    expect((await parent.call('close_run', { ...args, why: ' ' })).failed).toBe(true)
    expect(await parent.must('close_run', args)).toContain('Retired one request')
    expect((await parent.call('close_run', args)).failed).toBe(true)
    await tell(w, ALPHA)
  })
  define('only the terminal request is put away without an answer and I can undo it', async w => {
    const box = w.person.inbox()
    const item = await box.item('Terminal?')
    expect(item.dismissed).toBe(item.entered!)
    expect(item.answered).toBeUndefined()
    expect((await box.item('Release?')).dismissed).toBeNull()
    const { module, id } = (await box.items()).find(one => one.label.includes('retired a request'))!
    const project = (await w.person.project()).id
    expect((await w.person.post('/host/inbox/clearing/undo', { module, id, project, pressed: true })).ok).toBe(true)
    expect((await box.item('Terminal?')).dismissed).toBeNull()
  })
  define('a new question in the retired slot appears again', async w => {
    const parent = agentOf(w, 'alpha-1')
    await parent.must('close_run', obsolete(w, await revision(w)))
    listOf(w, ALPHA).set('decision', request('New terminal?'))
    await tell(w, ALPHA)
    const fresh = await w.person.inbox().item('New terminal?')
    expect(fresh.dismissed).not.toBe(fresh.entered!)
    expect(fresh.answered).toBeUndefined()
  })
  define('Beta can read the run but cannot retire Alpha’s decision', async w => {
    const beta = agentOf(w, 'beta-1')
    const args = obsolete(w, String(w.kept.get('revision')))
    const read = await beta.must('read_orchestration')
    expect(read).not.toContain(args.retire)
    const result = await beta.call('close_run', args)
    expect(result.failed).toBe(true)
    expect(result.text).not.toContain('Terminal?')
    expect((await w.person.inbox().item('Terminal?')).dismissed).toBeNull()
  })
  define('Login replaces the obsolete child request with the same timestamp', async w => {
    listOf(w, ALPHA).set('decision', request('Which branch?'))
    await tell(w, ALPHA)
  })
  define('the old revision cannot retire the new question or a permission prompt', async w => {
    const parent = agentOf(w, 'alpha-1')
    const stale = obsolete(w, String(w.kept.get('revision')))
    expect((await parent.call('close_run', stale)).failed).toBe(true)
    expect((await w.person.inbox().item('Which branch?')).dismissed).toBeNull()
    const current = obsolete(w, await revision(w))
    for (const place of [
      { epic: 'billing', parts: ['invoices'], space: ['billing', 'invoices'] },
      { epic: 'auth', parts: ['missing'], space: ['auth', 'missing'] },
      AUTH,
    ]) {
      listOf(w, ALPHA).set('decision', { ...request('Which branch?'), place })
      await tell(w, ALPHA)
      expect(await parent.must('read_orchestration')).not.toContain('Decision "' + ALPHA + '/' + request('').id)
      expect((await parent.call('close_run', current)).failed).toBe(true)
      expect((await w.person.inbox().item('Which branch?')).dismissed).toBeNull()
    }
    const prompt = 'Waiting for your permission to use Bash: build'
    listOf(w, ALPHA).set('decision', request(prompt))
    await tell(w, ALPHA)
    expect(await parent.must('read_orchestration')).not.toContain('Decision "' + ALPHA + '/' + request(prompt).id)
    expect((await parent.call('close_run', current)).failed).toBe(true)
    expect((await w.person.inbox().item(prompt)).dismissed).toBeNull()
  })
})

const limitSteps = defineSteps<Kehikot>((define) => {
  define('that run has worked', async (w) => {
    listOf(w, ALPHA).set('run', { id: 'run', state: 'working', label: 'Fix sign-in', session: 'alpha-run-1', place: LOGIN })
    await tell(w, ALPHA)
  })
  define("that run ends on Alpha's usage limit", async (w) => {
    listOf(w, ALPHA).delete('run')
    await limit(w, 'alpha-run-1', LOGIN)
  })
  define("Alpha reports that the start failed", async (w) => {
    const report = await w.host.moduleAsks<{ outcome: string }>(ALPHA, 'tasks.report', {
      session: 'alpha-run-1', outcome: 'failed', why: 'usage_limit_exceeded',
    })
    expect(report.outcome).toBe('told')
  })
  define("Alpha confirms the start after it hit the limit", async (w) => {
    const report = await w.host.moduleAsks<{ outcome: string }>(ALPHA, 'tasks.report', {
      session: 'alpha-run-1', outcome: 'started',
    })
    expect(report.outcome).toBe('told')
    using db = new Database(join(w.host.root, 'frame.sqlite'), { readonly: true })
    expect(db.query<{ outcome: string }, [number]>('select outcome from agent_starts where id = ?').get(Number(w.kept.get('start')))?.outcome).toBe('failed')
  })
  define("the space's work says it did not start because Alpha is out of usage, and it is not at work", async (w) => {
    const ended = `start ${w.kept.get('start')}: “Fix sign-in” with Alpha, did not start: out of usage`
    await eventually('the run is marked out of usage', async () => (await agentOf(w, 'beta-1').call('read_orchestration')).text.includes(ended))
    await eventually('the run is not at work', async () => (await auth(w)).atWork === 0)
  })
  define('my Inbox says “Fix sign-in” did not start: out of usage', async (w) => {
    const labels = (await w.person.inbox().items()).map((one) => one.label)
    expect(labels).toContain('“Fix sign-in” in Auth › Login with Alpha did not start: out of usage')
  })
  define("the space's work says it stopped because Alpha is out of usage, and to read what it left first", async (w) => {
    await eventually('the run is not at work', async () => (await auth(w)).atWork === 0)
    const said = await agentOf(w, 'beta-1').must('read_orchestration')
    expect(said).toContain(`start ${w.kept.get('start')}: “Fix sign-in” with Alpha, stopped: out of usage`)
    expect(said).toContain('read what it left (its messages, branch and worktree) before going on with another agent')
    expect(said).not.toContain('did not start')
  })
  define('my Inbox says “Fix sign-in” stopped: out of usage', async (w) => {
    const labels = (await w.person.inbox().items()).map((one) => one.label)
    expect(labels).toContain('“Fix sign-in” in Auth › Login with Alpha stopped: out of usage')
  })
  define("Beta's conversation is told that it stopped, and to read what it left before going on", async (w) => {
    const [said, ...more] = await wakesOf(w)
    expect(more).toEqual([])
    expect(said).toContain('stopped: out of usage. It may have done work: read what it left (its messages, branch and worktree) before going on with another agent.')
    expect(said).not.toContain('stalled')
  })
  define('Beta can start “Fix sign-in” in Login, and close the run that stopped', async (w) => {
    expect(await agentOf(w, 'beta-1').must('start_in_space', { space: ['auth', 'login'], title: 'Fix sign-in', brief: 'Sign-in fails twice.' })).toContain('with Beta')
    expect(await agentOf(w, 'beta-1').must('close_run', { start: w.kept.get('start') })).toContain('it stopped when its agent ran out of usage')
  })
  define('Beta can start “Fix sign-in” in Login, and close the run that did not start', async (w) => {
    expect(await agentOf(w, 'beta-1').must('start_in_space', { space: ['auth', 'login'], title: 'Fix sign-in', brief: 'Sign-in fails twice.' })).toContain('with Beta')
    expect(await agentOf(w, 'beta-1').must('close_run', { start: w.kept.get('start') })).toContain('never started')
  })
})

const questionSteps = defineSteps<Kehikot>((define) => {
  define("a start by Alpha's conversation is refused in words that name Alpha and say who chooses", async (w) => {
    const { text, failed } = await agentOf(w, 'alpha-1').call('start_in_space', { space: ['auth', 'login'], title: 'Fix sign-in', brief: 'Sign-in fails twice.' })
    expect(failed).toBe(true)
    expect(text).toContain('Alpha, the primary agent there, is out of usage, and no secondary agent is chosen. Nothing was started. The person chooses who takes over')
  })
  define('my Inbox and the header of Auth ask who takes over from Alpha, and offer Beta', async (w) => {
    const lines = await eventually('the Inbox asks', async () => {
      const found = turnLines(await w.person.inbox().items())
      return found.length ? found : null
    })
    expect(lines.map((one) => one.label)).toEqual(['Alpha is out of usage. Who takes over?'])
    expect((await asked(w))!.takeOver).toMatchObject({ out: 'Alpha', kehikko: { name: 'Build' }, agents: [{ module: BETA, name: 'Beta' }] })
  })
  define('I let Beta take over', async (w) => {
    const { kehikko, agents } = (await asked(w))!.takeOver!
    for (const space of ['auth', 'auth/login']) expect((await w.person.post('/host/kehikko-settings', { space, kehikko: kehikko.id, secondary: agents[0]!.module })).ok).toBe(true)
  })
  define('the header of Auth asks no more who takes over', async (w) => expect((await asked(w))?.takeOver).toBeUndefined())

  define('Alpha opens a second conversation in Auth, “Plan the release”', async (w) => void (await chat(w, ALPHA, 'alpha-2', 'Plan the release')))
  define('both are refused in words that send me to the header of Auth', async (w) => {
    for (const session of ['alpha-1', 'alpha-2']) {
      const { text, failed } = await agentOf(w, session).call('read_orchestration')
      expect(failed).toBe(true)
      expect(text).toContain(`several Alpha conversations, and the person has not said which one hands out its work. Ask them to choose: “${WHICH_WORDS.open}” in Auth’s header`)
      expect(text).not.toMatch(NO_PARENT)
    }
  })
  define('the header of Auth asks which of the two, by title and when each was last active', async (w) => {
    const which = (await asked(w))!.which!
    expect({ agent: which.agent, role: which.role }).toEqual({ agent: 'Alpha', role: 'primary' })
    expect(which.chats.map((one) => one.title).sort()).toEqual(['Fix the login page', 'Plan the release'])
    for (const one of which.chats) expect(one.at).toBeGreaterThan(Date.now() - 60_000)
  })
  define('I choose “Plan the release” there without saying what moves', async (w) => void w.kept.set('chosen', await choose(w, false)))
  define('nothing is chosen, and the watch stays where it was', async (w) => {
    expect((w.kept.get('chosen') as { ok: boolean }).ok).toBe(false)
    expect((await asked(w))!.which!.waiting.watches).toHaveLength(1)
  })
  define('I choose “Plan the release” there with the watch it names', async (w) => expect(await choose(w, true)).toMatchObject({ ok: true }))
  define('“Plan the release” hands out the work of Auth and has the watch', async (w) => {
    expect(await agentOf(w, 'alpha-2').must('read_orchestration')).toContain('Open watches (1 of')
    expect((await agentOf(w, 'alpha-1').call('read_orchestration')).text).toContain('the person chose another one')
  })
})

const PANEL = '[data-who-panel]'
const RUNS = '[data-parents-settings]'

/** `features/delegating-page.feature`: the same, on the page (the screens tier). */
const pageSteps = defineSteps<Screens>((define) => {
  const at = async (w: Screens, selector: string) => {
    w.kept.set('looked at', selector)
    await w.pilot.order('wait', { selector, state: 'visible' })
  }
  define('I look at Auth and press “Who hands out the work?” in its header', async (w) => {
    await w.lookingAt(['auth'])
    await w.openPage()
    await w.pilot.order('click', { selector: `button[aria-label="${WHICH_WORDS.open}"]` })
    await at(w, PANEL)
  })
  define('I am told that 1 watch moves to the one I choose, with what waits behind a disclosure', async (w) => {
    await w.pilot.order('until', { selector: PANEL, want: '1 watch moves to the one you choose' })
    expect(await w.pilot.order<string>('text', { selector: PANEL })).not.toContain('Auth › Login, when done')
    await w.pilot.order('click', { selector: `${PANEL} [data-who-waits] summary` })
    expect(await w.pilot.order<string>('text', { selector: PANEL })).toContain('Auth › Login, when done')
  })
  define('each conversation is named by its title, “Alpha, primary agent” and when it was active, with one button', async (w) => {
    expect(await w.pilot.order<number>('count', { selector: `${PANEL} [data-who-chat]` })).toBe(2)
    expect(await w.pilot.order<number>('count', { selector: `${PANEL} [data-who-chat] button` })).toBe(2)
    for (const title of ['Fix the login page', 'Plan the release']) {
      const said = await w.pilot.order<string>('text', { selector: `${PANEL} [data-who-chat]`, text: title })
      expect(said).toContain('Alpha, primary agent · Active')
    }
  })
  define("nothing there is an id or a tool's name", async (w) => {
    expect(await w.pilot.order<string>('text', { selector: w.kept.get('looked at') as string })).not.toMatch(/kehikot\.|alpha-|beta-|my_place|[a-z]+_[a-z]+/)
  })
  define('I press “Use this one” at “Plan the release”', (w) => w.pilot.order('click', { selector: `${PANEL} [data-who-chat]:has-text("Plan the release") button` }))
  define('a line says “Plan the release” hands out the work now', async (w) => void (await w.pilot.order('until', { selector: '[data-who-said]', want: '“Plan the release” hands out the work now.' })))
  define('I look at Auth and open Sub-space runs in Project settings', async (w) => {
    await w.lookingAt(['auth'])
    await w.openPage()
    await w.pilot.order('tell', { type: OPEN_EVENT, detail: 'runs' })
    await at(w, RUNS)
  })
  define('the page holds the limits on runs and messages', async (w) => {
    for (const label of ['At work at once', 'Starts an hour', 'How deep']) await w.pilot.order('until', { selector: RUNS, want: label })
    expect(await w.pilot.order<number>('count', { selector: `${RUNS} input` })).toBeGreaterThanOrEqual(5)
  })
  define('it offers no conversation to choose', async (w) => {
    const said = await w.pilot.order<string>('text', { selector: RUNS })
    expect(said).not.toMatch(/parent conversation|as parent|Choosing a parent|Conflicting chat/i)
  })
})

export const delegatingSteps = [...setupSteps, ...turnSteps, ...runSteps, ...obsoleteSteps, ...limitSteps, ...questionSteps, ...pageSteps]
