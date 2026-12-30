import { migrateSpaceAgents } from '../../server/projects/spaceAgents.ts'
import { taskAgentOn } from '../../server/agents/taskAgent.ts'
import type { SpaceNode } from 'kehikot-module-protocol'
import { settingsLayout } from '../../src/host/openSettings.ts'
import { SECTION_SCOPE, settingsLinkOf } from '../../src/shared/agentSettings.ts'
import { KEHIKKO_SECTIONS } from '../../src/shared/kehikkoSettings.ts'
import { showSettingsOrder } from '../../src/host/showSettingsOrder.ts'
import { jumpToSettings } from '../../server/mcp/tools/jumpSettings.ts'
import type { Door } from '../../server/mcp/door.ts'
import { jumpOrderIn } from '../../src/host/jumpOrder.ts'
import { expect } from 'bun:test'
import { own, refusal } from '../../server/guard.ts'
import { createCanvas, editCanvas, listCanvases, type Canvas, type PlacementInput } from '../../server/projects/canvases.ts'
import { kehikkoDesk } from '../../server/projects/kehikkoRoutes.ts'
import { editKehikkoSettings, readKehikkoSettings } from '../../server/projects/kehikkoSettings.ts'
import { shownPrimary } from '../../src/shared/kehikkoSettings.ts'
import { projectPrimarySchema, type ProjectPrimary } from '../../src/shared/projectPrimary.ts'
import { ALPHA, BETA, type TwoKehikot } from '../harness/primary.ts'
import type { Define } from './places.ts'

const path = '/host/kehikko-settings'

async function request(w: TwoKehikot, apply?: string) {
  const agentModulesOfCanvas = (canvas: Canvas) => canvas.placements.map(one => one.i).filter(id => [ALPHA, BETA].includes(id))
  const desk = kehikkoDesk({
    db: w.db, agentModulesOfCanvas, spaceKehikot: w.spaces,
    wakes: { woke() { throw new Error('Unexpected wake') } },
    taskAgents: () => [{ module: BETA, name: 'Beta' }, { module: ALPHA, name: 'Alpha' }],
    kehikkoSettingsAnswer(canvas, project, space) {
      const settings = readKehikkoSettings(w.db, project, canvas.key, space)
      const ids = agentModulesOfCanvas(canvas)
      return { settings, primary: shownPrimary(ids, settings), due: false, agents: ids.map(id => ({ id, name: id, icon: null })) }
    },
  })
  const url = new URL(path, 'http://localhost')
  const body = JSON.stringify({ kehikko: w.kehikot.get('Build')!.id, projectPrimary: { project: w.project, target: BETA, apply } })
  return (await desk.route(new Request(url, { method: 'POST', body }), url))!
}

const snapshot = (p: ProjectPrimary) => JSON.stringify([p.project, p.target, p.rows])
const settings = (w: TwoKehikot) => w.db.query('select * from space_agents order by key').all()

export function projectSteps(define: Define<TwoKehikot>) {
  define('Space settings keeps Root and nested targets separate even when a target disappears', w => {
    const layouts = [...w.kehikot.values()]
    const layout = w.kehikot.get('Review')!.id
    const target = { project: w.project, layout, space: 'auth/login' }
    const tree = [{ id: 'auth', name: 'Auth', children: [{ id: 'login', name: 'Login', children: [] }] }] as SpaceNode[]
    expect(settingsLinkOf('kehikko-agents').section).toBe('space-agents')
    expect(SECTION_SCOPE['space-agents']).toBe('space')
    expect(KEHIKKO_SECTIONS).toEqual(['general', 'skills'])
    expect(settingsLayout(target, w.project, layouts, tree)).toMatchObject({ id: layout, spaceName: 'Auth › Login' })
    expect(settingsLayout({ ...target, space: '' }, w.project, layouts, [])?.spaceName).toBe('Root')
    expect(settingsLayout(target, w.project + 1, layouts, tree)).toBeNull()
    expect(settingsLayout(target, w.project, layouts.filter(one => one.id !== layout), tree)).toBeNull()
    expect(settingsLayout(target, w.project, layouts, [])).toBeNull()
  })
  define('Checkout shares Build and other kehikot already use Beta, lack it, are full or keep it secondary', w => {
    w.spaces.remember(w.project, 'checkout', w.key('Build'))
    w.kehikko('Ready')
    w.choose('Ready', BETA)
    w.kehikko('Silver')
    w.choose('Silver', ALPHA)
    editKehikkoSettings(w.db, w.project, w.key('Silver'), { secondary: BETA }, [ALPHA, BETA])
    for (const [name, size] of [['Missing', 1], ['Full', 64]] as const) {
      const canvas = createCanvas(w.db, name, w.project)
      const placements = Array.from({ length: size }, (_, n) => ({
        i: n ? 'other.' + n : ALPHA, x: n % 8, y: Math.floor(n / 8), w: 1, h: 1,
      }) as unknown as PlacementInput)
      editCanvas(w.db, canvas.id, { placements })
    }
    w.spaces.remember(w.project, '', w.key('Build'))
    for (const canvas of listCanvases(w.db)) if (['Full','Missing','Ready','Silver'].includes(canvas.name)) {
      w.spaces.remember(w.project, canvas.name.toLowerCase(), canvas.key)
    }
    migrateSpaceAgents(w.db, w.spaces)
    w.kept.set('layout', listCanvases(w.db))
    w.kept.set('before', settings(w))
  })
  define('Root requests the Beta project preview twice at my direction', async w => {
    const orders: unknown[] = []
    const door = {
      db: w.db, jumps: new Map(), now: () => 100000, log: () => {},
      which: () => ({ ok: true, id: w.kehikot.get('Build')!.id }),
      here: { project: { id: w.project }, space: [] },
      headers: { jump: async (_id: number, order: object) => {
        orders.push(jumpOrderIn({ ...order, page: 'test', id: 'preview' }, 'test'))
        return { ok: true }
      } },
    } as unknown as Door
    const settings = { page: 'project-primary', field: BETA }
    expect((await jumpToSettings({ settings: { ...settings, apply: true } }, door)).failed).toBe(true)
    expect((await jumpToSettings({ settings, space: [] }, door)).failed).toBe(true)
    expect((await jumpToSettings({ settings }, { ...door, here: null })).failed).toBe(true)
    expect((await jumpToSettings({ settings }, door)).text).toContain('Only the person')
    expect((await jumpToSettings({ settings }, door)).failed).toBe(true)
    w.kept.set('orders', orders)
  })
  define('one preview reaches my page without changing settings', w => {
    const order = { section: 'space-agents' as const, target: BETA, project: w.project }
    expect(w.kept.get('orders')).toEqual([{ id: 'preview', settings: order }])
    const canvas = w.kehikot.get('Build')!
    const links: unknown[] = []
    const show = (...args: unknown[]) => { links.push(args) }
    expect(showSettingsOrder(order, w.project + 1, canvas, [canvas], show).ok).toBe(false)
    expect(showSettingsOrder(order, w.project, canvas, [], show).ok).toBe(false)
    expect(showSettingsOrder(order, w.project, canvas, [{ ...canvas, project: w.project + 1 }], show).ok).toBe(false)
    expect(showSettingsOrder(order, w.project, canvas, [canvas], show).ok).toBe(true)
    expect(links).toEqual([[{ project: w.project, layout: canvas.id, proposal: BETA }]])
    expect(w.kept.get('before')).toEqual(settings(w))
  })
  applySteps(define)
}

function applySteps(define: Define<TwoKehikot>) {
  define('I preview Beta across the project', async w => {
    const headers = new Headers({ host: 'localhost:8100', 'content-type': 'application/json' })
    const self = own({}, 8100, ['http://localhost:8100'])
    const asked = { method: 'POST', pathname: path, headers }
    expect(refusal(asked, self)?.status).toBe(403)
    headers.set('origin', 'http://localhost:8100')
    expect(refusal(asked, self)).toBeNull()
    const preview = projectPrimarySchema.parse(await (await request(w)).json())
    w.kept.set('preview', snapshot(preview))
    w.kept.set('rows', preview.rows.map(row => [row.space, row.status]).sort())
  })
  define('each space appears once with its exceptions and starts still use the old choices', w => {
    expect(w.kept.get('rows')).toEqual([
      ['', 'change'], ['auth', 'change'], ['billing', 'change'], ['checkout', 'change'],
      ['full', 'full'], ['missing', 'missing'], ['ready', 'already'], ['silver', 'secondary'],
    ])
    expect(w.kept.get('before')).toEqual(settings(w))
    expect(taskAgentOn(w.deps, w.project, w.root, w.key('Build'), null, ['checkout'])?.agent?.module).toBe(ALPHA)
    expect(taskAgentOn(w.deps, w.project, w.root, w.key('Review'), null, ['auth'])?.choose.length).toBe(2)
  })
  define('I apply the preview and repeat the operation', async w => {
    const apply = String(w.kept.get('preview'))
    expect((await request(w, 'stale')).status).toBe(409)
    expect(w.kept.get('before')).toEqual(settings(w))
    const result = projectPrimarySchema.parse(await (await request(w, apply)).json())
    expect(result.applied.map(one => one.answer.primary)).toEqual([BETA, BETA, BETA, BETA])
    w.kept.set('after', settings(w))
    expect((await request(w, apply)).status).toBe(409)
    const next = projectPrimarySchema.parse(await (await request(w)).json())
    expect(projectPrimarySchema.parse(await (await request(w, snapshot(next))).json()).applied).toEqual([])
  })
  define('new work in Checkout, Billing and Auth routes to Beta with no repeat writes or layout changes', w => {
    for (const space of [[], ['checkout'], ['billing'], ['auth']]) {
      const key = w.kehikkoAt(w.project, null, space)?.key ?? null
      expect(taskAgentOn(w.deps, w.project, w.root, key, null, space)?.agent?.module).toBe(BETA)
    }
    expect(w.pressStart('Silver')).toBe('Alpha')
    expect(readKehikkoSettings(w.db, w.project, w.key('Silver'), 'silver').secondary).toBe(BETA)
    expect(w.kept.get('after')).toEqual(settings(w))
    expect(w.kept.get('layout')).toEqual(listCanvases(w.db))
  })
}
