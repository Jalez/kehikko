import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { folderWatch } from '../server/base/kehikotEvents.ts'
import { settingsFile } from '../server/git/baseBranch.ts'
import { open } from '../server/projects/canvases.ts'
import { LISTENING_MS } from '../server/projects/describedWatch.ts'
import { addProject, forgetProject, listProjects } from '../server/projects/projects.ts'

/*
 * A project's folder watches and the description they guard (`described` in `server/projects/projects.ts`).
 *
 * The watch here is a stand-in that behaves as Bun's `fs.watch` does on a Mac: it hears nothing until it is running,
 * which is after `watch()` returned, so a change made while a watch opens is never told. That is the race the macOS
 * runs of #625's tests lost now and then: a folder read first and watched after kept what it read, and a change made
 * in between was heard by nobody. Each test makes that change at the moment the watch opens, so it is lost every time
 * on a host that reads before it watches, and seen every time on one that watches first.
 */

interface Open {
  dir: string
  heard: (name: string | null) => void
  failed: () => void
  closed: boolean
}

let opened: Open[] = []
/** What happens while a watch opens, before it hears anything: the change the race is about. */
let whileOpening: ((dir: string) => void) | null = null
const realStart = folderWatch.start

let scratch: string
let folder: string
let db: Database

beforeEach(() => {
  opened = []
  whileOpening = null
  folderWatch.start = (dir, heard, failed) => {
    /* As `fs.watch`: a folder that is not there cannot be watched. */
    if (!existsSync(dir)) throw new Error(`ENOENT: ${dir}`)
    whileOpening?.(dir)
    const one: Open = { dir, heard, failed, closed: false }
    opened.push(one)
    return { close: () => (one.closed = true) }
  }
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'watch-race-')))
  folder = join(scratch, 'project')
  mkdirSync(join(folder, '.kehikot', 'host'), { recursive: true })
  db = open(':memory:')
})

afterEach(() => {
  for (const one of listProjects(db)) forgetProject(db, one.id)
  db.close()
  folderWatch.start = realStart
  rmSync(scratch, { recursive: true, force: true })
})

const baseBranch = () => listProjects(db).find((one) => one.path === folder)?.baseBranch ?? null
const settle = (branch: string) => writeFileSync(settingsFile(folder)!, JSON.stringify({ version: 1, baseBranch: branch }))
const watchOf = (dir: string) => opened.find((one) => one.dir === dir && !one.closed)

describe('a change made just as a project is watched', () => {
  test('while its watches open, is seen by the read that follows them', () => {
    /* The first ask opens the watches; the settings change while the store's opens, and no watch will ever tell it. */
    let changed = false
    whileOpening = (dir) => {
      if (changed || dir !== join(folder, '.kehikot')) return
      changed = true
      settle('development')
    }
    expect(addProject(db, folder).ok).toBe(true)
    expect(changed).toBe(true)
    expect(baseBranch()).toBe('development')
  })

  test('after the read but before the watches listen, is seen once they do', async () => {
    expect(addProject(db, folder).ok).toBe(true)
    expect(baseBranch()).toBeNull()
    /* Written while no watch listens yet: never told. */
    settle('development')
    expect(baseBranch()).toBeNull()
    await Bun.sleep(LISTENING_MS + 100)
    expect(baseBranch()).toBe('development')
  })

  test('after a drop, is heard: the watches stay open, so there is no reopening to lose it in', () => {
    expect(addProject(db, folder).ok).toBe(true)
    expect(baseBranch()).toBeNull()
    const first = opened.length
    expect(first).toBeGreaterThan(0)

    /* Something at the top moved: what was read is dropped. A change then, while a host that closed its watches on
       a drop would be opening them again, is lost by that host. */
    whileOpening = () => settle('development')
    for (let n = 0; n < 5; n += 1) {
      watchOf(folder)!.heard('.gitignore')
      baseBranch()
    }
    expect(opened.length).toBe(first)
    expect(opened.filter((one) => one.closed)).toEqual([])

    /* And a change while they are open is told, and read. */
    whileOpening = null
    settle('release')
    watchOf(join(folder, '.kehikot'))!.heard(join('host', 'settings.json'))
    expect(baseBranch()).toBe('release')
  })

  test('a .kehikot removed and made again is watched again from when the top says so', () => {
    expect(addProject(db, folder).ok).toBe(true)
    expect(baseBranch()).toBeNull()
    rmSync(join(folder, '.kehikot'), { recursive: true, force: true })
    watchOf(join(folder, '.kehikot'))!.failed()
    expect(watchOf(join(folder, '.kehikot'))).toBeUndefined()
    expect(baseBranch()).toBeNull()

    mkdirSync(join(folder, '.kehikot', 'host'), { recursive: true })
    settle('development')
    watchOf(folder)!.heard('.kehikot')
    expect(watchOf(join(folder, '.kehikot'))).toBeDefined()
    expect(baseBranch()).toBe('development')

    settle('release')
    watchOf(join(folder, '.kehikot'))!.heard(join('host', 'settings.json'))
    expect(baseBranch()).toBe('release')
  })

  test('a change inside the folder that its parent names keeps the watches', async () => {
    expect(addProject(db, folder).ok).toBe(true)
    expect(baseBranch()).toBeNull()
    const first = opened.length
    settle('development')
    watchOf(scratch)!.heard('project')
    await Bun.sleep(20)
    expect(opened.length).toBe(first)
    expect(opened.filter((one) => one.closed)).toEqual([])
    expect(baseBranch()).toBe('development')
  })

  test('a folder removed closes its watches, and they open again when it is asked for', async () => {
    expect(addProject(db, folder).ok).toBe(true)
    expect(listProjects(db)[0]?.missing).toBe(false)
    const first = opened.length
    rmSync(folder, { recursive: true, force: true })
    watchOf(scratch)!.heard('project')
    for (let n = 0; n < 100 && opened.some((one) => !one.closed); n += 1) await Bun.sleep(5)
    expect(opened.filter((one) => !one.closed)).toEqual([])
    expect(listProjects(db)[0]?.missing).toBe(true)
    expect(opened.length).toBeGreaterThan(first)
    /* Gone, only its parent is watched; made again, it is watched again, and read. */
    expect(watchOf(folder)).toBeUndefined()
    mkdirSync(join(folder, '.kehikot', 'host'), { recursive: true })
    settle('development')
    watchOf(scratch)!.heard('project')
    for (let n = 0; n < 100 && watchOf(scratch); n += 1) await Bun.sleep(5)
    expect(baseBranch()).toBe('development')
    expect(watchOf(folder)).toBeDefined()
    expect(watchOf(join(folder, '.kehikot'))).toBeDefined()
  })

  test('a project removed closes its watches', () => {
    const added = addProject(db, folder)
    if (!added.ok) throw new Error(added.why)
    listProjects(db)
    expect(opened.some((one) => !one.closed)).toBe(true)
    forgetProject(db, added.project.id)
    expect(opened.filter((one) => !one.closed)).toEqual([])
  })
})
