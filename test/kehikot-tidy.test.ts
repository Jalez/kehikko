import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { call, type Door } from '../server/mcp/mcp.ts'
import { EDIT_KEHIKKO_SAYS } from '../server/mcp/tools/kehikot.ts'
import { createCanvas, editCanvas, listCanvases, open, type Canvas } from '../server/projects/canvases.ts'
import { kehikotLines, undoKehikkoAct, type KehikotAct } from '../server/projects/kehikotTidy.ts'
import { addProject, projectById, type Project } from '../server/projects/projects.ts'
import { SpaceKehikot } from '../server/projects/spaceKehikot.ts'
import { editSpaces } from '../server/projects/spaces.ts'
import type { ParentCaller } from '../src/shared/orchestrator.ts'

/*
 * A project's kehikot at the door (Jalez/kehikko#731): listed with the spaces that use each, renamed and removed by
 * Root's conversation or a parent within its subtree, every act logged with Take back, a removal restorable whole.
 */

const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'kehikko-tidy-')))
afterAll(() => rmSync(root, { recursive: true, force: true }))
let count = 0

interface Logged {
  id: number
  parent: number
  act: string
  target: string
  undo: Record<string, unknown> | null
  takenBack: number | null
}

function world(space: string[] = [], options: { caller?: ParentCaller; open?: number[] } = {}) {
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
  const spare = createCanvas(db, 'Spare', project.id)
  editCanvas(db, spare.id, { placements: [{ i: 'kehikot.notes', x: 0, y: 0, w: 4, h: 3 }] } as Parameters<typeof editCanvas>[2])
  db.query('insert into container_state (canvas, module, state) values (?, ?, ?)').run(spare.id, 'kehikot.notes', '{"tab":2}')
  const kept = new SpaceKehikot(db)
  kept.remember(project.id, '', main.key)
  const logged: Logged[] = []
  const caller = options.caller ?? { role: 'parent', project: project.id, parent: 7, space, on: true }
  const door = {
    db,
    here: { token: 't', via: 'token', module: 'kehikot.claude', conversation: 'c1', project, epic: null, parts: [], key: null, canvas: null, space },
    orchestration: { who: () => caller },
    parentLog: {
      log: (parent: number, act: string, target: string, undo: Record<string, unknown> | null) => {
        logged.push({ id: logged.length + 1, parent, act, target, undo, takenBack: null })
        return logged.length
      },
      logged: () => logged,
    },
    which: () => ({ ok: false, why: 'none' }),
    watched: () => options.open ?? [],
    wake: () => {},
    epicsChanged: () => {},
    dispositionsChanged: () => {},
    seen: async () => [],
    spaceKehikotChanged: () => {},
  } as unknown as Door
  const named = (name: string) => listCanvases(db).find((one) => one.project === project.id && one.name === name)
  return { db, project, door, main, review, spare, kept, logged, named }
}

type World = ReturnType<typeof world>
const edit = (one: World, canvas: Canvas, args: Record<string, unknown>) => call('edit_kehikko', { project: one.project.path, kehikko: canvas.id, ...args }, one.door)
const undo = (one: World, at = -1) => {
  const line = one.logged.at(at)!
  return undoKehikkoAct(one.db, one.project.id, line.act as KehikotAct, line.undo)
}

describe('read_kehikot', () => {
  test('each kehikko with its number, key, containers and the spaces that use it', async () => {
    const one = world()
    one.kept.remember(one.project.id, 'auth/login', one.review.key)
    const said = await call('read_kehikot', { project: one.project.path }, one.door)
    expect(said.failed).toBe(false)
    expect(said.text).toContain(`${one.main.id}: "Main" (key ${one.main.key}) — no containers; used by Root, auth, billing`)
    expect(said.text).toContain(`${one.review.id}: "Review" (key ${one.review.key}) — no containers; used by auth/login`)
    expect(said.text).toContain(`${one.spare.id}: "Spare" (key ${one.spare.key}) — kehikot.notes; no space uses it`)
    expect(kehikotLines(one.db, one.project.id, one.project.path).find((line) => line.key === one.main.key)!.spaces).toEqual(['', 'auth', 'billing'])
  })
})

describe('edit_kehikko', () => {
  test('Root renames any kehikko; Take back names it back', async () => {
    const one = world()
    const done = await edit(one, one.main, { rename: { name: 'Everything' } })
    expect(done.failed).toBe(false)
    expect(one.named('Everything')!.id).toBe(one.main.id)
    expect(one.logged[0]).toMatchObject({ parent: 7, act: 'kehikko-name', undo: { key: one.main.key, before: 'Main', after: 'Everything' } })
    expect(undo(one)).toBe('The kehikko is called Main again.')
    expect(one.named('Main')!.id).toBe(one.main.id)
  })

  test('Take back of a rename leaves a name changed again since', async () => {
    const one = world()
    await edit(one, one.main, { rename: { name: 'Everything' } })
    editCanvas(one.db, one.main.id, { name: 'Mine' })
    expect(undo(one)).toContain('renamed again since')
    expect(one.named('Mine')).toBeDefined()
  })

  test('Root removes an unused kehikko, keeping what it held; Take back restores it whole under its key', async () => {
    const one = world()
    const done = await edit(one, one.spare, { remove: true })
    expect(done.failed).toBe(false)
    expect(one.named('Spare')).toBeUndefined()
    expect(one.logged[0]!.act).toBe('kehikko-removed')
    expect(undo(one)).toBe('The kehikko Spare is back, with its containers.')
    const back = one.named('Spare')!
    expect(back.key).toBe(one.spare.key)
    expect(back.placements.map((p) => p.i)).toEqual(['kehikot.notes'])
    expect(one.db.query('select state from container_state where canvas = ?').get(back.id)).toEqual({ state: '{"tab":2}' })
    expect(undo(one)).toBe('The removed kehikko is not kept any more.')
  })

  test('a removal is refused for a kehikko a space uses, or one open on the person’s screen', async () => {
    const one = world()
    expect((await edit(one, one.main, { remove: true })).text).toBe(EDIT_KEHIKKO_SAYS.used(['', 'auth', 'auth/login', 'billing']))
    const shown = world([], { open: [] })
    ;(shown.door as { watched: () => number[] }).watched = () => [shown.spare.id]
    expect((await edit(shown, shown.spare, { remove: true })).text).toBe(EDIT_KEHIKKO_SAYS.onScreen)
    expect(shown.named('Spare')).toBeDefined()
    expect(shown.logged).toEqual([])
  })

  test('a parent: renames one only its subtree uses, never one used outside it', async () => {
    const one = world(['auth'])
    one.kept.remember(one.project.id, 'auth/login', one.review.key)
    expect((await edit(one, one.review, { rename: { name: 'Login desk' } })).failed).toBe(false)
    expect((await edit(one, one.main, { rename: { name: 'Nope' } })).text).toBe(EDIT_KEHIKKO_SAYS.outside)
    expect((await edit(one, one.spare, { rename: { name: 'Nope' } })).text).toBe(EDIT_KEHIKKO_SAYS.outside)
  })

  test('a parent removes an unused kehikko only after swapping one of its sub-spaces away from it', async () => {
    const one = world(['auth'])
    expect((await edit(one, one.spare, { remove: true })).text).toBe(EDIT_KEHIKKO_SAYS.notYours)
    one.kept.remember(one.project.id, 'auth/login', one.spare.key)
    const swapped = await call('edit_space', { project: one.project.path, swap: { path: ['auth', 'login'], kehikko: { use: 'Review' } } }, one.door)
    expect(swapped.failed).toBe(false)
    expect((await edit(one, one.spare, { remove: true })).failed).toBe(false)
    expect(one.named('Spare')).toBeUndefined()
  })

  test('refused: not a parent, a stopped parent, a held run, and an ask with neither or both', async () => {
    const none = world([], { caller: { role: 'none' } })
    expect((await edit(none, none.spare, { remove: true })).text).toBe(EDIT_KEHIKKO_SAYS.notParent)
    const stopped = world([], { caller: { role: 'parent', project: 1, parent: 7, space: [], on: false } })
    expect((await edit(stopped, stopped.spare, { remove: true })).text).toBe(EDIT_KEHIKKO_SAYS.stopped)
    const held = world([], { caller: { role: 'tree', project: 1, parent: 7, depth: 1, held: true } })
    /* The orchestrator guard refuses it first, as every acting call of a held run. */
    expect((await edit(held, held.spare, { remove: true })).failed).toBe(true)
    const one = world()
    expect((await edit(one, one.spare, {})).text).toBe(EDIT_KEHIKKO_SAYS.shape)
    expect((await edit(one, one.spare, { remove: true, rename: { name: 'x' } })).text).toBe(EDIT_KEHIKKO_SAYS.shape)
    for (const each of [none, stopped, held, one]) expect(each.named('Spare')).toBeDefined()
  })

  test('not paced: as many renames as asked (the person, 11 Dec 2026)', async () => {
    const one = world()
    for (let at = 0; at < 25; at++) expect((await edit(one, one.main, { rename: { name: `Main ${at}` } })).failed).toBe(false)
    expect(one.logged).toHaveLength(25)
  })
})

describe('edit_kehikko kehikot: several removed as one act', () => {
  test('one Inbox act; Take back restores every one whole under its key', async () => {
    const one = world()
    const extra = createCanvas(one.db, 'Extra', one.project.id)
    const done = await call('edit_kehikko', { project: one.project.path, kehikot: [one.spare.id, extra.id], remove: true }, one.door)
    expect(done.failed).toBe(false)
    expect(done.text).toContain('Removed 2 kehikot: Spare, Extra')
    expect(one.named('Spare')).toBeUndefined()
    expect(one.named('Extra')).toBeUndefined()
    expect(one.logged).toHaveLength(1)
    expect(one.logged[0]).toMatchObject({ act: 'kehikko-removed', target: 'Removed 2 kehikot: Spare, Extra' })
    undo(one)
    expect(one.named('Spare')!.key).toBe(one.spare.key)
    expect(one.named('Spare')!.placements.map((p) => p.i)).toEqual(['kehikot.notes'])
    expect(one.named('Extra')!.key).toBe(extra.key)
  })

  test('one refused (in use, on screen, not here), none removed', async () => {
    const one = world()
    const ask = (ids: number[]) => call('edit_kehikko', { project: one.project.path, kehikot: ids, remove: true }, one.door)
    expect((await ask([one.spare.id, one.main.id])).text).toContain('Main: Nothing was changed — Root, auth, auth/login, billing use that kehikko')
    expect((await ask([one.spare.id, 9999])).text).toBe(EDIT_KEHIKKO_SAYS.notHere(9999))
    ;(one.door as { watched: () => number[] }).watched = () => [one.spare.id]
    expect((await ask([one.review.id, one.spare.id])).text).toContain('Spare: Nothing was changed — that kehikko is open')
    expect((await call('edit_kehikko', { project: one.project.path, kehikot: [one.spare.id] }, one.door)).text).toBe(EDIT_KEHIKKO_SAYS.shape)
    expect(one.named('Spare')).toBeDefined()
    expect(one.named('Review')).toBeDefined()
    expect(one.logged).toEqual([])
  })
})
