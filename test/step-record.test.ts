import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CALLER_STEP, CONTENT_STEP_RECORD, LIMITS, recordReadResult, type StatusStep } from 'kehikot-module-protocol'
import { writePlan } from 'kehikot-module-protocol/serve'
import { expectStepRecordConformance } from 'kehikot-module-protocol/testing'

import { AgentStarts } from '../server/agents/agentStarts.ts'
import { placeDesk } from '../server/agents/placeRoutes.ts'
import { NEWS_EVERY_MS, StepNews } from '../server/agents/stepStatus.ts'
import { RECORD_SAYS, StepRecords, placeStepOf, startOfToken, stepPageDesk } from '../server/agents/stepRecord.ts'
import { answerCall } from '../server/answers/answers.ts'
import { PLACE_PARAM } from '../server/messages/doorPlaces.ts'
import { forCaller, listsTools } from '../server/modules/moduleProxy.ts'
import { open } from '../server/projects/canvases.ts'
import { epicsIn, readStepsAnswer } from '../server/projects/holdings.ts'
import { addProject, projectById } from '../server/projects/projects.ts'
import { answeredFor } from '../src/shared/division.ts'

/** A step's record (protocol 2.124.0), the host's half: kept in frame.sqlite, a token only for its own step. */

const PLANNER = 'kehikot.planner'
const AGENT = 'kehikot.agent'
const WRITER = 'kehikot.writer'
const TOKEN_MINE = 'm'.repeat(32)
const TOKEN_OTHER = 'o'.repeat(32)

let folder: string
let db: Database
let project: number
let now: Date
let moved: string[]

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-record-')))
  mkdirSync(join(folder, '.kehikot', 'host', 'epics'), { recursive: true })
  writeFileSync(join(folder, '.kehikot', 'host', 'epics', 'seam.json'), JSON.stringify({ slug: 'seam', title: 'The seam' }))
  db = open(join(folder, 'frame.sqlite'))
  const said = addProject(db, folder, 'Record')
  if (!said.ok) throw new Error(said.why)
  project = said.project.id
  new AgentStarts(db, () => now.getTime())
  now = new Date('2026-12-04T10:00:00.000Z')
  moved = []
  plan([
    { id: 'wire', title: 'Wire it up' },
    { id: 'other', title: 'Someone else’s' },
  ])
})
afterEach(() => {
  db.close()
  rmSync(folder, { recursive: true, force: true })
})

const plan = (steps: unknown[]) => writePlan(folder, PLANNER, 'seam', { steps } as never)
const step = (id: string) => ({ module: PLANNER, epic: 'seam', id })

function started(id: string, over: { outcome?: string; token?: string | null; conversation?: string | null; handle?: string | null; project?: number } = {}): number {
  const { lastInsertRowid } = db
    .query(
      `insert into agent_starts (project, module, agent, agent_name, title, same, folder, outcome, handle, conversation, token, at, step)
       values (?, ?, ?, 'Agent', 'Work', 'same', ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(over.project ?? project, PLANNER, AGENT, folder, over.outcome ?? 'started', over.handle ?? null, over.conversation === undefined ? `c-${id}` : over.conversation, over.token === undefined ? null : over.token, now.getTime(), JSON.stringify(step(id)))
  return Number(lastInsertRowid)
}

function records(over: Partial<ConstructorParameters<typeof StepRecords>[0]> = {}) {
  return new StepRecords({
    db,
    projectOf: (root) => (root === folder ? project : null),
    stepsOf: (root, epic) => {
      const dir = epicsIn(root)
      const said = dir ? readStepsAnswer(dir, epic) : null
      return said === null ? null : Array.isArray(said.steps) ? (said.steps as StatusStep[]) : []
    },
    epicsOf: () => ['seam'],
    callerOf: (token) => startOfToken(db, token),
    moved: (_root, epic) => moved.push(epic),
    now: () => now,
    ...over,
  })
}

const ask = (r: StepRecords, module: string, method: string, params: unknown, grants = true) =>
  answerCall(module, method, params, { knownModule: () => true, root: folder, records: r, grants: { may: () => grants } })

describe('record.add and record.read, answered under steps:record and steps:read', () => {
  test('the conformance of a host’s record, a token of another step declined', async () => {
    started('other', { token: TOKEN_OTHER })
    const r = records()
    const through = async (method: string, params: Record<string, unknown>) => {
      const said = await ask(r, WRITER, method, params)
      if (!said.ok) throw new Error(said.error)
      return said.data
    }
    await expectStepRecordConformance({ add: (p) => through('record.add', p), read: (p) => through('record.read', p), step: step('wire'), otherToken: TOKEN_OTHER })
  })

  test('both are said in answersMore, and held to the manifest', async () => {
    expect(answeredFor(['steps:record', 'steps:read'])).toEqual(expect.arrayContaining(['record.add', 'record.read']))
    const refused = await ask(records(), WRITER, 'record.add', { step: step('wire'), kind: 'note', text: 'hi' }, false)
    expect(refused.ok).toBe(false)
  })

  test('a token: added only for the token’s own step, stamped with its conversation; unknown tokens and other steps declined', async () => {
    started('wire', { token: TOKEN_MINE, conversation: 'conv-wire' })
    started('other', { token: TOKEN_OTHER })
    const r = records()
    const mine = await r.add(folder, WRITER, { step: step('wire'), token: TOKEN_MINE, kind: 'did', text: 'Ran the tests.', session: 'what the module says' })
    expect(mine.outcome).toBe('added')
    const elsewhere = await r.add(folder, WRITER, { step: step('wire'), token: TOKEN_OTHER, kind: 'note', text: 'not mine' })
    expect(elsewhere).toEqual({ outcome: 'declined', id: null, why: RECORD_SAYS.notThisStep(step('wire')) })
    const nobody = await r.add(folder, WRITER, { step: step('wire'), token: 'n'.repeat(32), kind: 'note', text: 'whose?' })
    expect(nobody.outcome).toBe('declined')
    const rows = r.rows(project, step('wire')).filter((row) => row.by.module === WRITER)
    expect(rows.map((row) => [row.text, row.by.session])).toEqual([['Ran the tests.', 'conv-wire']])
  })

  test('a step no plan publishes is unknown; a failed start names no step', async () => {
    started('wire', { token: TOKEN_MINE, outcome: 'failed' })
    const r = records()
    expect((await r.add(folder, WRITER, { step: step('nowhere'), kind: 'note', text: 'x' })).outcome).toBe('unknown')
    expect((await r.add(folder, WRITER, { step: step('wire'), token: TOKEN_MINE, kind: 'note', text: 'x' })).outcome).toBe('declined')
  })

  test('at strictly grows within a record, and the newest are kept past the limit', async () => {
    const r = records({ kept: 3 })
    for (const n of [1, 2, 3, 4, 5]) await r.add(folder, WRITER, { step: step('wire'), kind: 'note', text: `n${n}` })
    const rows = r.rows(project, step('wire'))
    expect(rows.map((row) => row.text)).toEqual(['n3', 'n4', 'n5'])
    expect(new Set(rows.map((row) => row.at)).size).toBe(3)
    expect(LIMITS.RECORD_KEPT).toBeGreaterThanOrEqual(5000)
  })

  test('read answers oldest first, at most RECORD_READ, with since', async () => {
    const r = records()
    await r.add(folder, WRITER, { step: step('wire'), kind: 'note', text: 'one' })
    await r.add(folder, WRITER, { step: step('wire'), kind: 'link', text: 'linked', ref: 'gh#4' })
    const all = recordReadResult.parse(r.read(folder, { step: step('wire') }))
    expect(all.rows.map((row) => row.text)).toEqual(['one', 'linked'])
    const later = r.read(folder, { step: step('wire'), since: all.rows[0]!.at })
    expect(later.rows.map((row) => row.text)).toEqual(['linked'])
    expect(moved).toContain('seam')
  })
})

describe('the host’s own state rows', () => {
  test('started, set aside, taken up again and closed, each said once, by the host', async () => {
    started('wire', { token: TOKEN_MINE })
    started('wire', { outcome: 'making', conversation: null })
    const r = records()
    expect(r.sync(folder, 'seam')).toBe(1)
    expect(r.sync(folder, null)).toBe(0)
    plan([{ id: 'wire', title: 'Wire it up', aside: { at: '2026-12-04T10:01:00.000Z' } }, { id: 'other', title: 'x' }])
    now = new Date('2026-12-04T10:02:00.000Z')
    r.sync(folder, 'seam')
    plan([{ id: 'wire', title: 'Wire it up' }, { id: 'other', title: 'x' }])
    now = new Date('2026-12-04T10:03:00.000Z')
    r.sync(folder, 'seam')
    plan([{ id: 'wire', title: 'Wire it up', marked: { at: '2026-12-04T10:04:00.000Z', says: 'merged in !81' } }, { id: 'other', title: 'x' }])
    now = new Date('2026-12-04T10:05:00.000Z')
    r.sync(folder, 'seam')
    r.sync(folder, 'seam')
    const rows = r.rows(project, step('wire'))
    expect(rows.map((row) => [row.kind, row.by.module, row.text])).toEqual([
      ['state', 'kehikko', 'Agent was started on it.'],
      ['state', 'kehikko', 'Set aside.'],
      ['state', 'kehikko', 'Taken up again.'],
      ['state', 'kehikko', 'Closed: merged in !81'],
    ])
    expect(rows[0]!.by.session).toBe('c-wire')
  })
})

describe('the news: at most once a second per project', () => {
  test('the first at once, the rest gathered into one, under CONTENT_STEP_RECORD', async () => {
    const told: string[] = []
    let clock = 1_000_000
    const news = new StepNews((root, source, epic) => told.push(`${root} ${source} ${epic}`), () => clock, CONTENT_STEP_RECORD)
    news.moved('/p', 'seam')
    news.moved('/p', 'seam')
    news.moved('/p', 'seam')
    news.moved('/q', 'seam')
    expect(told).toEqual(['/p step-record seam', '/q step-record seam'])
    clock += NEWS_EVERY_MS
    await Bun.sleep(NEWS_EVERY_MS + 50)
    expect(told).toEqual(['/p step-record seam', '/q step-record seam', '/p step-record seam'])
    news.close()
  })
})

describe('the place’s step comes from the host’s own record of the start, never a module’s word', () => {
  test('startOfToken: by the token, by a name it was seen with, by tasks.report’s conversation; only in its project', () => {
    started('wire', { token: TOKEN_MINE })
    expect(startOfToken(db, TOKEN_MINE)?.step).toEqual(step('wire'))
    started('other', { token: null, conversation: 'conv-reported' })
    expect(startOfToken(db, TOKEN_OTHER)).toBeNull()
    expect(startOfToken(db, TOKEN_OTHER, { module: AGENT, conversation: 'conv-reported' })?.step).toEqual(step('other'))
    expect(startOfToken(db, TOKEN_OTHER, { module: 'kehikot.somebody', conversation: 'conv-reported' })).toBeNull()
    const elsewhere = { token: TOKEN_MINE, module: AGENT, conversation: null, project: { id: project + 1 } }
    expect(placeStepOf(db, elsewhere)).toBeNull()
  })

  test('GET /host/place fills step from the start, and ignores the step the module’s record hints', async () => {
    const record: Record<string, unknown> = { conversation: 'conv-wire', epic: 'seam', parts: [], kehikko: null, step: step('other') }
    const desk = placeDesk({
      db,
      hostUrl: () => 'http://127.0.0.1:4180/mcp',
      doors: async () => [],
      known: () => new Map(),
      open: () => null,
      changed: () => {},
      originOf: async () => 'http://127.0.0.1:4590',
      fetch: (async () => new Response(JSON.stringify({ ok: true, place: record }))) as unknown as typeof fetch,
    })
    const issue = (token: string) => desk.route(new Request('http://127.0.0.1:4180/host/place', { method: 'POST', body: JSON.stringify({ module: AGENT, token, project: folder, kehikko: null }) }), new URL('http://127.0.0.1:4180/host/place'))
    const read = async (token: string) => {
      const url = new URL(`http://127.0.0.1:4180/host/place?${PLACE_PARAM}=${token}`)
      return ((await (await desk.route(new Request(url), url))!.json()) as { place: { step?: unknown } | null }).place
    }
    await issue(TOKEN_OTHER)
    /* No start of this host names it: the module's hint is not believed. */
    expect((await read(TOKEN_OTHER))?.step).toBeNull()
    started('wire', { token: null, conversation: 'conv-wire' })
    expect((await read(TOKEN_OTHER))?.step).toEqual(step('wire'))
  })
})

describe('tools/list through a proxied door: a caller-step tool only to a caller with a step', () => {
  const listing = { jsonrpc: '2.0', id: 1, result: { tools: [{ name: 'plain' }, { name: 'note_this', acts: CALLER_STEP }] } }
  const names = (text: string | null) => (JSON.parse(text!) as typeof listing).result.tools.map((one) => one.name)

  test('listsTools reads one call or a batch', () => {
    expect(listsTools(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }))).toBe(true)
    expect(listsTools(JSON.stringify([{ method: 'initialize' }, { method: 'tools/list' }]))).toBe(true)
    expect(listsTools(JSON.stringify({ method: 'tools/call' }))).toBe(false)
    expect(listsTools('not json')).toBe(false)
  })

  test('JSON and an event stream, filtered by the place the token names', async () => {
    const json = () => new Response(JSON.stringify(listing), { headers: { 'content-type': 'application/json' } })
    expect(names(await forCaller(json(), async () => ({ step: step('wire') })))).toEqual(['plain', 'note_this'])
    expect(names(await forCaller(json(), async () => ({ step: null })))).toEqual(['plain'])
    expect(names(await forCaller(json(), async () => null))).toEqual(['plain'])
    const stream = new Response(`event: message\ndata: ${JSON.stringify(listing)}\n\n`, { headers: { 'content-type': 'text/event-stream' } })
    const said = (await forCaller(stream, async () => null))!
    expect(names(said.split('\n').find((line) => line.startsWith('data:'))!.slice(5))).toEqual(['plain'])
  })

  test('a listing with no such tool is not asked about; an encoded answer passes as it came', async () => {
    let asked = 0
    const plain = new Response(JSON.stringify({ result: { tools: [{ name: 'plain' }] } }))
    await forCaller(plain, async () => (asked++, null))
    expect(asked).toBe(0)
    expect(await forCaller(new Response('x', { headers: { 'content-encoding': 'gzip' } }), async () => null)).toBeNull()
  })
})

describe('the step page’s read', () => {
  test('the record, the sections laid out and filled, the links through the reading, by id or by number', async () => {
    const r = records()
    await r.add(folder, WRITER, { step: step('wire'), kind: 'link', text: 'Linked', ref: 'gh#4' })
    const desk = stepPageDesk({
      records: r,
      rootOf: (id) => (id === project ? (projectById(db, id)?.path ?? null) : null),
      stepsOf: (root, epic) => (readStepsAnswer(epicsIn(root)!, epic)?.steps as StatusStep[]) ?? null,
      modules: () => [
        { id: 'kehikot.b', sections: [{ id: 'links', for: 'step', order: 30, title: 'Links', view: '/app?step={step}&epic={epic}' }] },
        { id: 'kehikot.a', sections: [{ id: 'turn', for: 'step', order: 10, title: 'Whose turn', view: '/app?s={step}&p={provider}' }] },
      ],
      links: async (_root, refs) => Object.fromEntries(refs.map((ref) => [ref, { title: 'Fix it', state: 'open' }])),
    })
    const get = async (query: string) => {
      const url = new URL(`http://127.0.0.1/host/step-record?project=${project}&epic=seam&${query}`)
      return (await (await desk.route(new Request(url), url))!.json()) as Record<string, unknown> & { sections: { module: string; view: string }[]; rows: { text: string }[] }
    }
    const byId = await get(`module=${PLANNER}&id=wire`)
    expect(byId.sections.map((one) => [one.module, one.view])).toEqual([
      ['kehikot.a', `/app?s=wire&p=${encodeURIComponent(PLANNER)}`],
      ['kehikot.b', '/app?step=wire&epic=seam'],
    ])
    expect(byId.links).toEqual({ 'gh#4': { title: 'Fix it', state: 'open' } })
    expect(byId.rows.map((row) => row.text)).toEqual(['Linked'])
    const byNumber = await get('n=2')
    expect((byNumber.step as { id: string }).id).toBe('other')
  })
})

describe('the record is one per space, at any depth (protocol 2.138.0)', () => {
  const DEPTHS: string[][] = [[], ['seam'], ['seam', 'a', 'b', 'c', 'd']]
  const there = new Set(DEPTHS.map((one) => one.join('/')))
  const spaced = (over: Partial<ConstructorParameters<typeof StepRecords>[0]> = {}) =>
    records({ spaceThere: (_root, space) => there.has(space.join('/')), ...over })

  test('added and read under the space, at every depth, Root included', async () => {
    const r = spaced()
    for (const space of DEPTHS) {
      const added = await r.add(folder, WRITER, { space, kind: 'note', text: `At ${space.join('/') || 'Root'}` })
      expect(added.outcome).toBe('added')
      const read = recordReadResult.parse(r.read(folder, { space }))
      expect(read.rows.map((row) => row.text)).toEqual([`At ${space.join('/') || 'Root'}`])
    }
  })
  test('a space the project does not have is unknown, and nothing is added', async () => {
    const r = spaced()
    expect(await r.add(folder, WRITER, { space: ['seam', 'nope'], kind: 'note', text: 'x' })).toEqual({ outcome: 'unknown', id: null, why: RECORD_SAYS.noSpace })
    expect(r.read(folder, { space: ['seam', 'nope'] }).rows).toEqual([])
  })
  test('a token adds to the space its conversation was started in or one below it, never above or beside', async () => {
    const r = spaced({ callerSpaceOf: (token) => (token === TOKEN_MINE ? { space: ['seam', 'a'], session: 'c-1', project } : null) })
    expect((await r.add(folder, WRITER, { space: ['seam', 'a', 'b', 'c', 'd'], token: TOKEN_MINE, kind: 'note', text: 'below' })).outcome).toBe('added')
    expect(await r.add(folder, WRITER, { space: ['seam'], token: TOKEN_MINE, kind: 'note', text: 'above' })).toEqual({ outcome: 'declined', id: null, why: RECORD_SAYS.notThisSpace })
    expect(await r.add(folder, WRITER, { space: [], token: TOKEN_OTHER, kind: 'note', text: 'unknown' })).toEqual({ outcome: 'declined', id: null, why: RECORD_SAYS.tokenUnknown })
    expect(r.read(folder, { space: ['seam', 'a', 'b', 'c', 'd'] }).rows[0]).toMatchObject({ text: 'below', by: { session: 'c-1' } })
  })
  test('a step a start made a space of is that space’s record, its earlier rows kept', async () => {
    const made = ['seam', 'a']
    const r = spaced({ spaceThere: (_root, space) => space.join('/') === 'seam/a', spaceOf: (_root, one) => (one.id === 'wire' ? made : null), stepOf: (_root, space) => (space.join('/') === 'seam/a' ? step('wire') : null) })
    const before = records()
    await before.add(folder, WRITER, { step: step('wire'), kind: 'note', text: 'before' })
    await r.add(folder, WRITER, { space: made, kind: 'note', text: 'on the space' })
    await r.add(folder, WRITER, { step: step('wire'), kind: 'note', text: 'by the step' })
    const texts = (rows: { text: string }[]) => rows.map((row) => row.text).filter((text) => text !== 'An agent was started on it.')
    expect(texts(r.read(folder, { space: made }).rows)).toEqual(['before', 'on the space', 'by the step'])
    expect(texts(r.read(folder, { step: step('wire') }).rows)).toEqual(['before', 'on the space', 'by the step'])
  })
})
