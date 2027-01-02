/** `features/kehikko.feature`: one space, one kehikko. */
import { expect } from 'bun:test'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import { call } from '../../server/mcp/mcp.ts'
import type { Door, Sighting } from '../../server/mcp/door.ts'
import { createCanvas, editCanvas, open, setSubject } from '../../server/projects/canvases.ts'
import { addProject } from '../../server/projects/projects.ts'
import { SpaceKehikot } from '../../server/projects/spaceKehikot.ts'
import { doorsHanded } from '../../src/shared/connections.ts'
import { available, changeName, manualOrder, positionItem, footerRows, readSections, storageKey, verticalTarget, type Sections } from '../../src/host/footerSections.ts'
import { footerGesture, steppedTo } from '../../src/host/kehikkoReel.ts'
import { AT_EVERY_DEPTH, type Kehikot } from '../harness/world.ts'
import { atEach } from './places.ts'

const DISCOVERY_SPACES = AT_EVERY_DEPTH.filter((one) => one.depth !== 1)

export const kehikkoSteps = defineSteps<Kehikot>((define) => {
  define('a move updates the section and keeps the saved order as new names arrive', checkPosition)
  define('I reopen my footer with named sections', w => {
    expect(storageKey(1)).not.toBe(storageKey(2))
    expect(readSections(null).enabled).toBe(false)
    expect(readSections('{').enabled).toBe(false)
    expect(available(['Review'], ' review ')).toBe(false)
    expect(available([], 'Ungrouped')).toBe(false)
    const saved = { enabled: true, names: ['Review', 'Empty', 'Plan'], membership: {
      'key:main': 'Review', 'id:1': 'Plan', 'id:3': 'Missing', 'id:99': 'Plan',
    } }
    w.kept.set('sections', readSections(JSON.stringify(saved)))
  })
  define('switching follows the rows and removing a section keeps every kehikko', w => {
    const order = [{ id: 1, name: 'A' }, { id: 2, key: 'main', name: 'B' }, { id: 3, name: 'C' }, { id: 4, name: 'D' }]
    const state = changeName(w.kept.get('sections') as Sections, 'Plan', 'Work')
    const rows = footerRows(state, order)
    expect(rows.map(row => row.name)).toEqual(['Review', 'Work', 'Ungrouped'])
    expect(verticalTarget(rows, 4, -1)).toBe(1)
    expect(verticalTarget(rows, 2, -1)).toBeUndefined()
    expect(verticalTarget(rows, 1, 1)).toBe(3)
    const items = rows.flatMap(row => row.items)
    expect(items.map(item => item.id)).toEqual([2, 1, 3, 4])
    expect(steppedTo(items, 4, 1)?.id).toBe(2)
    const remaining = changeName(state, 'Review', null)
    expect(footerRows(remaining, order).flatMap(row => row.items)).toEqual(order)
    expect(footerRows({ ...state, enabled: false }, order)).toEqual([])
    expect(footerRows({ ...state, names: [] }, order)).toEqual([])
  })
  define('I swipe along the footer and let the trackpad coast', (w) => {
    const push = footerGesture()
    const order = [1, 2, 3, 4].map((id) => ({ id }))
    let current = 1
    const travel = [12, 16, 24, 20, 15, 8, 3, -60, 80, 80, 80, 80, 80].map((dx, i) => {
      const by = push(dx, i * 16)
      if (by) current = steppedTo(order, current, by)!.id
      return current
    })
    w.kept.set('footer travel', travel)
  })
  define('I advance once, can reverse immediately and can keep moving through several kehikot', (w) => {
    expect(w.kept.get('footer travel')).toEqual([1, 1, 2, 2, 2, 2, 2, 1, 2, 2, 3, 3, 4])
  })

  atEach(define, 'I choose "Review" for <space>', AT_EVERY_DEPTH, (w, { path }) => w.person.useKehikko(path, 'Review'))
  atEach(define, '<space> uses "Review"', AT_EVERY_DEPTH, async (w, { path }) => {
    expect(await w.person.kehikkoOf(path)).toBe('Review')
  })
  define('Billing still uses its own kehikko', async (w) => {
    expect(await w.person.kehikkoOf(['billing'])).toBe('Billing')
  })

  atEach(define, 'an agent is recorded on "Review" for <space>', DISCOVERY_SPACES, async (w, { path }) => {
    await w.person.newKehikko('Other')
    const layouts = await w.person.kehikot()
    const recorded = layouts.find((one) => one.name === 'Review')!
    const assigned = layouts.find((one) => one.name === 'Other')!
    const open = layouts.find((one) => one.name === 'Billing')!
    for (const [layout, module] of [[recorded, 'alpha'], [assigned, 'beta'], [open, 'gamma']] as const) {
      const response = await pageRequest(w, 'PATCH', `/host/canvases/${layout.id}`, {
        placements: [{ i: `kehikot.${module}`, x: 0, y: 0, w: 6, h: 8 }],
      })
      expect(response.ok).toBe(true)
    }
    await w.agent.must('set_my_place', { project: w.host.project, kehikko: recorded.id, space: path })
    w.kept.set('discovery layouts', { recorded, assigned, open })
  })
  atEach(define, 'I choose "Other" for <space>', DISCOVERY_SPACES, (w, { path }) => w.person.useKehikko(path, 'Other'))
  atEach(define, 'I open two layouts in <space>', DISCOVERY_SPACES, async (w, { path }) => {
    const project = (await w.person.project()).id
    const subject = path.length ? { scope: 'epic', space: { ids: path } } : { scope: 'project' }
    expect((await pageRequest(w, 'PATCH', '/host/subject', { project, ...subject })).ok).toBe(true)
    const { assigned, open } = discoveryLayouts(w)
    for (const layout of [assigned, open]) {
      expect((await pageRequest(w, 'POST', '/host/open', { page: layout.name, kehikko: layout.id })).ok).toBe(true)
    }
    w.kept.set('discovery heading', path.length ? `space [${path.join('/')}]` : 'Root')
  })
  define('the agent discovers the recorded, assigned and open module layouts', async (w) => {
    const { recorded, assigned, open } = discoveryLayouts(w)
    const report = await w.agent.must('read_canvas')
    expect(report).toStartWith(`kehikko ${recorded.id}: Review`)
    const layouts = layoutReport(w, report)
    expect(layouts).toContain(`kehikko ${recorded.id} "Review" (conversation’s recorded layout) — modules: kehikot.alpha`)
    expect(layouts).toContain(`kehikko ${assigned.id} "Other" (space’s assigned layout, open on a page in this space) — modules: kehikot.beta`)
    expect(layouts).toContain(`kehikko ${open.id} "Billing" (open on a page in this space) — modules: kehikot.gamma`)
    expect(layouts).toContain('Tool access is determined by the conversation’s existing grants.')
  })
  define('I switch the project subject to Billing', async (w) => {
    const project = (await w.person.project()).id
    expect((await pageRequest(w, 'PATCH', '/host/subject', { project, scope: 'epic', space: { ids: ['billing'] } })).ok).toBe(true)
  })
  define('the agent discovers only the recorded and assigned layouts for its space', async (w) => {
    const { recorded, assigned, open } = discoveryLayouts(w)
    const layouts = layoutReport(w, await w.agent.must('read_canvas'))
    expect(layouts).toContain(`kehikko ${recorded.id} "Review" (conversation’s recorded layout) — modules: kehikot.alpha`)
    expect(layouts).toContain(`kehikko ${assigned.id} "Other" (space’s assigned layout) — modules: kehikot.beta`)
    expect(layouts).not.toContain(`kehikko ${open.id} "Billing"`)
    expect(layouts).not.toContain('open on a page in this space')
  })

  define('a request from anywhere but my page asks for "Review" in Billing', async (w) => {
    const project = (await w.person.project()).id
    const key = (await w.person.kehikot()).find((one) => one.name === 'Review')!.key
    w.kept.set('asked', await w.stranger.post('/host/space-kehikot', { project, space: 'billing', kehikko: key }))
  })
  define('it is refused', (w) => {
    expect((w.kept.get('asked') as { status: number }).status).toBe(403)
  })

  atEach(define, 'the module Alpha is set up in <space> to show only red', AT_EVERY_DEPTH, async (w, { path }) => {
    await w.host.addModule('kehikot.alpha', 'Alpha')
    await w.person.setUpContainer(path, 'kehikot.alpha', { colour: 'red' })
  })
  atEach(define, 'Alpha in <space> still shows only red', AT_EVERY_DEPTH, async (w, { path }) => {
    expect(await w.person.containerSetUp(path, 'kehikot.alpha')).toEqual({ colour: 'red' })
  })
  atEach(define, 'an agent reads layouts for <space> after the person changes layouts', AT_EVERY_DEPTH, async (w, { path }) => {
    w.kept.set('layout readings', await readLayouts(w, path))
  })
  define('the reading groups exact-space layouts with their own connections and keeps private data on its layout', (w) => {
    const { same, other, explicit, recorded, visible, unrelated, differentProject } =
      w.kept.get('layout readings') as Awaited<ReturnType<typeof readLayouts>>
    expect(same).toContain('Pages of Kehikot have different layouts open.')
    expect(same).toContain(`kehikko ${recorded} "Recorded" (conversation’s recorded layout) — modules: example.writer, example.runner`)
    expect(same).toContain(`kehikko ${visible} "Visible" (space’s assigned layout, open on a page in this space) — modules: example.writer, example.runner`)
    const [detail, layouts] = same.split('Layouts for ')
    expect(detail).toMatch(/\[off\]\s+agent:/)
    expect(detail).not.toMatch(/\[on\]\s+agent:/)
    expect(layouts).toMatch(/\[on\]\s+agent:/)
    expect(layouts).not.toMatch(/\[off\]\s+agent:/)
    expect(same).not.toContain(`kehikko ${unrelated} "Different space"`)
    expect(same).not.toContain(`kehikko ${differentProject} "Different project"`)
    expect(same).not.toContain('private container prompt')
    expect(same).not.toContain('private footer content')
    expect(other).toContain(`kehikko ${visible} "Visible" (space’s assigned layout)`)
    expect(other).not.toContain('open on a page in this space')
    expect(explicit).toContain('private footer content')
    expect(explicit).not.toContain('private container prompt')
  })
  define('Alpha in Billing was never set up', async (w) => {
    expect(await w.person.containerSetUp(['billing'], 'kehikot.alpha')).toBeNull()
  })
})

function pageRequest(w: Kehikot, method: 'POST' | 'PATCH', path: string, payload: unknown) {
  return w.host.fetch(path, {
    method, headers: { 'content-type': 'application/json', origin: w.host.pageOrigin }, body: JSON.stringify(payload),
  })
}

function discoveryLayouts(w: Kehikot) {
  type Layout = Awaited<ReturnType<Kehikot['person']['kehikot']>>[number]
  return w.kept.get('discovery layouts') as { recorded: Layout; assigned: Layout; open: Layout }
}

function layoutReport(w: Kehikot, report: string): string {
  const heading = `Layouts for ${w.kept.get('discovery heading')} in this project:`
  expect(report).toContain(heading)
  return report.slice(report.indexOf(heading))
}

function checkPosition(w: Kehikot) {
  const state = w.kept.get('sections') as Sections
  const a = { id: 1, name: 'A' }
  const b = { id: 2, key: 'main', name: 'B' }
  const c = { id: 3, name: 'C' }
  const initial = manualOrder(state, [a, b])
  const moved = positionItem(state, initial, b, a, false)
  const saved = readSections(JSON.stringify(moved))
  const items = manualOrder(saved, [c, a, b])
  expect(items).toEqual([b, a, c])
  expect(footerRows(saved, items)[0]).toEqual({ name: 'Plan', items: [b, a] })
  const after = positionItem(saved, items, b, c, true)
  expect(after.membership['key:main']).toBeUndefined()
  expect(manualOrder(after, [b, c, a])).toEqual([a, c, b])
}

async function readLayouts(w: Kehikot, space: readonly string[]) {
  using db = open(':memory:')
  const added = addProject(db, w.host.project, 'Work', false)
  const elsewhere = addProject(db, w.host.root, 'Other', false)
  if (!added.ok || !elsewhere.ok) throw new Error('test projects could not be added')
  const project = added.project
  const recorded = createCanvas(db, 'Recorded', project.id)
  const visible = createCanvas(db, 'Visible', project.id)
  const unrelated = createCanvas(db, 'Different space', project.id)
  const differentProject = createCanvas(db, 'Different project', elsewhere.project.id, visible.key)
  const writer = 'example.writer'
  const runner = 'example.runner'
  const placements = [
    { i: writer, x: 0, y: 0, w: 1, h: 5, prompt: 'private container prompt', promptFor: runner },
    { i: runner, x: 1, y: 0, w: 1, h: 5 },
  ]
  const off = { off: [{ kind: 'agent' as const, from: writer, to: runner }], only: [] }
  editCanvas(db, recorded.id, { placements, connections: off })
  editCanvas(db, visible.id, { placements })
  const assignments = new SpaceKehikot(db)
  assignments.remember(project.id, space.join('/'), visible.key, { fresh: true })
  const otherSpace = space.length > 1 ? space.slice(0, -1) : ['billing']
  assignments.remember(project.id, otherSpace.join('/'), unrelated.key, { fresh: true })
  setSubject(db, project.id, space.length ? { scope: 'epic', space: { ids: [...space] } } : { scope: 'project', epic: null })
  const seen: Sighting[] = [
    { id: writer, name: 'Writer', condition: 'ready', manifest: { id: writer, mcp: {} } },
    { id: runner, name: 'Runner', condition: 'ready', manifest: { id: runner, declares: { agentSessions: { loadsSkills: false } } } },
  ]
  const door: Door = {
    db,
    here: { via: 'session', token: null, module: null, conversation: null, project, epic: space[0] ?? null, parts: space.slice(1, 2), space: space.length ? [...space] : null, canvas: recorded, key: recorded.key },
    which: () => ({ ok: false, why: 'Several pages are open' }),
    watched: () => [visible.id, differentProject.id],
    seen: async () => seen,
    wake() {}, epicsChanged() {}, dispositionsChanged() {},
    headers: {
      on: () => null,
      press: async () => null,
      footers: (id) => id === visible.id
        ? new Map([[writer, [{ id: 'secret', kind: 'text', text: 'private footer content', align: 'start', optional: false, level: 'normal' }]]])
        : null,
    },
  }
  const same = await call('read_canvas', {}, door)
  const explicit = await call('read_canvas', { kehikko: visible.id }, door)
  setSubject(db, project.id, { scope: 'epic', space: { ids: otherSpace } })
  const other = await call('read_canvas', {}, door)
  const doors = [{ module: writer, name: 'writer' }]
  expect(doorsHanded(off, runner, doors)).toEqual([])
  expect(doorsHanded(visible.connections, runner, doors)).toEqual(doors)
  for (const result of [same, explicit, other]) expect(result.failed, result.text).toBe(false)
  return { same: same.text, other: other.text, explicit: explicit.text, recorded: recorded.id, visible: visible.id, unrelated: unrelated.id, differentProject: differentProject.id }
}
