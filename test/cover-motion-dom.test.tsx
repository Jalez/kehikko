import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'

/*
 * A module's cover while its page is on its way (`canvas/CoverMotion.tsx`, `host/coverMotion.ts`), in a
 * real container: the line follows the phases the host says (`showing` in `host/standing.ts`), the icon
 * carries the module's own motion, and the cover gives way to the page in one cross-fade that ends on
 * the fade's own `animationend` — or at once, under reduced motion, where nothing moves.
 *
 * In a process of its own, for the reason `header-menus.test.tsx` gives: Radix decides at load whether
 * it has a DOM.
 */

const inChild = process.env.COVER_MOTION_DOM === '1'
const TESTS = 6

if (!inChild) {
  test('the cover\'s motion and its hand-over, rendered in a process of its own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], {
      env: { ...process.env, COVER_MOTION_DOM: '1' },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const out = `${run.stdout.toString()}${run.stderr.toString()}`
    if (run.exitCode !== 0) console.error(out)
    expect(run.exitCode).toBe(0)
    expect(out).toMatch(new RegExp(`\\b${TESTS} pass`))
  }, 60_000)
}

let React: typeof import('react')
let act: typeof import('react').act
let createRoot: typeof import('react-dom/client').createRoot
let Box: typeof import('../src/canvas/Container.tsx')
let TooltipProvider: typeof import('../src/components/ui/tooltip.tsx').TooltipProvider
let standing: typeof import('../src/host/standing.ts')
let motion: typeof import('../src/host/coverMotion.ts')
let WIDTH: PropertyDescriptor | undefined
let HEIGHT: PropertyDescriptor | undefined
let MATCH: typeof window.matchMedia | undefined

beforeAll(async () => {
  if (!inChild) return
  GlobalRegistrator.register()
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  React = await import('react')
  act = React.act
  ;({ createRoot } = await import('react-dom/client'))
  WIDTH = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth')
  HEIGHT = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')
  MATCH = window.matchMedia
  Box = await import('../src/canvas/Container.tsx')
  ;({ TooltipProvider } = await import('../src/components/ui/tooltip.tsx'))
  standing = await import('../src/host/standing.ts')
  motion = await import('../src/host/coverMotion.ts')
  ;(await import('../src/canvas/ModuleIcon.tsx')).setRegisteredIcons([{ id: 'kehikot.example', icon: 'lucide:route' }])
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList?.contains('container-grip') || this.hasAttribute?.('data-cover-layout') ? 480 : 0
    },
  })
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return this.hasAttribute?.('data-cover-layout') ? 400 : 0
    },
  })
})

afterAll(async () => {
  if (!inChild) return
  if (WIDTH) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', WIDTH)
  if (HEIGHT) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', HEIGHT)
  await GlobalRegistrator.unregister()
})

let unmount: (() => void) | null = null
afterEach(() => {
  if (!inChild) return
  act(() => unmount?.())
  unmount = null
  document.body.innerHTML = ''
  window.matchMedia = MATCH!
})

const nothing = () => {}
const AT = 'http://127.0.0.1:8110'

const presence = {
  id: 'kehikot.example',
  at: AT,
  condition: 'ready',
  reached: true,
  name: 'Example',
  line: '',
  dir: '/tmp/example',
  agent: { kind: 'none' },
} as unknown as import('../src/host/registry.ts').Presence

type Showing = import('../src/host/standing.ts').Showing

/** Asks for less motion, or not, as `matchMedia` answers this window. */
function stillness(still: boolean) {
  window.matchMedia = ((query: string) => ({ matches: still && query === motion.STILL_QUERY, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia
}

/** A container drawn with what it shows; `to` draws it again with something else. */
async function draw(first: Showing): Promise<{ to(next: Showing): Promise<void> }> {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const render = (showing: Showing) =>
    root.render(
      <TooltipProvider>
        <Box.Container
          presence={presence}
          showing={showing}
          loading={null}
          fault={null}
          body={nothing}
          grow={false}
          onGrow={nothing}
          pinned={false}
          onPin={nothing}
          collapsed={false}
          onCollapse={nothing}
          filters={[]}
          chosen={{}}
          onChoose={nothing}
          onEverything={nothing}
          clear={null}
          onClear={nothing}
          refresh={undefined}
          refreshEvery={null}
          onRefresh={nothing}
          onRefreshEvery={nothing}
          selected={false}
          onSelect={nothing}
          onPrompts={nothing}
          onTools={nothing}
          onStarted={nothing}
          onRestart={nothing}
          restart={undefined}
          onRemove={nothing}
          kehikko="thesis"
          space={null}
        />
      </TooltipProvider>,
    )
  await act(async () => render(first))
  unmount = () => root.unmount()
  return { to: async (next) => act(async () => render(next)) }
}

const sentence = () => document.querySelector('[data-testid="module-cover"] p')?.textContent ?? null

describe('the line follows the host\'s phases', () => {
  if (!inChild) return

  test('starting, installing, updating, restarting: the host\'s own words, from what the server says', async () => {
    const said = (lifecycle: 'starting' | 'installing' | 'updating' | 'restarting') => standing.showing({ condition: 'silent', lifecycle, line: '' }, undefined)
    const shown = await draw(said('starting'))
    expect(sentence()).toBe('Starting…')
    for (const lifecycle of ['installing', 'updating', 'restarting'] as const) {
      await shown.to(said(lifecycle))
      expect(sentence()).toBe(standing.COVER_WORDS[lifecycle])
    }
  })

  test('its server answers and its page has not: "Connecting…"; the module\'s own words still win', async () => {
    const shown = await draw(standing.showing({ condition: 'ready', line: '' }, undefined))
    expect(sentence()).toBe('Connecting…')
    await shown.to(standing.showing({ condition: 'ready', line: '' }, { condition: 'ready', line: null, held: true, label: 'Loading the plan…' }))
    expect(sentence()).toBe('Loading the plan…')
    /* Not asked yet whether it runs: nothing is known to be connecting. */
    await shown.to(standing.showing({ condition: 'silent', line: '' }, undefined, false))
    expect(sentence()).toBe('Loading Example…')
  })

  test('the icon moves the module\'s own way, the same every time', async () => {
    await draw({ kind: 'cover', state: 'starting' })
    const icon = document.querySelector('[data-testid="module-cover"] [data-cover-icon="kehikot.example"]')!
    expect(icon.getAttribute('data-cover-motion')).toBe(motion.motionOf('kehikot.example', 'lucide:route').motion)
    expect(icon.querySelector('[data-module-icon="lucide:route"]')).not.toBeNull()
  })
})

describe('the hand-over', () => {
  if (!inChild) return

  test('the page shows at once; the cover fades off it and goes on its own animationend', async () => {
    stillness(false)
    const shown = await draw({ kind: 'cover', state: 'loading', connecting: true })
    await shown.to({ kind: 'page' })
    const leaving = document.querySelector<HTMLElement>('[data-cover-leaving="kehikot.example"]')!
    expect(leaving).not.toBeNull()
    expect(leaving.className).toContain('cover-leaving')
    expect(leaving.getAttribute('aria-hidden')).toBe('true')
    /* What it shows is the cover that was up, as it was. */
    expect(leaving.textContent).toContain('Connecting…')
    /* An animation of something inside it ending is not the fade ending. */
    await act(async () => {
      leaving.querySelector('[data-cover-icon]')!.dispatchEvent(new Event('animationend', { bubbles: true }))
    })
    expect(document.querySelector('[data-cover-leaving]')).not.toBeNull()
    await act(async () => {
      leaving.dispatchEvent(new Event('animationend', { bubbles: true }))
    })
    expect(document.querySelector('[data-cover-leaving]')).toBeNull()
  })

  test('reduced motion: a cut — no cover is left fading over the page', async () => {
    stillness(true)
    const shown = await draw({ kind: 'cover', state: 'starting' })
    await shown.to({ kind: 'page' })
    expect(document.querySelector('[data-cover-leaving]')).toBeNull()
    expect(document.querySelector('[data-testid="module-cover"]')).toBeNull()
  })

  test('a notice is replaced at once, never faded', async () => {
    stillness(false)
    const shown = await draw({ kind: 'cover', state: 'starting' })
    await shown.to({ kind: 'notice', condition: 'silent', asleep: false, line: 'It is not running.' })
    expect(document.querySelector('[data-cover-leaving]')).toBeNull()
  })
})
