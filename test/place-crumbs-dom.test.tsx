import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import type { SpaceNode } from 'kehikot-module-protocol'

/*
 * The bar's navigation, drawn and pressed: the breadcrumbs (`PlaceCrumbs.tsx`) and Back, Forward and "Reload this
 * kehikko" (`PlaceNav.tsx`).
 *
 *   - a nav landmark, the last part `aria-current="page"`;
 *   - an ancestor's name goes there, its chevron opens what is beside it and goes nowhere;
 *   - the last part lists what is beside it and what is inside it;
 *   - the parts fold at 380, 280 and 200 pixels, the way there in the last part's menu at the narrowest;
 *   - what the old place picker did is all still reached: the projects menu, every space's list with its find,
 *     new space and the rest, and the dot saying another space has news;
 *   - Escape gives focus back to the trigger;
 *   - Back and Forward disabled at their ends, folded into "⋯" at the narrowest; reload only calls reload.
 *
 * In a process of its own, as `header-menus.test.tsx` explains: Radix decides at load whether it has a DOM.
 */

const inChild = process.env.PLACE_CRUMBS_DOM === '1'
const TESTS = 9

if (!inChild) {
  test('the bar’s navigation, rendered in a process of its own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], {
      env: { ...process.env, PLACE_CRUMBS_DOM: '1' },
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
let PlaceCrumbs: typeof import('../src/canvas/PlaceCrumbs.tsx').PlaceCrumbs
let PlaceNav: typeof import('../src/canvas/PlaceNav.tsx').PlaceNav
let spaceHere: typeof import('../src/shared/spaces.ts').spaceHere
let TooltipProvider: typeof import('../src/components/ui/tooltip.tsx').TooltipProvider
let store: typeof import('../src/host/pickerStore.ts')
const realFetch = globalThis.fetch

beforeAll(async () => {
  if (!inChild) return
  GlobalRegistrator.register()
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  globalThis.fetch = (async () => Response.json({ ok: false })) as never
  React = await import('react')
  act = React.act
  ;({ createRoot } = await import('react-dom/client'))
  ;({ PlaceCrumbs } = await import('../src/canvas/PlaceCrumbs.tsx'))
  ;({ PlaceNav } = await import('../src/canvas/PlaceNav.tsx'))
  ;({ spaceHere } = await import('../src/shared/spaces.ts'))
  ;({ TooltipProvider } = await import('../src/components/ui/tooltip.tsx'))
  store = await import('../src/host/pickerStore.ts')
})

afterAll(async () => {
  if (!inChild) return
  globalThis.fetch = realFetch
  await GlobalRegistrator.unregister()
})

let unmount: (() => void) | null = null
let heard: string[] = []
afterEach(() => {
  if (!inChild) return
  act(() => unmount?.())
  unmount = null
  document.body.innerHTML = ''
  store.resetPickerStore()
  heard = []
})

async function mount(node: React.ReactNode) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => root.render(<TooltipProvider>{node}</TooltipProvider>))
  unmount = () => root.unmount()
}

const wait = (ms: number) => act(async () => void (await new Promise((done) => setTimeout(done, ms))))
/* The whole of a press, as the pointer makes it: what Radix listens for and the click. */
async function press(el: Element | null) {
  if (!el) throw new Error('nothing to press')
  await act(async () => {
    el.dispatchEvent(new MouseEvent('pointermove', { bubbles: true }))
    el.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
    el.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, button: 0 }))
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  })
  await wait(10)
}
const $ = (selector: string) => document.querySelector<HTMLElement>(selector)
const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)]
const menu = () => $('[data-slot="dropdown-menu-content"]')
const texts = (selector: string) => all(selector).map((one) => one.textContent)

const leaf = (id: string, name: string, children: SpaceNode[] = []): SpaceNode => ({ id, name, children })
const TREE = [leaf('support', 'SUPPORT', [leaf('tools', 'Tool requests', [leaf('drafting', 'Drafting'), leaf('review', 'Review')]), leaf('bugs', 'Bugs')]), leaf('sales', 'Sales')]
const project = (id: number, name: string) => ({ id, name, path: `/p/${name}`, epics: true, git: true, shared: false })
const PROJECTS = [project(1, 'Project'), project(2, 'Other')]

function drawCrumbs({ ids = ['support', 'tools', 'drafting'], width = 1280, activity = [] }: { ids?: string[]; width?: number; activity?: unknown[] } = {}) {
  const here = ids.length ? spaceHere(TREE, { epic: ids[0]!, parts: ids.slice(1, 2), space: { ids, picked: [] } }) : null
  return mount(
    <PlaceCrumbs
      width={width}
      projects={{ projects: PROJECTS as never, open: PROJECTS[0] as never, onOpen: (id) => heard.push(`project ${id}`), onAdd: () => heard.push('add'), onShare: () => {}, onForget: () => {} }}
      spaces={{
        tree: TREE,
        here,
        all: false,
        onPick: (pick) => heard.push(`pick ${pick.join('/')}`),
        onPickAll: () => heard.push('root'),
        onEdit: async (asked) => {
          heard.push(JSON.stringify(asked))
          return { outcome: 'changed', why: '', path: null }
        },
        activity: activity as never,
      }}
    />,
  )
}

describe('the breadcrumbs', () => {
  if (!inChild) return

  test('a nav landmark, the project first and where you are last, marked as the current page', async () => {
    await drawCrumbs()
    const nav = $('nav[aria-label="breadcrumb"]')!
    expect(nav).not.toBeNull()
    expect(nav.getAttribute('data-place-crumbs')).toBe('full')
    expect(texts('[data-crumb-go]')).toEqual(['Project', 'SUPPORT', 'Tool requests'])
    const last = $('[data-crumb-current]')!
    expect(last.getAttribute('aria-current')).toBe('page')
    expect(last.textContent).toContain('Drafting')
    /* Left to right in the Tab order: each ancestor's name, then its chevron, then the last part. */
    const order = all('nav button').map((one) => one.getAttribute('data-crumb-go') ?? one.getAttribute('data-crumb-beside') ?? (one.hasAttribute('data-crumb-current') ? 'last' : '?'))
    expect(order).toEqual(['', '', 'support', 'support', 'support/tools', 'support/tools', 'last'])
    expect(all('nav button').every((one) => one.tabIndex === 0)).toBe(true)
  })

  test('an ancestor’s name goes there; its chevron opens the spaces beside it and goes nowhere', async () => {
    await drawCrumbs()
    await press($('[data-crumb-go="support"]'))
    await press($('[data-crumb-go=""]'))
    expect(heard).toEqual(['pick support', 'root'])
    heard = []
    await act(async () => void $('[data-crumb-beside="support/tools"]')!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 })))
    expect(heard).toEqual([])
    expect(texts('[data-crumb-beside-row]')).toEqual(['Bugs'])
    await press($('[data-crumb-beside-row="support/bugs"]'))
    expect(heard).toEqual(['pick support/bugs'])
    /* The project's chevron is the projects menu: the other projects, and adding one. */
    await act(async () => void $('[data-crumb-beside=""]')!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 })))
    expect(menu()!.textContent).toContain('Other')
    expect($('[data-tour="add-project"]')).not.toBeNull()
  })

  test('the last part lists what is beside it and what is inside it, and a row goes there', async () => {
    await drawCrumbs({ ids: ['support', 'tools'] })
    await act(async () => void $('[data-crumb-current]')!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 })))
    expect(menu()!.textContent).toContain('Beside it')
    expect(menu()!.textContent).toContain('Inside it')
    expect(texts('[data-crumb-beside-row]')).toEqual(['Bugs'])
    expect(texts('[data-crumb-inside]')).toEqual(['Drafting', 'Review'])
    await press($('[data-crumb-inside="support/tools/review"]'))
    expect(heard).toEqual(['pick support/tools/review'])
  })

  test('at the root the last part is the project: the other projects beside it, its top-level spaces inside it', async () => {
    await drawCrumbs({ ids: [] })
    expect($('[data-crumb-current]')!.textContent).toContain('Project')
    await act(async () => void $('[data-crumb-current]')!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 })))
    expect(menu()!.textContent).toContain('Other')
    expect(texts('[data-crumb-inside]')).toEqual(['SUPPORT', 'Sales'])
  })

  test('they fold at 380, 280 and 200 pixels; at the narrowest the way there is in the last part’s menu', async () => {
    await drawCrumbs({ width: 380 })
    expect($('nav')!.getAttribute('data-place-crumbs')).toBe('folded')
    expect(texts('[data-crumb-go]')).toEqual(['Project'])
    await act(async () => void $('[data-crumb-fold]')!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 })))
    expect(texts('[data-crumb-way]')).toEqual(['SUPPORT', 'Tool requests'])
    act(() => unmount?.())
    document.body.innerHTML = ''
    for (const width of [280, 200]) {
      await drawCrumbs({ width })
      expect($('nav')!.getAttribute('data-place-crumbs')).toBe('current')
      expect(all('[data-crumb-go], [data-crumb-fold]')).toEqual([])
      await act(async () => void $('[data-crumb-current]')!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 })))
      expect(texts('[data-crumb-way]')).toEqual(['Project', 'SUPPORT', 'Tool requests'])
      act(() => unmount?.())
      document.body.innerHTML = ''
    }
  })

  test('every function of the old picker is still reached: All spaces… opens the list, with find, new space and the rest', async () => {
    await drawCrumbs({ ids: ['support', 'tools'] })
    await act(async () => void $('[data-crumb-current]')!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 })))
    await press($('[data-crumb-all]'))
    await wait(20)
    expect($('[data-space-picker]')).not.toBeNull()
    expect($('[data-space-filter]')).not.toBeNull()
    expect($('[data-tour="new-space"]')).not.toBeNull()
    expect($('[data-tour="space-add"]')).not.toBeNull()
    /* It opens at the space you are in, as the picker always did. */
    expect($('[data-space-head]')!.getAttribute('data-space-row')).toBe('support/tools')
    await act(async () => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    await wait(10)
    /* New space inside it… opens the same list, naming at once. */
    await act(async () => void $('[data-crumb-current]')!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 })))
    expect($('[data-crumb-new]')!.textContent).toContain('New space inside Tool requests…')
    await press($('[data-crumb-new]'))
    await wait(20)
    expect($('[data-tour="space-form"]')).not.toBeNull()
  })

  test('another space with news is said on the closed last part', async () => {
    await drawCrumbs({ ids: ['sales'], activity: [{ state: 'attention', place: { epic: 'support' }, entered: Date.now() - 60_000, live: true }] })
    expect($('[data-crumb-current] [data-activity]')!.getAttribute('data-activity')).toBe('attention')
  })

  test('Escape gives focus back to the trigger', async () => {
    await drawCrumbs()
    const chevron = $('[data-crumb-beside="support"]')!
    chevron.focus()
    await act(async () => void chevron.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })))
    await wait(20)
    expect(menu()).not.toBeNull()
    /* Arrows move in it. */
    await act(async () => void (document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })))
    expect(document.activeElement?.closest('[data-slot="dropdown-menu-content"]')).not.toBeNull()
    await act(async () => void (document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })))
    await wait(20)
    expect(menu()).toBeNull()
    expect(document.activeElement).toBe(chevron)
  })
})

describe('Back, Forward and Reload', () => {
  if (!inChild) return

  test('disabled at their ends, a press each; folded into "⋯" at the narrowest; reload calls only reload', async () => {
    const view = (canBack: boolean, canForward: boolean) => ({ back: () => heard.push('back'), forward: () => heard.push('forward'), canBack, canForward, onReload: () => heard.push('reload'), canReload: true })
    await mount(<PlaceNav view={view(false, true)} width={380} />)
    const back = $('[data-place-back]') as HTMLButtonElement
    const forward = $('[data-place-forward]') as HTMLButtonElement
    expect([back.disabled, forward.disabled]).toEqual([true, false])
    expect(back.getAttribute('aria-label')).toBe('Back')
    expect(back.getAttribute('aria-keyshortcuts')).toMatch(/^(Meta|Control)\+\[$/)
    await press(forward)
    await press($('[data-place-reload]'))
    expect(heard).toEqual(['forward', 'reload'])
    expect($('[data-place-reload]')!.getAttribute('aria-label')).toBe('Reload this kehikko')
    act(() => unmount?.())
    document.body.innerHTML = ''
    heard = []
    await mount(<PlaceNav view={view(true, false)} width={200} />)
    expect($('[data-place-nav]')!.getAttribute('data-place-nav')).toBe('menu')
    await act(async () => void $('[data-place-nav]')!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 })))
    expect($('[data-place-forward]')!.getAttribute('aria-disabled')).toBe('true')
    await press($('[data-place-back]'))
    expect(heard).toEqual(['back'])
  })
})
