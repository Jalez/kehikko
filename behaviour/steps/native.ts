import { expect } from 'bun:test'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'
import { makeAsk, type CanvasControls } from '../../src/host/ask.ts'
import { layout } from '../../src/host/nativeLayer.ts'
import { nativeViews, type Invoke } from '../../src/host/nativeViews.ts'
import { answeredFor } from '../../src/shared/division.ts'
import type { Kehikot } from '../harness/world.ts'

const surface = 'surface1'
const opened = { surface, devtools: 'ws://127.0.0.1:1234/secret' }
const rect = { x: 2, y: 3, width: 40, height: 50 }
const open = 'view.native.open'
const place = 'view.native.place'
const close = 'view.native.close'

function page(invoke?: Invoke, granted = true) {
  const views = nativeViews(invoke, (surface, call) => ({
    async place(rect, shown) { await call('native_place', { surface, rect, shown }) },
    stop() {},
  }))
  const ask = makeAsk('kehikot.alpha', {} as CanvasControls, () => granted, views)
  return { ask, reset: views.reset }
}

type State = { owner: ReturnType<typeof page>; calls: string[] }
const state = (w: Kehikot) => w.kept.get('native') as State

export const nativeSteps = defineSteps<Kehikot>((define) => {
  define('a module has opened a native page inside its frame', async w => {
    const calls: string[] = []
    const owner = page(async command => { calls.push(command); return opened })
    expect(answeredFor(['view:native'])).toContain(open)
    expect(await owner.ask(open, { rect })).toMatchObject({ ok: true, data: { outcome: 'opened', ...opened } })
    expect(await owner.ask(place, { surface, rect, shown: false })).toMatchObject({ data: { outcome: 'placed' } })
    w.kept.set('native', { owner, calls })
  })
  define('another frame cannot place or close that page', async w => {
    const other = page(async command => state(w).calls.push(command))
    for (const method of [place, close]) {
      expect(await other.ask(method, { surface, rect })).toMatchObject({ data: { outcome: 'no-such-surface' } })
    }
    expect(state(w).calls).toEqual(['native_open', 'native_place', 'native_place'])
  })
  define('reloading closes the page and any late opening', async w => {
    const { owner, calls } = state(w)
    owner.reset()
    expect(await owner.ask(close, { surface })).toMatchObject({ data: { outcome: 'no-such-surface' } })
    const late = owner.ask(open, { rect })
    owner.reset()
    expect(await late).toMatchObject({ data: { outcome: 'declined' } })
    expect(calls.slice(-3)).toEqual(['native_close', 'native_open', 'native_close'])
    await owner.ask(open, { rect })
    expect(await owner.ask(close, { surface })).toMatchObject({ data: { outcome: 'closed' } })
  })
  define('a missing grant, absent desktop or rejected native open leaves the module its fallback', async () => {
    expect(answeredFor([])).not.toContain(open)
    let calls = 0
    const reject = async () => { calls++; throw new Error('unavailable') }
    for (const client of [page(reject, false), page(), page(reject)]) {
      expect(await client.ask(open, { rect })).toMatchObject({ ok: true, data: { outcome: 'declined' } })
    }
    expect(calls).toBe(1)
  })
  define('the host adds the frame position and hides a native page outside its bounds', () => {
    const box = { x: 10, y: 20, width: 100, height: 100 }
    expect(layout(box, rect, true)).toEqual({ rect: [12, 23, 40, 50], hidden: false })
    expect(layout(box, rect, false).hidden).toBe(true)
    expect(layout(box, { ...rect, x: -1 }, true).hidden).toBe(true)
    expect(layout(box, { ...rect, height: 98 }, true).hidden).toBe(true)
  })
})
