import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'

/*
 * A switch between two kehikot that share a module (`host/glide.ts`), rendered: the calm switch, the
 * pages it holds and the frames layer, as `App.tsx` and `CanvasSurface.tsx` wire them. The page of the
 * module on both is the SAME iframe element throughout, its address is never set again, it is never
 * drawn at less than full opacity, and it moves from its old box to its new one. A page on only the
 * kehikko left fades out; the container chrome on both is taken out of the still copy and moved.
 * Under reduced motion nothing moves and nothing on both is faded. A switch into another project is
 * the crossfade it was.
 *
 * In a process of its own, for the reason `header-menus.test.tsx` gives.
 */

const inChild = process.env.KEEP_FRAMES_DOM === '1'
const TESTS = 4

if (!inChild) {
  test('a switch keeps and moves the page of a module on both kehikot, rendered in a process of its own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], {
      env: { ...process.env, KEEP_FRAMES_DOM: '1' },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const out = `${run.stdout.toString()}${run.stderr.toString()}`
    if (run.exitCode !== 0) console.error(out)
    expect(run.exitCode).toBe(0)
    expect(out).toMatch(new RegExp(`\\b${TESTS} pass`))
  }, 60_000)
}

type Framing = import('../src/host/framing.ts').Framing
type Rect = import('../src/host/framing.ts').Rect
type Calm = ReturnType<typeof import('../src/canvas/useCalmSwitch.ts').useCalmSwitch>

let React: typeof import('react')
let createRoot: typeof import('react-dom/client').createRoot
let flushSync: typeof import('react-dom').flushSync
let Layer: typeof import('../src/canvas/Frames.tsx')
let Calm: typeof import('../src/canvas/useCalmSwitch.ts')
let Switching: typeof import('../src/host/switching.ts')
let Press: typeof import('../src/host/presses.ts')
let Ctx: typeof import('../src/host/context.ts')

/** Every animation asked for: the element, its keyframes, its length. */
const animated: { element: Element; keyframes: Keyframe[]; ms: number }[] = []
let reduced = false

beforeAll(async () => {
  if (!inChild) return
  GlobalRegistrator.register({ settings: { disableIframePageLoading: true } })
  globalThis.requestAnimationFrame = ((run: FrameRequestCallback) => setTimeout(() => run(performance.now()), 16)) as unknown as typeof requestAnimationFrame
  globalThis.cancelAnimationFrame = ((id: number) => clearTimeout(id)) as typeof cancelAnimationFrame
  window.matchMedia = ((query: string) => ({ matches: reduced && query.includes('reduce'), addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia
  HTMLElement.prototype.animate = function (this: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions) {
    animated.push({ element: this, keyframes, ms: Number(options.duration) })
    return { cancel() {}, playState: 'finished' } as unknown as Animation
  } as unknown as HTMLElement['animate']
  /* Where an element is drawn, from the rectangle the harness wrote on it (copied with it into the still copy). */
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const box = JSON.parse(this.getAttribute('data-rect') ?? '{"x":0,"y":0,"width":0,"height":0}') as Rect
    return { ...box, left: box.x, top: box.y, right: box.x + box.width, bottom: box.y + box.height, toJSON() {} } as DOMRect
  }
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false
  React = await import('react')
  ;({ createRoot } = await import('react-dom/client'))
  ;({ flushSync } = await import('react-dom'))
  Layer = await import('../src/canvas/Frames.tsx')
  Calm = await import('../src/canvas/useCalmSwitch.ts')
  Switching = await import('../src/host/switching.ts')
  Press = await import('../src/host/presses.ts')
  Ctx = await import('../src/host/context.ts')
})

afterAll(async () => {
  if (!inChild) return
  /* React's scheduler finishes what an unmount left before the window goes. */
  await sleep(100)
  await GlobalRegistrator.unregister()
})

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))
const nothing = () => {}
const inert = <T,>() => new Proxy({}, { get: () => nothing }) as T

const moduleOf = (id: string) =>
  ({
    id,
    name: id,
    version: '1.0.0',
    summary: '',
    entry: `http://127.0.0.1:7999/${id}/`,
    icon: null,
    health: null,
    mcp: null,
    modes: [{ id: 'main', label: 'Main', scope: 'project' }],
    extensions: { emits: [], consumes: [] },
    declares: { uses: [] },
  }) as unknown as import('../src/host/registry.ts').FramedModule

/** A kehikko: where each of its modules' bodies is. */
type Kehikko = { name: string; slot: string; at: Record<string, Rect> }
const WIDE: Kehikko = { name: 'Wide', slot: 'p1|', at: { alpha: { x: 0, y: 0, width: 600, height: 400 }, beta: { x: 600, y: 0, width: 600, height: 400 } } }
const PAIR: Kehikko = { name: 'Pair', slot: 'p1|', at: { alpha: { x: 800, y: 0, width: 400, height: 800 }, gamma: { x: 0, y: 0, width: 800, height: 800 } } }
const ELSEWHERE: Kehikko = { ...PAIR, name: 'Elsewhere', slot: 'p2|' }
/* Pair as another space of the same project uses it. */
const REVIEW: Kehikko = { ...PAIR, name: 'Review', slot: 'p1|review' }
const IDS = ['alpha', 'beta', 'gamma']

function framingsOn(kehikko: Kehikko): Framing[] {
  return IDS.map((id) => ({
    module: moduleOf(id),
    generation: 0,
    rect: kehikko.at[id] ?? null,
    shown: id in kehikko.at,
    away: !(id in kehikko.at),
    state: null,
    pinned: false,
    prompt: `${kehikko.name} has ${Object.keys(kehikko.at).join(', ')}`,
    filters: {},
    scope: { level: 'project' } as unknown as import('kehikot-module-protocol').ModuleScope,
    covers: null,
    slot: kehikko.slot,
  }))
}

/** The canvas as `CanvasSurface` draws it, cut to what a switch touches. */
async function mount(first: Kehikko) {
  let latest: Calm | null = null
  let drawnPrompts: Record<string, string | null> = {}
  let show: (kehikko: Kehikko) => void = nothing
  function Canvas() {
    const [kehikko, setKehikko] = React.useState(first)
    show = setKehikko
    const framings = React.useMemo(() => framingsOn(kehikko), [kehikko])
    const calm = Calm.useCalmSwitch({ ready: true, framings })
    latest = calm
    const drawn = React.useMemo(() => Switching.held(framings, calm.seen, calm.told), [framings, calm.seen, calm.told])
    drawnPrompts = Object.fromEntries(drawn.map((one) => [one.module.id, one.prompt]))
    return (
      <>
        <div ref={calm.incomingRef} data-switch={calm.phase} style={Switching.layerStyle(calm.incoming)}>
          {/* One grid for every kehikko, its items keyed by module, as `app/CanvasGrid.tsx` draws it. */}
          <div className="react-grid-layout">
            {Object.entries(kehikko.at).map(([id, rect]) => (
              <div key={id} className="react-grid-item" data-rect={JSON.stringify(rect)}>
                <div data-module={id} data-body={id} data-rect={JSON.stringify(rect)} />
              </div>
            ))}
          </div>
        </div>
        <Layer.Frames
          framings={drawn}
          context={Ctx.toWireContext({ epic: null, project: null }, 'light')}
          canvas={inert()}
          bus={{ join: nothing, leave: nothing } as unknown as import('../src/host/events.ts').EventBus}
          presses={new Press.Presses()}
          watcherFor={() => inert()}
          onDocument={nothing}
          moving={null}
          still={calm.pagesStill}
          layer={Switching.layerStyle(calm.pages)}
          glide={calm.glide}
        />
        <div ref={calm.outgoingRef} data-outgoing-host="" style={Switching.layerStyle(calm.outgoing)} />
      </>
    )
  }
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  root.render(<Canvas />)
  await sleep(600)
  expect(latest!.phase).toBe('shown')

  const box = (id: string) => host.querySelector<HTMLElement>(`[data-frame="${id}"]`)!
  const layer = () => box('alpha').parentElement!
  /** Switch, sampling every few milliseconds until it is shown: each phase seen, and the least alpha's page was drawn at. */
  async function switchTo(kehikko: Kehikko) {
    animated.length = 0
    const phases: string[] = []
    let dimmest = 1
    let copyHeld: string[] = []
    flushSync(() => latest!.leaving())
    show(kehikko)
    for (let n = 0; n < 200; n += 1) {
      await sleep(3)
      const phase = latest!.phase
      if (phases.at(-1) !== phase) phases.push(phase)
      dimmest = Math.min(dimmest, Number(layer().style.opacity || 1) * Number(box('alpha').style.opacity || 1))
      if (phase === 'arriving') copyHeld = [...host.querySelectorAll('[data-outgoing-host] [data-left-module]')].map((one) => one.getAttribute('data-left-module')!)
      if (phase === 'shown' && n > 2) break
    }
    return { phases, dimmest, copyHeld }
  }
  return {
    calm: () => latest!,
    box,
    prompts: () => drawnPrompts,
    iframe: (id: string) => box(id).querySelector('iframe')!,
    switchTo,
    end: () => {
      root.unmount()
      document.body.replaceChildren()
    },
  }
}

/** Watches an element's `src` being set: a page that is set again is a page loaded again. */
function srcSets(element: Element): () => number {
  let sets = 0
  const observer = new MutationObserver((changes) => (sets += changes.filter((one) => one.attributeName === 'src').length))
  observer.observe(element, { attributes: true })
  return () => {
    observer.disconnect()
    return sets
  }
}

const boxAnimation = (element: Element) => animated.find((one) => one.element === element && 'transform' in (one.keyframes[0] ?? {}))
const fadeOf = (element: Element) => animated.find((one) => one.element === element && 'opacity' in (one.keyframes[0] ?? {}))

describe.skipIf(!inChild)('a switch between two kehikot that share a module', () => {
  test('glides: the same iframe, never reloaded or dimmed, moved to its new box; the page left fades; the chrome on both moves', async () => {
    reduced = false
    const canvas = await mount(WIDE)
    const alpha = canvas.iframe('alpha')
    const src = alpha.getAttribute('src')
    const sets = srcSets(alpha)
    const chrome = document.querySelector('[data-module="alpha"]')
    const { phases, dimmest, copyHeld } = await canvas.switchTo(PAIR)

    expect(phases).toEqual(['preparing', 'arriving', 'shown'])
    /* Its container is the one it had: moved, never mounted again. */
    expect(document.querySelector('[data-module="alpha"]')).toBe(chrome)
    expect(canvas.iframe('alpha')).toBe(alpha)
    expect(alpha.getAttribute('src')).toBe(src)
    expect(sets()).toBe(0)
    expect(dimmest).toBe(1)
    /* Moved from where it was on Wide to where it is on Pair, in the glide's time. */
    const glide = boxAnimation(canvas.box('alpha'))
    expect(glide?.keyframes).toEqual([
      { transform: 'translate(0px, 0px) scale(1.5, 0.5)', transformOrigin: '0 0' },
      { transform: 'translate(800px, 0px) scale(1, 1)', transformOrigin: '0 0' },
    ])
    expect(glide?.ms).toBe(Switching.TIMING.glideMs)
    expect(canvas.box('alpha').style.transform).toBe('translate(800px, 0px)')
    expect(canvas.box('alpha').style.opacity).toBe('1')
    /* Beta, on Wide only: faded out where it was, and hidden. Gamma, on Pair only: faded in. */
    expect(fadeOf(canvas.box('beta'))?.keyframes).toEqual([{ opacity: 1 }, { opacity: 0 }])
    expect(canvas.box('beta').style.opacity).toBe('0')
    expect(fadeOf(canvas.box('gamma'))?.keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }])
    /* The chrome: alpha's copy moves to where alpha is on Pair, over the incoming alpha held invisible
       under it; beta's copy fades out; gamma, new, fades in. The incoming grid itself is not moved. */
    expect(copyHeld).toEqual(['alpha', 'beta'])
    const copied = (id: string) => animated.find((one) => one.element.getAttribute('data-left-module') === null && one.element.querySelector(`[data-left-module="${id}"]`))
    expect(copied('alpha')?.keyframes).toEqual([
      { transform: 'translate(0px, 0px) scale(1, 1)', transformOrigin: '0 0' },
      { transform: 'translate(800px, 0px) scale(0.6667, 2)', transformOrigin: '0 0' },
    ])
    expect(copied('beta')?.keyframes).toEqual([{ opacity: 1 }, { opacity: 0 }])
    const item = (id: string) => document.querySelector(`[data-module="${id}"]`)!.parentElement!
    expect(animated.find((one) => one.element === item('alpha'))?.keyframes).toEqual([{ opacity: 0 }, { opacity: 0 }])
    expect(animated.find((one) => one.element === item('gamma'))?.keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }])
    expect(animated.some((one) => one.element === item('alpha') && 'transform' in (one.keyframes[0] ?? {}))).toBe(false)
    canvas.end()
  })

  test('under reduced motion: put in its place at once, never faded; what comes and goes fades', async () => {
    reduced = true
    const canvas = await mount(WIDE)
    const alpha = canvas.iframe('alpha')
    const sets = srcSets(alpha)
    const { phases, dimmest } = await canvas.switchTo(PAIR)
    expect(phases).toEqual(['preparing', 'arriving', 'shown'])
    expect(canvas.iframe('alpha')).toBe(alpha)
    expect(sets()).toBe(0)
    expect(dimmest).toBe(1)
    expect(boxAnimation(canvas.box('alpha'))).toBeUndefined()
    expect(animated.some((one) => 'transform' in (one.keyframes[0] ?? {}))).toBe(false)
    expect(canvas.box('alpha').style.transform).toBe('translate(800px, 0px)')
    expect(fadeOf(canvas.box('beta'))?.ms).toBe(Switching.STILL.glideMs)
    reduced = false
    canvas.end()
  })

  test('into another space of the project: the same iframe and container, gliding as within one space', async () => {
    reduced = false
    const canvas = await mount(WIDE)
    const alpha = canvas.iframe('alpha')
    const chrome = document.querySelector('[data-module="alpha"]')
    const { phases, dimmest } = await canvas.switchTo(REVIEW)
    expect(phases).toEqual(['preparing', 'arriving', 'shown'])
    expect(canvas.iframe('alpha')).toBe(alpha)
    expect(document.querySelector('[data-module="alpha"]')).toBe(chrome)
    expect(dimmest).toBe(1)
    expect(boxAnimation(canvas.box('alpha'))?.ms).toBe(Switching.TIMING.glideMs)
    canvas.end()
  })

  test('into another project: the same iframe still, faded through as before, nothing glides', async () => {
    reduced = false
    const canvas = await mount(WIDE)
    const alpha = canvas.iframe('alpha')
    const { phases, dimmest } = await canvas.switchTo(ELSEWHERE)
    expect(phases).toEqual(['preparing', 'leaving', 'arriving', 'shown'])
    expect(canvas.iframe('alpha')).toBe(alpha)
    expect(dimmest).toBe(0)
    expect(boxAnimation(canvas.box('alpha'))).toBeUndefined()
    canvas.end()
  })
})
