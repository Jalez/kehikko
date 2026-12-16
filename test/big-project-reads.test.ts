import * as fs from 'node:fs'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test'
import { Database } from 'bun:sqlite'

import { generateBigProject, type BigProject } from '../dev/big-project.ts'
import { spaceStore, storeReads } from '../server/base/spaceStore.ts'
import { listEpicsView, readStepsAnswer } from '../server/projects/holdings.ts'
import { planStepsOf, plansOf, readSpaceStates } from '../server/projects/spaceStates.ts'
import { SpacePlanKeys } from '../server/projects/spacePlanKeys.ts'
import { readSpaceSteps } from '../server/projects/spaceSteps.ts'
import { spaceTreeView } from '../server/projects/spaces.ts'
import { allPlans } from '../server/projects/treeReaders.ts'

/**
 * What the host reads per request does not grow with the project (big-projects). On a project of hundreds of spaces
 * every read the page and the modules make again — an epic's steps, a space's steps, the listing, the tree, every plan,
 * the spaces' links and states — makes no view again, copies nothing whole, reads no file and asks the database a
 * number of questions that does not grow with the epics. Each of those once grew: a whole copy of every plan per epic
 * per read (a second of the loop a minute), a database question per step of every plan. `dev/big-project-bench.ts`
 * measures the same over HTTP. Scratch projects only.
 */

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'big-project-reads-')))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

let n = 0
const made = (epics: number, spaces: number): BigProject => generateBigProject(join(scratch, `p${n++}`), { epics, spaces, trackerMb: 0.05, steps: 6 })

/** Every read a page or module makes of a project's spaces and steps, as the routes make it. */
async function everyRead(project: BigProject, db: Database): Promise<void> {
  const dir = project.dir
  for (const epic of project.epics) {
    readStepsAnswer(dir, epic)
    readSpaceSteps(dir, [epic])
    planStepsOf(dir, epic)
  }
  readSpaceSteps(dir, project.deepest[0]!)
  listEpicsView(dir)
  allPlans(dir)
  const tree = spaceTreeView(dir)
  plansOf(db, { path: dir, uid: 'u1' }, tree, (module) => module)
  await readSpaceStates({ db, project: { id: 1, path: dir, uid: 'u1' }, entries: [], nameOf: (module) => module }, [project.epics[0]!])
}

/** What `work` did: views made, whole copies, synchronous reads under the project, and database questions. */
async function counted(project: BigProject, db: Database, work: () => Promise<void>) {
  const views = storeReads.views
  const clones = spyOn(globalThis, 'structuredClone')
  const under = project.dir + sep
  const reads: string[] = []
  const spies = (['readFileSync', 'readdirSync', 'statSync', 'lstatSync', 'existsSync'] as const).map((name) => {
    const real = fs[name] as (...args: unknown[]) => unknown
    return spyOn(fs, name).mockImplementation(((...args: unknown[]) => {
      if (typeof args[0] === 'string' && args[0].startsWith(under)) reads.push(`${name} ${args[0]}`)
      return real(...args)
    }) as never)
  })
  const query = spyOn(db, 'query')
  try {
    await work()
    return { views: storeReads.views - views, clones: clones.mock.calls.length, reads, queries: query.mock.calls.length }
  } finally {
    clones.mockRestore()
    query.mockRestore()
    for (const spy of spies) spy.mockRestore()
  }
}

describe('a read does not grow with the project', () => {
  let small: BigProject
  let big: BigProject
  beforeAll(async () => {
    small = made(10, 50)
    big = made(80, 400)
    await spaceStore.load(small.dir)
    await spaceStore.load(big.dir)
  })
  afterAll(() => spaceStore.clear())

  test('every read again makes no view, copies nothing whole and reads no file', async () => {
    const db = new Database(':memory:')
    await everyRead(big, db)
    const again = await counted(big, db, () => everyRead(big, db))
    expect(again.views).toBe(0)
    expect(again.clones).toBe(0)
    expect(again.reads).toEqual([])
  })

  test('an answer read again is the same answer, shared', () => {
    const epic = big.epics[3]!
    expect(readStepsAnswer(big.dir, epic)).toBe(readStepsAnswer(big.dir, epic))
    expect(readSpaceSteps(big.dir, [epic])).toBe(readSpaceSteps(big.dir, [epic]))
    expect(allPlans(big.dir)).toBe(allPlans(big.dir))
    expect(listEpicsView(big.dir)).toBe(listEpicsView(big.dir))
    expect(readStepsAnswer(big.dir, epic)?.steps).toHaveLength(6)
  })

  test('the database is asked as often on a project of 80 epics as on one of 10', async () => {
    const asked = async (project: BigProject) => {
      const db = new Database(':memory:')
      await everyRead(project, db)
      return (await counted(project, db, async () => {
        plansOf(db, { path: project.dir, uid: 'u1' }, spaceTreeView(project.dir), (module) => module)
        await readSpaceStates({ db, project: { id: 1, path: project.dir, uid: 'u1' }, entries: [], nameOf: (module) => module }, [project.epics[0]!])
      })).queries
    }
    expect(await asked(big)).toBe(await asked(small))
  })

  test('a change is seen by the next read, and the reads after it make nothing again', async () => {
    const db = new Database(':memory:')
    const epic = big.epics[5]!
    await everyRead(big, db)
    const was = readStepsAnswer(big.dir, epic)
    const { writeSpacePlan } = await import('kehikot-module-protocol/serve')
    /* Told as this host's own writers tell it (`writeAtomic`); a module's write is heard, and patched the same way. */
    const written = writeSpacePlan(big.dir, 'kehikot.journeys', [epic], { phases: [], steps: [{ id: 'only', title: 'The one step left' }] })!
    spaceStore.wrote(written.file, fs.readFileSync(written.file, 'utf8'))
    const now = readStepsAnswer(big.dir, epic)
    expect(now).not.toBe(was)
    expect((now?.steps as { title: string }[]).map((one) => one.title)).toEqual(['The one step left'])
    await everyRead(big, db)
    expect((await counted(big, db, () => everyRead(big, db))).views).toBe(0)
  })
})

describe('the plan keys kept per project', () => {
  const step = { module: 'kehikot.plans', epic: 'auth', id: 'wire' }

  test('a key set, moved or removed is what the next read says, through any reader', () => {
    const db = new Database(':memory:')
    db.exec("create table projects (id integer primary key, path text, uid text); insert into projects (path, uid) values ('/p', 'p');")
    const one = new SpacePlanKeys(db, () => 1)
    expect(one.get('p', step)).toBeNull()
    one.set('p', step, ['auth', 'wire'])
    expect(new SpacePlanKeys(db).get('p', step)).toEqual(['auth', 'wire'])
    one.follow('/p', { moved: { from: ['auth'], to: ['login'] } })
    expect(new SpacePlanKeys(db).get('p', step)).toEqual(['login', 'wire'])
    one.follow('/p', { removed: ['login'] })
    expect(new SpacePlanKeys(db).get('p', step)).toBeNull()
  })
})

describe('an answer is held to its shape whenever it is a different answer', () => {
  const row = (state: string) => ({ space: ['a'], state, why: '', watched: 0, parent: null, finished: false, turn: null, turnWhy: '' })
  const states = (state: string) => ({ states: [row(state)], root: { parent: null }, steps: [] })

  test('an answer worked out afresh is checked again when it changes, and a wrong one is refused every time', async () => {
    const { nothingToShow } = await import('../server/answers/answers.ts')
    const good = states('idle')
    expect(nothingToShow('spaces.states', good).ok).toBe(true)
    /* The same object, changed in place: a different text, so checked again and refused. */
    ;(good.states[0] as { state: string }).state = 'not-a-state'
    expect(nothingToShow('spaces.states', good).ok).toBe(false)
    expect(nothingToShow('spaces.states', states('not-a-state')).ok).toBe(false)
    expect(nothingToShow('spaces.states', states('idle')).ok).toBe(true)
  })

  test('the answers asked again and again with the same content are shaped once per content: steps.status, spaces.runs, tracker.get', async () => {
    const { nothingToShow } = await import('../server/answers/answers.ts')
    const status = (turn: string) => ({ steps: [{ module: 'kehikot.journeys', id: 'one', turn, why: '', runs: [], refs: [{ ref: 'gh#1', state: 'open' }] }] })
    const first = nothingToShow('steps.status', status('you'))
    expect(first.ok).toBe(true)
    /* Worked out afresh, the same content: the same parsed answer, not a second walk of the schema. */
    expect((nothingToShow('steps.status', status('you')) as { data: unknown }).data).toBe((first as { data: unknown }).data)
    /* A different content is shaped again, and a step that does not fit is dropped as the protocol drops it. */
    const other = nothingToShow('steps.status', status('agent'))
    expect(other.ok && other.data).not.toBe((first as { data: unknown }).data)
    expect((nothingToShow('steps.status', status('not-a-turn')) as { data: { steps: unknown[] } }).data.steps).toEqual([])
  })

  test('a view kept per version is checked once per version: the next version is checked again', async () => {
    const { nothingToShow } = await import('../server/answers/answers.ts')
    const project = made(2, 4)
    await spaceStore.load(project.dir)
    const epic = project.epics[0]!
    const first = readStepsAnswer(project.dir, epic)!
    const said = nothingToShow('steps.list', first)
    /* Shaped once: the same parsed answer, not a second walk of the schema. */
    expect(said.ok && said.data).toBe((nothingToShow('steps.list', first) as { data: unknown }).data)
    const written = (await import('kehikot-module-protocol/serve')).writeSpacePlan(project.dir, 'kehikot.journeys', [epic], { phases: [], steps: [{ id: 'new', title: 'A new step' }] })!
    spaceStore.wrote(written.file, fs.readFileSync(written.file, 'utf8'))
    const next = readStepsAnswer(project.dir, epic)!
    expect(next).not.toBe(first)
    const again = nothingToShow('steps.list', next)
    expect(again.ok && again.data).not.toBe(said.ok && said.data)
    expect(again.ok && (again.data as { steps: { title: string }[] }).steps.map((one) => one.title)).toEqual(['A new step'])
  })
})
