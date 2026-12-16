import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { Window } from 'happy-dom'

import { arrivalPending } from '@/app/useProjectSwitch.ts'
import type { Framing } from '@/host/framing.ts'
import { arranged, FOLDED_ROWS, type Wished } from '@/shared/columns.ts'
import { CANVAS_ROWS } from '@/shared/fit.ts'
import {
  ask,
  deadline,
  due,
  finish,
  INSTANT,
  preparingMs,
  released,
  foldsOnlyChanged,
  held,
  interactive,
  layerStyle,
  layoutOf,
  looks,
  pagesHeld,
  seenAt,
  shown,
  slow,
  STILL,
  step,
  stillCopy,
  TIMING,
  timingFor,
  type Switch,
} from '@/host/switching.ts'

/**
 * Switching kehikko or project without the fidget. See `host/switching.ts` for
 * what moved before and why; `dev/calm-switch.drive.mjs` measures it in a
 * browser, frame by frame. What is held here is the rule: when the incoming
 * kehikko is shown, what each layer looks like on the way, which pages are
 * held where they were, what layout the grid is handed, and that the grid
 * animates nothing a person did not do.
 */

/** Frames at a steady 16 ms from `from`, each reading `layout`. */
function frames(state: Switch, from: number, layouts: Array<string | null>, timing = TIMING): { state: Switch; at: number; phases: string[] } {
  let at = from
  const phases: string[] = []
  for (const layout of layouts) {
    at += 16
    state = step(state, at, layout, timing)
    phases.push(state.phase)
  }
  return { state, at, phases }
}

describe('the switch, phase by phase', () => {
  test('preparing → settled after two still frames → leaving → arriving → shown', () => {
    let state = ask(shown(0), 0, true)
    expect(state.phase).toBe('preparing')
    expect(interactive(state.phase)).toBe(false)
    expect(pagesHeld(state.phase)).toBe(true)

    /* Drawn at one layout, corrected once, then still for two frames. */
    const run = frames(state, 0, ['a', 'b', 'b', 'b'])
    expect(run.phases).toEqual(['preparing', 'preparing', 'preparing', 'leaving'])
    state = run.state
    /* Being shown: the chrome takes input, the pages held are still the old ones. */
    expect(pagesHeld(state.phase)).toBe(true)
    expect(interactive(state.phase)).toBe(true)

    /* The fades run on time, whatever is read. */
    state = step(state, run.at + TIMING.leaveMs - 1, 'b')
    expect(state.phase).toBe('leaving')
    state = step(state, run.at + TIMING.leaveMs, 'b')
    expect(state.phase).toBe('arriving')
    expect(pagesHeld(state.phase)).toBe(false)
    expect(interactive(state.phase)).toBe(true)
    state = step(state, state.since + TIMING.arriveMs, 'b')
    expect(state.phase).toBe('shown')
    expect(step(state, state.since + 10_000, 'x')).toBe(state)
  })

  test('a layout that keeps moving is shown at the cap, counted from the press, its fade out inside the cap', () => {
    let state = ask(shown(0), 0, true)
    let at = 0
    for (let i = 0; state.phase === 'preparing' && i < 100; i += 1) {
      at += 16
      state = step(state, at, `moving-${i}`)
    }
    expect(state.phase).toBe('leaving')
    expect(preparingMs(state)).toBe(TIMING.capMs - TIMING.leaveMs)
    expect(at).toBeGreaterThanOrEqual(preparingMs(state))
    expect(at).toBeLessThan(preparingMs(state) + 16)
    /* The pages are released — and an epic switch's new context sent — by the cap. */
    const released = step(state, at + TIMING.leaveMs, 'x')
    expect(released.phase).toBe('arriving')
    expect(pagesHeld(released.phase)).toBe(false)
    expect(at + TIMING.leaveMs).toBeLessThan(TIMING.capMs + 16)
    /* With nothing to fade out, the whole cap is the wait. */
    expect(preparingMs(ask(shown(0), 0, false))).toBe(TIMING.capMs)
  })

  /* The safety. 0.1.54 shipped a canvas no module page took input on; the
     cause was a layer's pointer-events (`dev/pages-take-input.drive.mjs`), but
     a switch that waited on a reading without a ceiling could do the same. */
  test('a layout that never reads is shown, and takes input, at the cap all the same', () => {
    const run = frames(ask(shown(0), 0, true), 0, Array.from({ length: 30 }, () => null))
    const at = run.phases.indexOf('leaving')
    expect(at).toBeGreaterThan(-1)
    expect(16 * (at + 1)).toBeGreaterThanOrEqual(preparingMs(run.state))
    expect(16 * (at + 1)).toBeLessThan(preparingMs(run.state) + 16)
    expect(interactive(run.phases[at] as Switch['phase'])).toBe(true)
    /* No frames at all — a window the system stopped painting — and one late look. */
    const late = step(ask(shown(0), 0, false), TIMING.capMs, null)
    expect(interactive(late.phase)).toBe(true)
    for (const timing of [TIMING, STILL]) {
      for (const outgoing of [true, false]) {
        const wait = preparingMs({ outgoing }, timing)
        expect(wait).toBeLessThanOrEqual(timing.capMs)
        expect(interactive(step(ask(shown(0), 0, outgoing), wait, null, timing).phase)).toBe(true)
        expect(interactive(step(ask(shown(0), 0, outgoing), wait - 1, null, timing).phase)).toBe(false)
      }
    }
  })

  test('the cap counts from the newest press', () => {
    let state = ask(shown(0), 0, true)
    state = step(state, 200, 'a')
    state = ask(state, 250, false)
    expect(state.pressed).toBe(250)
    const wait = preparingMs(state)
    expect(due(state, 250)).toBe(wait)
    expect(step(state, 250 + wait - 1, null).phase).toBe('preparing')
    expect(step(state, 250 + wait, null).phase).toBe('leaving')
  })

  test('the hard deadline: past it the pages arrive, fading in at their new places, and then it is shown', () => {
    const state = ask(shown(0), 100, true)
    /* The pages are released by the cap after the press, whatever the frames did (`preparingMs`'s promise). */
    expect(deadline(state)).toBe(100 + TIMING.capMs)
    /* Preparing and the fade out are over by then on a machine that paints. */
    expect(preparingMs(state) + TIMING.leaveMs).toBeLessThanOrEqual(deadline(state) - 100)
    for (const phase of ['preparing', 'leaving'] as const) {
      /* Never straight to shown: that drew the pages moved, at full opacity. */
      const arriving = finish({ ...state, phase }, 450)
      expect(arriving).toMatchObject({ phase: 'arriving', since: 450 })
      expect(interactive(arriving.phase)).toBe(true)
      expect(pagesHeld(arriving.phase)).toBe(false)
      expect(looks(arriving).pages).toMatchObject({ opacity: 1, fromNothing: true })
      /* And then the end of their fade, not the press, says when it is shown. */
      expect(deadline(arriving)).toBe(450 + TIMING.arriveMs)
      /* Arriving early, the fade in still ends no sooner than the cap and its own time. */
      expect(deadline({ ...arriving, since: 200 })).toBe(100 + TIMING.capMs + TIMING.arriveMs)
      const done = finish(arriving, 450 + TIMING.arriveMs)
      expect(done.phase).toBe('shown')
      expect(looks(done).incoming.opacity).toBe(1)
      expect(looks(done).pages.opacity).toBe(1)
    }
    /* With no fade in to give (no time for one), there is nothing to arrive through. */
    expect(finish({ ...state, phase: 'leaving' }, 450, { ...TIMING, arriveMs: 0 }).phase).toBe('shown')
    const already = shown(5)
    expect(finish(already, 900)).toBe(already)
  })

  test('frames slower than the fades: the timer moves it on, and the pages still arrive, never drawn moved in full sight', () => {
    /* The hook's two drivers, on one clock: a painted frame every 160 ms (bee's WebKit during a switch, where a busy
       page also runs each phase's effect only after its frame), each a `step`; and the timer of its own, set again
       at every new phase, to `deadline`, each a `finish`. */
    const FRAME_MS = 160
    let state = ask(shown(0), 0, true)
    let timerAt = deadline(state)
    let releasedAt = 0
    const phases: string[] = [state.phase]
    for (let now = 1; now <= 2_000 && state.phase !== 'shown'; now += 1) {
      const was = state.phase
      if (now === timerAt) state = finish(state, now)
      else if (now % FRAME_MS === 0) state = step(state, now, 'one layout')
      if (state.phase !== was) {
        phases.push(state.phase)
        timerAt = Math.max(now + 1, deadline(state))
        if (state.phase === 'arriving') releasedAt = now
      }
    }
    /* And the pages are released (and told what the kehikko is about) by the cap, as on a machine that paints. */
    expect(releasedAt).toBeLessThanOrEqual(TIMING.capMs)
    /* Before: preparing, leaving, shown — the pages put at their new places at full opacity. Now they always arrive,
       fading in from nothing, before it is shown (at the cap, from preparing if the frames never got it to leaving). */
    expect(phases.at(-2)).toBe('arriving')
    expect(phases.at(-1)).toBe('shown')
  })

  test('the hook holds a timer of its own to the deadline, and the canvas wrapper never takes the pointer', () => {
    const hook = readFileSync(new URL('../src/canvas/useCalmSwitch.ts', import.meta.url), 'utf8')
    expect(hook).toMatch(/return deadlineTimer\(stateRef, drawn, timing, move, glides\)/)
    expect(hook).toMatch(/const next = finish\(at, now\(\), timing, glides\)\s*move\(next\)/)
    expect(hook).toMatch(/timer = setTimeout\(fire, Math\.max\(0, deadline\(at, timing\) - now\(\)\)\)/)
    /* An arriving not yet drawn is given a moment to be, once; then the timer finishes it whatever was drawn. */
    expect(hook).toMatch(/at\.phase === 'arriving' && drawn\.current !== 'arriving' && !waited/)
    /* A frame or a timer armed for a phase the switch has left, before that move was drawn, does nothing: no phase is skipped undrawn. */
    expect(hook).toMatch(/const tick = \(\) => \{[^}]*if \(stateRef\.current\.phase !== phase\) return/)
    const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')
    /* Released pages go where the containers are now, measured before the paint, not a frame later — arriving, and
       shown, which a cut ("Switch instantly") goes to straight from preparing. */
    expect(app).toMatch(/useLayoutEffect\(\(\) => \{\s*if \(released\(calm\.phase\)\) measure\(\)\s*\}, \[calm\.phase, measure\]\)/)
    expect((['preparing', 'leaving', 'arriving', 'shown'] as const).filter(released)).toEqual(['arriving', 'shown'])
    /* The layers themselves are drawn by `CanvasSurface`. */
    const surface = readFileSync(new URL('../src/app/CanvasSurface.tsx', import.meta.url), 'utf8')
    const wrapper = /<div\s+ref=\{calm\.incomingRef\}[^>]*>/.exec(surface)?.[0] ?? ''
    expect(wrapper).toContain('inert={!calm.interactive}')
    expect(wrapper).toMatch(/className="[^"]*\bpointer-events-none\b/)
    const outgoing = /<div ref=\{calm\.outgoingRef\}[^>]*>/.exec(surface)?.[0] ?? ''
    expect(outgoing).toMatch(/className="[^"]*\bpointer-events-none\b/)
    const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\[data-outgoing\],\s*\[data-outgoing\] \*,\s*\[data-switch\]\[inert\] \* \{\s*pointer-events: none !important;/)
  })

  test('with nothing on screen to leave, there is no fading out: preparing → arriving → shown', () => {
    const run = frames(ask(shown(0), 0, false), 0, ['a', 'a', 'a'])
    expect(run.phases).toEqual(['preparing', 'preparing', 'arriving'])
    const look = looks(run.state)
    expect(look.pages.opacity).toBe(1)
    /* And while preparing, no page appears in a box that is not there yet. */
    expect(looks(ask(shown(0), 0, false)).pages.opacity).toBe(0)
  })

  test('a second press while preparing waits for the newest, and keeps what is on screen', () => {
    let state = ask(shown(0), 0, true)
    state = frames(state, 0, ['a']).state
    expect(state.drawn).not.toBeNull()
    const again = ask(state, 40, false)
    expect(again.phase).toBe('preparing')
    expect(again.asked).toBe(0)
    expect(again.drawn).toBeNull()
    expect(again.outgoing).toBe(true)
  })

  test('a press mid-fade starts a new switch', () => {
    const fading: Switch = { ...ask(shown(0), 0, true), phase: 'arriving', since: 100 }
    const again = ask(fading, 150, true)
    expect(again.phase).toBe('preparing')
    expect(again.asked).toBe(150)
  })

  test('a hidden tab paints no frames, and the switch still ends: `due` says when to look again', () => {
    let state = ask(shown(0), 0, true)
    const wait = preparingMs(state)
    expect(due(state, 0)).toBe(wait)
    state = step(state, 10, 'a')
    expect(due(state, 10)).toBe(wait - 10)
    /* One late look, with no frames between, is past the cap. */
    state = step(state, wait, 'a')
    expect(state.phase).toBe('leaving')
    expect(due(state, state.since)).toBe(TIMING.leaveMs)
  })

  test('the quiet word only after 400 ms without being shown, never for a quick switch', () => {
    const state = ask(shown(0), 0, true)
    expect(TIMING.slowMs).toBe(400)
    expect(slow(state, 150)).toBe(false)
    expect(slow(state, 399)).toBe(false)
    expect(slow(state, 400)).toBe(true)
    expect(slow({ ...state, phase: 'leaving' }, 900)).toBe(false)
  })
})

describe('what each layer looks like', () => {
  test('preparing: the incoming kehikko is invisible, the outgoing one and its pages are fully there', () => {
    const look = looks(ask(shown(0), 0, true))
    expect(look.incoming).toEqual({ opacity: 0, ms: 0, blur: TIMING.blurInPx })
    expect(look.outgoing).toEqual({ opacity: 1, ms: 0, blur: 0 })
    expect(look.pages).toEqual({ opacity: 1, ms: 0, blur: 0 })
  })

  test('the chrome crosses in one movement of 180–220 ms; the pages fade through, gone before they move', () => {
    const leaving: Switch = { ...ask(shown(0), 0, true), phase: 'leaving', since: 0 }
    const look = looks(leaving)
    const cross = TIMING.leaveMs + TIMING.arriveMs
    expect(cross).toBeGreaterThanOrEqual(180)
    expect(cross).toBeLessThanOrEqual(220)
    /* What is left blurs a little as it goes; what arrives comes into focus. */
    expect(look.incoming).toMatchObject({ opacity: 1, ms: cross, blur: 0 })
    expect(look.outgoing).toMatchObject({ opacity: 0, ms: cross, blur: TIMING.blurOutPx })
    expect(look.pages).toMatchObject({ opacity: 0, blur: TIMING.blurOutPx })
    expect(TIMING.blurOutPx).toBeGreaterThan(0)
    expect(TIMING.blurOutPx).toBeLessThanOrEqual(8)
    /* Their fade ends before the phase that moves them begins. */
    expect(look.pages.ms).toBeLessThan(TIMING.leaveMs)
    const arriving = looks({ ...leaving, phase: 'arriving' })
    expect(arriving.pages).toMatchObject({ opacity: 1, ms: TIMING.arriveMs, fromNothing: true })
    /* The pages arriving take input: never a filter on them, not even blur(0). */
    expect(arriving.pages.blur).toBeUndefined()
    expect(looks({ ...leaving, phase: 'shown' })).toMatchObject({
      incoming: { opacity: 1, ms: 0 },
      outgoing: { opacity: 0, ms: 0 },
      pages: { opacity: 1, ms: 0 },
    })
  })

  test('reduced motion: the same waiting, then a plain short crossfade with no blur', () => {
    expect(timingFor(true)).toBe(STILL)
    expect(timingFor(false)).toBe(TIMING)
    expect(STILL.capMs).toBe(TIMING.capMs)
    expect(STILL.settledFrames).toBe(TIMING.settledFrames)
    const run = frames(ask(shown(0), 0, true), 0, ['a', 'a', 'a'], STILL)
    /* Not shown before it has settled… */
    expect(run.phases).toEqual(['preparing', 'preparing', 'leaving'])
    /* …and then a short fade, opacity only. */
    expect(STILL.leaveMs + STILL.arriveMs).toBeLessThanOrEqual(150)
    for (const phase of ['preparing', 'leaving', 'arriving', 'shown'] as const) {
      const look = looks({ ...run.state, phase }, STILL)
      expect([look.incoming.blur, look.outgoing.blur, look.pages.blur]).toEqual([undefined, undefined, undefined])
    }
  })

  test('"Switch instantly": the same waiting, then a cut — preparing straight to shown, in a glide too', () => {
    expect(timingFor(false, true)).toBe(INSTANT)
    expect(timingFor(true, true)).toBe(INSTANT)
    expect(INSTANT.capMs).toBe(TIMING.capMs)
    expect(INSTANT.settledFrames).toBe(TIMING.settledFrames)
    /* Not shown before it has settled… */
    const run = frames(ask(shown(0), 0, true), 0, [null, 'a', 'a', 'a'], INSTANT)
    expect(run.phases).toEqual(['preparing', 'preparing', 'preparing', 'shown'])
    /* …nor a moment before, while the layout still moves. */
    expect(frames(ask(shown(0), 0, true), 0, ['a', 'b', 'c', 'd'], INSTANT).phases).toEqual(['preparing', 'preparing', 'preparing', 'preparing'])
    /* A glide is a cut as well: what is on both kehikot is put in its new place, with the chrome, at once. */
    const glided = step({ ...ask(shown(0), 0, true), drawn: 0, last: 'a', still: 1 }, 40, 'a', INSTANT, () => true)
    expect(glided.phase).toBe('shown')
    /* The cap: held at most `capMs` from the press, then shown — never left preparing, never half-faded. */
    const capped = finish(ask(shown(0), 0, true), INSTANT.capMs, INSTANT)
    expect(capped.phase).toBe('shown')
    expect(preparingMs({ outgoing: true }, INSTANT)).toBe(INSTANT.capMs)
    expect(due(ask(shown(0), 0, true), 0, INSTANT)).toBe(INSTANT.capMs)
    /* While preparing, what is on screen is the kehikko being left, whole and still; at shown every layer is plain. */
    const preparing = looks(ask(shown(0), 0, true), INSTANT)
    expect(preparing.outgoing.opacity).toBe(1)
    expect(preparing.pages.opacity).toBe(1)
    expect(preparing.incoming.opacity).toBe(0)
    for (const layer of Object.values(looks(run.state, INSTANT)).filter((one) => 'opacity' in one)) expect(layer).toEqual(expect.objectContaining({ ms: 0 }))
  })

  test('as a style: a blur is a filter animated with the opacity, and no blur is no filter at all', () => {
    expect(layerStyle({ opacity: 0, ms: 200, easing: 'ease-in-out', blur: 6 })).toEqual({
      opacity: 0,
      filter: 'blur(6px)',
      transition: 'opacity 200ms ease-in-out, filter 200ms ease-in-out',
    })
    const rest = layerStyle(looks(shown(0)).pages)
    expect(rest).toEqual({ opacity: 1, transition: 'none' })
    expect('filter' in rest || 'willChange' in rest).toBe(false)
    const arriving = layerStyle(looks({ ...ask(shown(0), 0, true), phase: 'arriving', since: 0 }).pages)
    /* From nothing, however far the fade out had been PAINTED when its time was up: a transition starts from
       there, and the pages were drawn in their new places as visible as they still were. */
    expect(arriving).toEqual({ opacity: 1, transition: 'none', animation: `pages-arrive ${TIMING.arriveMs}ms ease-out both` })
    expect(readFileSync(new URL('../src/index.css', import.meta.url), 'utf8')).toMatch(/@keyframes pages-arrive \{\s*from \{ opacity: 0; \}\s*\}/)
    expect('filter' in arriving).toBe(false)
  })

  test('at rest every layer is plain: no filter, no transition', () => {
    for (const timing of [TIMING, STILL]) {
      const look = looks(shown(0), timing)
      for (const layer of [look.incoming, look.outgoing, look.pages]) {
        expect(layer.blur).toBeUndefined()
        expect(layer.ms).toBe(0)
      }
    }
  })
})

describe('the pages, held where they were seen', () => {
  const framing = (id: string, shown: boolean, rect: Framing['rect']): Framing =>
    ({ module: { id }, shown, rect, away: false, generation: 0, state: null, pinned: false, prompt: null, filters: {} }) as unknown as Framing
  const at = (x: number) => ({ x, y: 0, width: 100, height: 100 })

  test('only the pages that were shown are remembered', () => {
    const seen = seenAt([framing('a', true, at(0)), framing('b', false, at(10)), framing('c', true, null)])
    expect([...seen.keys()]).toEqual(['a'])
  })

  test('a page that was seen stays put and visible; every other waits hidden at its NEW place', () => {
    const seen = new Map([['a', at(0)]])
    const live = [framing('a', true, at(500)), framing('b', true, at(600)), framing('c', false, at(700))]
    const drawn = held(live, seen)
    expect(drawn.map((one) => [one.module.id, one.rect?.x, one.shown])).toEqual([
      ['a', 0, true],
      ['b', 600, false],
      ['c', 700, false],
    ])
    /* Not held: the pages as they are. */
    expect(held(live, null)).toBe(live)
  })
})

describe('the layout the grid is handed', () => {
  const box = (i: string, x: number, y: number, w: number, h: number, wish: number, collapsed = false): Wished =>
    ({ i, x, y, w, h, wish, collapsed }) as Wished

  test('is the one it settles on: heights from the STORED wishes, tops compacted', () => {
    /* Stored with stale heights and a gap: the module asked for more since, and
       a container above was removed. */
    const stored = [box('top', 0, 0, 6, 4, 10), box('under', 0, 9, 6, 4, 8), box('beside', 6, 3, 6, 5, 5)]
    const drawn = arranged(stored)
    const by = new Map(drawn.map((one) => [one.i, one]))
    expect(by.get('top')).toMatchObject({ y: 0, h: 10 })
    expect(by.get('under')).toMatchObject({ y: 10, h: 8 })
    expect(by.get('beside')).toMatchObject({ y: 0, h: 5 })
    /* Asking again changes nothing: it is the settled arrangement. */
    const again = arranged(drawn)
    again.forEach((one, index) => expect(one).toBe(drawn[index]!))
  })

  test('a column that cannot pay every wish is drawn within the canvas, and a fold is its header', () => {
    const stored = [box('a', 0, 0, 12, 4, CANVAS_ROWS), box('b', 0, 4, 12, 4, CANVAS_ROWS), box('c', 0, 8, 12, 9, 9, true)]
    const drawn = arranged(stored)
    const bottom = Math.max(...drawn.map((one) => one.y + one.h))
    expect(bottom).toBeLessThanOrEqual(CANVAS_ROWS)
    expect(drawn.find((one) => one.i === 'c')?.h).toBe(FOLDED_ROWS)
  })

  test('an arrangement already settled comes back as the same objects', () => {
    const settled = [box('a', 0, 0, 6, 10, 10), box('b', 6, 0, 6, 12, 12)]
    arranged(settled).forEach((one, index) => expect(one).toBe(settled[index]!))
  })
})

describe('what the grid animates', () => {
  const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  /* The grid itself, drawn by `CanvasGrid` and handed `moving`, `gliding` and the width by the page. */
  const grid = readFileSync(new URL('../src/app/CanvasGrid.tsx', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  /* The surface the grid is drawn in (`CanvasSurface`), handed them by the page. */
  const surface = readFileSync(new URL('../src/app/CanvasSurface.tsx', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

  test('nothing, unless the host says it is in motion', () => {
    expect(css).toMatch(/\.react-grid-layout:not\(\.in-motion\) \.react-grid-item \{\s*transition: none;/)
    /* The old fixed window is gone: it hid 250 ms and animated everything after. */
    expect(css).not.toContain('.settling')
  })

  test('in motion only for a drag or resize in hand, a glide after it, and a fold', () => {
    expect(grid).toContain("className={moving !== null || gliding ? 'min-h-full in-motion' : 'min-h-full'}")
    expect(surface).toMatch(/<CanvasGrid[\s\S]*?moving=\{moving\}\s+gliding=\{gliding\}/)
    expect(app).toMatch(/<CanvasSurface[\s\S]*?moving=\{moving\}\s+gliding=\{gliding\}/)
    /* A switch never sets either: `moving` is the hand's, `gliding` a release's or a fold's. The
       hand's are in `useDragResize` (a drag let go of, a corner let go of, and `glide`, which the
       page calls for a fold and for nothing else). */
    const hand = readFileSync(new URL('../src/app/useDragResize.ts', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    const gliding = [...hand.matchAll(/setGliding\(\(n\) => n \+ 1\)/g)].length
    expect(gliding).toBe(3)
    expect(hand).toContain('const glide = useCallback(() => setGliding((n) => n + 1), [])')
    expect(app).not.toContain('setGliding')
    /* The page hands `glide` to `useLaid`, which calls it for a fold and nothing else. */
    const laid = readFileSync(new URL('../src/app/useLaid.ts', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(laid).not.toContain('setGliding')
    expect([...app.matchAll(/\bglide\(\)/g)].length).toBe(0)
    expect(app).toContain('useLaid({ openId, containers, glide, pulling, rowHeight, rowGap, width, onLayoutChange })')
    expect([...laid.matchAll(/\bglide\(\)/g)].length).toBe(1)
    expect(laid).toMatch(/foldsOnlyChanged\(foldsSeen\.placements, placements\)\) glide\(\)/)
  })

  test('the grid is told its width, so it is never born at the 1280 pixels it would guess', () => {
    expect(app).not.toContain('WidthProvider')
    expect(surface).not.toContain('WidthProvider')
    expect(grid).not.toContain('WidthProvider')
    /* The page draws no grid until there is a width, and hands it on; the grid is told it. */
    expect(surface).toMatch(/\{width === null \? null : \(\s*<CanvasGrid[\s\S]*?width=\{width\}/)
    expect(grid).toContain('width={width}')
    expect(grid).toContain('width: number')
  })

  test('only a fold or an unfold counts as one', () => {
    const a = { i: 'a', collapsed: false }
    const b = { i: 'b', collapsed: false }
    expect(foldsOnlyChanged([a, b], [{ ...a, collapsed: true }, b])).toBe(true)
    expect(foldsOnlyChanged([a, b], [a, b])).toBe(false)
    /* Another kehikko's containers, or one added: not a fold. */
    expect(foldsOnlyChanged([a], [{ i: 'c', collapsed: true }])).toBe(false)
    expect(foldsOnlyChanged([a], [a, { i: 'c', collapsed: true }])).toBe(false)
  })
})

describe('the still copy of the kehikko being left', () => {
  test('is a picture: inert, hidden from readers, and found by nothing that finds containers', () => {
    const window = new Window()
    const document = window.document
    document.body.innerHTML = `
      <div class="react-grid-layout in-motion" id="grid">
        <div class="react-grid-item" style="transform: translate(8px, 40px)">
          <div data-module="kehikot.alpha" data-tour="fold">
            <header class="container-grip"><button id="radix-1" data-tour="frame">menu</button></header>
            <div data-body="kehikot.alpha" data-activity-flash=""></div>
          </div>
        </div>
      </div>`
    const grid = document.getElementById('grid')!
    const copy = stillCopy(grid as unknown as Element)
    expect(copy.hasAttribute('data-outgoing')).toBe(true)
    expect(copy.getAttribute('aria-hidden')).toBe('true')
    expect(copy.hasAttribute('inert')).toBe(true)
    expect(copy.classList.contains('in-motion')).toBe(false)
    for (const attribute of ['id', 'data-module', 'data-body', 'data-tour', 'data-activity-flash']) {
      expect(copy.querySelector(`[${attribute}]`)).toBeNull()
      expect(copy.hasAttribute(attribute)).toBe(false)
    }
    /* Still drawn where it was. */
    expect((copy.querySelector('.react-grid-item') as HTMLElement).getAttribute('style')).toContain('translate(8px, 40px)')
    /* And the real one is untouched. */
    expect(grid.querySelector('[data-module="kehikot.alpha"]')).not.toBeNull()
    void window.happyDOM.close()
  })

  test('the layout read is the bodies, or nothing to read', () => {
    expect(layoutOf(null)).toBeNull()
    const window = new Window()
    window.document.body.innerHTML = '<div id="in"><div data-body="a"></div><div data-body="b"></div></div>'
    expect(layoutOf(window.document.getElementById('in') as unknown as ParentNode)).toBe('a:0,0,0,0 b:0,0,0,0')
    void window.happyDOM.close()
  })
})

describe('an epic switch is a switch', () => {
  test('a different epic, or "All epics", moves; picking parts in the same epic does not', async () => {
    const { movesEpic } = await import('@/shared/subject.ts')
    const on = { epic: 'methods' }
    expect(movesEpic(on, { epic: 'results' })).toBe(true)
    expect(movesEpic(on, { scope: 'project' })).toBe(true)
    expect(movesEpic({ epic: null, scope: 'project' as const }, { epic: 'methods' })).toBe(true)
    expect(movesEpic(on, { epic: 'methods' })).toBe(false)
    expect(movesEpic(on, { parts: ['a'] })).toBe(false)
    expect(movesEpic(on, { selection: ['a', 'b'] })).toBe(false)
  })

  test('a move into another project is one switch: the page waits for each kind of arrival in the project it shows', () => {
    const at = (project: number) => ({ current: { project } })
    expect(arrivalPending(2, { current: null }, at(2), { current: null })).toBe(true)
    expect(arrivalPending(2, at(1), { current: null })).toBe(false)
    expect(arrivalPending(null, { current: null })).toBe(false)
    expect(readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')).toContain('waits: () => arrivalPending(projectRef.current, jumping, agentArrival, goElsewhere),')
  })

  test('the page calls the switch before it changes the epic, and holds the pages’ context only while they are held', () => {
    const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')
    expect(app).toMatch(/if \(movesEpic\(aboutRef\.current, edit, spaceTreeRef\.current\)\) leavingRef\.current\(true\)\s*\n\s*setSubjects\(/)
    expect(app).toContain('if (!calm.pagesStill) heldContext.current = context')
    /* The pages are drawn by `CanvasSurface`, handed the held context and the live one. */
    const surface = readFileSync(new URL('../src/app/CanvasSurface.tsx', import.meta.url), 'utf8')
    expect(app).toContain('heldContext={heldContext}')
    expect(surface).toContain('context={calm.pagesStill ? heldContext.current : context}')
  })
})

describe('the underlay: no moment of bare canvas where a page was or is going', () => {
  test('the panels where pages were stay until the pages arriving are released; the panels where they go are up before then', () => {
    const state = ask(shown(0), 0, true)
    for (const timing of [TIMING, STILL]) {
      const preparing = looks(state, timing).underlay
      expect(preparing.from.opacity).toBe(1)
      expect(preparing.to.opacity).toBe(0)
      const leaving = looks({ ...state, phase: 'leaving' }, timing).underlay
      expect(leaving.from).toMatchObject({ opacity: 1, ms: 0 })
      /* Up by the end of the fade out, when the pages move. */
      expect(leaving.to.opacity).toBe(1)
      expect(leaving.to.ms).toBeLessThanOrEqual(timing.leaveMs)
      const arriving = looks({ ...state, phase: 'arriving' }, timing).underlay
      expect(arriving.to).toMatchObject({ opacity: 1, ms: 0 })
      expect(arriving.from.opacity).toBe(0)
      /* Never a filter on a panel. */
      for (const one of [preparing, leaving, arriving]) expect([one.from.blur, one.to.blur]).toEqual([undefined, undefined])
    }
  })

  test('the page draws it only during a hand-over, under the pages', () => {
    /* Drawn by `CanvasSurface`, where the pages are. */
    const surface = readFileSync(new URL('../src/app/CanvasSurface.tsx', import.meta.url), 'utf8')
    const underlay = surface.indexOf('<Underlay')
    expect(underlay).toBeGreaterThan(-1)
    expect(surface.slice(underlay - 40, underlay)).toContain('calm.left ? (')
    expect(surface.indexOf('<Frames', underlay)).toBeGreaterThan(underlay)
    const hook = readFileSync(new URL('../src/canvas/useCalmSwitch.ts', import.meta.url), 'utf8')
    expect(hook).toContain("left: phase === 'shown' ? null : seen.current")
  })
})
