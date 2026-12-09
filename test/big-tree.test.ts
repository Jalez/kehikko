import * as fs from 'node:fs'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { afterAll, afterEach, describe, expect, spyOn, test } from 'bun:test'

import { EPIC_FILE, epicFolders, SPACE_FILE, treeSwitched } from '../server/base/hostTree.ts'
import { doingSaid } from '../server/base/loopStalls.ts'
import { SLOW_DISK_MS, takeSlowDisk, timedDisk } from '../server/base/slowDisk.ts'
import { spaceStore, storeReads } from '../server/base/spaceStore.ts'
import { listEpics } from '../server/projects/holdings.ts'
import { editSpaces, migrateSpaces, spaceTree } from '../server/projects/spaces.ts'
import { migrateTree } from '../server/projects/treeMigration.ts'

/**
 * #611: a project with a few hundred spaces held the host's loop 15 s at a time. Listing its epics read, for every
 * epic, every space again (which spaces hold what, where each epic's folder is): epics × spaces reads on every
 * listing, and the orchestrator's view listed once per sub-space. The tree is one store in memory now
 * (`spaceStore.ts`): a project not kept is read ONCE per listing, a kept one not at all. Scratch projects only.
 */

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'big-tree-')))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))
afterEach(() => spaceStore.clear())

const EPICS = 40
const PARTS = 5

/** A project on the tree with `EPICS` epics of `PARTS` parts each: 240 spaces, as #611's project had hundreds. */
function bigProject(): string {
  const dir = join(scratch, `p${Math.random().toString(36).slice(2)}`)
  const epics = join(dir, '.kehikot', 'host', 'epics')
  mkdirSync(epics, { recursive: true })
  for (let e = 0; e < EPICS; e++) {
    const parts = Array.from({ length: PARTS }, (_, p) => ({ id: `p${p}`, name: `Part ${p}` }))
    writeFileSync(join(epics, `e${e}.json`), `${JSON.stringify({ slug: `e${e}`, title: `Epic ${e}`, parts }, null, 2)}\n`)
  }
  for (const module of ['notes', 'flows', 'journeys']) {
    mkdirSync(join(dir, '.kehikot', module), { recursive: true })
    writeFileSync(join(dir, '.kehikot', module, 'data.json'), '{}\n')
  }
  migrateSpaces(dir, () => {}, '2026-12-09')
  expect(migrateTree(dir, () => {}, '2026-12-09', 'big').outcome).toBe('moved')
  expect(treeSwitched(dir)).toBe(true)
  return dir
}

/** Every synchronous look at a file or folder under a project's space folders while `work` runs. */
function spaceFileReads(dir: string, work: () => void): string[] {
  const under = join(dir, '.kehikot', 'spaces') + sep
  const seen: string[] = []
  const spies = (['readFileSync', 'readdirSync', 'statSync', 'lstatSync', 'existsSync', 'realpathSync'] as const).map((name) => {
    const real = fs[name] as (...args: unknown[]) => unknown
    return spyOn(fs, name).mockImplementation(((...args: unknown[]) => {
      if (typeof args[0] === 'string' && args[0].startsWith(under)) seen.push(`${name} ${args[0]}`)
      return real(...args)
    }) as never)
  })
  try {
    work()
  } finally {
    for (const spy of spies) spy.mockRestore()
  }
  return seen
}

describe('a big tree of spaces', () => {
  test('a project not kept is read once per listing, never once per epic, and stays quick', () => {
    const dir = bigProject()
    const before = storeReads.snapshots
    const started = performance.now()
    const listed = listEpics(dir)
    const tree = spaceTree(dir)
    const took = performance.now() - started
    expect(listed).toHaveLength(EPICS)
    expect(tree).toHaveLength(EPICS)
    /* One snapshot for the listing and one for the walk of the tree, however many epics asked inside each. Before #615
       this was some 30 000 reads; #615 made it one per kind of read per reading. */
    expect(storeReads.snapshots - before).toBe(2)
    expect(took).toBeLessThan(2_000)
  })

  test('a kept project is listed and walked with no look at any space file at all', async () => {
    const dir = bigProject()
    await spaceStore.load(dir)
    /* The first computation of a version reads the old flat module files (`.kehikot/<m>/parts.json`, not the tree);
       every read after it is the hot path. */
    listEpics(dir)
    spaceTree(dir)
    const reads = spaceFileReads(dir, () => {
      expect(listEpics(dir)).toHaveLength(EPICS)
      expect(spaceTree(dir)).toHaveLength(EPICS)
      expect(epicFolders(dir).size).toBe(EPICS)
    })
    expect(reads).toEqual([])
  })

  test('a write by this host is seen at once, with no read', async () => {
    const dir = bigProject()
    await spaceStore.load(dir)
    expect(spaceTree(dir).some((node) => node.name === 'Brand new')).toBe(false)
    editSpaces(dir, { create: { parent: [], name: 'Brand new' } })
    const reads = spaceFileReads(dir, () => expect(spaceTree(dir).some((node) => node.name === 'Brand new')).toBe(true))
    expect(reads).toEqual([])
  })

  test('a hand edit of a project not kept is seen by the next listing', () => {
    const dir = bigProject()
    const before = epicFolders(dir)
    /* As a person or another program would: an epic's record, and a space's, rewritten by hand outside this process. */
    const folder = before.get('e0')!
    const epic = join(folder, EPIC_FILE)
    writeFileSync(epic, `${JSON.stringify({ ...JSON.parse(readFileSync(epic, 'utf8')), title: 'Retitled by hand' })}\n`)
    const space = join(before.get('e1')!, SPACE_FILE)
    writeFileSync(space, `${JSON.stringify({ ...JSON.parse(readFileSync(space, 'utf8')), deleted: Date.now() })}\n`)
    expect(listEpics(dir).find((one) => one.slug === 'e0')?.title).toBe('Retitled by hand')
    expect(spaceTree(dir).find((node) => node.id === 'e0')?.name).toBe('Retitled by hand')
    expect(spaceTree(dir).some((node) => node.id === 'e1')).toBe(false)
  })

  test('what a caller is given is its own copy', async () => {
    const dir = bigProject()
    await spaceStore.load(dir)
    const one = epicFolders(dir)
    one.clear()
    expect(epicFolders(dir).size).toBe(EPICS)
    const tree = spaceTree(dir)
    tree.length = 0
    expect(spaceTree(dir)).toHaveLength(EPICS)
    const listed = listEpics(dir)
    listed[0]!.title = 'changed by a caller'
    expect(listEpics(dir)[0]!.title).not.toBe('changed by a caller')
  })
})

describe('slow disk work in the stall line', () => {
  test('a synchronous read over a second is named with its path; a quick one is not', () => {
    takeSlowDisk()
    let clock = 0
    const now = () => clock
    timedDisk('a listing of the epics', '/p/quick', () => (clock += 20), now)
    timedDisk('a read of tree', '/p/slow', () => (clock += SLOW_DISK_MS + 500), now)
    const slow = takeSlowDisk()
    expect(slow).toEqual([{ what: 'a read of tree', path: '/p/slow', ms: SLOW_DISK_MS + 500 }])
    expect(doingSaid('a reason', null, [], slow)).toBe(`“a reason”, slow disk work: a read of tree of /p/slow ${SLOW_DISK_MS + 500} ms`)
    /* Taken once: the next line does not say it again. */
    expect(takeSlowDisk()).toEqual([])
  })
})
