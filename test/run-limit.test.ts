import { afterEach, beforeEach, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { ORCHESTRATOR_SETTINGS } from 'kehikot-module-protocol'

import type { Orchestration } from '../server/agents/orchestrator/orchestration.ts'
import type { Plannings } from '../server/agents/orchestrator/planning.ts'
import { orchestratorDesk } from '../server/agents/orchestrator/routes.ts'
import { ParentStore } from '../server/agents/orchestrator/store.ts'
import { open } from '../server/projects/canvases.ts'
import { addProject, projectById, type Project } from '../server/projects/projects.ts'
import { parentChange, type ParentChange } from '../src/shared/orchestrator.ts'
import { STARTS_MOST, STARTS_WORDS } from '../src/shared/serviceCalls.ts'
import { parentCountRead, startsCountRead } from '../src/shared/countRead.ts'

/*
 * #741: the person raised "at work at once" from 10 to 30 and the page showed 30, but the queue still checked 10. The
 * protocol's bound was 10 and the page clamped what was typed to it without a word. The bound is now 100 (protocol
 * 2.164.0), the page refuses a number past it in words, the queue reads the one value the page shows, and a change of
 * the limits has the watcher look at once, so a raised limit drains the queue.
 */

let db: Database
let folder: string
let project: Project

beforeEach(() => {
  db = open(':memory:')
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'run-limit-')))
  const added = addProject(db, folder, 'thesis')
  if (!added.ok) throw new Error(added.why)
  project = projectById(db, added.project.id)!
})

afterEach(() => {
  db.close()
  rmSync(folder, { recursive: true, force: true })
})

test('the bounds: at work up to 100, starts an hour up to 300, the same for agents starting agents', () => {
  expect(ORCHESTRATOR_SETTINGS.atWork.max).toBe(100)
  expect(ORCHESTRATOR_SETTINGS.startsAnHour.max).toBe(300)
  /* No cap at 10 anywhere: agents starting agents count the same conversations at work, so take the same bounds. */
  expect([STARTS_MOST.running.max, STARTS_MOST.hour.max]).toEqual([ORCHESTRATOR_SETTINGS.atWork.max, ORCHESTRATOR_SETTINGS.startsAnHour.max])
  expect(STARTS_WORDS.countAbout('running')).toBe('In each project. 1 to 100; 4 unless you change it.')
})

test('agents starting agents: typed inside the bounds is taken, past them refused in words, no number put back silently', () => {
  for (const [text, value] of [['3', 3], ['2.6', 3], [' 5 ', 5], ['1e1', 10], ['100', 100]] as const) expect(startsCountRead('running', text)).toEqual({ ok: true, value })
  expect(startsCountRead('running', '101')).toEqual({ ok: false, why: 'Started by agents, at work at once: 101 is more than 100, the most Kehikot allows. It is still what it was.' })
  expect(startsCountRead('hour', '301')).toEqual({ ok: false, why: 'Started by agents in an hour: 301 is more than 300, the most Kehikot allows. It is still what it was.' })
  expect(startsCountRead('hour', '-4')).toMatchObject({ ok: false, why: expect.stringContaining('less than 1') })
  for (const text of ['', ' ', 'ten', 'NaN', 'Infinity', '5; 6']) expect(startsCountRead('running', text)).toEqual({ ok: false, why: null })
})

test('what is typed: inside the bounds is taken, past them refused in words naming the bound, no number put back silently', () => {
  expect(parentCountRead('atWork', '30')).toEqual({ ok: true, value: 30 })
  expect(parentCountRead('atWork', ' 100 ')).toEqual({ ok: true, value: 100 })
  expect(parentCountRead('atWork', '2.6')).toEqual({ ok: true, value: 3 })
  expect(parentCountRead('atWork', '101')).toEqual({ ok: false, why: 'At work at once: 101 is more than 100, the most Kehikot allows. It is still what it was.' })
  expect(parentCountRead('atWork', '0')).toMatchObject({ ok: false, why: expect.stringContaining('less than 1') })
  expect(parentCountRead('startsAnHour', '301')).toMatchObject({ ok: false, why: expect.stringContaining('more than 300') })
  expect(parentCountRead('depth', '4')).toMatchObject({ ok: false, why: expect.stringContaining('more than 3') })
  for (const text of ['', ' ', 'ten', 'NaN', 'Infinity']) expect(parentCountRead('atWork', text)).toEqual({ ok: false, why: null })
})

test('the route takes 30 and 100 and refuses 101; what is saved is what the queue reads', () => {
  expect(parentChange({ atWork: 30 })).toEqual({ ok: true, change: { atWork: 30 } })
  expect(parentChange({ atWork: 100, startsAnHour: 300 })).toEqual({ ok: true, change: { atWork: 100, startsAnHour: 300 } })
  expect(parentChange({ atWork: 101 })).toEqual({ ok: false, why: 'atWork is a whole number from 1 to 100.' })
  /* One store, one row per project: the settings page and the limits a start is held to both read `settings`. */
  const store = new ParentStore(db)
  store.setSettings(project.id, { atWork: 30 })
  expect(store.settings(project.id)).toMatchObject({ atWork: 30, startsAnHour: 8, depth: 2 })
})

test('a change of the limits has the watcher look at once; a refused one does not', async () => {
  const configured: ParentChange[] = []
  const looked: number[] = []
  const empty = { settings: { atWork: 3, startsAnHour: 8, depth: 2, answersForMe: false }, never: false, parents: [] }
  const orchestration = { view: () => empty, configure: (_p: Project, change: ParentChange) => (configured.push(change), { ok: true }) } as unknown as Orchestration
  const planning = { of: () => [] } as unknown as Plannings
  const desk = orchestratorDesk({ db, orchestration, planning, limitsChanged: (id) => looked.push(id) })
  const post = async (body: unknown) => {
    const url = new URL('http://127.0.0.1/host/orchestrator/settings')
    const response = await desk.route(new Request(url, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }), url)
    return { status: response!.status, body: (await response!.json()) as { ok?: boolean; why?: string } }
  }
  expect(await post({ project: project.id, atWork: 30 })).toMatchObject({ status: 200, body: { ok: true } })
  expect(configured).toEqual([{ atWork: 30 }])
  expect(looked).toEqual([project.id])
  expect(await post({ project: project.id, atWork: 101 })).toMatchObject({ status: 400, body: { ok: false } })
  expect(configured).toHaveLength(1)
  expect(looked).toEqual([project.id])
})
