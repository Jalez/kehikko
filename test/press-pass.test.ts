import { describe, expect, test } from 'bun:test'

import { PRESS_PASS_MS, PRESS_PASS_PATH } from 'kehikot-module-protocol'

import { PAGE_ONLY } from '../server/guard.ts'
import { PressPasses, pressPassDesk } from '../server/page/pressPasses.ts'
import { wantsPressPass } from '../src/shared/header.ts'

/*
 * A person's press, proven (protocol 2.170.0, Jalez/kehikko#779): the page mints a one-time pass on the person's own
 * press of a module's run; whoever the module hands it to asks this host, once.
 */

const run = { kind: 'run', id: 'try', label: 'Try' } as never
const toggle = { kind: 'toggle', id: 'follow', label: 'Follow', checked: true } as never

describe('the passes', () => {
  test('one pass, believed once, with the module and item it was minted for', () => {
    const passes = new PressPasses()
    const pass = passes.issue('kehikot.try', 'try')
    expect(passes.take(pass)).toEqual({ person: true, module: 'kehikot.try', item: 'try' })
    expect(passes.take(pass)).toEqual({ person: false })
  })

  test('a forged, malformed or old pass is no one’s press', () => {
    let now = 0
    const passes = new PressPasses(() => now)
    expect(passes.take('A'.repeat(32))).toEqual({ person: false })
    expect(passes.take('nope')).toEqual({ person: false })
    expect(passes.take(null)).toEqual({ person: false })
    const pass = passes.issue('kehikot.try', 'try')
    now = PRESS_PASS_MS + 1
    expect(passes.take(pass)).toEqual({ person: false })
  })
})

describe('the routes', () => {
  test('minting is the page’s alone; vouching answers any program', async () => {
    expect(PAGE_ONLY).toContain(PRESS_PASS_PATH)
    const desk = pressPassDesk(new PressPasses())
    const url = (path: string) => new URL(`http://127.0.0.1:4180${path}`)
    const minted = await desk.route(new Request(url(PRESS_PASS_PATH), { method: 'POST', body: JSON.stringify({ module: 'kehikot.try', item: 'try' }) }), url(PRESS_PASS_PATH))
    const { pass } = (await minted!.json()) as { pass: string }
    const vouched = await desk.route(new Request(url(`${PRESS_PASS_PATH}?pass=${pass}`)), url(`${PRESS_PASS_PATH}?pass=${pass}`))
    expect(await vouched!.json()).toEqual({ person: true, module: 'kehikot.try', item: 'try' })
    const again = await desk.route(new Request(url(`${PRESS_PASS_PATH}?pass=${pass}`)), url(`${PRESS_PASS_PATH}?pass=${pass}`))
    expect(await again!.json()).toEqual({ person: false })
  })
})

describe('which presses carry one', () => {
  test('a run of the header, by the person’s own click; never an agent’s press, a toggle or a footer item', () => {
    expect(wantsPressPass([run], { item: 'try' }, true)).toBe(true)
    expect(wantsPressPass([run], { item: 'try' }, false)).toBe(false)
    expect(wantsPressPass([toggle], { item: 'follow', value: false }, true)).toBe(false)
    expect(wantsPressPass([run], { item: 'try', place: 'footer' }, true)).toBe(false)
  })
})
