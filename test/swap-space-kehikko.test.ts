import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { Door } from '../server/mcp/door.ts'
import { SWAP_SAYS, swapSpaceAt } from '../server/mcp/tools/swapSpaceKehikko.ts'
import { createCanvas, listCanvases, open } from '../server/projects/canvases.ts'
import { addProject, projectById, type Project } from '../server/projects/projects.ts'
import { SpaceKehikot } from '../server/projects/spaceKehikot.ts'
import { editSpaces } from '../server/projects/spaces.ts'
import { undoSwap } from '../server/projects/swapSpaceKehikko.ts'
import type { ParentCaller } from '../src/shared/orchestrator.ts'

/*
 * A parent space's conversation swapping a sub-space's kehikko (Jalez/kehikko#726): only under its own space, through
 * the person's writer, logged as its act, and Take back puts back exactly what was there.
 */

const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'kehikko-swap-')))
afterAll(() => rmSync(root, { recursive: true, force: true }))
let count = 0

interface Logged {
  parent: number
  act: string
  target: string
  undo: Record<string, unknown> | null
}

function world(caller: ParentCaller | null = null) {
  const dir = join(root, `p${count++}`)
  mkdirSync(dir)
  const db = open(':memory:')
  const added = addProject(db, dir, 'p')
  if (!added.ok) throw new Error(added.why)
  const project = projectById(db, added.project.id) as Project
  for (const name of ['Auth', 'Billing']) editSpaces(dir, { create: { parent: [], name } })
  editSpaces(dir, { create: { parent: ['auth'], name: 'Login' } })
  const main = createCanvas(db, 'Main', project.id)
  const review = createCanvas(db, 'Review', project.id)
  const logged: Logged[] = []
  const woke: number[] = []
  let told = 0
  const who = caller ?? { role: 'parent', project: project.id, parent: 7, space: ['auth'], on: true }
  const door = {
    db,
    here: { token: 't', via: 'token', module: 'kehikot.claude', conversation: 'c1', project, epic: 'auth', parts: [], key: null, canvas: null, space: ['auth'] },
    orchestration: { who: () => who },
    parentLog: { log: (parent: number, act: string, target: string, undo: Record<string, unknown> | null) => (logged.push({ parent, act, target, undo }), logged.length) },
    wake: (id: number) => woke.push(id),
    spaceKehikotChanged: () => told++,
  } as unknown as Door
  const kept = new SpaceKehikot(db)
  return { db, dir, project, door, main, review, logged, woke, told: () => told, kept }
}

const swap = (one: ReturnType<typeof world>, path: string[], kehikko: unknown) => swapSpaceAt(one.project, { swap: { path, kehikko } }, one.door)!

describe('edit_space swap', () => {
  test('a parent swaps a space under its own to one of the project’s kehikot, by the person’s writer, logged as its act', () => {
    const one = world()
    one.kept.remember(one.project.id, 'auth/login', one.main.key)
    const done = swap(one, ['auth', 'login'], { use: 'Review' })
    expect(done.failed).toBe(false)
    expect(done.text).toContain('Review')
    expect(one.kept.ownOf(one.project.id, 'auth/login')).toBe(one.review.key)
    expect(one.logged).toEqual([{ parent: 7, act: 'kehikko', target: 'Swapped the kehikko of Auth › Login to Review', undo: { space: 'auth/login', before: one.main.key, after: one.review.key } }])
    expect(one.woke).toEqual([one.review.id])
    expect(one.told()).toBe(1)
  })

  test('Root’s conversation is every space’s ancestor', () => {
    const one = world()
    const atRoot = world({ role: 'parent', project: one.project.id, parent: 3, space: [], on: true })
    expect(swap(atRoot, ['billing'], { use: atRoot.review.key }).failed).toBe(false)
    expect(atRoot.kept.ownOf(atRoot.project.id, 'billing')).toBe(atRoot.review.key)
  })

  test('refused: its own space, a sibling’s branch, a space that is not there, and nothing is written or logged', () => {
    const one = world()
    expect(swap(one, ['auth'], { use: 'Review' })).toEqual({ text: SWAP_SAYS.own, failed: true })
    expect(swap(one, ['billing'], { use: 'Review' }).text).toContain('is not under Auth')
    expect(swap(one, ['auth', 'nowhere'], { use: 'Review' }).text).toBe(SWAP_SAYS.noSpace(['auth', 'nowhere']))
    expect(one.kept.all()).toEqual({})
    expect(one.logged).toEqual([])
  })

  test('refused: a conversation that is not a parent, a stopped parent, a held run, a host that cannot show it', () => {
    const one = world({ role: 'none' })
    expect(swap(one, ['auth', 'login'], { use: 'Review' }).text).toBe(SWAP_SAYS.notParent)
    const stopped = world({ role: 'parent', project: 1, parent: 7, space: ['auth'], on: false })
    expect(swap(stopped, ['auth', 'login'], { use: 'Review' }).text).toBe(SWAP_SAYS.stopped)
    const held = world({ role: 'tree', project: 1, parent: 7, depth: 1, held: true })
    expect(swap(held, ['auth', 'login'], { use: 'Review' }).text).toBe(SWAP_SAYS.held)
    const unseen = world()
    ;(unseen.door as { parentLog?: unknown }).parentLog = undefined
    expect(swap(unseen, ['auth', 'login'], { use: 'Review' }).text).toBe(SWAP_SAYS.unseen)
    for (const each of [one, stopped, held, unseen]) expect(each.kept.all()).toEqual({})
  })

  test('a template: a new kehikko made from it, named as the copy asks, and no kehikko renamed', () => {
    const one = world()
    const before = listCanvases(one.db).map((c) => [c.id, c.name])
    const done = swap(one, ['auth', 'login'], { from: { kehikko: 'Review' }, name: 'Login work' })
    expect(done.failed).toBe(false)
    const made = listCanvases(one.db).find((c) => c.name === 'Login work')!
    expect(made).toBeDefined()
    expect(one.kept.ownOf(one.project.id, 'auth/login')).toBe(made.key)
    expect(listCanvases(one.db).filter((c) => c.id !== made.id).map((c) => [c.id, c.name])).toEqual(before)
    expect(one.logged[0]!.undo).toEqual({ space: 'auth/login', before: null, after: made.key })
  })

  test('Take back restores exactly the kehikko it had: its own one, or none', () => {
    const one = world()
    one.kept.remember(one.project.id, 'auth/login', one.main.key)
    swap(one, ['auth', 'login'], { use: 'Review' })
    expect(undoSwap(one.db, one.project.id, one.logged[0]!.undo)).toBe('The space uses the kehikko Main again.')
    expect(one.kept.ownOf(one.project.id, 'auth/login')).toBe(one.main.key)

    const none = world()
    swap(none, ['auth', 'login'], { use: 'Review' })
    expect(undoSwap(none.db, none.project.id, none.logged[0]!.undo)).toBe('The space uses the kehikko of the space above it again.')
    expect(none.kept.ownOf(none.project.id, 'auth/login')).toBeNull()
    expect(none.kept.all()).toEqual({})
  })

  test('Take back leaves a space whose kehikko was changed again since', () => {
    const one = world()
    swap(one, ['auth', 'login'], { use: 'Review' })
    one.kept.remember(one.project.id, 'auth/login', one.main.key)
    expect(undoSwap(one.db, one.project.id, one.logged[0]!.undo)).toContain('changed again since')
    expect(one.kept.ownOf(one.project.id, 'auth/login')).toBe(one.main.key)
  })

  test('not paced: as many swaps as asked, each its own act (the person, 11 Dec 2026)', () => {
    const one = world()
    for (let at = 0; at < 30; at++) expect(swap(one, ['auth', 'login'], { use: at % 2 ? 'Main' : 'Review' }).failed).toBe(false)
    expect(one.logged).toHaveLength(30)
  })
})

const atRoot = () => world({ role: 'parent', project: 0, parent: 3, space: [], on: true })
const swapMany = (one: ReturnType<typeof world>, paths: string[][], kehikko: unknown) => swapSpaceAt(one.project, { swap: { paths, kehikko } }, one.door)!

describe('edit_space swap with paths: several spaces, one act', () => {
  test('one Inbox act for all; Take back restores each space’s own previous kehikko, or none', () => {
    const one = atRoot()
    one.kept.remember(one.project.id, 'auth/login', one.main.key)
    const done = swapMany(one, [['auth', 'login'], ['billing'], ['auth', 'login']], { use: 'Review' })
    expect(done.failed).toBe(false)
    expect(done.text).toContain('2 spaces use the kehikko Review now')
    expect(one.logged).toEqual([
      {
        parent: 3,
        act: 'kehikko',
        target: 'Swapped the kehikko of 2 spaces to Review',
        undo: { swaps: [{ space: 'auth/login', before: one.main.key, after: one.review.key }, { space: 'billing', before: null, after: one.review.key }] },
      },
    ])
    expect(undoSwap(one.db, one.project.id, one.logged[0]!.undo)).toBe('2 of 2 spaces use the kehikko each had before again.')
    expect(one.kept.ownOf(one.project.id, 'auth/login')).toBe(one.main.key)
    expect(one.kept.ownOf(one.project.id, 'billing')).toBeNull()
  })

  test('Take back of a batch leaves only a space changed since, and puts back the rest', () => {
    const one = atRoot()
    swapMany(one, [['auth', 'login'], ['billing']], { use: 'Review' })
    one.kept.remember(one.project.id, 'billing', one.main.key)
    const said = undoSwap(one.db, one.project.id, one.logged[0]!.undo)
    expect(said).toContain('1 of 2 spaces')
    expect(said).toContain('billing: The space’s kehikko was changed again since')
    expect(one.kept.ownOf(one.project.id, 'auth/login')).toBeNull()
    expect(one.kept.ownOf(one.project.id, 'billing')).toBe(one.main.key)
  })

  test('a template is copied once and shared by every space named', () => {
    const one = atRoot()
    const before = listCanvases(one.db).length
    expect(swapMany(one, [['auth', 'login'], ['billing']], { from: { kehikko: 'Review' }, name: 'Shared' }).failed).toBe(false)
    expect(listCanvases(one.db).length).toBe(before + 1)
    const shared = listCanvases(one.db).find((c) => c.name === 'Shared')!.key
    expect([one.kept.ownOf(one.project.id, 'auth/login'), one.kept.ownOf(one.project.id, 'billing')]).toEqual([shared, shared])
  })

  test('one space refused, none swapped; the shape is path or paths, not both', () => {
    const one = world()
    expect(swapMany(one, [['auth', 'login'], ['billing']], { use: 'Review' }).text).toContain('is not under Auth')
    expect(swapMany(one, [['auth', 'login'], ['auth']], { use: 'Review' }).text).toBe(SWAP_SAYS.own)
    expect(one.kept.all()).toEqual({})
    expect(swapSpaceAt(one.project, { swap: { path: ['auth', 'login'], paths: [['auth', 'login']], kehikko: { use: 'Review' } } }, one.door)!.text).toBe(SWAP_SAYS.shape)
    expect(swapMany(one, [], { use: 'Review' }).text).toBe(SWAP_SAYS.shape)
    expect(one.logged).toEqual([])
  })
})
