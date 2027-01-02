/** `features/kehikko.feature`: one space, one kehikko. */
import { expect } from 'bun:test'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import { available, changeName, manualOrder, positionItem, footerRows, readSections, storageKey, verticalTarget, type Sections } from '../../src/host/footerSections.ts'
import { footerGesture, steppedTo } from '../../src/host/kehikkoReel.ts'
import { AT_EVERY_DEPTH, type Kehikot } from '../harness/world.ts'
import { defineLayoutDiscoverySteps } from './kehikkoLayouts.ts'
import { atEach } from './places.ts'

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
  defineLayoutDiscoverySteps(define)
  define('Alpha in Billing was never set up', async (w) => {
    expect(await w.person.containerSetUp(['billing'], 'kehikot.alpha')).toBeNull()
  })
})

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
