import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'

import { EPIC_FILE, epicFolders, SPACE_FILE, treeSwitched } from '../server/base/hostTree.ts'
import { doingSaid } from '../server/base/loopStalls.ts'
import { SLOW_DISK_MS, takeSlowDisk, timedDisk } from '../server/base/slowDisk.ts'
import { oneReading, turnReads } from '../server/base/treeMemo.ts'
import { listEpics } from '../server/projects/holdings.ts'
import { editSpaces, migrateSpaces, spaceTree } from '../server/projects/spaces.ts'
import { migrateTree } from '../server/projects/treeMigration.ts'

/**
 * #611: a project with a few hundred spaces held the host's loop 15 s at a time. Listing its epics read, for every
 * epic, every space again (which spaces hold what, where each epic's folder is): epics × spaces reads on every
 * listing, and the orchestrator's view listed once per sub-space. Each of those reads is now made once per task
 * (`oneReading` in `treeMemo.ts`). Scratch projects only.
 */

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'big-tree-')))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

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

describe('a big tree of spaces', () => {
  test('a listing reads the tree once, not once per epic, and stays quick', () => {
    const dir = bigProject()
    turnReads()
    const started = performance.now()
    const listed = listEpics(dir)
    const listing = turnReads()
    const tree = spaceTree(dir)
    const walk = turnReads()
    const took = performance.now() - started
    expect(listed).toHaveLength(EPICS)
    expect(tree).toHaveLength(EPICS)
    /* Every whole-tree read once in a reading, however many epics asked for it. */
    expect(listing.size).toBeGreaterThan(0)
    for (const [key, times] of [...listing, ...walk]) expect({ key, times }).toEqual({ key, times: 1 })
    /* Before, this listing alone made some 30 000 reads; a bound that only a quadratic walk breaks. */
    expect(took).toBeLessThan(2_000)
  })

  test('the next reading reads again: what was edited by hand in between is seen', () => {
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

  test('a write by this host inside a reading is seen at once', () => {
    const dir = bigProject()
    oneReading(() => {
      expect(spaceTree(dir).some((node) => node.name === 'Brand new')).toBe(false)
      editSpaces(dir, { create: { parent: [], name: 'Brand new' } })
      expect(spaceTree(dir).some((node) => node.name === 'Brand new')).toBe(true)
    })
  })

  test('what a caller is given is its own copy', () => {
    const dir = bigProject()
    oneReading(() => {
      const one = epicFolders(dir)
      one.clear()
      expect(epicFolders(dir).size).toBe(EPICS)
    })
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
