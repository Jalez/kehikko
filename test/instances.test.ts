import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createCanvas, editCanvas, keepFor, open } from '../server/projects/canvases.ts'
import { addProject } from '../server/projects/projects.ts'
import { followInstances, keepInstance, keepInstanceView, readInstances, settleSwap } from '../server/projects/instanceState.ts'
import { SpaceKehikot } from '../server/projects/spaceKehikot.ts'
import { KEHIKKO_ROUTES } from '../server/projects/kehikkoRoutes.ts'
import { PAGE_ONLY } from '../server/guard.ts'
import { instanceFor, instanceSlot, instanceSpaceForWrite, instanceSpaceOf, instanceView, viewsChanged, withInstanceViews } from '../src/shared/instances.ts'
import { keptFor, keptWritten } from '../src/host/kept.ts'
import { placementSchema, type Placement } from '../src/shared/canvases.ts'

/*
 * Module instances belong to the space, not the kehikko (protocol 2.133.0): the store
 * (`server/projects/instanceState.ts`), how a swap settles it, and the page's rules
 * (`shared/instances.ts`, `host/kept.ts`).
 */

const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'kehikko-instances-')))
afterAll(() => rmSync(root, { recursive: true, force: true }))

let count = 0
function world() {
  const dir = join(root, `p${count++}`)
  mkdirSync(dir)
  const db = open(':memory:')
  const added = addProject(db, dir, 'p')
  if (!added.ok) throw new Error(added.why)
  const project = added.project.id
  const wide = createCanvas(db, 'Wide', project, 'wide')
  const narrow = createCanvas(db, 'Narrow', project, 'narrow')
  return { db, dir, project, wide, narrow }
}

const placed = (i: string, more: Partial<Placement> = {}): Placement => placementSchema.parse({ i, x: 0, y: 0, w: 4, h: 4, wish: 4, ...more })

describe('the store', () => {
  test('a module keeps a string per project, space and module; another space is another instance', () => {
    const one = world()
    expect(keepInstance(one.db, one.project, 'auth', 'kehikot.claude', '{"chat":"a"}')).toBe(true)
    expect(keepInstance(one.db, one.project, '', 'kehikot.claude', '{"chat":"root"}')).toBe(true)
    expect(keepInstance(one.db, 999, 'auth', 'kehikot.claude', 'x')).toBe(false)
    expect(readInstances(one.db, 'kehikot.claude')).toEqual({
      [instanceSlot(one.project, 'auth')]: { state: '{"chat":"a"}', view: null },
      [instanceSlot(one.project, '')]: { state: '{"chat":"root"}', view: null },
    })
    /* A view and a string are kept side by side; neither overwrites the other. */
    keepInstanceView(one.db, one.project, 'auth', 'kehikot.claude', instanceView({ filters: { show: 'mine' } }))
    expect(readInstances(one.db, 'kehikot.claude')[instanceSlot(one.project, 'auth')]).toEqual({
      state: '{"chat":"a"}',
      view: { filters: { show: 'mine' }, refreshEvery: null, version: null, scope: null },
    })
  })

  test('a swap seeds every module of the kehikko the space had, starts the new one\'s afresh, and overwrites nothing', () => {
    const one = world()
    editCanvas(one.db, one.wide.id, { placements: [placed('kehikot.claude', { filters: { show: 'mine' } }), placed('kehikot.editor')] })
    editCanvas(one.db, one.narrow.id, { placements: [placed('kehikot.claude'), placed('kehikot.terminal')] })
    keepFor(one.db, one.wide.id, 'kehikot.claude', '{"chat":"wide"}')
    keepInstance(one.db, one.project, 'auth', 'kehikot.editor', '{"tabs":["mine"]}')
    settleSwap(one.db, one.project, 'auth', one.wide.id, one.narrow.id)
    const slot = instanceSlot(one.project, 'auth')
    expect(readInstances(one.db, 'kehikot.claude')[slot]).toEqual({ state: '{"chat":"wide"}', view: instanceView({ filters: { show: 'mine' } }) })
    /* Already the instance's: kept as it was. */
    expect(readInstances(one.db, 'kehikot.editor')[slot]?.state).toBe('{"tabs":["mine"]}')
    /* Only on the new kehikko: a fresh instance, not that kehikko's container. */
    expect(readInstances(one.db, 'kehikot.terminal')[slot]).toEqual({ state: null, view: instanceView({}) })
    /* Nothing deleted: the kehikko's own container string is still there. */
    expect(one.db.query('select state from container_state where canvas = ? and module = ?').get(one.wide.id, 'kehikot.claude')).toEqual({ state: '{"chat":"wide"}' })
  })

  test('remembering a space\'s kehikko settles its instances; a space just made is not given the ones above it', () => {
    const one = world()
    editCanvas(one.db, one.wide.id, { placements: [placed('kehikot.claude')] })
    editCanvas(one.db, one.narrow.id, { placements: [placed('kehikot.claude')] })
    keepFor(one.db, one.wide.id, 'kehikot.claude', 'from-wide')
    const store = new SpaceKehikot(one.db)
    store.remember(one.project, 'auth', 'wide')
    /* The space used no kehikko before: nothing to carry, and its modules go on reading what Wide kept. */
    expect(readInstances(one.db, 'kehikot.claude')).toEqual({})
    store.remember(one.project, 'auth', 'narrow')
    expect(readInstances(one.db, 'kehikot.claude')[instanceSlot(one.project, 'auth')]?.state).toBe('from-wide')
    /* `auth/login` had no kehikko of its own (it showed auth's); made now, it starts afresh. */
    store.remember(one.project, 'auth/login', 'narrow', { fresh: true })
    expect(readInstances(one.db, 'kehikot.claude')[instanceSlot(one.project, 'auth/login')]).toEqual({ state: null, view: instanceView({}) })
  })

  test('a moved space takes its instances along, those under it too; a removed one\'s stay', () => {
    const one = world()
    keepInstance(one.db, one.project, 'a', 'kehikot.claude', 'a')
    keepInstance(one.db, one.project, 'a/x', 'kehikot.claude', 'ax')
    keepInstance(one.db, one.project, 'a-2', 'kehikot.claude', 'a2')
    followInstances(one.db, one.dir, { moved: { from: ['a'], to: ['b', 'a'] } })
    const slots = Object.keys(readInstances(one.db, 'kehikot.claude')).sort()
    expect(slots).toEqual([instanceSlot(one.project, 'a-2'), instanceSlot(one.project, 'b/a'), instanceSlot(one.project, 'b/a/x')].sort())
    followInstances(one.db, one.dir, { removed: ['b'] })
    expect(Object.keys(readInstances(one.db, 'kehikot.claude')).length).toBe(3)
  })

  test('the view route is the page\'s alone', () => {
    expect(PAGE_ONLY).toContain(KEHIKKO_ROUTES.instanceView.path)
  })
})

describe('the page', () => {
  test('a frame is told its instance: its module in the space shown, the root when none', () => {
    expect(instanceFor(instanceSpaceOf({ space: { path: [{ id: 'auth' }, { id: 'login' }] } }), 'kehikot.claude')).toEqual({
      key: 'auth/login:kehikot.claude',
      space: ['auth', 'login'],
      module: 'kehikot.claude',
    })
    expect(instanceFor(instanceSpaceOf({ space: null }), 'kehikot.claude').key).toBe(':kehikot.claude')
  })

  test('a write is filed for the instance it names when it is its own, else its frame\'s', () => {
    expect(instanceSpaceForWrite('kehikot.claude', 'auth:kehikot.claude', ':kehikot.claude')).toBe('auth')
    expect(instanceSpaceForWrite('kehikot.claude', 'auth:kehikot.other', 'billing:kehikot.claude')).toBe('billing')
    expect(instanceSpaceForWrite('kehikot.claude', undefined, undefined)).toBeNull()
    expect(instanceSpaceForWrite('kehikot.claude', 'auth:kehikot.other', null)).toBeNull()
  })

  test('the string a frame is handed: the instance\'s, then the kehikko\'s container while it has none', () => {
    const slot = instanceSlot(1, 'auth')
    const presence = { state: 'module-wide', kept: { 7: 'from-wide', 8: 'from-narrow' }, instances: { [slot]: { state: 'instance', view: null } } }
    /* A swap from kehikko 7 to 8 in the same space: the same string. */
    expect(keptFor(presence, 'kehikot.claude', 7, new Map(), slot)).toBe('instance')
    expect(keptFor(presence, 'kehikot.claude', 8, new Map(), slot)).toBe('instance')
    /* Written here since: that. */
    expect(keptFor(presence, 'kehikot.claude', 8, keptWritten(new Map(), 'kehikot.claude', 8, 'newer', slot), slot)).toBe('newer')
    /* No row yet: seeded from the kehikko shown, as before. */
    expect(keptFor(presence, 'kehikot.claude', 8, new Map(), instanceSlot(1, 'other'))).toBe('from-narrow')
    /* A fresh instance starts where a container that kept nothing starts. */
    expect(keptFor({ ...presence, instances: { [slot]: { state: null, view: null } } }, 'kehikot.claude', 7, new Map(), slot)).toBe('module-wide')
  })

  test('the space\'s views lie over the kehikko\'s placements, and a change of one is what is kept', () => {
    const placements = [placed('kehikot.claude', { filters: { show: 'all' } }), placed('kehikot.editor')]
    const view = instanceView({ filters: { show: 'mine' }, scope: 'project' })
    const shown = withInstanceViews(placements, (module) => (module === 'kehikot.claude' ? view : null))
    expect(shown[0]!.filters).toEqual({ show: 'mine' })
    expect(shown[0]!.scope).toBe('project')
    expect(shown[0]!.x).toBe(0)
    expect(shown[1]).toBe(placements[1]!)
    expect(withInstanceViews(placements, () => null)).toBe(placements)
    const after = shown.map((p) => (p.i === 'kehikot.editor' ? { ...p, refreshEvery: 5 } : p))
    expect(viewsChanged(shown, after)).toEqual([{ module: 'kehikot.editor', view: instanceView({ refreshEvery: 5 }) }])
    /* Moving a container is the arrangement's, not the view's. */
    expect(viewsChanged(shown, shown.map((p) => ({ ...p, x: 3 })))).toEqual([])
  })
})
