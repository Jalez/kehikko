/** Layout discovery steps for `features/kehikko.feature`. */
import { expect } from 'bun:test'

import { call } from '../../server/mcp/mcp.ts'
import type { Door, Sighting } from '../../server/mcp/door.ts'
import { createCanvas, editCanvas, open, setSubject } from '../../server/projects/canvases.ts'
import { addProject } from '../../server/projects/projects.ts'
import { SpaceKehikot } from '../../server/projects/spaceKehikot.ts'
import { doorsHanded } from '../../src/shared/connections.ts'
import { AT_EVERY_DEPTH, type Kehikot } from '../harness/world.ts'
import { atEach, type Define } from './places.ts'

const DISCOVERY_SPACES = AT_EVERY_DEPTH.filter((one) => one.depth !== 1)

export function defineLayoutDiscoverySteps(define: Define<Kehikot>) {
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
}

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
