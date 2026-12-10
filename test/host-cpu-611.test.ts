import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import * as fs from 'node:fs'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { chainOf, familyOf, type SpaceNode, type TrackerRow } from 'kehikot-module-protocol'
import { readSpaceHoldings, readSpacePlans } from 'kehikot-module-protocol/serve'

import { spaceStore } from '../server/base/spaceStore.ts'
import { settingsFile } from '../server/git/baseBranch.ts'
import { open } from '../server/projects/canvases.ts'
import { addProject, followProjects, forgetDescribed, listProjects, projectById, shareKehikot } from '../server/projects/projects.ts'

import { isParentSpace } from '../server/agents/orchestrator/orchestration.ts'
import { familyOnce, subSpacesShapeOf } from '../src/shared/orchestrator.ts'
import { owners } from '../server/base/callers.ts'
import { Headers } from '../server/page/headers.ts'
import { rowsById, rowIdentity } from '../server/trackers/reading.ts'

/**
 * #611, the second half: on a project of ~400 spaces and a 2,000-row tracker reading, the host used half a core
 * on ordinary requests. What each fix holds to, so the pattern cannot come back unseen. The before/after numbers are
 * in the pull request; these are the rules.
 */

describe('a page posting its headers again', () => {
  const items = (checked: boolean) => [
    { kind: 'toggle', id: 'wrap', label: 'Wrap', checked },
    { kind: 'run', id: 'go', label: 'Run' },
  ]

  test('a module whose list is the same text is not parsed again; one that moved is, and a bad one is still dropped', () => {
    const held = new Headers()
    const all = (flip: boolean) => Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`kehikot.m${i}`, i === 0 ? items(flip) : items(true)]))
    expect(held.posted('page', 1, 1, all(false))).toBeNull()
    const first = held.on(1, () => true)!
    expect(held.posted('page', 1, 2, all(true))).toBeNull()
    const second = held.on(1, () => true)!
    /* The nineteen that said the same are the very lists parsed before; the one that moved is new and says so. */
    for (let i = 1; i < 20; i++) expect(second.headers.get(`kehikot.m${i}`)).toBe(first.headers.get(`kehikot.m${i}`)!)
    expect(second.headers.get('kehikot.m0')).not.toBe(first.headers.get('kehikot.m0')!)
    expect(second.headers.get('kehikot.m0')![0]).toMatchObject({ kind: 'toggle', checked: true })
    /* A list that does not parse is dropped every time it is posted, whether it was posted before or not. */
    const bad = { 'kehikot.bad': [{ kind: 'nonsense' }], 'kehikot.m1': items(true) }
    held.posted('page', 1, 3, bad)
    held.posted('page', 1, 4, bad)
    expect([...held.on(1, () => true)!.headers.keys()]).toEqual(['kehikot.m1'])
  })

  test('a page forgotten forgets what was parsed for it', () => {
    const held = new Headers()
    held.posted('page', 1, 1, { 'kehikot.m0': items(true) })
    const one = held.on(1, () => true)!.headers.get('kehikot.m0')
    held.forget('page')
    held.posted('page', 1, 2, { 'kehikot.m0': items(true) })
    expect(held.on(1, () => true)!.headers.get('kehikot.m0')).not.toBe(one!)
  })

  test('twenty modules posted again a thousand times stay well under a millisecond a posting', () => {
    const held = new Headers()
    const all = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`kehikot.m${i}`, items(true)]))
    held.posted('page', 1, 0, all)
    const started = performance.now()
    for (let at = 1; at <= 1000; at++) held.posted('page', 1, at, all)
    expect((performance.now() - started) / 1000).toBeLessThan(1)
  })
})

describe('the tracker reading, asked about often', () => {
  const row = (number: number, extra: Partial<TrackerRow> = {}): TrackerRow =>
    ({ ref: `gh#${number}`, tracker: 'github', host: 'github.com', repo: 'acme/widgets', number, kind: 'issue', state: 'open', title: `Item ${number}`, url: '', labels: [], assignees: [], links: [], readAt: '2026-12-01T00:00:00.000Z', ...extra }) as TrackerRow

  test('its rows by identity are worked out once per set of rows, and again for a new set', () => {
    const rows = Array.from({ length: 2000 }, (_, i) => row(i + 1))
    const once = rowsById(rows)
    expect(rowsById(rows)).toBe(once)
    expect(once.get(rowIdentity(rows[41]!))).toBe(rows[41]!)
    const next = [...rows.slice(1), row(5000)]
    expect(rowsById(next)).not.toBe(once)
    expect(rowsById(next).has(rowIdentity(rows[0]!))).toBe(false)
  })

  test('two thousand rows asked about a thousand times cost what one index does', () => {
    const rows = Array.from({ length: 2000 }, (_, i) => row(i + 1))
    rowsById(rows)
    const started = performance.now()
    for (let n = 0; n < 1000; n++) rowsById(rows).get(rowIdentity(rows[n]!))
    expect(performance.now() - started).toBeLessThan(20)
  })
})

describe('the sampler telling processes apart', () => {
  test('twenty thousand processes under one parent are told apart in milliseconds, not quadratically', () => {
    const procs = Array.from({ length: 20_000 }, (_, i) => ({ pid: i + 2, ppid: 1, pgid: i + 2, name: 'proc' }))
    const started = performance.now()
    const owner = owners(procs, [{ module: 'kehikot.m', pid: 10, group: false }], 20)
    expect(performance.now() - started).toBeLessThan(100)
    expect(owner.get(10)).toBe('kehikot.m')
  })
})

describe('the tree of ~400 spaces asked about once per space', () => {
  /* 40 top-level spaces of 5 parts, half of the parts with 2 steps: 40 + 200 + 200 spaces. */
  const tree: SpaceNode[] = Array.from({ length: 40 }, (_, e) => ({
    id: `e${e}`,
    name: `Epic ${e}`,
    children: Array.from({ length: 5 }, (_, p) => ({
      id: `p${p}`,
      name: `Part ${p}`,
      children: p % 2 ? [] : Array.from({ length: 4 }, (_, s) => ({ id: `s${s}`, name: `Step ${s}`, children: [] })),
    })),
  })) as SpaceNode[]
  const every: string[][] = [[]]
  const walk = (nodes: readonly SpaceNode[], at: string[]) => nodes.forEach((one) => (every.push([...at, one.id]), walk(one.children, [...at, one.id])))
  walk(tree, [])
  const edges = [{ from: ['e0', 'p0'], to: ['e0', 'p1'] }, { from: ['e0', 'p1'], to: ['e0', 'p2'] }]

  test('whether each is a parent, its family and its shape say what the protocol says', () => {
    for (const ids of [...every, ['nope'], ['e0', 'nope']]) {
      const family = familyOf(tree, ids)
      expect(isParentSpace(tree, ids)).toBe(ids.length === 0 ? tree.length > 0 : family !== null && (ids.length === 1 || family.children.length > 0))
      expect(familyOnce(tree, ids)).toEqual(family)
      const chain = chainOf(tree, edges, ids, () => false)
      expect(subSpacesShapeOf(tree, edges, ids)).toBe(!chain || chain.order.length === 0 ? 'none' : chain.unconnected.length ? 'loose' : 'chain')
    }
  })

  test('asking all of them is not one copy of the tree per space (#611)', () => {
    isParentSpace(tree, ['e0'])
    subSpacesShapeOf(tree, edges, ['e0'])
    const started = performance.now()
    for (let n = 0; n < 10; n += 1) for (const ids of every) {
      isParentSpace(tree, ids)
      familyOnce(tree, ids)
      subSpacesShapeOf(tree, edges, ids)
    }
    /* Rooting the tree on every ask, as before, was ~4,400 copies of 440 spaces here: seconds. */
    expect(performance.now() - started).toBeLessThan(250)
  })
})

describe('a project described again and again (#625)', () => {
  let scratch: string
  let db: Database
  beforeEach(() => {
    scratch = mkdtempSync(join(tmpdir(), 'kehikko-611-described-'))
    db = open(':memory:')
  })
  afterEach(() => {
    db.close()
    rmSync(scratch, { recursive: true, force: true })
  })

  /** Every synchronous disk and process call the host could make while describing, counted. */
  const counting = () => {
    const spies = [
      spyOn(fs, 'readdirSync'),
      spyOn(fs, 'realpathSync'),
      spyOn(fs, 'readFileSync'),
      spyOn(fs, 'statSync'),
      spyOn(fs, 'existsSync'),
      spyOn(fs, 'lstatSync'),
      spyOn(Bun, 'spawnSync'),
      spyOn(Bun, 'spawn'),
    ]
    return {
      calls: () => spies.reduce((sum, one) => sum + one.mock.calls.length, 0),
      done: () => spies.forEach((one) => one.mockRestore()),
    }
  }
  const turn = () => new Promise((resolve) => setTimeout(resolve, 5))
  const until = async (ok: () => boolean) => {
    for (let n = 0; n < 200 && !ok(); n += 1) await turn()
    return ok()
  }
  /* The base branch set by hand, and heard: the folder's listening is live, and what was written before (the add's own
     writes: the project's id, its tree) has been heard too, since a watch tells in order. */
  const branchHeard = async (root: string, id: number, branch: string) => {
    const settings = settingsFile(root)!
    mkdirSync(dirname(settings), { recursive: true })
    writeFileSync(settings, JSON.stringify({ version: 1, baseBranch: branch }))
    return until(() => projectById(db, id)!.baseBranch === branch)
  }
  /* And told all of it: on a Mac one write can be told twice, the second a beat later (FSEvents gathers events for 50 ms
     and more on a busy machine), and a watch kept open hears that too and reads the folder again. Asked until a third of
     a second goes by with nothing read. */
  const quiet = async (id: number) => {
    const count = counting()
    try {
      let seen = -1
      for (let n = 0; n < 20 && count.calls() !== seen; n += 1) {
        seen = count.calls()
        await new Promise((resolve) => setTimeout(resolve, 300))
        projectById(db, id)
      }
    } finally {
      count.done()
    }
  }

  test('is read off the disk once, then not at all while the folder is unchanged: a copy each time', async () => {
    const root = join(scratch, 'p')
    mkdirSync(join(root, '.git'), { recursive: true })
    const added = addProject(db, root)
    if (!added.ok) throw new Error(added.why)
    const id = added.project.id
    /* Nothing of the add left to arrive and drop the description while this counts. */
    expect(await branchHeard(root, id, 'development')).toBe(true)
    await quiet(id)
    forgetDescribed()
    const count = counting()
    try {
      const one = projectById(db, id)!
      /* The first description reads the folder: the spies see the calls the module makes. */
      expect(count.calls()).toBeGreaterThan(0)
      const before = count.calls()
      /* A ten-second loop's worth of asking, and the five-second check for a moved folder, across turns of the
         loop: no disk, no process. */
      const marks = { mint: () => null, resolve: () => null }
      for (let n = 0; n < 5; n += 1) {
        for (let m = 0; m < 50; m += 1) projectById(db, id)
        listProjects(db)
        expect(followProjects(db, { marks })).toEqual([])
        await turn()
      }
      expect(count.calls()).toBe(before)
      const two = projectById(db, id)!
      expect(two).toEqual(one)
      expect(two).not.toBe(one)
      two.name = 'changed by a caller'
      expect(projectById(db, id)!.name).toBe(one.name)
    } finally {
      count.done()
    }
  })

  test('a change at the top of the folder is heard and read again', async () => {
    const root = join(scratch, 'p')
    mkdirSync(root)
    const added = addProject(db, root)
    if (!added.ok) throw new Error(added.why)
    const id = added.project.id
    expect(projectById(db, id)!.git).toBe(false)
    mkdirSync(join(root, '.git'))
    expect(await until(() => projectById(db, id)!.git)).toBe(true)
    rmSync(root, { recursive: true, force: true })
    expect(await until(() => projectById(db, id)!.missing)).toBe(true)
  })

  test('the store’s watch of .kehikot drops it for what it reads, and only that (step 6)', async () => {
    const root = join(scratch, 'k')
    mkdirSync(join(root, '.git'), { recursive: true })
    mkdirSync(join(root, '.kehikot', 'host'), { recursive: true })
    mkdirSync(join(root, '.kehikot', 'notes'), { recursive: true })
    const added = addProject(db, root)
    if (!added.ok) throw new Error(added.why)
    const id = added.project.id
    /* The settings, written by hand, are heard on the same watch the store listens to. */
    expect(await branchHeard(root, id, 'development')).toBe(true)
    await quiet(id)
    /* A module's own file is no input of a description: a burst of them reads nothing. */
    const count = counting()
    try {
      for (let n = 0; n < 5; n += 1) {
        writeFileSync(join(root, '.kehikot', 'notes', 'notes.json'), `{"n":${n}}`)
        await turn()
        projectById(db, id)
      }
      await turn()
      projectById(db, id)
      expect(count.calls()).toBe(0)
    } finally {
      count.done()
    }
    /* And heard after the burst too. */
    expect(await branchHeard(root, id, 'trunk')).toBe(true)
  })

  test('a writer here that changes what it read is seen in the same turn', () => {
    const root = join(scratch, 'q')
    mkdirSync(join(root, '.git'), { recursive: true })
    writeFileSync(join(root, '.gitignore'), 'node_modules\n')
    const added = addProject(db, root)
    if (!added.ok) throw new Error(added.why)
    const id = added.project.id
    const was = projectById(db, id)!.shared
    expect(shareKehikot(db, id, !was).ok).toBe(true)
    expect(projectById(db, id)!.shared).toBe(!was)
    expect(shareKehikot(db, id, was).ok).toBe(true)
    expect(projectById(db, id)!.shared).toBe(was)
  })
})

describe('the plans and holdings under a space', () => {
  let root: string
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'kehikko-611-under-'))
    for (const ids of [['a'], ['a', 'b'], ['a', 'b', 'c'], ['d']]) {
      const dir = join(root, '.kehikot', ...ids.flatMap((id) => ['spaces', id]))
      mkdirSync(join(dir, 'modules', 'board'), { recursive: true })
      writeFileSync(join(dir, 'modules', 'board', 'steps.json'), JSON.stringify({ version: 1, plan: { phases: [], steps: [] }, own: { done: `When ${ids.join('/')} ships` } }))
      writeFileSync(join(dir, 'modules', 'board', 'parts.json'), JSON.stringify({ documents: [`${ids.join('-')}.md`], refs: [`#${ids.length}`] }))
    }
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  test('say what the protocol’s walk of the disk says, from the store', () => {
    expect(readSpacePlans(root, ['a']).length).toBe(3)
    expect(readSpaceHoldings(root, ['a']).length).toBe(3)
    for (const from of [[], ['a'], ['a', 'b'], ['d'], ['nope']]) {
      expect(spaceStore.plansUnder(root, from)).toEqual(readSpacePlans(root, from))
      expect(spaceStore.holdingsUnder(root, from)).toEqual(readSpaceHoldings(root, from))
    }
  })
})
