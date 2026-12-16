import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'

/*
 * The app's footer and its kehikko reel, rendered (`canvas/KehikkoReel.tsx`): the neighbours, the arrows, a press on a
 * neighbour, the chord, the narrow fold, the words a screen reader hears, and the menu still behind the open one. In a
 * process of its own for the reason `header-menus.test.tsx` gives (Radix decides at load whether it has a DOM).
 */

const inChild = process.env.KEHIKKO_REEL_DOM === '1'
const TESTS = 7

if (!inChild) {
  test('the kehikko reel, rendered in a process of its own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], {
      env: { ...process.env, KEHIKKO_REEL_DOM: '1' },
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
let Footer: typeof import('../src/canvas/KehikkoReel.tsx').KehikkoFooter
let TooltipProvider: typeof import('../src/components/ui/tooltip.tsx').TooltipProvider
let adoptVisits: typeof import('../src/host/pickerStore.ts').adoptVisits

beforeAll(async () => {
  if (!inChild) return
  GlobalRegistrator.register()
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  React = await import('react')
  act = React.act
  ;({ createRoot } = await import('react-dom/client'))
  ;({ KehikkoFooter: Footer } = await import('../src/canvas/KehikkoReel.tsx'))
  ;({ TooltipProvider } = await import('../src/components/ui/tooltip.tsx'))
  ;({ adoptVisits } = await import('../src/host/pickerStore.ts'))
})

afterAll(async () => {
  if (!inChild) return
  await GlobalRegistrator.unregister()
})

let unmount: (() => void) | null = null
afterEach(() => {
  if (!inChild) return
  act(() => unmount?.())
  unmount = null
  document.body.innerHTML = ''
})

/* Named so A to Z and the order they are given agree: the reel's order is the menu's. */
const canvas = (id: number, name: string) => ({ id, key: `k${id}`, name, project: 1, placements: [], connections: undefined }) as never
const FOUR = [canvas(1, 'Alpha'), canvas(2, 'Beta'), canvas(3, 'Gamma'), canvas(4, 'Delta')]

/** The footer, with the open one switched as the app would: by its `onOpen`. */
async function mount(list = FOUR, first = 2, width = 1024) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const opened: number[] = []
  function App() {
    const [at, setAt] = React.useState(first)
    return (
      <TooltipProvider>
        <Footer canvases={list} open={list.find((one: { id: number }) => one.id === at) ?? null} onOpen={(id) => (opened.push(id), setAt(id))} onCreate={() => {}} onDelete={() => {}} />
      </TooltipProvider>
    )
  }
  await act(async () => root.render(<App />))
  unmount = () => root.unmount()
  return opened
}

const step = (way: 'previous' | 'next') => document.querySelector<HTMLButtonElement>(`[data-kehikko-reel-step="${way}"]`)!
const sideOf = (way: 'previous' | 'next') => document.querySelector<HTMLElement>(`[data-kehikko-reel-side="${way}"]`)
const currentName = () => document.querySelector('[data-kehikko-current-name]')?.textContent

if (inChild) {
  test('the open one between its neighbours, muted and smaller, and the arrows named after where they go', async () => {
    await mount()
    expect(document.querySelector('[data-testid="app-footer"]')?.tagName).toBe('FOOTER')
    expect(currentName()).toBe('Beta')
    /* The menu's order is A to Z or Recent; with no visits Recent falls back to A to Z: Alpha, Beta, Delta, Gamma. */
    expect(sideOf('previous')?.textContent).toBe('Alpha')
    expect(sideOf('next')?.textContent).toBe('Delta')
    expect(sideOf('previous')!.className).toContain('text-muted-foreground')
    expect(sideOf('previous')!.className).toContain('text-[11px]')
    expect(step('previous').getAttribute('aria-label')).toBe('Previous kehikko: Alpha')
    expect(step('next').getAttribute('aria-label')).toBe('Next kehikko: Delta')
    /* The open one's button is still the kehikko menu, described as the current kehikko. */
    const trigger = document.querySelector<HTMLElement>('[aria-label="switch kehikko"]')!
    expect(document.getElementById(trigger.getAttribute('aria-describedby')!)?.textContent).toBe('Current kehikko: Beta')
    /* The neighbours are the pointer's: the arrows carry the same names for the keyboard. */
    expect(sideOf('next')!.tabIndex).toBe(-1)
  })

  test('the arrows step, and wrap at the ends', async () => {
    const opened = await mount()
    await act(async () => step('next').click())
    expect(currentName()).toBe('Delta')
    await act(async () => step('next').click())
    expect(currentName()).toBe('Gamma')
    /* The last one's next is the first. */
    await act(async () => step('next').click())
    expect(currentName()).toBe('Alpha')
    await act(async () => step('previous').click())
    expect(currentName()).toBe('Gamma')
    expect(opened).toEqual([4, 3, 1, 3])
  })

  test('a press on a neighbour switches to it, and the change is said once', async () => {
    const opened = await mount()
    await act(async () => sideOf('previous')!.click())
    expect(opened).toEqual([1])
    expect(currentName()).toBe('Alpha')
    expect(document.querySelector('[data-kehikko-reel-live]')?.textContent).toBe('Now on kehikko Alpha')
    expect(document.querySelector('[data-kehikko-reel-live]')?.getAttribute('aria-live')).toBe('polite')
  })

  test('Alt+Shift+] and Alt+Shift+[ step, but not from a text field', async () => {
    const opened = await mount()
    const press = (code: string, target: EventTarget = window) =>
      act(async () => {
        target.dispatchEvent(new KeyboardEvent('keydown', { code, altKey: true, shiftKey: true, bubbles: true }))
      })
    await press('BracketRight')
    expect(currentName()).toBe('Delta')
    await press('BracketLeft')
    expect(currentName()).toBe('Beta')
    const field = document.createElement('input')
    document.body.appendChild(field)
    await press('BracketRight', field)
    expect(currentName()).toBe('Beta')
    expect(opened).toEqual([4, 2])
  })

  test('at 280 and 200 pixels only the open one and the arrows', async () => {
    for (const width of [280, 200]) {
      await mount(FOUR, 2, width)
      expect(document.querySelector('[data-kehikko-reel]')?.getAttribute('data-mode')).toBe('current')
      expect(sideOf('previous')).toBeNull()
      expect(sideOf('next')).toBeNull()
      expect(step('previous').getAttribute('aria-label')).toBe('Previous kehikko: Alpha')
      expect(currentName()).toBe('Beta')
      act(() => unmount?.())
      document.body.innerHTML = ''
    }
  })

  test('the reel holds still while its menu is open, and takes the menu’s order when it closes', async () => {
    await mount()
    expect([sideOf('previous')?.textContent, sideOf('next')?.textContent]).toEqual(['Alpha', 'Delta'])
    /* Delta visited last: the menu's Recent puts it first, but a visit alone never moves the reel. */
    act(() => adoptVisits({ kehikot: { '1/k4': Date.now() } }))
    expect([sideOf('previous')?.textContent, sideOf('next')?.textContent]).toEqual(['Alpha', 'Delta'])
    const trigger = document.querySelector<HTMLElement>('[aria-label="switch kehikko"]')!
    await act(async () => void trigger.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 })))
    expect(document.querySelector('[role="menu"]')).not.toBeNull()
    /* Open: the names beside it are the ones it had (`menu-no-layout-shift`). */
    expect([sideOf('previous')?.textContent, sideOf('next')?.textContent]).toEqual(['Alpha', 'Delta'])
    await act(async () => void document.querySelector('[role="menu"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    expect(document.querySelector('[role="menu"]')).toBeNull()
    /* Closed: Delta, Alpha, Beta, Gamma — the menu's order, around Beta. */
    expect([sideOf('previous')?.textContent, sideOf('next')?.textContent]).toEqual(['Alpha', 'Gamma'])
    act(() => adoptVisits({}))
  })

  test('two kehikot: the other one once; one alone: the arrows say there is nothing to switch to', async () => {
    await mount([canvas(1, 'Alpha'), canvas(2, 'Beta')], 1)
    expect(sideOf('previous')).toBeNull()
    expect(sideOf('next')?.textContent).toBe('Beta')
    expect(step('previous').getAttribute('aria-label')).toBe('Previous kehikko: Beta')
    act(() => unmount?.())
    document.body.innerHTML = ''
    await mount([canvas(1, 'Alpha')], 1)
    expect(step('next').getAttribute('aria-label')).toBe('No other kehikko to switch to')
    expect(step('next').disabled).toBe(true)
  })
}
