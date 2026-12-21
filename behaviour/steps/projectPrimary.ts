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
    kehikkoSettingsAnswer(canvas, project) {
      const settings = readKehikkoSettings(w.db, project, canvas.key)
      const ids = agentModulesOfCanvas(canvas)
      return { settings, primary: shownPrimary(ids, settings), due: false, agents: ids.map(id => ({ id, name: id, icon: null })) }
    },
  })
  const url = new URL(path, 'http://localhost')
  const body = JSON.stringify({ kehikko: w.kehikot.get('Build')!.id, projectPrimary: { project: w.project, target: BETA, apply } })
  return (await desk.route(new Request(url, { method: 'POST', body }), url))!
}

const snapshot = (p: ProjectPrimary) => JSON.stringify([p.project, p.target, p.rows])
const settings = (w: TwoKehikot) => w.db.query('select * from kehikko_settings order by key').all()

export function projectSteps(define: Define<TwoKehikot>) {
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
    w.kept.set('layout', listCanvases(w.db))
    w.kept.set('before', settings(w))
  })
  define('I preview Beta across the project', async w => {
    const headers = new Headers({ host: 'localhost:8100', 'content-type': 'application/json' })
    const self = own({}, 8100, ['http://localhost:8100'])
    const asked = { method: 'POST', pathname: path, headers }
    expect(refusal(asked, self)?.status).toBe(403)
    headers.set('origin', 'http://localhost:8100')
    expect(refusal(asked, self)).toBeNull()
    const preview = projectPrimarySchema.parse(await (await request(w)).json())
    w.kept.set('preview', snapshot(preview))
    w.kept.set('rows', preview.rows.map(row => [row.name, row.status]).sort())
  })
  define('each kehikko appears once with its exceptions and starts still use the old choices', w => {
    expect(w.kept.get('rows')).toEqual([
      ['Build', 'change'], ['Full', 'full'], ['Missing', 'missing'], ['Ready', 'already'], ['Review', 'change'], ['Silver', 'secondary'], ['kehikko', 'missing'],
    ])
    expect(w.kept.get('before')).toEqual(settings(w))
    expect(w.startIn(['checkout'])).toBe('Alpha')
    expect(w.startIn(['auth'])).toBe('asked: Alpha, Beta')
  })
  define('I apply the preview and repeat the operation', async w => {
    const apply = String(w.kept.get('preview'))
    expect((await request(w, 'stale')).status).toBe(409)
    expect(w.kept.get('before')).toEqual(settings(w))
    const result = projectPrimarySchema.parse(await (await request(w, apply)).json())
    expect(result.applied.map(one => one.answer.primary)).toEqual([BETA, BETA])
    w.kept.set('after', settings(w))
    expect((await request(w, apply)).status).toBe(409)
    const next = projectPrimarySchema.parse(await (await request(w)).json())
    expect(projectPrimarySchema.parse(await (await request(w, snapshot(next))).json()).applied).toEqual([])
  })
  define('new work in Checkout, Billing and Auth routes to Beta with no repeat writes or layout changes', w => {
    for (const space of ['checkout', 'billing', 'auth']) expect(w.startIn([space, 'child'])).toBe('Beta')
    expect(w.pressStart('Silver')).toBe('Alpha')
    expect(readKehikkoSettings(w.db, w.project, w.key('Silver')).secondary).toBe(BETA)
    expect(w.kept.get('after')).toEqual(settings(w))
    expect(w.kept.get('layout')).toEqual(listCanvases(w.db))
  })
}
