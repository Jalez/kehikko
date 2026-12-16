import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createCanvas, editCanvas, listCanvases, open, readSubject, setSubject, type Placement } from '../server/projects/canvases.ts'
import { headersDesk, type Came } from '../server/page/headers.ts'
import { epicsDir } from '../server/base/hostData.ts'
import { call, type Door } from '../server/mcp/mcp.ts'
import { Openness } from '../server/page/open.ts'
import { addProject, type Project } from '../server/projects/projects.ts'
import { editSpaces } from '../server/projects/spaces.ts'
import { Wakes, type JumpOrder, type News } from '../server/page/wake.ts'
import { makeAsk, type CanvasControls } from '../src/host/ask.ts'
import { jumpOrderIn } from '../src/host/canvasesClient.ts'
import { NOT_GREETED } from '../src/host/conversation.ts'
import type { Walked } from '../src/host/presses.ts'
import { JUMP_MIN_INTERVAL_MS, backGone, goMark, jumpMarkText, markAfter, markStands, paceRefusal, planJump, toldIn, walkersOf, type JumpFacts, type Place } from '../src/shared/jump.ts'
import { walkAll, walkSoon } from '../src/host/jumpWalk.ts'
import { arrived, moved, NO_HISTORY, previous } from '../src/host/placeHistory.ts'

/*
 * `jump`: an agent jumping the person's view (#208, widened by the person:
 * "I want to enable Claude to jump me to another epic/part/project/kehikko").
 * Partial args stay where the person is; unknown targets are refused with what
 * exists; it acts on the page on screen only; it is marked with Go back, which
 * restores everything; it is paced, and a jump to where the person is is
 * ignored. The step-only jump walks the containers that follow `kehikot.goto`.
 */

/* ------------------------------------------------------------ the plan */

const facts: JumpFacts = {
  projects: [
    { id: 1, name: 'Kehikko' },
    { id: 2, name: 'Paper' },
    { id: 3, name: 'Gone', missing: true },
  ],
  kehikotOf: (project) =>
    project === 1
      ? [{ key: 'main', name: 'Main' }, { key: 'wide', name: 'Wide' }]
      : project === 2
        ? [{ key: 'draft', name: 'Draft' }]
        : [],
  subjectOf: (project) => (project === 2 ? { epic: 'thesis', parts: ['ch1'] } : { epic: null, scope: 'project', parts: [] }),
}
const here: Place = { project: 1, kehikko: 'main', epic: 'share', parts: ['auth'], step: 2 }

describe('where a jump lands: what is named moves, the rest stays', () => {
  test('a step alone: the same place, that step', () => {
    expect(planJump({ step: 7 }, here, facts)).toEqual({ kind: 'go', target: { ...here, step: 7 } })
  })
  test('parts alone: picked in the epic that is open', () => {
    expect(planJump({ parts: ['ui'] }, here, facts)).toEqual({ kind: 'go', target: { ...here, parts: ['ui'] } })
  })
  test('an epic: its whole, no parts, no step', () => {
    expect(planJump({ epic: 'other' }, here, facts)).toEqual({ kind: 'go', target: { ...here, epic: 'other', parts: [], step: null } })
  })
  test('a kehikko: the same epic and parts there, the step not carried', () => {
    expect(planJump({ kehikko: 'wide' }, here, facts)).toEqual({ kind: 'go', target: { ...here, kehikko: 'wide', step: null } })
  })
  test('another project: where that project is, its own kehikko', () => {
    expect(planJump({ project: 2 }, here, facts)).toEqual({ kind: 'go', target: { project: 2, kehikko: null, epic: 'thesis', parts: ['ch1'], step: null } })
    expect(planJump({ project: 2, kehikko: 'draft', epic: 'thesis', parts: [], step: 3 }, here, facts)).toEqual({
      kind: 'go',
      target: { project: 2, kehikko: 'draft', epic: 'thesis', parts: [], step: 3 },
    })
  })
  test('Root, asked as space []: all spaces, no epic, no parts, no step (#709)', () => {
    expect(planJump({ space: [] }, here, facts)).toEqual({ kind: 'go', target: { project: 1, kehikko: 'main', epic: null, scope: 'project', parts: [], step: null } })
    expect(planJump({ space: [] }, { ...here, epic: null, scope: 'project', parts: [], step: null }, facts).kind).toBe('ignored')
    expect(planJump({ space: [], step: 2 }, here, facts).kind).toBe('refused')
  })
  test('into a project on all epics without an epic named: all epics there', () => {
    const fromPaper: Place = { project: 2, kehikko: 'draft', epic: 'thesis', parts: [], step: null }
    expect(planJump({ project: 1 }, fromPaper, facts)).toEqual({ kind: 'go', target: { project: 1, kehikko: null, epic: null, scope: 'project', parts: [], step: null } })
  })
  test('refused: a project not held, a gone folder, a kehikko not there, parts or a step with no epic', () => {
    expect(planJump({ project: 9 }, here, facts).kind).toBe('refused')
    expect(planJump({ project: 3 }, here, facts)).toEqual({ kind: 'refused', why: expect.stringContaining('folder of Gone is gone') })
    expect(planJump({ kehikko: 'nope' }, here, facts).kind).toBe('refused')
    expect(planJump({ project: 1, step: 2 }, { ...here, project: 2 }, facts)).toEqual({ kind: 'refused', why: expect.stringContaining('name the epic') })
  })
  test('a jump to where the person already is is ignored, a repeat of the same step too', () => {
    expect(planJump({ epic: 'share', parts: ['auth'] }, here, facts).kind).toBe('ignored')
    expect(planJump({ step: 2 }, here, facts).kind).toBe('ignored')
    expect(planJump({ kehikko: 'main' }, here, facts).kind).toBe('ignored')
    expect(planJump({ step: 3 }, here, facts).kind).toBe('go')
  })
})

describe('the mark and Go back', () => {
  const there: Place = { project: 2, kehikko: 'draft', epic: 'thesis', parts: ['ch1'], step: null }
  const names = { project: 'Kehikko', space: 'Share › Auth', kehikko: 'Main' }
  test('signed; Go back is the history’s step before — exactly where the person was — and the mark keeps no copy of it', () => {
    const mark = markAfter(here, there)
    expect(jumpMarkText(mark)).toBe('Jumped here by an agent.')
    expect('back' in mark).toBe(false)
    /* Two jumps in a row are two steps of the history: one Back undoes one jump (`placeHistory.test.ts`). */
    let history = arrived(NO_HISTORY, { place: here, names })
    history = moved(history, { place: here, names }, { place: there, names }, true)
    expect(previous(history)!.place).toEqual(here)
  })
  test('a step-only jump says so, with the step’s title', () => {
    const mark = markAfter(here, { ...here, step: 7 }, 'Cap the rate')
    expect(jumpMarkText(mark)).toBe('Moved to step 7 (Cap the rate) by an agent.')
  })
  test('a second jump is a mark of its own, about where the person was a jump ago', () => {
    const second = markAfter(there, { ...there, step: 4 })
    expect(jumpMarkText(second)).toBe('Moved to step 4 by an agent.')
    expect(second.stepOnly).toBe(true)
    expect(jumpMarkText(markAfter(here, { ...there, step: 4 }))).toBe('Jumped here by an agent, at step 4.')
  })
  test('once the person is somewhere else, the mark is gone', () => {
    const mark = markAfter(here, there)
    expect(markStands(mark, there)).toBe(mark)
    expect(markStands(mark, { ...there, step: 9 })).toBe(mark)
    const away: Place = { ...there, parts: [] }
    expect(markStands(mark, away)).toBeNull()
  })
})

describe('a go from the Inbox leaves the same mark', () => {
  const there: Place = { project: 2, kehikko: 'draft', epic: 'thesis', parts: ['ch1'], step: null }
  const names = { project: 'Kehikko', space: 'Share › Auth', kehikko: 'Main' }
  const stood: Place = { ...here, step: null }
  const from = (place: Place = here) => ({ place, names })
  test('it says where the person came from (the history’s step before), with the project only when it is another', () => {
    expect(jumpMarkText(goMark(from({ ...here, step: 2 }), there)!, from({ ...here, step: 2 }))).toBe('Went here from the Inbox. You were at Kehikko › Share › Auth · Main, step 2.')
    expect(jumpMarkText(goMark(from(stood), { ...stood, kehikko: 'side' })!, from(stood))).toBe('Went here from the Inbox. You were at Share › Auth · Main.')
    const root = { place: { ...stood, epic: null, parts: [] }, names: { ...names, space: null } }
    expect(jumpMarkText(goMark(root, here)!, root)).toBe('Went here from the Inbox. You were at Root · Main.')
    expect(jumpMarkText(goMark(from(stood), there, { offer: 'Agent' })!, from(stood))).toBe('Went here on Agent’s offer. You were at Kehikko › Share › Auth · Main.')
  })
  test('a go that lands where the person already is leaves none; one that only picks or only turns the step leaves one', () => {
    expect(goMark(from(), { ...here })).toBeNull()
    expect(goMark(from({ ...here, selection: ['#1', '#2'] }), { ...here, selection: ['#2', '#1'] })).toBeNull()
    const picked = goMark(from({ ...here, selection: ['#1'] }), { ...here, selection: ['#7'] })!
    expect(jumpMarkText(picked, from({ ...here, selection: ['#1'] }))).toBe('Picked #7 from the Inbox. You had #1 picked.')
    expect(markStands(picked, { ...here, selection: ['#7'] })).toBe(picked)
    expect(markStands(picked, { ...here, selection: ['#8'] })).toBeNull()
    expect(goMark(from(), { ...here, step: 9 }, { offer: 'Agent' })!.stepOnly).toBe(true)
  })
  test('it goes back to where the person was before THIS go: a step of its own, even when only the picks changed', () => {
    const picks = { ...here, selection: ['#1'] }
    let history = arrived(NO_HISTORY, from(there))
    history = arrived(history, from(picks))
    history = moved(history, from(picks), from({ ...picks, selection: ['#7'] }), true)
    expect(previous(history)!.place.selection).toEqual(['#1'])
    expect(history.entries.map((one) => one.place.project)).toEqual([2, 1, 1])
  })
  test('what is gone meanwhile is said, and how far Go back still goes', () => {
    const facts = (projects: JumpFacts['projects'], keys: string[]) => ({ projects, kehikotOf: () => keys.map((key) => ({ key, name: key })) })
    const all = [{ id: 1, name: 'Kehikko' }, { id: 2, name: 'Paper' }]
    expect(backGone(from(), there, facts(all, [here.kehikko!]))).toBeNull()
    expect(backGone(from(), there, facts([all[1]!], [here.kehikko!]))).toEqual({ words: 'Kehikko is no longer a project here, so there is no going back.', target: null })
    expect(backGone(from(), there, facts([{ ...all[0]!, missing: true }], [here.kehikko!]))!.target).toBeNull()
    expect(backGone(from(), there, facts(all, []))).toEqual({ words: 'The kehikko Main is gone; Go back returns to the rest.', target: { ...here, kehikko: null, step: null } })
    /* Only the kehikko was another: nothing of the way back is left. */
    expect(backGone(from(), { ...here, kehikko: 'side' }, facts(all, ['side']))).toEqual({ words: 'The kehikko Main is gone, so there is no going back.', target: null })
  })
})

describe('pace', () => {
  test('jumps are at least the interval apart', () => {
    expect(paceRefusal(undefined, 1000)).toBeNull()
    expect(paceRefusal(1000, 1000 + JUMP_MIN_INTERVAL_MS - 1)).toContain('Nothing moved')
    expect(paceRefusal(1000, 1000 + JUMP_MIN_INTERVAL_MS)).toBeNull()
  })
})

/* ------------------------------------------------------------ the walk */

describe('the walk to a step: delivered to the containers that follow it', () => {
  test('every container whose frame is standing, but the one that asked', () => {
    const standing = new Set(['a.flows', 'a.journeys', 'a.paper'])
    expect(walkersOf(['a.flows', 'a.journeys', 'a.paper', 'a.gone'], (id) => standing.has(id), 'a.flows')).toEqual(['a.journeys', 'a.paper'])
  })
  test('only frames that are there are walked; found follows, not found says why', async () => {
    const walked: string[] = []
    const answers: Record<string, Walked> = { 'a.journeys': { found: true, why: '' }, 'a.notes': { found: false, why: 'nothing here to walk to' } }
    const presses = {
      walk: (id: string, target: { epic?: string; step?: number }) => {
        if (!(id in answers)) return null
        walked.push(`${id}:${target.epic}#${target.step}`)
        return Promise.resolve(answers[id]!)
      },
    }
    expect(await walkAll(presses, ['a.journeys', 'a.notes', 'a.unframed'], { epic: 'share', step: 7 })).toEqual([
      { module: 'a.journeys', found: true, why: '' },
      { module: 'a.notes', found: false, why: 'nothing here to walk to' },
    ])
    expect(walked).toEqual(['a.journeys:share#7', 'a.notes:share#7'])
  })
  test('after a switch, a frame still coming up is asked again; one never ready is said', async () => {
    let round = 0
    const presses = {
      walk: (id: string) => {
        if (id === 'a.late') return round < 2 ? null : Promise.resolve({ found: true, why: '' })
        if (id === 'a.greeting') return Promise.resolve(round < 1 ? { found: false, why: NOT_GREETED } : { found: true, why: '' })
        return null
      },
    }
    const told = await walkSoon(presses, () => ['a.late', 'a.greeting', 'a.never'], { epic: 'share', step: 1 }, {
      tries: 4,
      wait: async () => void round++,
    })
    expect(told).toContainEqual({ module: 'a.late', found: true, why: '' })
    expect(told).toContainEqual({ module: 'a.greeting', found: true, why: '' })
    expect(told).toContainEqual({ module: 'a.never', found: false, why: 'it was not ready in time' })
  })
  test('a walk stops once the person is somewhere else', async () => {
    const told = await walkSoon({ walk: () => null }, () => null, { epic: 'share', step: 1 }, { wait: async () => {} })
    expect(told).toEqual([])
  })
})

describe('a module’s view.goto { epic, step }: a person’s press on a step in Flows', () => {
  const controls = () => {
    const walked: { target: { epic: string; step: number }; from: string }[] = []
    const c = {
      showEpic: () => {},
      goto: () => ({ outcome: 'declined', epic: null, why: '' }),
      walkStep: (target: { epic: string; step: number }, from: string) => void walked.push({ target, from }),
    } as unknown as CanvasControls
    return { c, walked }
  }
  test('walks the other containers to that step, named by who asked', async () => {
    const { c, walked } = controls()
    expect((await makeAsk('kehikot.flows', c)('view.goto', { epic: 'share', step: 3 })).ok).toBe(true)
    expect(walked).toEqual([{ target: { epic: 'share', step: 3 }, from: 'kehikot.flows' }])
  })
  test('an epic alone walks nobody', async () => {
    const { c, walked } = controls()
    await makeAsk('kehikot.journeys', c)('view.goto', { epic: 'share' })
    expect(walked).toEqual([])
  })
})

describe('the road from the door to the page on screen and back', () => {
  test('the order goes down that page’s streams only, and the answer carries who was told', async () => {
    const wakes = new Wakes()
    const heard: Record<string, News[]> = { mine: [], other: [] }
    wakes.listen((news) => void heard.mine!.push(news), 'mine')
    wakes.listen((news) => void heard.other!.push(news), 'other')
    const desk = headersDesk({ hears: (page) => wakes.hears(page), send: () => true, sendJump: (order) => wakes.jump(order) })
    desk.held.posted('mine', 5, 1, {})
    const jumping = desk.door.jump(5, { epic: 'share', step: 4, title: 'Cap the rate' })
    const order = (heard.mine![0] as { jump: JumpOrder }).jump
    expect(order).toMatchObject({ page: 'mine', epic: 'share', step: 4, title: 'Cap the rate' })
    expect(heard.other).toEqual([])
    const answer = new Request('http://localhost/host/pressed', {
      method: 'POST',
      body: JSON.stringify({ page: 'mine', id: order.id, ok: true, why: '', told: [{ module: 'a.journeys', found: true, why: '' }] }),
    })
    await desk.route(answer, new URL(answer.url))
    expect(await jumping).toEqual({ ok: true, why: '', told: [{ module: 'a.journeys', found: true, why: '' }] })
  })
  test('no listening page: null, nothing sent', async () => {
    const desk = headersDesk({ hears: () => false, send: () => true, sendJump: () => true })
    expect(await desk.door.jump(5, { step: 4 })).toBeNull()
  })
  test('an order to another page, or malformed, is no order; a told list is bounded', () => {
    expect(jumpOrderIn({ id: 'x', page: 'p1', project: 2, kehikko: 'draft', epic: 'share', parts: ['a', 'a'], step: 2 }, 'p1')).toEqual({
      id: 'x',
      project: 2,
      kehikko: 'draft',
      epic: 'share',
      parts: ['a'],
      step: 2,
    })
    expect(jumpOrderIn({ id: 'x', page: 'p2', step: 2 }, 'p1')).toBeNull()
    expect(jumpOrderIn({ id: 'x', page: 'p1', epic: 'Share!' }, 'p1')).toBeNull()
    expect(jumpOrderIn({ id: 'x', page: 'p1', step: 0 }, 'p1')).toBeNull()
    expect(toldIn([{ module: 'a.one', found: 'yes' }])).toBeNull()
  })
})

/* ------------------------------------------------------------ the tool */

let db: Database
let openness: Openness
let folders: string[]
let project: Project
let other: Project
let kehikko: number
let asked: { kehikko: number; ask: Record<string, unknown> }[]
let answer: Came | null
let jumps: Map<number, number>
let clock: number
let logged: string[]

const STEPS = [{ id: 'one', title: 'Sign in' }, { id: 'two', title: 'Share a link' }, { id: 'three', title: 'Cap the rate' }]

function aProject(name: string, epics: Record<string, unknown>): Project {
  const outer = mkdtempSync(join(tmpdir(), 'kehikko-jump-'))
  folders.push(outer)
  const folder = join(outer, name)
  mkdirSync(epicsDir(folder), { recursive: true })
  for (const [slug, epic] of Object.entries(epics)) writeFileSync(join(epicsDir(folder), `${slug}.json`), JSON.stringify(epic))
  const added = addProject(db, folder, name)
  if (!added.ok) throw new Error(added.why)
  return added.project
}

beforeEach(() => {
  db = open(':memory:')
  openness = new Openness()
  folders = []
  project = aProject('Kehikko', {
    share: { slug: 'share', title: 'Share links', steps: STEPS, parts: [{ id: 'auth', name: 'Sign-in' }, { id: 'ui', name: 'The page' }] },
    other: { slug: 'other', title: 'Other', steps: [] },
  })
  other = aProject('Paper', { thesis: { slug: 'thesis', title: 'Thesis', steps: [] } })
  kehikko = createCanvas(db, 'Main', project.id).id
  createCanvas(db, 'Wide', project.id)
  createCanvas(db, 'Draft', other.id)
  editCanvas(db, kehikko, { placements: [{ i: 'a.journeys', x: 0, y: 0, w: 6, h: 20 }, { i: 'a.flows', x: 6, y: 0, w: 6, h: 20 }] as Placement[] })
  setSubject(db, project.id, { epic: 'share' })
  openness.reported('page-1', kehikko)
  asked = []
  answer = { ok: true, why: '', told: [{ module: 'a.journeys', found: true, why: '' }, { module: 'a.flows', found: false, why: 'nothing here to walk to' }] }
  jumps = new Map()
  clock = 100_000
  logged = []
})
afterEach(() => {
  db.close()
  for (const folder of folders) rmSync(folder, { recursive: true, force: true })
})

const door = (): Door => ({
  db,
  which: () => openness.open(),
  watched: () => openness.every(),
  wake: () => {},
  epicsChanged: () => {},
  dispositionsChanged: () => {},
  seen: async () => [
    { id: 'a.journeys', name: 'Journeys', condition: 'ready' },
    { id: 'a.flows', name: 'Flows', condition: 'ready' },
  ],
  headers: {
    on: () => new Map(),
    press: async () => null,
    jump: async (k, ask) => {
      asked.push({ kehikko: k, ask })
      return answer
    },
  },
  jumps,
  now: () => clock,
  log: (line) => void logged.push(line),
})

const keyOf = (name: string) => listCanvases(db).find((c) => c.name === name)!.key!

describe('jump, the tool', () => {
  test('a step alone: sent to the page on screen with its title, and who followed is said', async () => {
    const done = await call('jump', { step: 3 }, door())
    expect(done.failed).toBe(false)
    expect(asked).toEqual([{ kehikko, ask: { step: 3, title: 'Cap the rate' } }])
    expect(done.text).toContain('Followed the step: Journeys (a.journeys)')
    expect(done.text).toContain('Told and did not follow: Flows (a.flows) — nothing here to walk to')
    expect(done.text).toContain('Moved to step 3 by an agent')
    expect(done.text).toContain('Go back')
    expect(logged).toEqual(['jump: an agent jumped the view to step 3 (Cap the rate)'])
  })

  test('each kind, by name: another project, its kehikko, an epic by title, parts by heading', async () => {
    await call('jump', { project: 'Paper', kehikko: 'Draft' }, door())
    expect(asked.at(-1)!.ask).toEqual({ project: other.id, kehikko: keyOf('Draft') })
    clock += JUMP_MIN_INTERVAL_MS
    await call('jump', { kehikko: 'wide' }, door())
    expect(asked.at(-1)!.ask).toEqual({ kehikko: keyOf('Wide') })
    clock += JUMP_MIN_INTERVAL_MS
    await call('jump', { epic: 'Other' }, door())
    expect(asked.at(-1)!.ask).toEqual({ epic: 'other' })
    clock += JUMP_MIN_INTERVAL_MS
    await call('jump', { parts: ['The page', 'auth'] }, door())
    expect(asked.at(-1)!.ask).toEqual({ parts: ['ui', 'auth'] })
    clock += JUMP_MIN_INTERVAL_MS
    await call('jump', { project: other.path }, door())
    expect(asked.at(-1)!.ask).toEqual({ project: other.id })
  })

  test('a space moved up from a part, with no epic record of its own, is a top-level space: by its id or name, with its children', async () => {
    /* `auth` was a part of share, moved up to the top: no epic file names it. */
    expect(editSpaces(project.path, { move: { path: ['share', 'auth'], parent: [] } }).path).toEqual(['auth'])
    expect(editSpaces(project.path, { create: { parent: ['auth'], name: 'Passkeys', id: 'passkeys', summary: 'Sign in with a passkey' } }).outcome).toBe('changed')
    const done = await call('jump', { epic: 'auth' }, door())
    expect(done.failed).toBe(false)
    expect(asked.at(-1)!.ask).toEqual({ epic: 'auth' })
    clock += JUMP_MIN_INTERVAL_MS
    await call('jump', { epic: 'Sign-in', parts: ['Passkeys'] }, door())
    expect(asked.at(-1)!.ask).toEqual({ epic: 'auth', parts: ['passkeys'] })
    clock += JUMP_MIN_INTERVAL_MS
    expect((await call('jump', { epic: 'nowhere' }, door())).text).toContain('has no top-level space nowhere')
  })

  test('Root, named as [] or "/", is reached like any space: sent as space [] with no epic or parts (#709)', async () => {
    const done = await call('jump', { space: [] }, door())
    expect(done.failed).toBe(false)
    expect(asked.at(-1)!.ask).toEqual({ space: [] })
    expect(done.text).toContain('Jumped the view to Root, the whole project')
    clock += JUMP_MIN_INTERVAL_MS
    await call('jump', { space: '/' }, door())
    expect(asked.at(-1)!.ask).toEqual({ space: [] })
    clock += JUMP_MIN_INTERVAL_MS
    expect((await call('jump', { space: [], step: 1 }, door())).text).toContain('name the space too')
  })

  test('the door writes nothing: no subject, kehikko or arrangement changes on the server', async () => {
    const before = { subject: readSubject(db, project.id), canvases: listCanvases(db), open: openness.open() }
    await call('jump', { project: 'Paper' }, door())
    expect(readSubject(db, project.id)).toEqual(before.subject)
    expect(listCanvases(db)).toEqual(before.canvases)
    expect(openness.open()).toEqual(before.open)
  })

  test('unknown targets are refused with what exists, and nothing is sent', async () => {
    expect((await call('jump', { project: 'Nope' }, door())).text).toContain('Its projects: Kehikko')
    expect((await call('jump', { kehikko: 'Nope' }, door())).text).toContain('Main (key ')
    expect((await call('jump', { epic: 'nope' }, door())).text).toContain('Its top-level spaces: ')
    expect((await call('jump', { parts: ['nope'] }, door())).text).toContain('Its direct sub-spaces: Sign-in (auth), The page (ui)')
    const step = await call('jump', { step: 9 }, door())
    expect(step.text).toContain('share has 3 steps, so there is no step 9')
    expect(step.text).toContain('3 Cap the rate')
    expect((await call('jump', {}, door())).text).toContain('needs somewhere to go')
    expect((await call('jump', { project: 'Paper', step: 1 }, door())).text).toContain('name the space too')
    expect(asked).toEqual([])
  })

  test('acts on the page on screen only: none open, nothing moves', async () => {
    openness.reported('page-1', null)
    const done = await call('jump', { step: 2 }, door())
    expect(done.failed).toBe(true)
    expect(done.text).toContain('Nothing moved.')
    answer = null
    openness.reported('page-1', kehikko)
    expect((await call('jump', { step: 2 }, door())).text).toContain('not listening')
  })

  test('paced: a second jump within the interval is refused before any page hears it', async () => {
    await call('jump', { step: 2 }, door())
    clock += JUMP_MIN_INTERVAL_MS - 1
    const again = await call('jump', { step: 3 }, door())
    expect(again.failed).toBe(true)
    expect(again.text).toContain('jumped a moment ago')
    expect(asked).toHaveLength(1)
    clock += 1
    expect((await call('jump', { step: 3 }, door())).failed).toBe(false)
  })

  test('a jump the page ignored is said as ignored and is not counted against the pace', async () => {
    answer = { ok: true, why: 'The person is already there, so nothing moved.', ignored: true }
    const done = await call('jump', { epic: 'share' }, door())
    expect(done.text).toStartWith('Ignored: ')
    expect(jumps.size).toBe(0)
  })

  test('the page’s own refusal is passed on', async () => {
    answer = { ok: false, why: 'This page does not hold that project, so nothing moved.' }
    expect((await call('jump', { project: 'Paper' }, door())).text).toContain('Nothing moved: This page does not hold')
  })
})
