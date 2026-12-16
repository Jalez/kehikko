import { describe, expect, test } from 'bun:test'

import type { Framing, Rect } from '@/host/framing.ts'
import { boxKeyframes, chromeKeyframes, gliders, projectOfSlot, toldAt } from '@/host/glide.ts'
import { arrivalMs, ask, finish, held, looks, shown, STILL, step, TIMING, type Switch } from '@/host/switching.ts'

/* The rule of a glide (`host/glide.ts`): which pages glide, and what the switch does when some do. */

const at = (x: number): Rect => ({ x, y: 0, width: 100, height: 100 })
const framing = (id: string, over: Partial<Framing> = {}): Framing =>
  ({
    module: { id },
    generation: 0,
    rect: at(0),
    shown: true,
    away: false,
    state: null,
    pinned: false,
    prompt: null,
    filters: {},
    scope: { level: 'project' },
    covers: null,
    slot: 'p1|',
    ...over,
  }) as unknown as Framing

describe('which pages glide', () => {
  test('seen on the kehikko left, shown on the one arriving, in the same project', () => {
    const before = [framing('a'), framing('b'), framing('c', { shown: false })]
    const seen = new Map([
      ['a', at(0)],
      ['b', at(100)],
    ])
    const was = toldAt(before)
    const now = [framing('a', { rect: at(300) }), framing('b', { shown: false, away: true }), framing('c')]
    expect([...gliders(seen, was, now)]).toEqual(['a'])
    /* Another space of the project: the same page, moved, and told the space as it is released. */
    expect([...gliders(seen, was, [framing('a', { slot: 'p1|methods' })])]).toEqual(['a'])
    /* Another project: another set of pages for the person. Nothing glides. */
    expect([...gliders(seen, was, [framing('a', { slot: 'p2|' })])]).toEqual([])
    expect([...gliders(seen, was, [framing('a', { slot: 'p2|methods' })])]).toEqual([])
    expect([...gliders(null, was, now)]).toEqual([])
  })

  test('the project of a slot', () => {
    expect(projectOfSlot('12|a/b')).toBe('12')
    expect(projectOfSlot('12|')).toBe('12')
    expect(projectOfSlot(null)).toBeNull()
  })

  test('keyframes: a page box absolutely, a copied container by translate from its old place', () => {
    /* A FLIP on the compositor: the box is at its new place and size, drawn from the old by a transform alone. */
    expect(boxKeyframes(at(0), { x: 300, y: 0, width: 200, height: 50 })).toEqual([
      { transform: 'translate(0px, 0px) scale(0.5, 2)', transformOrigin: '0 0' },
      { transform: 'translate(300px, 0px) scale(1, 1)', transformOrigin: '0 0' },
    ])
    /* The copied chrome keeps the grid item's own transform between a translate and a scale. */
    expect(chromeKeyframes(at(0), { x: 300, y: 50, width: 200, height: 100 }, 'translate(8px, 8px)')).toEqual([
      { transform: 'translate(0px, 0px) translate(8px, 8px) scale(1, 1)', transformOrigin: '0 0' },
      { transform: 'translate(300px, 50px) translate(8px, 8px) scale(2, 1)', transformOrigin: '0 0' },
    ])
    expect(chromeKeyframes(at(0), at(0), 'none')[0]).toEqual({ transform: 'translate(0px, 0px) scale(1, 1)', transformOrigin: '0 0' })
  })
})

describe('a switch that glides', () => {
  const preparing = (): Switch => ask(shown(0), 0, true)
  const settle = (state: Switch, glide: boolean) => {
    let next = step(state, 10, 'x', TIMING, () => glide)
    for (let frame = 1; frame <= TIMING.settledFrames; frame += 1) next = step(next, 10 + frame * 16, 'x', TIMING, () => glide)
    return next
  }

  test('skips the fade out: from preparing to arriving, which lasts the glide, and to shown', () => {
    const arriving = settle(preparing(), true)
    expect(arriving.phase).toBe('arriving')
    expect(arriving.glide).toBe(true)
    expect(arrivalMs(arriving)).toBe(TIMING.glideMs)
    expect(step(arriving, arriving.since + TIMING.glideMs - 1, 'x').phase).toBe('arriving')
    expect(step(arriving, arriving.since + TIMING.glideMs, 'x').phase).toBe('shown')
    /* Nothing on both: the crossfade it was. */
    expect(settle(preparing(), false).phase).toBe('leaving')
  })

  test('the first kehikko of a load has nothing to glide from', () => {
    const first = ask(shown(0), 0, false)
    expect(settle(first, true).glide).toBeUndefined()
  })

  test('the cap glides too, when pages are on both', () => {
    const capped = finish(preparing(), TIMING.capMs, TIMING, () => true)
    expect(capped.phase).toBe('arriving')
    expect(capped.glide).toBe(true)
  })

  test('nothing is faded through: every layer is drawn as it is, and what moves or fades does so on its own', () => {
    const look = looks({ ...settle(preparing(), true) }, TIMING)
    expect(look.pages).toEqual({ opacity: 1, ms: 0 })
    expect(look.incoming).toEqual({ opacity: 1, ms: 0 })
    expect(look.outgoing).toEqual({ opacity: 1, ms: 0 })
    expect(look.underlay.to.opacity).toBe(0)
    expect(STILL.glideMoves).toBe(false)
  })
})

describe('what a held page is told', () => {
  test('beside the held context, its prompt, filters and kept string as the switch began, until it is released', () => {
    const before = [framing('a', { prompt: 'Wide has a, b', state: 'wide' })]
    const told = toldAt(before)
    const now = [framing('a', { prompt: 'Pair has a, c', state: 'pair', rect: at(300) })]
    const drawn = held(now, new Map([['a', at(0)]]), told)
    expect(drawn[0]).toMatchObject({ prompt: 'Wide has a, b', state: 'wide', rect: at(0), shown: true })
    expect(held(now, null, null)[0]).toMatchObject({ prompt: 'Pair has a, c', state: 'pair' })
  })
})
