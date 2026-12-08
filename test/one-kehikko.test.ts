import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { kehikkoOf } from '../server/agents/adoption.ts'
import { call, type Door } from '../server/mcp/mcp.ts'
import { mapText } from '../server/mcp/tools/map.ts'
import { createCanvas, listCanvases, open, setSubject } from '../server/projects/canvases.ts'
import { giveSpaceKehikko, kehikkoChoiceIn, kehikkoNamed, kehikkoPlanOf } from '../server/projects/newSpaceKehikko.ts'
import { addProject, type Project } from '../server/projects/projects.ts'
import { SpaceKehikot } from '../server/projects/spaceKehikot.ts'
import { setSpaceChanges } from '../server/projects/spaceChanges.ts'
import { spaceDesk } from '../server/projects/spaceRoutes.ts'
import { editSpaces, spaceTree } from '../server/projects/spaces.ts'
import { readMap } from '../server/projects/spacesMap.ts'
import { Openness } from '../server/page/open.ts'
import { swapsSpace } from '../src/app/useSpaceKehikot.ts'
import { resetSpaceKehikot } from '../src/host/spaceKehikotStore.ts'
import type { Canvas } from '../src/shared/canvases.ts'
import { kehikkoOfSpace, NO_SPACE, NO_SPACES, withRemembered } from '../src/shared/spaceKehikot.ts'

/*
 * One space has one kehikko (the person, 8 Dec 2026). The rule a space's kehikko is read by, on the page and
 * the server alike; the server's defaults that follow it (work started in a space, the root space's kehikko);
 * the kehikko a new space starts with, chosen by its creator (`edit_space` create, the page's new space); an
 * agent's jump that would swap one, refused; and the Spaces Map saying each space's kehikko.
 */

const PAGE = [
  { id: 1, key: 'main', name: 'Main', project: 1, placements: [] },
  { id: 2, key: 'review', name: 'Review', project: 1, placements: [] },
  { id: 3, key: 'write', name: 'Write', project: 1, placements: [] },
] as unknown as Canvas[]

describe('the rule', () => {
  test('a space’s own, else the nearest above it, each passed over when its kehikko is gone', () => {
    const memory = withRemembered(withRemembered(withRemembered(NO_SPACES, 1, NO_SPACE, 'main'), 1, 'auth', 'review'), 1, 'auth/login', 'gone')
    expect(kehikkoOfSpace(memory, 1, 'auth/login/errors', PAGE)?.key).toBe('review')
    expect(kehikkoOfSpace(memory, 1, 'billing', PAGE)?.key).toBe('main')
    expect(kehikkoOfSpace(memory, 1, NO_SPACE, PAGE)?.key).toBe('main')
    expect(kehikkoOfSpace(memory, 2, 'auth', PAGE)).toBeNull()
  })

  test('the page keeps a kehikko for a space only when it is not the one the space uses: a swap', () => {
    resetSpaceKehikot(withRemembered(NO_SPACES, 1, 'auth', 'review'))
    expect(swapsSpace(1, 'auth', 'review', PAGE)).toBe(false)
    /* A child using its parent's is not given a row by being looked at. */
    expect(swapsSpace(1, 'auth/login', 'review', PAGE)).toBe(false)
    expect(swapsSpace(1, 'auth/login', 'write', PAGE)).toBe(true)
    /* Nothing anywhere: the first look is its own. */
    expect(swapsSpace(1, 'billing', 'main', PAGE)).toBe(true)
    resetSpaceKehikot()
  })

  test('work in a space is done on its kehikko; a key named wins; with nothing kept, the project’s first', () => {
    const rows = PAGE.map((one) => ({ ...one, key: one.key ?? null }))
    const memory = withRemembered(NO_SPACES, 1, 'auth', 'review')
    expect(kehikkoOf(rows, 1, null, 'auth/login', memory)?.key).toBe('review')
    expect(kehikkoOf(rows, 1, 'write', 'auth', memory)?.key).toBe('write')
    expect(kehikkoOf(rows, 1, null, 'billing', memory)?.key).toBe('main')
    expect(kehikkoOf(rows, 1, null)?.key).toBe('main')
  })

  test('a parent’s start and the server’s defaults ask for the space’s kehikko', () => {
    const calls = readFileSync(join(import.meta.dir, '..', 'server', 'agents', 'serviceCalls.ts'), 'utf8')
    expect(calls).toContain('this.deps.kehikkoAt(ask.project, null, ask.space)')
    const server = readFileSync(join(import.meta.dir, '..', 'server', 'server.ts'), 'utf8')
    expect(server.match(/kehikkoAt: \(project, key, space\) => kehikkoOf\(listCanvases\(db\), project, key, keyOf\(space \?\? \[\]\), spaceKehikot\.all\(\)\)/g)?.length).toBe(2)
  })
})

/* ------------------------------------------------------------ the host */

let root: string
let db: ReturnType<typeof open>
let project: Project
let openness: Openness
let asked: unknown[]
beforeEach(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'kehikko-one-kehikko-')))
  db = open(':memory:')
  const dir = join(root, 'p')
  mkdirSync(dir)
  const added = addProject(db, dir, 'p')
  if (!added.ok) throw new Error(added.why)
  project = added.project
  createCanvas(db, 'Main', project.id)
  createCanvas(db, 'Review', project.id)
  for (const name of ['Auth', 'Billing']) expect(editSpaces(project.path, { create: { parent: [], name } }).outcome).toBe('changed')
  openness = new Openness()
  openness.reported('page-1', listCanvases(db)[0]!.id)
  asked = []
  spaceKehikotTold = 0
})
afterEach(() => {
  db.close()
  rmSync(root, { recursive: true, force: true })
})

const named = (name: string) => listCanvases(db).find((one) => one.name === name)!
let spaceKehikotTold = 0
const door = (): Door =>
  ({
    db,
    spaceKehikotChanged: () => void spaceKehikotTold++,
    which: () => openness.open(),
    watched: () => openness.every(),
    wake: () => {},
    epicsChanged: () => {},
    dispositionsChanged: () => {},
    seen: async () => [],
    headers: {
      on: () => new Map(),
      press: async () => null,
      jump: async (k: number, ask: unknown) => {
        asked.push({ k, ask })
        return { ok: true, why: '', told: [] }
      },
    },
    jumps: new Map(),
    now: () => 1_000_000,
  }) as unknown as Door
const rows = () => new SpaceKehikot(db).all()[String(project.id)] ?? {}

describe('the kehikko a new space starts with', () => {
  test('the choice is read before anything is made, and refused in words', () => {
    expect(kehikkoChoiceIn(undefined)).toEqual({ ok: true, choice: { kind: 'new', name: null } })
    expect(kehikkoChoiceIn({ use: 'main' })).toEqual({ ok: true, choice: { kind: 'use', kehikko: 'main' } })
    expect(kehikkoChoiceIn({ from: { kehikko: 3 }, name: 'Copy' })).toMatchObject({ ok: true, choice: { kind: 'from', project: null, kehikko: 3, name: 'Copy' } })
    for (const bad of ['main', [], { use: '' }, { use: 'a', from: { kehikko: 'b' } }, { from: {} }, { name: 'x'.repeat(61) }]) expect(kehikkoChoiceIn(bad).ok).toBe(false)
    expect(kehikkoPlanOf(db, project.id, { kind: 'use', kehikko: 'nope' })).toMatchObject({ ok: false, why: expect.stringContaining('Its kehikot: ') })
    expect(kehikkoNamed(listCanvases(db), 'REVIEW')).toMatchObject({ name: 'Review' })
  })

  test('none chosen: a new empty kehikko named as the space, and it is the space’s', () => {
    const before = listCanvases(db).length
    const given = giveSpaceKehikko(db, project.id, ['auth'], 'Auth', { kind: 'new', name: null })
    expect(given).toMatchObject({ ok: true, canvas: { name: 'Auth', placements: [] } })
    expect(listCanvases(db).length).toBe(before + 1)
    expect(rows()).toEqual({ auth: (given as { canvas: { key: string } }).canvas.key })
  })

  test('edit_space create: none chosen makes one; use takes one of the project’s; from makes one from another; a bad choice makes no space', async () => {
    const made = await call('edit_space', { project: project.path, create: { parent: ['auth'], name: 'Login' } }, door())
    expect(made.failed).toBe(false)
    expect(made.text).toContain('It has a new empty kehikko, Login')
    expect(rows()['auth/login']).toBe(named('Login').key)
    expect(spaceKehikotTold).toBe(1)

    const used = await call('edit_space', { project: project.path, create: { parent: ['auth'], name: 'Session', kehikko: { use: 'Review' } } }, door())
    expect(used.text).toContain('It uses the kehikko Review')
    expect(rows()['auth/session']).toBe(named('Review').key)

    const copied = await call('edit_space', { project: project.path, create: { parent: [], name: 'Docs', kehikko: { from: { kehikko: 'Main' }, name: 'Docs desk' } } }, door())
    expect(copied.text).toContain('made from Main')
    expect(rows().docs).toBe(named('Docs desk').key)

    const bad = await call('edit_space', { project: project.path, create: { parent: [], name: 'Nowhere', kehikko: { use: 'nope' } } }, door())
    expect(bad.failed).toBe(true)
    expect(spaceTree(project.path).map((one) => one.id)).not.toContain('nowhere')
    expect(spaceKehikotTold).toBe(3)
  })

  test('a space moved to any depth takes its kehikko along, and so do the spaces under it', async () => {
    const store = new SpaceKehikot(db)
    setSpaceChanges((path, change) => store.follow(path, change))
    try {
      expect((await call('edit_space', { project: project.path, create: { parent: ['billing'], name: 'Invoices', kehikko: { use: 'Review' } } }, door())).failed).toBe(false)
      store.remember(project.id, 'billing', named('Main').key)
      /* A top-level space under another (move at any depth): its row and its sub-space's row follow. */
      expect((await call('edit_space', { project: project.path, move: { path: ['billing'], parent: ['auth'] } }, door())).failed).toBe(false)
      expect(rows()).toMatchObject({ 'auth/billing': named('Main').key, 'auth/billing/invoices': named('Review').key })
      expect(rows().billing).toBeUndefined()
      expect(store.of(project.id, ['auth', 'billing', 'invoices'])?.name).toBe('Review')
    } finally {
      setSpaceChanges(null)
    }
  })

  test('the page’s new space: the kehikko it chose, said back; the pages are told to read each space’s kehikko once it has it', async () => {
    let told = 0
    const desk = spaceDesk({ db, wakes: { epicsChanged: () => {}, spaceKehikotChanged: () => void told++ }, listEpics: () => [], epicWritten: () => {}, partsEdited: () => ({}) as never, spacesEdited: (at, edit) => editSpaces(at.path, edit) })
    const post = (body: unknown) => desk.route(new Request('http://127.0.0.1/host/spaces', { method: 'POST', body: JSON.stringify(body) }), new URL('http://127.0.0.1/host/spaces'))
    const answer = (await (await post({ project: project.id, create: { parent: ['billing'], name: 'Invoices', kehikko: { use: named('Review').key } } }))!.json()) as { outcome: string; kehikko: { key: string } | null }
    expect(answer).toMatchObject({ outcome: 'changed', kehikko: { key: named('Review').key, name: 'Review' } })
    expect(rows()['billing/invoices']).toBe(named('Review').key)
    expect(told).toBe(1)
    const refused = (await (await post({ project: project.id, create: { parent: [], name: 'X', kehikko: { use: 'nope' } } }))!.json()) as { outcome: string }
    expect(refused.outcome).toBe('declined')
    expect(told).toBe(1)
    expect(spaceTree(project.path).map((one) => one.id)).not.toContain('x')
  })
})

describe('an agent’s jump never swaps a space’s kehikko', () => {
  test('naming another kehikko than the space uses is refused, with the space that uses it and offer_jump', async () => {
    const store = new SpaceKehikot(db)
    store.remember(project.id, 'auth', named('Main').key)
    store.remember(project.id, 'billing', named('Review').key)
    const refused = await call('jump', { space: ['auth'], kehikko: 'Review' }, door())
    expect(refused.failed).toBe(true)
    expect(refused.text).toContain('only the person swaps it')
    expect(refused.text).toContain('Review is the kehikko of space')
    expect(refused.text).toContain('offer_jump')
    expect(asked).toEqual([])
    /* The space's own, named or left out, goes. */
    expect((await call('jump', { space: ['auth'], kehikko: 'Main' }, door())).failed).toBe(false)
    setSubject(db, project.id, { epic: 'billing' })
    /* No space named: the one open there, billing, uses Review. */
    expect((await call('jump', { kehikko: 'Main' }, door())).text).toContain('only the person swaps it')
  })
})

describe('the Spaces Map', () => {
  test('says each space’s one kehikko, its own or the nearest above it', async () => {
    const store = new SpaceKehikot(db)
    store.remember(project.id, NO_SPACE, named('Main').key)
    store.remember(project.id, 'billing', named('Review').key)
    const map = await readMap({ db, project: { id: project.id, path: project.path, uid: project.uid ?? null }, entries: [], nameOf: (id) => id }, [])
    expect(Object.fromEntries(map.nodes.map((node) => [node.key, node.kehikko]))).toEqual({ auth: 'Main', billing: 'Review' })
    expect(mapText(map, null, 'p')).toContain('Billing (billing, kehikko "Review")')
  })
})
