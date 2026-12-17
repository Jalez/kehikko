import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CONTENT_HOST, CONTENT_STEP_STATUS, LIMITS, moduleFile, splitAnswers, stepsStatusResult, type SessionFacts, type StatusStep } from 'kehikot-module-protocol'
import { writePlan } from 'kehikot-module-protocol/serve'
import { expectStepsStatusConformance } from 'kehikot-module-protocol/testing'

import { AgentStarts } from '../server/agents/agentStarts.ts'
import { DECISIONS_MODULE, PlanDecisions } from '../server/agents/planDecisions.ts'
import { FACTS_AT_ONCE, FACTS_KEEP_MS, FACTS_MS, NEWS_EVERY_MS, STATUS_RUNS, StepNews, StepStatus, askFacts, hasStepRuns, type FactsSaid } from '../server/agents/stepStatus.ts'
import { answerCall } from '../server/answers/answers.ts'
import { turnWords, YOURS_MOST } from '../server/mcp/turnWords.ts'
import { Inbox } from '../server/inbox/inbox.ts'
import { readInboxText } from '../server/inbox/inboxText.ts'
import { createCanvas, open } from '../server/projects/canvases.ts'
import { Contents } from '../server/projects/content.ts'
import { epicsIn, readStepsAnswer } from '../server/projects/holdings.ts'
import { addProject } from '../server/projects/projects.ts'
import { answeredFor } from '../src/shared/division.ts'
import { isDismissed } from '../src/shared/inbox.ts'

/**
 * Whose turn a step is (`steps.status`, protocol 2.119.0), the host's half: worked out on every ask from the
 * plans, the rows of what was started for a step, what the agent modules say now and the tracker reading,
 * and kept nowhere.
 */

const PLANNER = 'kehikot.planner'
const AGENT = 'kehikot.agent'
const T0 = Date.parse('2026-12-02T10:00:00.000Z')

let folder: string
let dbFile: string
let db: Database
let project: number
let now: number
let facts: Map<string, FactsSaid | 'throw' | 'hang'>
let factsAsked: { token: string; ms: number }[]
let refs: Map<string, 'open' | 'merged' | 'closed'>
let moved: string[]

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-turns-')))
  mkdirSync(join(folder, '.kehikot', 'host', 'epics'), { recursive: true })
  writeFileSync(join(folder, '.kehikot', 'host', 'epics', 'seam.json'), JSON.stringify({ slug: 'seam', title: 'The seam' }))
  dbFile = join(folder, 'frame.sqlite')
  db = open(dbFile)
  project = added()
  new AgentStarts(db, () => now)
  now = T0
  facts = new Map()
  factsAsked = []
  refs = new Map()
  moved = []
})
afterEach(() => {
  db.close()
  rmSync(folder, { recursive: true, force: true })
})

function added(): number {
  const said = addProject(db, folder, 'Turns')
  if (!said.ok) throw new Error(said.why)
  return said.project.id
}

/** A start for a step, as the start's row is written. */
function started(step: string, over: { outcome?: string; token?: string | null; conversation?: string | null; handle?: string | null; at?: number; epic?: string; module?: string } = {}): number {
  const { lastInsertRowid } = db
    .query(
      `insert into agent_starts (project, module, agent, agent_name, title, same, folder, outcome, handle, conversation, token, at, step)
       values (?, ?, ?, 'Agent', 'Work', 'same', ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      project,
      PLANNER,
      AGENT,
      folder,
      over.outcome ?? 'started',
      over.handle ?? null,
      over.conversation === undefined ? `c-${step}` : over.conversation,
      over.token === undefined ? `t-${step}-${Math.random()}` : over.token,
      over.at ?? now,
      JSON.stringify({ module: over.module ?? PLANNER, epic: over.epic ?? 'seam', id: step }),
    )
  return Number(lastInsertRowid)
}
const tokenOf = (id: number) => db.query<{ token: string }, [number]>('select token from agent_starts where id = ?').get(id)!.token

function reader(over: Partial<ConstructorParameters<typeof StepStatus>[0]> = {}) {
  return new StepStatus({
    db,
    projectOf: (root) => (root === folder ? project : null),
    stepsOf: (root, space) => {
      const dir = epicsIn(root)
      const said = dir ? readStepsAnswer(dir, space[0]!) : null
      return said === null ? null : Array.isArray(said.steps) ? (said.steps as StatusStep[]) : []
    },
    refStates: (_root, asked) => new Map(asked.flatMap((ref) => (refs.has(ref) ? [[ref, refs.get(ref)!] as const] : []))),
    facts: async ({ token }, ms) => {
      factsAsked.push({ token, ms })
      const said = facts.get(token)
      if (said === 'throw') throw new Error('down')
      if (said === 'hang') return new Promise<FactsSaid>(() => {})
      return said ?? null
    },
    moved: (root, epic) => moved.push(`${root === folder ? 'here' : root} ${epic}`),
    now: () => now,
    ...over,
  })
}

const plan = (steps: unknown[]) => writePlan(folder, PLANNER, 'seam', { steps } as never)
const turns = async (r = reader()) => (await r.status(folder, ['seam']))!.steps.map((one) => `${one.id} ${one.turn}`)

describe('a table: each turn, from the facts the host reads', () => {
  test('every turn, one step each', async () => {
    plan([
      { id: 'waiting', title: 'Waiting' },
      { id: 'working', title: 'Working' },
      { id: 'starting', title: 'Starting' },
      { id: 'failed', title: 'Failed' },
      { id: 'finished', title: 'Finished' },
      { id: 'gated', title: 'Gated', gates: [{ id: 'legal', title: 'Legal', kind: 'decision' }] },
      { id: 'after', title: 'After', after: ['gated'] },
      { id: 'marked', title: 'Marked', marked: { at: '2026-12-01T00:00:00.000Z', says: 'not needed' }, refs: ['o/r#1'] },
      { id: 'merged', title: 'Merged', refs: ['o/r#2', 'o/r#3'] },
      { id: 'aside', title: 'Aside', aside: { at: '2026-12-01T00:00:00.000Z' }, gates: [{ id: 'legal', title: 'Legal', kind: 'decision' }] },
      { id: 'nothing', title: 'Nothing' },
      { id: 'asleep', title: 'Asleep' },
    ])
    facts.set(tokenOf(started('waiting')), { running: true, working: true, waits: 'permission' })
    facts.set(tokenOf(started('working')), { running: true, working: true })
    started('starting', { outcome: 'making', token: null, conversation: null })
    started('failed', { outcome: 'failed' })
    facts.set(tokenOf(started('finished')), { running: true, working: false })
    facts.set(tokenOf(started('asleep')), { running: false })
    refs.set('o/r#1', 'open').set('o/r#2', 'merged').set('o/r#3', 'closed')
    expect(await turns()).toEqual([
      'waiting you',
      'working agent',
      'starting agent',
      'failed you',
      'finished you',
      /* An open decision gate is the person's turn (protocol 2.140.0's turnOf), no longer blocked. */
      'gated you',
      'after blocked',
      'marked done',
      'merged done',
      'aside aside',
      'nothing idle',
      'asleep idle',
    ])
  })
  test('the person’s mark wins over what the tracker says: the tracker informs, never gates', async () => {
    plan([{ id: 'a', title: 'A', refs: ['o/r#1'], marked: { at: '2026-12-01T00:00:00.000Z' } }])
    refs.set('o/r#1', 'open')
    const [one] = (await reader().status(folder, ['seam']))!.steps
    expect(one!.turn).toBe('done')
    expect(one!.refs).toEqual([{ ref: 'o/r#1', state: 'open' }])
  })
  test('ticking every Done when completes nothing', async () => {
    plan([{ id: 'a', title: 'A', doneWhen: [{ id: 'x', text: 'It works', done: true }] }])
    expect(await turns()).toEqual(['a idle'])
  })
  test('a run says its agent, its conversation, where and on which branch', async () => {
    plan([{ id: 'a', title: 'A' }])
    facts.set(tokenOf(started('a')), { running: true, working: true, work: [{ folder, checkout: 'linked', branch: 'step/a' }] })
    const [one] = (await reader().status(folder, ['seam']))!.steps
    expect(one!.runs).toEqual([{ agent: { module: AGENT, name: 'Agent' }, session: 'c-a', state: 'working', at: new Date(T0).toISOString(), folder, branch: 'step/a' }])
    expect(stepsStatusResult.safeParse({ steps: [one] }).success).toBe(true)
  })
  test('only this epic’s, this project’s starts', async () => {
    plan([{ id: 'a', title: 'A' }])
    started('a', { epic: 'other' })
    started('a', { module: 'kehikot.someone-else' })
    expect((await reader().status(folder, ['seam']))!.steps[0]!.runs).toEqual([])
  })
})

describe('worked out, never stored', () => {
  test('derived twice from the same facts, it says the same', async () => {
    plan([{ id: 'a', title: 'A' }, { id: 'b', title: 'B', after: ['a'] }])
    facts.set(tokenOf(started('a')), { running: true, working: false })
    const r = reader()
    const first = await r.status(folder, ['seam'])
    now += FACTS_KEEP_MS + 1
    expect(await r.status(folder, ['seam'])).toEqual(first)
  })
  test('a restarted host knows the same from the same facts, and remembers nothing it worked out', async () => {
    plan([{ id: 'a', title: 'A' }])
    facts.set(tokenOf(started('a')), { running: true, working: true, waits: 'decision' })
    const before = await reader().status(folder, ['seam'])
    db.close()
    db = open(dbFile)
    const after = reader()
    expect(await after.status(folder, ['seam'])).toEqual(before)
    expect(after.asked).toBe(1)
  })
  test('nothing is written: no table, no row, no file', async () => {
    plan([{ id: 'a', title: 'A', refs: ['o/r#1'] }])
    facts.set(tokenOf(started('a')), { running: true, working: true })
    const shape = () => JSON.stringify(db.query('select name, sql from sqlite_master order by name').all())
    const rows = () => JSON.stringify(db.query('select * from agent_starts order by id').all())
    const files = () => walk(join(folder, '.kehikot'))
    const was = [shape(), rows(), files()]
    await reader().status(folder, ['seam'])
    expect([shape(), rows(), files()]).toEqual(was)
  })
  test('facts missing never make a step done, nor anybody’s turn', async () => {
    plan([{ id: 'a', title: 'A', refs: ['o/r#1'] }, { id: 'b', title: 'B' }, { id: 'c', title: 'C' }])
    facts.set(tokenOf(started('a')), null)
    facts.set(tokenOf(started('b')), 'throw')
    started('c', { token: null })
    const said = (await reader().status(folder, ['seam']))!.steps
    expect(said.map((one) => one.turn)).toEqual(['idle', 'idle', 'idle'])
    expect(said.map((one) => one.runs[0]!.state)).toEqual(['unknown', 'unknown', 'unknown'])
    expect(said[0]!.refs).toEqual([{ ref: 'o/r#1', state: 'unknown' }])
  })
  test('a module that does not answer in time is unknown, never idle; a hang does not hold the answer past the limit', async () => {
    plan([{ id: 'a', title: 'A' }])
    facts.set(tokenOf(started('a')), 'hang')
    const began = performance.now()
    const said = await reader().status(folder, ['seam'])
    expect(performance.now() - began).toBeLessThan(FACTS_MS + 1000)
    expect(said!.steps[0]!.runs[0]!.state).toBe('unknown')
    expect(said!.steps[0]!.turn).toBe('idle')
  })
  test('an epic the project does not have is null', async () => {
    expect(await reader().status(folder, ['nope'])).toBeNull()
  })
})

describe('a start whose row has no token yet', () => {
  test('its token is looked for and bound as the relay does, and its module is asked by it', async () => {
    plan([{ id: 'a', title: 'A' }])
    const id = started('a', { token: null, conversation: null, handle: 'h-1' })
    const bound: number[] = []
    facts.set('found-token', { running: true, working: true })
    const said = await reader({
      bind: async (start) => {
        bound.push(start)
        db.query('update agent_starts set token = ? where id = ?').run('found-token', start)
        return 'found-token'
      },
    }).status(folder, ['seam'])
    expect(bound).toEqual([id])
    expect(factsAsked.map((one) => one.token)).toEqual(['found-token'])
    expect(said!.steps[0]!.runs[0]!.state).toBe('working')
    expect(said!.steps[0]!.turn).toBe('agent')
  })
  test('once bound, the row’s own token is used and nothing is looked for again', async () => {
    plan([{ id: 'a', title: 'A' }])
    started('a', { token: null, handle: 'h-1' })
    let looked = 0
    const r = reader({
      bind: async (start) => {
        looked += 1
        db.query('update agent_starts set token = ? where id = ?').run('found-token', start)
        return 'found-token'
      },
    })
    facts.set('found-token', { running: true, working: false })
    await r.status(folder, ['seam'])
    now += FACTS_KEEP_MS + 1
    expect(await turns(r)).toEqual(['a you'])
    expect(looked).toBe(1)
  })
  test('none found: unknown, never idle or done, looked for once at a time and not again for a while', async () => {
    plan([{ id: 'a', title: 'A', refs: ['o/r#1'] }])
    started('a', { token: null, handle: 'h-1' })
    let looked = 0
    const r = reader({ bind: async () => ((looked += 1), null) })
    const [one] = (await Promise.all([r.status(folder, ['seam']), r.status(folder, ['seam'])]))[0]!.steps
    expect(one!.runs[0]!.state).toBe('unknown')
    expect(one!.turn).toBe('idle')
    expect(looked).toBe(1)
    await r.status(folder, ['seam'])
    expect(looked).toBe(1)
    now += FACTS_KEEP_MS + 1
    await r.status(folder, ['seam'])
    expect(looked).toBe(2)
    expect(factsAsked).toEqual([])
  })
  test('a failed start, or one with nothing to find it by, is not looked for', async () => {
    plan([{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }])
    started('a', { outcome: 'failed', token: null, handle: 'h-1' })
    started('b', { token: null, conversation: null, handle: null })
    let looked = 0
    const said = await reader({ bind: async () => ((looked += 1), 'x') }).status(folder, ['seam'])
    expect(looked).toBe(0)
    expect(said!.steps.map((one) => one.turn)).toEqual(['you', 'idle'])
  })
})

describe('what one ask costs', () => {
  test('one query of the starts, once the table is known to name steps', async () => {
    plan([{ id: 'a', title: 'A' }])
    started('a')
    let queries = 0
    const counted = new Proxy(db, {
      get(target, key) {
        const value = Reflect.get(target, key, target)
        if (key !== 'query') return typeof value === 'function' ? value.bind(target) : value
        return (sql: string) => {
          if (/agent_starts/.test(sql)) queries += 1
          return target.query(sql)
        }
      },
    })
    const r = reader({ db: counted as Database })
    await r.status(folder, ['seam'])
    queries = 0
    await r.status(folder, ['seam'])
    expect(queries).toBe(1)
  })
  test(`at most ${STATUS_RUNS} conversations, the newest first, ${FACTS_AT_ONCE} at a time, ${FACTS_MS} ms each`, async () => {
    plan([{ id: 'a', title: 'A' }])
    for (let i = 0; i < 30; i += 1) started('a', { at: T0 + i, token: `tok-${String(i).padStart(2, '0')}` })
    started('a', { outcome: 'failed', token: 'tok-failed', at: T0 + 100 })
    let open = 0
    let most = 0
    const asked: string[] = []
    const said = await reader({
      facts: async ({ token }, ms) => {
        expect(ms).toBe(FACTS_MS)
        asked.push(token)
        open += 1
        most = Math.max(most, open)
        await new Promise((done) => setTimeout(done, 5))
        open -= 1
        return { running: false }
      },
    }).status(folder, ['seam'])
    expect(asked).toHaveLength(STATUS_RUNS)
    expect(asked).not.toContain('tok-failed')
    expect(asked).toContain('tok-29')
    expect(asked).not.toContain('tok-00')
    expect(most).toBeLessThanOrEqual(FACTS_AT_ONCE)
    expect(said!.steps[0]!.runs).toHaveLength(LIMITS.STEP_RUNS)
  })
  test('two readers at once ask a conversation once; an answer is reused for a while, then asked again', async () => {
    plan([{ id: 'a', title: 'A' }])
    facts.set(tokenOf(started('a')), { running: true, working: true })
    const r = reader()
    await Promise.all([r.status(folder, ['seam']), r.status(folder, ['seam']), r.status(folder, ['seam'])])
    expect(factsAsked).toHaveLength(1)
    now += FACTS_KEEP_MS - 1
    await r.status(folder, ['seam'])
    expect(factsAsked).toHaveLength(1)
    now += 2
    await r.status(folder, ['seam'])
    expect(factsAsked).toHaveLength(2)
  })
  test('no answer is not reused: the next ask asks again', async () => {
    plan([{ id: 'a', title: 'A' }])
    started('a')
    const r = reader()
    await r.status(folder, ['seam'])
    await r.status(folder, ['seam'])
    expect(factsAsked).toHaveLength(2)
  })
  test('askFacts: one request, with facts asked, its own time limit; no place is not running; a bad answer is none', async () => {
    const urls: string[] = []
    let signal: AbortSignal | undefined
    const answering = (body: unknown, status = 200) =>
      (async (url: string | URL | Request, init?: RequestInit) => {
        urls.push(String(url))
        signal = init?.signal ?? undefined
        return new Response(JSON.stringify(body), { status })
      }) as typeof fetch
    const one = { module: AGENT, token: 'tok', project: folder }
    const deps = (body: unknown, status?: number) => ({ originOf: async () => 'http://127.0.0.1:1', fetch: answering(body, status) })
    const place = { epic: null, parts: [], kehikko: null, conversation: 'c', facts: { running: true, working: true } }
    expect(await askFacts(deps({ ok: true, place }), one, 1500)).toEqual({ running: true, working: true })
    expect(urls).toHaveLength(1)
    expect(urls[0]).toContain('facts=1')
    expect(signal).toBeDefined()
    expect(await askFacts(deps({ ok: true, place: null, closed: true }), one, 1500)).toEqual({ running: false })
    expect(await askFacts(deps({ ok: true, place: null }), one, 1500)).toBeNull()
    expect(await askFacts(deps('nonsense'), one, 1500)).toBeNull()
    expect(await askFacts(deps({ ok: true, place }, 500), one, 1500)).toBeNull()
    expect(await askFacts({ originOf: async () => null }, one, 1500)).toEqual({ running: false })
  })
})

describe('the news that it may have moved', () => {
  test('told when what an ask works out differs from the last one, never the first time or when nothing moved', async () => {
    plan([{ id: 'a', title: 'A' }])
    const token = tokenOf(started('a'))
    facts.set(token, { running: true, working: true })
    const r = reader()
    await r.status(folder, ['seam'])
    await r.status(folder, ['seam'])
    expect(moved).toEqual([])
    facts.set(token, { running: true, working: false })
    now += FACTS_KEEP_MS + 1
    await r.status(folder, ['seam'])
    expect(moved).toEqual(['here seam'])
  })
  test(`at most once in ${NEWS_EVERY_MS} ms per project; several epics in one second are told as any`, async () => {
    let clock = 0
    const told: string[] = []
    const news = new StepNews((root, source, epic) => told.push(`${root} ${source} ${epic}`), () => clock)
    news.moved('/p', 'seam')
    news.moved('/p', 'seam')
    news.moved('/p', 'other')
    news.moved('/q', 'seam')
    expect(told).toEqual([`/p ${CONTENT_STEP_STATUS} seam`, `/q ${CONTENT_STEP_STATUS} seam`])
    clock = NEWS_EVERY_MS
    await new Promise((done) => setTimeout(done, NEWS_EVERY_MS + 50))
    expect(told).toEqual([`/p ${CONTENT_STEP_STATUS} seam`, `/q ${CONTENT_STEP_STATUS} seam`, `/p ${CONTENT_STEP_STATUS} null`])
    news.close()
  })
})

describe('what moves it', () => {
  test('an epic’s steps, or the host’s own epics, moving tells it; another module’s material does not', () => {
    const told: string[] = []
    const contents = new Contents({ providesSteps: (source) => source === PLANNER, stepsMoved: (root, epic) => told.push(`${root} ${epic}`) })
    contents.announce('/p', PLANNER, 'seam')
    contents.announce('/p', 'kehikot.notes', 'seam')
    contents.announce('/p', 'kehikot.notes', null, { steps: true })
    contents.announce('/p', CONTENT_HOST, 'seam')
    contents.announce('/p', CONTENT_STEP_STATUS, 'seam')
    expect(told).toEqual(['/p seam', '/p null', '/p seam'])
  })
})

describe('hostile plan files', () => {
  test('a steps.json of nonsense, huge, odd and lying fields still answers, bounded, and parses', async () => {
    const file = moduleFile(folder, 'kehikot.hostile', 'steps')!
    mkdirSync(join(file, '..'), { recursive: true })
    const bidi = '‮evil‬'
    writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        module: 'kehikot.hostile',
        epics: {
          seam: {
            steps: [
              { id: 'a', title: `A ${bidi}`, marked: { at: 'not a time', says: 'x\ny' }, aside: 'yes', refs: Array.from({ length: 500 }, (_, i) => `o/r#${i}`) },
              { id: 'b', title: 'B', after: ['a', 'a', 'b', 'nope'], under: 'b', gates: [{ id: 'g', title: 'G'.repeat(10_000), kind: 'nonsense' }] },
              { id: '../../etc', title: 'C' },
              { id: 'd', title: 'D', marked: { at: '2026-12-01T00:00:00.000Z', says: 's'.repeat(5000) } },
              'not a step',
              null,
            ],
          },
          '../escape': { steps: [{ id: 'x', title: 'X' }] },
        },
      }),
    )
    writeFileSync(join(folder, '.kehikot', 'host', 'epics', 'seam.json'), JSON.stringify({ slug: 'seam', title: 'The seam' }))
    const said = await reader().status(folder, ['seam'])
    expect(stepsStatusResult.safeParse(said).success).toBe(true)
    const steps = said!.steps.filter((one) => one.module === 'kehikot.hostile')
    expect(steps.map((one) => `${one.id} ${one.turn}`)).toEqual(['a idle', 'b blocked', 'd idle'])
    expect(steps[0]!.refs.length).toBeLessThanOrEqual(LIMITS.PLAN_STEP_REFS)
    for (const one of said!.steps) expect(one.why.length).toBeLessThanOrEqual(LIMITS.REASON)
  })
})

describe('steps.status, as a module asks it', () => {
  const ME = 'kehikot.reader'
  const call = (deps: Partial<Parameters<typeof answerCall>[3]> = {}) =>
    answerCall(ME, 'steps.status', { epic: 'seam' }, { knownModule: (id) => id === ME, root: folder, steps: reader(), grants: { may: (_m, capability) => capability === 'steps:read' }, ...deps })
  test('answered for a module that declared steps:read, held to the conformance', async () => {
    plan([{ id: 'a', title: 'A' }, { id: 'b', title: 'B', after: ['a'] }])
    const said = await call()
    expect(said.ok).toBe(true)
    const fixture = { steps: (readStepsAnswer(folder, 'seam')!.steps as StatusStep[]) }
    await expectStepsStatusConformance({ ask: async () => ((await call()) as { data: unknown }).data, epic: 'seam', fixture })
  })
  test('refused for one that did not; refused for an epic it does not have; refused with no way to work it out', async () => {
    expect((await call({ grants: { may: () => false } })).ok).toBe(false)
    expect(await call({ steps: null })).toMatchObject({ ok: false })
    plan([{ id: 'a', title: 'A' }])
    expect(await answerCall(ME, 'steps.status', { epic: 'nope' }, { knownModule: (id) => id === ME, root: folder, steps: reader() })).toMatchObject({ ok: false, error: 'There is no space here under that name.' })
    expect(await answerCall(ME, 'steps.status', { epic: '../x' }, { knownModule: (id) => id === ME, root: folder, steps: reader() })).toMatchObject({ ok: false })
  })
  test('it is in the greeting for a module that declared steps:read, in answersMore', () => {
    const said = answeredFor(['steps:read'])
    expect(said).toContain('steps.status')
    expect(splitAnswers(said).answersMore).toContain('steps.status')
    expect(splitAnswers(said).answers).not.toContain('steps.status')
    expect(answeredFor(['epics:read'])).not.toContain('steps.status')
  })
})

describe('read_canvas and my_place: the sub-spaces and loose steps whose turn is the person’s (2.138.0)', () => {
  const stepRow = (i: number, state = 'you') => ({ top: 'seam', parent: ['seam'], module: PLANNER, id: `s${i}`, title: `Step ${i}`, after: [], space: null, plan: 'Planner', state, why: 'Agent finished its turn.' })
  const childRow = (path: string[], turn: string | null, why = 'A conversation finished its turn.') => ({ space: path, state: turn === 'you' ? 'you' : 'idle', why: '', watched: 0, parent: null, finished: false, turn, turnWhy: why })
  const door = (said: unknown) => ({ spaceStates: { states: async () => said as never } })
  test(`at most ${YOURS_MOST}, with title and why, and how many more`, async () => {
    const words = await turnWords(door({ states: [], root: { parent: null }, steps: Array.from({ length: 11 }, (_, i) => stepRow(i)) }), folder, ['seam'])
    expect(words).toContain('“Step 0” (s0): Agent finished its turn.')
    expect(words.match(/“Step/g)).toHaveLength(YOURS_MOST)
    expect(words).toContain('And 3 more.')
  })
  test('a child space at any depth, Root included, is named by its path with its turn’s why; only children of the space asked', async () => {
    for (const space of [[], ['seam'], ['seam', 'a', 'b', 'c']]) {
      const rows = [childRow([...space, 'kid'], 'you'), childRow([...space, 'kid', 'grandkid'], 'you', 'deeper'), childRow([...space, 'other'], 'agent')]
      const words = await turnWords(door({ states: rows, root: { parent: null } }), folder, space)
      expect(words).toContain(`(${[...space, 'kid'].join('/')}): A conversation finished its turn.`)
      expect(words).not.toContain('deeper')
      expect(words).not.toContain('other')
    }
  })
  test('nothing when nothing is the person’s, or there is no space or no way to ask', async () => {
    const said = { states: [childRow(['seam', 'x'], 'agent')], root: { parent: null }, steps: [stepRow(1, 'working')] }
    expect(await turnWords(door(said), folder, ['seam'])).toBe('')
    expect(await turnWords(door(said), folder, null)).toBe('')
    expect(await turnWords({}, folder, ['seam'])).toBe('')
  })
})

/** Every file under a folder, with its size and time, to see that nothing was written. */
function walk(dir: string): string {
  const out: string[] = []
  const go = (at: string) => {
    for (const name of readdirSync(at).sort()) {
      const path = join(at, name)
      const stat = statSync(path)
      if (stat.isDirectory()) go(path)
      else out.push(`${path} ${stat.size} ${stat.mtimeMs}`)
    }
  }
  go(dir)
  return out.join('\n')
}

describe('an agent’s activity is news for whose turn a step is only where a conversation was started for a step (#548)', () => {
  test('no start for a step, or only failed ones: no news; one that did not fail: news', () => {
    expect(hasStepRuns(db, project)).toBe(false)
    started('a', { outcome: 'failed' })
    expect(hasStepRuns(db, project)).toBe(false)
    started('b')
    expect(hasStepRuns(db, project)).toBe(true)
  })

  test('the Inbox’s change tells step-status only then, as the server wires it', () => {
    const source = readFileSync(join(import.meta.dir, '..', 'server', 'server.ts'), 'utf8')
    expect(source).toContain('if (root && hasStepRuns(db, project)) void stepStatus.recheck(root)')
    expect(source).not.toContain('if (root && hasStepRuns(db, project)) stepNews.moved(root, null)')
  })
})

describe('an Inbox turn is step-status news only where a step’s turn moved (PERFORMANCE: 32 steps.status a minute)', () => {
  test('a turn that moves no step’s turn tells nothing; a real change tells once, naming its space', async () => {
    plan([{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }])
    const token = tokenOf(started('a'))
    facts.set(token, { running: true, working: true })
    const r = reader()
    await r.status(folder, ['seam'])
    /* Ten Inbox turns of an agent at work, its facts as they were: before, ten step-status news. */
    for (let n = 0; n < 10; n += 1) await r.recheck(folder)
    expect(moved).toEqual([])
    /* The agent now waits for the person: told, at once, past this reader's own few seconds of facts. */
    facts.set(token, { running: true, working: false, waits: 'answer' })
    await r.recheck(folder)
    expect(moved).toEqual(['here seam'])
    await r.recheck(folder)
    expect(moved).toEqual(['here seam'])
  })

  test('a space nobody has asked about is not worked out, and turns at once are worked out once more, not each', async () => {
    plan([{ id: 'a', title: 'A' }])
    facts.set(tokenOf(started('a')), { running: true, working: true })
    const r = reader()
    await r.recheck(folder)
    expect(factsAsked).toHaveLength(0)
    await r.status(folder, ['seam'])
    const before = factsAsked.length
    await Promise.all(Array.from({ length: 5 }, () => r.recheck(folder)))
    expect(factsAsked.length - before).toBeLessThanOrEqual(2)
    expect(moved).toEqual([])
  })
})

/* `SessionFacts` is what a module says; kept here so a change to its shape shows in this file. */
export type _Facts = SessionFacts

describe('a plan’s open decision is an item of the one Inbox record (`planDecisions.ts`)', () => {
  const gate = (over: Record<string, unknown> = {}) => ({ id: 'g-legal', title: 'Which fields are personal?', kind: 'decision', ...over })
  const held = (gates: unknown[], over: Record<string, unknown> = {}) => [{ id: 's1', title: 'Starter rows', gates, ...over }, { id: 's2', title: 'Export', gates }]
  let inbox: Inbox
  let said: number
  let decisions: PlanDecisions

  beforeEach(() => {
    inbox = new Inbox(db)
    said = 0
    const stepsOf = (root: string, space: readonly string[]) => {
      const got = space.length === 1 ? readStepsAnswer(epicsIn(root)!, space[0]!) : null
      return (got?.steps as StatusStep[] | undefined) ?? []
    }
    decisions = new PlanDecisions(
      { db, stepsOf, tree: () => [{ id: 'seam', name: 'The seam', children: [] }] as never, refStates: (_root, asked) => new Map(asked.flatMap((ref) => (refs.has(ref) ? [[ref, refs.get(ref)!] as const] : []))) },
      (root) => (root === folder ? project : null),
      (id, items) => {
        said += 1
        inbox.report(id, DECISIONS_MODULE, 'Kehikot', items, { origin: 'host' })
      },
    )
  })
  const look = () => decisions.look(folder)
  const here = () => inbox.open(project).filter((one) => one.module === DECISIONS_MODULE)

  test('one item a gate, however many steps it holds, in its space; read_inbox lists it', () => {
    plan(held([gate()]))
    look()
    expect(here()).toMatchObject([{ state: 'attention', label: 'Which fields are personal?', origin: 'host', place: { epic: 'seam', space: ['seam'] } }])
    const text = readInboxText(inbox, db, createCanvas(db, 'wide', project), 'test', { scope: 'everywhere', earlier: 0 })
    expect(text).toContain('Which fields are personal?')
    expect(text).toContain(`${DECISIONS_MODULE}/${here()[0]!.id}`)
  })

  test('dismissed, it stays dismissed however often the plan is read again', () => {
    plan(held([gate()]))
    look()
    expect(inbox.dismiss(project, here()).changed).toBe(1)
    plan([...held([gate()]), { id: 's3', title: 'Another step', gates: [] }])
    look()
    /* A host started again says it once more: the same item. */
    inbox.report(project, DECISIONS_MODULE, 'Kehikot', [{ id: here()[0]!.id, state: 'attention', label: here()[0]!.label, detail: here()[0]!.detail, priority: 'low', place: { epic: 'seam', space: ['seam'] } } as never], { origin: 'host' })
    expect(here().map(isDismissed)).toEqual([true])
  })

  test('decided, finished or set aside, the item goes; a plan that says the same writes nothing', () => {
    plan(held([gate()]))
    look()
    look()
    expect(said).toBe(1)
    plan(held([gate({ done: true })]))
    look()
    expect(here()).toEqual([])
    plan([{ id: 's1', title: 'Starter rows', gates: [gate()], refs: ['#7'] }])
    look()
    expect(here()).toHaveLength(1)
    refs.set('#7', 'merged')
    look()
    expect(here()).toEqual([])
  })

  test('a decision that is an agent’s, and a gate of another kind, ask nothing of the person', () => {
    plan(held([gate({ owner: AGENT }), gate({ id: 'g-work', title: 'Work', kind: 'work' })]))
    look()
    expect(here()).toEqual([])
  })
})
