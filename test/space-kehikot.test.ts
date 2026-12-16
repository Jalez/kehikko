import { afterAll, afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { open } from '../server/projects/canvases.ts'
import { addProject } from '../server/projects/projects.ts'
import { kehikkoDesk, KEHIKKO_ROUTES } from '../server/projects/kehikkoRoutes.ts'
import { setSpaceChanges } from '../server/projects/spaceChanges.ts'
import { SpaceKehikot } from '../server/projects/spaceKehikot.ts'
import { editSpaces } from '../server/projects/spaces.ts'
import { PAGE_ONLY } from '../server/guard.ts'
import { mcp, type Door } from '../server/mcp/mcp.ts'
import { planJump, type Place } from '../src/shared/jump.ts'
import {
  NO_SPACE,
  NO_SPACES,
  isSpaceKey,
  placeSpaceKey,
  kehikkoOfSpace,
  rememberedIn,
  spaceKehikkoOf,
  spaceKehikotFrom,
  spaceKeyOf,
  withRemembered,
} from '../src/shared/spaceKehikot.ts'
import { kehikkoForEdit } from '../src/app/useSpaceKehikot.ts'
import { resetSpaceKehikot } from '../src/host/spaceKehikotStore.ts'
import type { Canvas } from '../src/shared/canvases.ts'

/*
 * Which kehikko each space uses (`shared/spaceKehikot.ts`): the rules, the
 * host's store in `frame.sqlite` and how it follows the spaces' edits, its routes, and the plan of an
 * agent's jump that reads it.
 */

const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'kehikko-space-kehikot-')))
afterAll(() => {
  setSpaceChanges(null)
  rmSync(root, { recursive: true, force: true })
})
afterEach(() => {
  setSpaceChanges(null)
  resetSpaceKehikot()
})

const CANVASES = [
  { id: 1, key: 'main', name: 'Main', project: 1, placements: [] },
  { id: 2, key: 'review', name: 'Review', project: 1, placements: [] },
  { id: 3, key: 'main', name: 'Main', project: 2, placements: [] },
] as unknown as Canvas[]

describe('the rules', () => {
  test('a subject’s space is its path of ids; none and "All spaces" are the one key of no space', () => {
    expect(spaceKeyOf({ epic: null, parts: [] })).toBe(NO_SPACE)
    expect(spaceKeyOf({ epic: null, scope: 'project', parts: [] })).toBe(NO_SPACE)
    expect(spaceKeyOf({ epic: 'auth', parts: [] })).toBe('auth')
    expect(spaceKeyOf({ epic: 'auth', parts: ['login'] })).toBe('auth/login')
    /* Several children picked: the space they are picked in. */
    expect(spaceKeyOf({ epic: 'auth', parts: ['login', 'session'] })).toBe('auth')
    expect(spaceKeyOf({ epic: 'auth', parts: ['login'], space: { ids: ['auth', 'login', 'errors'], picked: [] } })).toBe('auth/login/errors')
    expect(placeSpaceKey({ epic: 'auth', parts: ['login'], space: ['auth', 'login', 'errors'] })).toBe('auth/login/errors')
    expect(placeSpaceKey({ epic: null, scope: 'project', parts: [] })).toBe(NO_SPACE)
  })

  test('a remembered kehikko opens only while it is one of the project’s', () => {
    const memory = withRemembered(withRemembered(NO_SPACES, 1, 'auth', 'review'), 1, NO_SPACE, 'main')
    expect(rememberedIn(memory, 1, 'auth', CANVASES)?.id).toBe(2)
    expect(rememberedIn(memory, 1, NO_SPACE, CANVASES)?.id).toBe(1)
    /* Never looked at: today's rule. */
    expect(rememberedIn(memory, 1, 'billing', CANVASES)).toBeNull()
    /* Deleted, or the same key in another project: passed over. */
    expect(rememberedIn(memory, 1, 'auth', CANVASES.filter((one) => one.id !== 2))).toBeNull()
    expect(rememberedIn(withRemembered(NO_SPACES, 2, 'auth', 'review'), 2, 'auth', CANVASES)).toBeNull()
  })

  test('a space without its own row has none of its own, and uses the nearest space above it that has one', () => {
    const memory = withRemembered(NO_SPACES, 1, 'auth', 'review')
    expect(rememberedIn(memory, 1, 'auth/login', CANVASES)).toBeNull()
    expect(kehikkoOfSpace(memory, 1, 'auth/login', CANVASES)?.id).toBe(2)
    expect(kehikkoOfSpace(memory, 1, 'billing', CANVASES)).toBeNull()
    expect(kehikkoOfSpace(withRemembered(memory, 1, NO_SPACE, 'main'), 1, 'billing', CANVASES)?.id).toBe(1)
  })

  test('writing what is already held is the same object; a write changes only that space', () => {
    const memory = withRemembered(NO_SPACES, 1, 'auth', 'review')
    expect(withRemembered(memory, 1, 'auth', 'review')).toBe(memory)
    expect(withRemembered(memory, 1, 'billing', 'main')).toEqual({ '1': { auth: 'review', billing: 'main' } })
  })

  test('what a page posts and what a host answers are kept to what they may say', () => {
    expect(spaceKehikkoOf({ project: 1, space: 'auth/login', kehikko: 'review' })).toEqual({ project: 1, space: 'auth/login', kehikko: 'review' })
    expect(spaceKehikkoOf({ project: 1, space: '', kehikko: 'main' })).toEqual({ project: 1, space: '', kehikko: 'main' })
    for (const bad of [null, [], { project: 0, space: '', kehikko: 'main' }, { project: 1, space: 'Auth', kehikko: 'main' }, { project: 1, space: 'auth//x', kehikko: 'main' }, { project: 1, space: 'auth', kehikko: '' }, { project: 1, space: 'auth', kehikko: '../x' }]) {
      expect(spaceKehikkoOf(bad)).toBeNull()
    }
    expect(isSpaceKey(Array.from({ length: 13 }, () => 'a').join('/'))).toBe(false)
    expect(spaceKehikotFrom({ '1': { auth: 'review', Bad: 'x', ok: 'no/slash' }, x: { auth: 'main' }, '2': 'no' })).toEqual({ '1': { auth: 'review' } })
  })

  test('the person’s own move to a space opens its kehikko, or the nearest above it; staying in the space keeps the one open', () => {
    resetSpaceKehikot(withRemembered(withRemembered(NO_SPACES, 1, 'auth', 'review'), 1, NO_SPACE, 'main'))
    const subjects = { 1: { epic: null, parts: [], selection: [] } }
    expect(kehikkoForEdit(1, subjects, { space: { ids: ['auth'], picked: [] } }, CANVASES)?.id).toBe(2)
    expect(kehikkoForEdit(1, subjects, { epic: 'auth' }, CANVASES)?.id).toBe(2)
    /* Billing has none of its own: the root's. */
    expect(kehikkoForEdit(1, subjects, { epic: 'billing' }, CANVASES)?.id).toBe(1)
    const inAuth = { 1: { epic: 'auth', parts: [], selection: [] } }
    expect(kehikkoForEdit(1, inAuth, { scope: 'project' }, CANVASES)?.id).toBe(1)
    /* A pick of refs, or the same space again: no move, nothing opened. */
    expect(kehikkoForEdit(1, inAuth, { selection: ['gh#1'] }, CANVASES)).toBeNull()
    expect(kehikkoForEdit(1, inAuth, { epic: 'auth' }, CANVASES)).toBeNull()
    /* A child with none of its own: its parent's. */
    expect(kehikkoForEdit(1, inAuth, { parts: ['login'] }, CANVASES)?.id).toBe(2)
    /* Nothing anywhere: the kehikko stays. */
    resetSpaceKehikot(NO_SPACES)
    expect(kehikkoForEdit(1, subjects, { epic: 'billing' }, CANVASES)).toBeNull()
  })
})

describe('the page’s wiring', () => {
  const app = readFileSync(join(import.meta.dir, '..', 'src', 'App.tsx'), 'utf8')
  test('every move of the person’s own to a space goes through `toSpace`, and the memory is kept once a switch is shown', () => {
    expect(app).toContain('onPick: (ids, picked) => toSpace({ space: { ids, picked: picked ?? [] } })')
    expect(app).toContain("onPickAll: () => toSpace({ scope: 'project' })")
    expect(app).toContain("useSpaceKehikot({ projectId, about, open, shown: calm.phase === 'shown', canvasesRef })")
    expect(app).toMatch(/useProjectActions\(\{[\s\S]*?kehikkoFor,\n {2}\}\)/)
    expect(app).toContain('const { toSpace, kehikkoFor, openKehikko } = useSpaceMoves({ projectId, subjects, canvasesRef, setOpenId, changeSubject })')
    /* The kehikko first, then the space: one switch, the still copy made of what was on screen. */
    const moves = readFileSync(join(import.meta.dir, '..', 'src', 'app', 'useSpaceKehikot.ts'), 'utf8')
    expect(moves).toMatch(/if \(there\) setOpenId\(there\.id\)\n\s*changeSubject\(edit\)/)
    /* As a transition, the space's and the footer reel's alike: the press paints first, the switch right after it. */
    expect(moves).toMatch(/startTransition\(\(\) => \{\n\s*if \(there\) setOpenId/)
    expect(moves).toContain('startTransition(() => setOpenId(id))')
    expect(app).toContain('onOpen={openKehikko}')
  })

  test('the host follows every space edit with the memory, beside the worktrees, and hands the store to its desk', () => {
    const server = readFileSync(join(import.meta.dir, '..', 'server', 'server.ts'), 'utf8')
    /* Every follower is in one place (`spaceFollowers`): the worktrees first, then the memory beside them. */
    expect(server).toMatch(/setSpaceChanges\(spaceFollowers\(db, \{ checkouts: spaceCheckoutRows, kehikot: spaceKehikot,/)
    const followers = readFileSync(join(import.meta.dir, '..', 'server', 'projects', 'followSpaces.ts'), 'utf8')
    expect(followers).toMatch(/keepers\.checkouts\.follow\(root, change\),\n\s*\(\) => keepers\.kehikot\.follow\(root, change\)/)
    expect(server).toContain('kehikkoDesk({ db, wakes, agentModulesOfCanvas, kehikkoSettingsAnswer, spaceKehikot })')
  })
})

describe('an agent’s jump that names no kehikko', () => {
  const now: Place = { project: 1, kehikko: 'main', epic: null, parts: [], step: null }
  const facts = (memory: Record<string, string>) => ({
    projects: [{ id: 1, name: 'p1' }, { id: 2, name: 'p2' }],
    kehikotOf: (project: number) => CANVASES.filter((one) => one.project === project).map((one) => ({ key: one.key!, name: one.name })),
    subjectOf: () => ({ epic: 'auth', parts: [] }),
    remembered: (place: Omit<Place, 'kehikko' | 'step'>) => memory[`${place.project}:${placeSpaceKey(place)}`] ?? null,
  })

  test('into another space opens the one last looked at there', () => {
    const plan = planJump({ epic: 'auth' }, now, facts({ '1:auth': 'review' }))
    expect(plan).toMatchObject({ kind: 'go', target: { kehikko: 'review', epic: 'auth' } })
  })

  test('with none remembered there, the kehikko stays', () => {
    expect(planJump({ epic: 'auth' }, now, facts({}))).toMatchObject({ kind: 'go', target: { kehikko: 'main' } })
  })

  test('naming a kehikko wins over the memory', () => {
    expect(planJump({ epic: 'auth', kehikko: 'main' }, now, facts({ '1:auth': 'review' }))).toMatchObject({ kind: 'go', target: { kehikko: 'main' } })
  })

  test('staying in the space, the memory of it is not read: the kehikko stays and a jump there is ignored', () => {
    const inAuth: Place = { ...now, epic: 'auth' }
    expect(planJump({ epic: 'auth' }, inAuth, facts({ '1:auth': 'review' }))).toMatchObject({ kind: 'ignored' })
  })

  test('into another project, the space it stands in there', () => {
    expect(planJump({ project: 2 }, now, facts({ '2:auth': 'main' }))).toMatchObject({ kind: 'go', target: { project: 2, kehikko: 'main' } })
    expect(planJump({ project: 2 }, now, facts({}))).toMatchObject({ kind: 'go', target: { project: 2, kehikko: null } })
  })

  test('the door’s tool says what a kehikko left out opens', async () => {
    const door = { db: open(':memory:'), which: () => ({ ok: false, why: 'none' }), wake: () => {}, epicsChanged: () => {}, dispositionsChanged: () => {}, seen: async () => [] } as unknown as Door
    const listed = await mcp({ id: 1, method: 'tools/list' }, door, { name: 'kehikko', version: '0' })
    const tools = (listed.body as { result: { tools: { name: string; inputSchema: { properties: Record<string, { description: string }> } }[] } }).result.tools
    for (const name of ['jump', 'offer_jump']) {
      expect(tools.find((one) => one.name === name)!.inputSchema.properties.kehikko!.description).toContain('Left out: the space’s own kehikko.')
    }
    /* And no tool of the door writes it: none names it. */
    expect(JSON.stringify(tools)).not.toContain('space-kehikot')
  })
})

let count = 0
const folder = (): string => {
  const dir = join(root, `p${count++}`)
  mkdirSync(dir)
  return dir
}
function added(db: ReturnType<typeof open>, dir: string): number {
  const one = addProject(db, dir, 'p')
  if (!one.ok) throw new Error(one.why)
  return one.project.id
}
function world() {
  const dir = folder()
  const db = open(':memory:')
  const id = added(db, dir)
  let clock = 1000
  const store = new SpaceKehikot(db, () => clock++)
  return { dir, db, id, store }
}

describe('the host’s store', () => {
  test('one row a space, the last choice made wins, and it reads back after the database is opened again', () => {
    const file = join(root, `frame-${count++}.sqlite`)
    const db = open(file)
    const id = added(db, folder())
    const first = new SpaceKehikot(db)
    expect(first.remember(id, 'auth', 'main')).toBe(true)
    /* Two windows: each says its own; the row is the last one said. */
    first.remember(id, 'auth', 'review')
    first.remember(id, NO_SPACE, 'main')
    expect(first.remember(999, 'auth', 'main')).toBe(false)
    db.close()
    const again = new SpaceKehikot(open(file))
    expect(again.all()).toEqual({ [String(id)]: { auth: 'review', '': 'main' } })
  })

  test('a space renamed keeps its row; moved, its row and those under it follow; removed, they go', () => {
    const one = world()
    setSpaceChanges((path, change) => one.store.follow(path, change))
    for (const name of ['Auth', 'Billing']) expect(editSpaces(one.dir, { create: { parent: [], name } }).outcome).toBe('changed')
    expect(editSpaces(one.dir, { create: { parent: ['auth'], name: 'Login' } }).outcome).toBe('changed')
    expect(editSpaces(one.dir, { create: { parent: ['auth', 'login'], name: 'Errors' } }).outcome).toBe('changed')
    one.store.remember(one.id, 'auth/login', 'review')
    one.store.remember(one.id, 'auth/login/errors', 'main')
    one.store.remember(one.id, 'auth', 'main')
    one.store.remember(one.id, NO_SPACE, 'main')
    const rows = () => one.store.all()[String(one.id)]
    expect(editSpaces(one.dir, { rename: { path: ['auth', 'login'], name: 'Sign in' } }).outcome).toBe('changed')
    expect(rows()).toEqual({ auth: 'main', 'auth/login': 'review', 'auth/login/errors': 'main', '': 'main' })
    expect(editSpaces(one.dir, { create: { parent: ['auth'], name: 'Session' } }).outcome).toBe('changed')
    expect(editSpaces(one.dir, { move: { path: ['auth', 'login', 'errors'], parent: ['auth', 'session'] } }).outcome).toBe('changed')
    expect(rows()).toEqual({ auth: 'main', 'auth/login': 'review', 'auth/session/errors': 'main', '': 'main' })
    expect(editSpaces(one.dir, { remove: { path: ['auth', 'session'], confirm: true } }).outcome).toBe('changed')
    expect(editSpaces(one.dir, { purge: { path: ['auth', 'session'] } }).outcome).toBe('changed')
    expect(rows()).toEqual({ auth: 'main', 'auth/login': 'review', '': 'main' })
    expect(editSpaces(one.dir, { remove: { path: ['auth'], confirm: true } }).outcome).toBe('changed')
    expect(editSpaces(one.dir, { purge: { path: ['auth'] } }).outcome).toBe('changed')
    expect(rows()).toEqual({ '': 'main' })
  })

  test('a removal takes only its own subtree: not a sibling whose id starts the same, not another project’s', () => {
    const one = world()
    const other = added(one.db, folder())
    one.store.remember(one.id, 'auth', 'main')
    one.store.remember(one.id, 'auth-2', 'main')
    one.store.remember(other, 'auth', 'main')
    one.store.follow(one.dir, { removed: ['auth'] })
    expect(one.store.all()).toEqual({ [String(one.id)]: { 'auth-2': 'main' }, [String(other)]: { auth: 'main' } })
  })

  test('a move onto a path a space left without a word drops what was kept there', () => {
    const one = world()
    one.store.remember(one.id, 'a/x', 'main')
    one.store.remember(one.id, 'b/x', 'review')
    one.store.follow(one.dir, { moved: { from: ['a', 'x'], to: ['b', 'x'] } })
    expect(one.store.all()[String(one.id)]).toEqual({ 'b/x': 'main' })
  })
})

describe('the routes', () => {
  const desk = (store: SpaceKehikot, db: ReturnType<typeof open>) =>
    kehikkoDesk({ db, wakes: { woke: () => {} }, agentModulesOfCanvas: () => [], kehikkoSettingsAnswer: () => ({}), spaceKehikot: store })
  const ask = (method: string, body?: unknown) =>
    new Request(`http://127.0.0.1/host/space-kehikot`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }) })

  test('the write is the page’s alone, and the read answers everything kept', async () => {
    expect(KEHIKKO_ROUTES.rememberSpaceKehikko).toMatchObject({ method: 'POST', path: '/host/space-kehikot', pageOnly: true })
    expect(PAGE_ONLY).toContain('/host/space-kehikot')
    const one = world()
    const routes = desk(one.store, one.db)
    const wrote = await routes.route(ask('POST', { project: one.id, space: 'auth', kehikko: 'review' }), new URL('http://127.0.0.1/host/space-kehikot'))
    expect(wrote!.status).toBe(200)
    expect(await wrote!.json()).toEqual({ ok: true, remembered: { [String(one.id)]: { auth: 'review' } } })
    const read = await routes.route(ask('GET'), new URL('http://127.0.0.1/host/space-kehikot'))
    expect(await read!.json()).toEqual({ ok: true, remembered: { [String(one.id)]: { auth: 'review' } } })
    const bad = await routes.route(ask('POST', { project: one.id, space: 'Auth!', kehikko: 'review' }), new URL('http://127.0.0.1/host/space-kehikot'))
    expect(bad!.status).toBe(400)
    const nobody = await routes.route(ask('POST', { project: 999, space: 'auth', kehikko: 'review' }), new URL('http://127.0.0.1/host/space-kehikot'))
    expect(nobody!.status).toBe(404)
  })
})
