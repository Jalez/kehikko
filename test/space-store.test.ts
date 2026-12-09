import * as fs from 'node:fs'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import * as fsp from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'

import { readSpaceHoldings, readSpacePlans, spaceFoldersUnder } from 'kehikot-module-protocol/serve'

import { readTreeFolders } from '../server/base/hostTree.ts'
import { folderWatch } from '../server/base/kehikotEvents.ts'
import { EVENTS_STORM, READING_SHELF, placeOf, spaceStore, storeReads } from '../server/base/spaceStore.ts'
import { SHELF } from '../server/trackers/shelf.ts'
import { treeOfRecords } from '../server/base/treeRecords.ts'
import { listEpics } from '../server/projects/holdings.ts'
import { spaceTree, spaceTreeView } from '../server/projects/spaces.ts'
import { allHoldings, allPlans } from '../server/projects/treeReaders.ts'

/**
 * THE tree of spaces in memory (`server/base/spaceStore.ts`), replacing the stopgaps of #607 and #615: one store per
 * project, loaded once asynchronously, patched by this host's writes and by what the watch of `.kehikot/` hears,
 * and every derived view made once per version. Scratch projects only; the watch is a stand-in the tests drive.
 */

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'space-store-')))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

/** The stand-in watch: what each project's listener is told, by the test. */
const listeners = new Map<string, (name: string | null) => void>()
const realStart = folderWatch.start
beforeEach(() => {
  folderWatch.start = (dir, heard) => {
    listeners.set(dir, heard)
    return { close: () => listeners.delete(dir) }
  }
})
afterEach(() => {
  spaceStore.clear()
  folderWatch.start = realStart
  listeners.clear()
})

const hear = (root: string, name: string | null) => listeners.get(join(root, '.kehikot'))!(name)

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`
function put(path: string, text: string): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, text)
}

/** A project on the tree, written as the folders keep it: `epics` top-level spaces of `parts` parts, each part holding a module's file. */
function project(epics: number, parts: number): string {
  const dir = join(scratch, `p${Math.random().toString(36).slice(2)}`)
  const base = join(dir, '.kehikot')
  const order = Array.from({ length: epics }, (_, e) => `e${e}`)
  put(join(base, 'modules', 'host', 'space.json'), json({ version: 1, migrated: '2026-12-09', order }))
  for (const epic of order) {
    const ids = Array.from({ length: parts }, (_, p) => `p${p}`)
    const at = join(base, 'spaces', epic)
    put(join(at, 'modules', 'host', 'space.json'), json({ version: 1, name: `Epic ${epic}`, order: ids }))
    put(join(at, 'modules', 'host', 'epic.json'), json({ slug: epic, title: `Epic ${epic}`, parts: ids.map((id) => ({ id, name: `Part ${id}` })) }))
    for (const part of ids) {
      const here = join(at, 'spaces', part)
      put(join(here, 'modules', 'host', 'space.json'), json({ version: 1, name: `Part ${part}`, order: [] }))
      put(join(here, 'modules', 'notes', 'parts.json'), json({ version: 1, documents: [`docs/${epic}-${part}.md`], refs: [`#${part}`] }))
      put(join(here, 'modules', 'notes', 'steps.json'), json({ version: 1, module: 'kehikot.notes', plan: { phases: [], steps: [{ id: 's1', title: 'One' }] } }))
    }
  }
  return dir
}

/** Wait until the store has read everything heard so far. */
async function settle(root: string): Promise<void> {
  await spaceStore.settled(root)
}

describe('the store reads what the protocol reads', () => {
  test('the folders, every holding and every plan are what the protocol’s own readers say, junk included', async () => {
    const dir = project(3, 3)
    const base = join(dir, '.kehikot')
    /* Junk the protocol's walk and readers skip: a dot folder, a name no id, a file where a space would be, a link out,
       a module file that is no object, one with nothing usable, a module name that is none. */
    mkdirSync(join(base, 'spaces', '.hidden', 'modules'), { recursive: true })
    mkdirSync(join(base, 'spaces', 'Not An Id'), { recursive: true })
    writeFileSync(join(base, 'spaces', 'e0', 'spaces', 'stray'), 'a file')
    const outside = join(scratch, `outside-${Math.random().toString(36).slice(2)}`)
    put(join(outside, 'parts.json'), json({ documents: ['x.md'], refs: ['#9'] }))
    mkdirSync(join(base, 'spaces', 'e1', 'modules', 'linked'), { recursive: true })
    symlinkSync(join(outside, 'parts.json'), join(base, 'spaces', 'e1', 'modules', 'linked', 'parts.json'))
    put(join(base, 'spaces', 'e2', 'modules', 'paper', 'parts.json'), '[1, 2]')
    put(join(base, 'spaces', 'e2', 'modules', 'board', 'parts.json'), json({ documents: [42, '../out.md'], refs: [''] }))
    put(join(base, 'spaces', 'e2', 'modules', 'Bad Name', 'parts.json'), json({ refs: ['#1'] }))
    put(join(base, 'modules', 'notes', 'steps.json'), json({ version: 1, module: 'kehikot.other', plan: { phases: [], steps: [] }, own: { done: 'When it ships' } }))

    await spaceStore.load(dir)
    expect(spaceStore.found(dir).map((one) => one.ids)).toEqual(spaceFoldersUnder(base, []).map((one) => one.ids))
    expect(spaceStore.holdings(dir)).toEqual(readSpaceHoldings(dir))
    expect(spaceStore.plans(dir)).toEqual(readSpacePlans(dir))
    /* A subtree's plans (#611): what the protocol's walk of that subtree reads, without the walk. */
    for (const from of [[], ['e0'], ['e0', 'p0'], ['e2'], ['nope']]) expect(spaceStore.plansUnder(dir, from)).toEqual(readSpacePlans(dir, from))
    expect(spaceStore.folders(dir)).toEqual(treeOfRecords(spaceFoldersUnder(base, []).map((one) => ({ ids: one.ids, raw: JSON.parse(readFileSync(join(one.dir, 'modules', 'host', 'space.json'), 'utf8')) }))))
    /* And a project read for one computation reads the same. */
    spaceStore.clear()
    expect(readTreeFolders(base)).toEqual(spaceStore.folders(dir))
  })

  test('a path under .kehikot/ is placed: a kept file, a space folder, anything else, or ignored', () => {
    expect(placeOf('spaces/a/spaces/b/modules/host/space.json')).toEqual({ kind: 'file', ids: ['a', 'b'], module: 'host', file: 'space.json' })
    expect(placeOf('modules/notes/parts.json')).toEqual({ kind: 'file', ids: [], module: 'notes', file: 'parts.json' })
    expect(placeOf('spaces/a')).toEqual({ kind: 'space', ids: ['a'] })
    expect(placeOf('spaces/a/modules/notes')).toEqual({ kind: 'space', ids: ['a'] })
    expect(placeOf('spaces/a/modules/host/trackers.json')).toEqual({ kind: 'other' })
    /* A view derived per version reads these besides what is kept: a flat module's holdings and plans, Journeys' record, the host's own files. */
    expect(placeOf('notes/steps.json')).toEqual({ kind: 'other' })
    expect(placeOf('notes/parts.json')).toEqual({ kind: 'other' })
    expect(placeOf('journeys/journeys.json')).toEqual({ kind: 'other' })
    expect(placeOf('host/epics/e1.json')).toEqual({ kind: 'other' })
    expect(placeOf('kehikko/state/e1.json')).toEqual({ kind: 'other' })
    expect(placeOf('modules/host/space-links.json')).toEqual({ kind: 'other' })
    expect(placeOf('notes')).toEqual({ kind: 'other' })
    /* No view reads these (#611): the tracker reading, and a module's own files anywhere. */
    expect(placeOf('modules/host/tracker-reading.json')).toEqual({ kind: 'unread' })
    expect(placeOf('host/tracker-reading.json')).toEqual({ kind: 'unread' })
    /* The reading's shelf (#620): a folder of shards, spelled where the shelf is. */
    expect(READING_SHELF).toBe(SHELF)
    expect(placeOf(`modules/host/${SHELF}/index.json`)).toEqual({ kind: 'unread' })
    expect(placeOf(`modules/host/${SHELF}/gh-jalez-kehikko-3.json`)).toEqual({ kind: 'unread' })
    expect(placeOf('notes/notes.json')).toEqual({ kind: 'unread' })
    expect(placeOf('paper/e1/chapter-2.md')).toEqual({ kind: 'unread' })
    expect(placeOf('spaces/a/modules/notes/history/h-1.json')).toEqual({ kind: 'unread' })
    expect(placeOf('spaces/a/modules/notes/notes.json')).toEqual({ kind: 'unread' })
    expect(placeOf('modules/monitor/traffic.json')).toEqual({ kind: 'unread' })
    expect(placeOf('spaces/.a.new-12/modules/host/space.json')).toEqual({ kind: 'ignored' })
    expect(placeOf('spaces/a/modules/host/space.json.tmp-12')).toEqual({ kind: 'ignored' })
  })
})

describe('loading', () => {
  test('concurrent first asks share one asynchronous load, with no synchronous read', async () => {
    const dir = project(4, 2)
    const loads = storeReads.loads
    const sync = storeReads.sync
    await Promise.all([spaceStore.load(dir), spaceStore.load(dir), spaceStore.load(dir)])
    expect(storeReads.loads - loads).toBe(1)
    expect(storeReads.sync - sync).toBe(0)
    expect(spaceStore.version(dir)).toBe(0)
    expect(spaceTree(dir).map((node) => node.id)).toEqual(['e0', 'e1', 'e2', 'e3'])
  })

  test('a request waits on a load under way, and on nothing once every load is done', async () => {
    const dir = project(2, 2)
    const loading = spaceStore.load(dir)
    expect(spaceStore.loading()).not.toBeNull()
    await loading
    expect(spaceStore.loading()).toBeNull()
  })
})

describe('the hot path', () => {
  test('every reader reads the store: no synchronous look at the disk once a project is kept and its views are made', async () => {
    const dir = project(5, 3)
    await spaceStore.load(dir)
    const read = () => {
      listEpics(dir)
      spaceTree(dir)
      spaceTreeView(dir)
      allHoldings(dir)
      allPlans(dir)
    }
    read()
    const calls: string[] = []
    const spies = (['readFileSync', 'readdirSync', 'statSync', 'lstatSync', 'existsSync', 'realpathSync', 'openSync'] as const).map((name) => {
      const real = fs[name] as (...args: unknown[]) => unknown
      return spyOn(fs, name).mockImplementation(((...args: unknown[]) => {
        calls.push(`${name} ${String(args[0])}`)
        return real(...args)
      }) as never)
    })
    let cold: number
    try {
      for (let n = 0; n < 20; n += 1) read()
      expect(calls).toEqual([])
      /* The spies do see the readers' synchronous reads: the same readers on a project not kept read the disk. */
      spaceStore.clear()
      read()
      cold = calls.length
    } finally {
      for (const spy of spies) spy.mockRestore()
    }
    expect(cold).toBeGreaterThan(0)
  })

  test('a view is computed once per version, however many ask', async () => {
    const dir = project(2, 2)
    await spaceStore.load(dir)
    let made = 0
    const view = () => spaceStore.derive(dir, 'counted', () => ++made)
    for (let n = 0; n < 50; n += 1) view()
    expect(made).toBe(1)
    spaceStore.wrote(join(dir, '.kehikot', 'modules', 'host', 'space-links.json'), '{}')
    for (let n = 0; n < 50; n += 1) view()
    expect(made).toBe(2)
  })

  test("the tracker reading and a module's own files move no version: no view is made again for them (#611)", async () => {
    const dir = project(2, 2)
    await spaceStore.load(dir)
    let made = 0
    const view = () => spaceStore.derive(dir, 'counted', () => ++made)
    view()
    const version = spaceStore.version(dir)
    const reads = { async: storeReads.async, reloads: storeReads.reloads, patches: storeReads.patches }
    /* What a project's modules write all the time, and the host's reading on every refresh. */
    spaceStore.wrote(join(dir, '.kehikot', 'modules', 'host', 'tracker-reading.json'), '{}')
    for (const name of ['modules/host/tracker-reading.json', 'notes/notes.json', 'paper/e0/chapter-1.md', 'spaces/e0/modules/notes/history/h-1.json', 'spaces/e1/spaces/p0/modules/notes/notes.json']) hear(dir, name)
    await settle(dir)
    view()
    expect(made).toBe(1)
    expect(spaceStore.version(dir)).toBe(version)
    expect({ async: storeReads.async, reloads: storeReads.reloads, patches: storeReads.patches }).toEqual(reads)
    /* A file a view does read still moves it. */
    hear(dir, 'journeys/journeys.json')
    await settle(dir)
    view()
    expect(made).toBe(2)
  })

  test("this host's write is seen at once, with no read of the disk", async () => {
    const dir = project(2, 2)
    await spaceStore.load(dir)
    const file = join(dir, '.kehikot', 'spaces', 'e0', 'modules', 'host', 'epic.json')
    const text = json({ slug: 'e0', title: 'Written by the host', parts: [{ id: 'p0', name: 'Part p0' }, { id: 'p1', name: 'Part p1' }] })
    const reads = { sync: storeReads.sync, async: storeReads.async }
    writeFileSync(file, text)
    spaceStore.wrote(file, text)
    expect(listEpics(dir).find((one) => one.slug === 'e0')?.title).toBe('Written by the host')
    expect({ sync: storeReads.sync, async: storeReads.async }).toEqual(reads)
  })
})

describe('what is heard', () => {
  test('a hand edit is seen once its event is heard: that one file read again, asynchronously', async () => {
    const dir = project(3, 2)
    await spaceStore.load(dir)
    const file = join(dir, '.kehikot', 'spaces', 'e1', 'modules', 'host', 'epic.json')
    writeFileSync(file, json({ slug: 'e1', title: 'Retitled by hand', parts: [] }))
    expect(listEpics(dir).find((one) => one.slug === 'e1')?.title).toBe('Epic e1')
    const before = { async: storeReads.async, sync: storeReads.sync, reloads: storeReads.reloads }
    hear(dir, 'spaces/e1/modules/host/epic.json')
    await settle(dir)
    expect(listEpics(dir).find((one) => one.slug === 'e1')?.title).toBe('Retitled by hand')
    expect(storeReads.async - before.async).toBe(1)
    expect(storeReads.sync - before.sync).toBe(0)
    expect(storeReads.reloads).toBe(before.reloads)
  })

  test("a module's file written by another program is patched; a space folder made by hand is read under it", async () => {
    const dir = project(2, 1)
    await spaceStore.load(dir)
    const base = join(dir, '.kehikot')
    put(join(base, 'spaces', 'e0', 'spaces', 'p0', 'modules', 'notes', 'parts.json'), json({ documents: ['docs/new.md'], refs: [] }))
    put(join(base, 'spaces', 'e1', 'spaces', 'extra', 'modules', 'host', 'space.json'), json({ version: 1, name: 'Made by hand', order: [] }))
    hear(dir, 'spaces/e0/spaces/p0/modules/notes/parts.json')
    hear(dir, 'spaces/e1/spaces/extra')
    await settle(dir)
    expect(spaceStore.holdings(dir).find((one) => one.ids.join('/') === 'e0/p0')?.holdings.documents).toEqual(['docs/new.md'])
    expect(spaceStore.folders(dir).find((node) => node.id === 'e1')?.children.map((node) => node.name)).toEqual(['Part p0', 'Made by hand'])
    expect(spaceStore.holdings(dir)).toEqual(readSpaceHoldings(dir))
  })

  test('an event that names nothing reads the project again once, asynchronously, and readers keep the old version until then', async () => {
    const dir = project(2, 1)
    await spaceStore.load(dir)
    const version = spaceStore.version(dir)
    put(join(dir, '.kehikot', 'spaces', 'e9', 'modules', 'host', 'space.json'), json({ version: 1, name: 'After a pull', order: [] }))
    const reloads = storeReads.reloads
    hear(dir, null)
    hear(dir, null)
    expect(spaceStore.version(dir)).toBe(version)
    expect(spaceStore.folders(dir).some((node) => node.id === 'e9')).toBe(false)
    await settle(dir)
    expect(storeReads.reloads - reloads).toBe(1)
    expect(spaceStore.folders(dir).some((node) => node.name === 'After a pull')).toBe(true)
  })

  test('a storm of events (a branch switch) is one reload, not a read per path', async () => {
    const dir = project(2, 1)
    await spaceStore.load(dir)
    const reloads = storeReads.reloads
    const patches = storeReads.patches
    for (let n = 0; n <= EVENTS_STORM; n += 1) hear(dir, `spaces/e0/modules/notes${n}/parts.json`)
    await settle(dir)
    expect(storeReads.reloads - reloads).toBe(1)
    expect(storeReads.patches).toBe(patches)
  })

  test("this host's write made while a read is under way is not lost to what that read found", async () => {
    const dir = project(2, 1)
    await spaceStore.load(dir)
    const file = join(dir, '.kehikot', 'spaces', 'e0', 'modules', 'host', 'epic.json')
    hear(dir, null)
    const reloading = settle(dir)
    /* The host writes while the reload reads: the reload may have read the file before. */
    const text = json({ slug: 'e0', title: 'Written during a reload', parts: [] })
    writeFileSync(file, text)
    spaceStore.wrote(file, text)
    await reloading
    expect(listEpics(dir).find((one) => one.slug === 'e0')?.title).toBe('Written during a reload')
  })

  test("this host's move of a folder while that folder is read keeps the space, its name and what is under it", async () => {
    const dir = project(2, 1)
    await spaceStore.load(dir)
    const base = join(dir, '.kehikot')
    /* Heard: the space just made (its events come after the host has moved on). */
    hear(dir, 'spaces/e0/spaces/p0')
    /* The host moves it while that read is under way: the read listed it before, and reads its record after. */
    const record = join(base, 'spaces', 'e0', 'spaces', 'p0', 'modules', 'host', 'space.json')
    const realRead = fsp.readFile
    const reads = spyOn(fsp, 'readFile').mockImplementation(((path: string, ...rest: unknown[]) => {
      if (String(path) === record && existsSync(record)) {
        mkdirSync(join(base, 'spaces', 'e1', 'spaces'), { recursive: true })
        renameSync(join(base, 'spaces', 'e0', 'spaces', 'p0'), join(base, 'spaces', 'e1', 'spaces', 'moved'))
        spaceStore.moved(base, ['e0', 'p0'], ['e1', 'moved'])
      }
      return (realRead as (...args: unknown[]) => Promise<unknown>)(path, ...rest)
    }) as never)
    try {
      await settle(dir)
      await settle(dir)
    } finally {
      reads.mockRestore()
    }
    expect(existsSync(join(base, 'spaces', 'e1', 'spaces', 'moved'))).toBe(true)
    const folders = spaceStore.folders(dir)
    expect(folders.find((node) => node.id === 'e0')?.children.map((node) => node.id)).toEqual([])
    expect(folders.find((node) => node.id === 'e1')?.children.find((node) => node.id === 'moved')?.name).toBe('Part p0')
    expect(spaceStore.holdings(dir).find((one) => one.ids.join('/') === 'e1/moved')?.holdings.documents).toEqual(['docs/e0-p0.md'])
  })
})
