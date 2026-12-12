import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import type { SpaceNode } from 'kehikot-module-protocol'

/*
 * The bar's navigation, drawn and pressed: the breadcrumbs (`PlaceCrumbs.tsx`) and Back, Forward and "Reload this
 * kehikko" (`PlaceNav.tsx`).
 *
 *   - a nav landmark, the last part `aria-current="page"`;
 *   - an ancestor's name goes there; its chevron opens the space picker at its level and goes nowhere;
 *   - where you are opens the space picker at your space, its time headings ("what was touched when") the first
 *     thing in its list, its search box focused and finding spaces at any depth, with the keyboard;
 *   - the project's chevron is the projects menu and holds only projects, at the root too;
 *   - the parts fold at 380, 280 and 200 pixels, and where you are still opens the picker;
 *   - the dot saying another space has news;
 *   - Escape gives focus back to the trigger, and its tooltip stays down;
 *   - Back and Forward disabled at their ends, folded into "⋯" at the narrowest; reload only calls reload.
 *
 * In a process of its own, as `header-menus.test.tsx` explains: Radix decides at load whether it has a DOM.
 */

const inChild = process.env.PLACE_CRUMBS_DOM === '1'
const TESTS = 10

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
/* A Wednesday noon, local time: "Today", "Last week" and "Not visited yet" each mean one thing. */
const NOW = new Date(2026, 11, 9, 12, 0, 0).getTime()
const DAY = 24 * 60 * 60 * 1000
/* What was touched when: Bugs this morning, Tool requests last week, Sales an hour ago; nothing else. */
function touched() {
  store.noteVisit({ project: 1, epic: 'support', space: ['support', 'bugs'] }, NOW - 3 * 60 * 60 * 1000)
  store.noteVisit({ project: 1, epic: 'support', space: ['support', 'tools'] }, NOW - 8 * DAY)
  store.noteVisit({ project: 1, epic: 'sales' }, NOW - 30 * 60 * 1000)
}
const open = (selector: string) => act(async () => void $(selector)!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 })))
const click = (selector: string) => act(async () => void $(selector)!.click())
/* The picker's list in its order: headings and rows, as the person reads it top to bottom. */
const listed = () =>
  all('[data-space-picker] [data-space-list] [data-space-heading], [data-space-picker] [data-space-list] [data-space-row]').map((one) =>
    one.hasAttribute('data-space-heading') ? `# ${one.textContent}` : (one.getAttribute('data-space-row') ?? ''),
  )
const typeIn = (text: string) =>
  act(async () => {
    const input = $('[data-space-filter]') as HTMLInputElement
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })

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
        clock: () => NOW,
      }}
    />,
  )
}

describe('the breadcrumbs', () => {
  if (!inChild) return

  test('a nav landmark: the project, Root and the path, where you are last, marked as the current page', async () => {
    await drawCrumbs()
    const nav = $('nav[aria-label="breadcrumb"]')!
    expect(nav).not.toBeNull()
    expect(nav.getAttribute('data-place-crumbs')).toBe('full')
    expect($('[data-crumb-project]')!.textContent).toBe('Project')
    expect(texts('[data-crumb-go]')).toEqual(['Root', 'SUPPORT', 'Tool requests'])
    const last = $('[data-crumb-current]')!
    expect(last.getAttribute('aria-current')).toBe('page')
    expect(last.textContent).toContain('Drafting')
    /* Left to right in the Tab order: the project (one control), each space's name and its chevron, then the last part. */
    const order = all('nav button').map((one) =>
      one.hasAttribute('data-crumb-project') ? 'project' : (one.getAttribute('data-crumb-go') ?? one.getAttribute('data-crumb-beside') ?? (one.hasAttribute('data-crumb-root') ? 'root' : one.hasAttribute('data-crumb-current') ? 'last' : '?')),
    )
    expect(order).toEqual(['project', '', 'root', 'support', 'support', 'support/tools', 'support/tools', 'last'])
    expect(all('nav button').every((one) => one.tabIndex === 0)).toBe(true)
  })

  test('at the root it reads as any depth: `Project ▾ › Root ▾`, the project one control, Root the picked space', async () => {
    await drawCrumbs({ ids: [] })
    expect($('[data-crumb-project]')!.textContent).toBe('Project')
    expect(all('[data-crumb-go]')).toEqual([])
    expect($('[data-crumb-current] [data-crumb-name]')!.textContent).toBe('Root')
    /* One control for the projects, and nothing else beside where you are: no second chevron. */
    expect(all('nav [data-crumb-beside]').map((one) => one.hasAttribute('data-crumb-project'))).toEqual([true])
    expect(all('[data-crumb-last] button').length).toBe(1)
    /* Root opens the space picker at the root; the project opens the projects. */
    await click('[data-crumb-current]')
    await wait(20)
    expect($('[data-space-picker] [data-space-head]')!.getAttribute('data-space-row')).toBe('')
    act(() => unmount?.())
    document.body.innerHTML = ''
    await drawCrumbs({ ids: [] })
    await open('[data-crumb-project]')
    expect($('[data-tour="add-project"]')).not.toBeNull()
  })

  test('an ancestor’s name goes there; its chevron opens the space picker at its level, by when each was touched, and goes nowhere', async () => {
    touched()
    await drawCrumbs()
    await press($('[data-crumb-go="support"]'))
    await press($('[data-crumb-go=""]'))
    expect(heard).toEqual(['pick support', 'root'])
    heard = []
    await click('[data-crumb-beside="support/tools"]')
    await wait(20)
    expect(heard).toEqual([])
    /* SUPPORT's level: Tool requests and the space beside it, Bugs, each under when it was last touched. */
    expect($('[data-space-head]')!.getAttribute('data-space-row')).toBe('support')
    expect(listed()).toEqual(['support', '# Today', 'support/bugs', '# Last week', 'support/tools'])
    await click('[data-space-row="support/bugs"] button')
    expect(heard).toEqual(['pick support/bugs'])
  })

  test('where you are opens the space picker at your space: the time headings first, the search focused', async () => {
    touched()
    await drawCrumbs({ ids: [] })
    await click('[data-crumb-current]')
    await wait(20)
    expect($('[data-space-picker]')).not.toBeNull()
    /* What was touched when, first: the list's first rows under the picker's time headings, latest first. */
    expect(listed()).toEqual(['', '# Last hour', 'sales', '# Today', 'support'])
    /* The search box has the keyboard as the list opens, and nothing of the projects is in it. */
    expect(document.activeElement).toBe($('[data-space-filter]'))
    expect($('[data-space-picker]')!.textContent).not.toContain('Other')
    /* And everything else the picker has: new space, + inside a row, the order switch. */
    expect($('[data-tour="new-space"]')).not.toBeNull()
    expect($('[data-tour="space-add"]')).not.toBeNull()
    expect($('[data-space-picker] [data-sort-switch="epics"]')).not.toBeNull()
  })

  test('the search finds a space at any depth, the keyboard picks it, and Escape closes', async () => {
    await drawCrumbs({ ids: ['sales'] })
    await click('[data-crumb-current]')
    await wait(20)
    await typeIn('revi')
    /* Two levels down from where the list opened: not only the siblings. */
    expect(all('[data-space-picker] [data-space-row]').map((one) => one.getAttribute('data-space-row'))).toEqual(['support/tools/review'])
    await act(async () => void $('[data-space-filter]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })))
    expect(heard).toEqual(['pick support/tools/review'])
    await click('[data-crumb-current]')
    await wait(20)
    await typeIn('bug')
    await act(async () => void $('[data-space-filter]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })))
    expect(document.activeElement?.getAttribute('role')).toBe('listbox')
    await act(async () => void (document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })))
    expect(heard).toEqual(['pick support/tools/review', 'pick support/bugs'])
    /* Escape, from a list just opened, with the keyboard in its search box. */
    act(() => unmount?.())
    document.body.innerHTML = ''
    await drawCrumbs({ ids: ['sales'] })
    await click('[data-crumb-current]')
    for (let i = 0; i < 40 && document.activeElement !== $('[data-space-filter]'); i++) await wait(25)
    /* Booleans, so a failure does not print the whole element. */
    expect(document.activeElement === $('[data-space-filter]')).toBe(true)
    await act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })))
    /* Closed: gone, or on its way out (a slow machine may still be running its exit animation). */
    const closed = () => {
      const picker = $('[data-space-picker]')
      return !picker || picker.getAttribute('data-state') === 'closed'
    }
    for (let i = 0; i < 40 && !closed(); i++) await wait(25)
    expect(closed()).toBe(true)
  })

  test('the project’s chevron is the projects menu and holds only projects, at the root and below it', async () => {
    for (const ids of [[], ['support', 'tools']]) {
      await drawCrumbs({ ids })
      await open('[data-crumb-beside=""]')
      expect(menu()).not.toBeNull()
      const items = all('[data-slot="dropdown-menu-content"] [role="menuitem"]').map((one) => one.textContent?.trim() ?? '')
      expect(items.some((one) => one.includes('Other'))).toBe(true)
      expect($('[data-tour="add-project"]')).not.toBeNull()
      /* No space of the project, and no word of one. */
      for (const word of ['SUPPORT', 'Sales', 'Tool requests', 'Inside it', 'Beside it']) expect(menu()!.textContent).not.toContain(word)
      expect(all('[data-slot="dropdown-menu-content"] [data-space-row], [data-slot="dropdown-menu-content"] [data-crumb-inside]')).toEqual([])
      act(() => unmount?.())
      document.body.innerHTML = ''
    }
  })

  test('they fold at 380, 280 and 200 pixels, and where you are still opens the picker, its own way up in it', async () => {
    await drawCrumbs({ width: 380 })
    expect($('nav')!.getAttribute('data-place-crumbs')).toBe('folded')
    expect($('[data-crumb-project]')).not.toBeNull()
    expect(texts('[data-crumb-go]')).toEqual([])
    await open('[data-crumb-fold]')
    expect(texts('[data-crumb-way]')).toEqual(['Root', 'SUPPORT', 'Tool requests'])
    act(() => unmount?.())
    document.body.innerHTML = ''
    for (const width of [280, 200]) {
      await drawCrumbs({ width })
      expect($('nav')!.getAttribute('data-place-crumbs')).toBe('current')
      expect(all('[data-crumb-go], [data-crumb-fold]')).toEqual([])
      /* The projects are still one press away. */
      expect($('[data-crumb-projects] [data-crumb-beside=""]')).not.toBeNull()
      await click('[data-crumb-current]')
      await wait(20)
      expect(texts('[data-space-picker] [data-space-crumb]')).toEqual(['Root', 'SUPPORT', 'Tool requests'])
      act(() => unmount?.())
      document.body.innerHTML = ''
    }
  })

  test('another space with news is said on the closed last part', async () => {
    await drawCrumbs({ ids: ['sales'], activity: [{ state: 'attention', place: { epic: 'support' }, entered: Date.now() - 60_000, live: true }] })
    expect($('[data-crumb-current] [data-activity]')!.getAttribute('data-activity')).toBe('attention')
  })

  test('Escape gives focus back to the trigger', async () => {
    await drawCrumbs()
    const chevron = $('[data-crumb-beside=""]')!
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
    /* And its tooltip stays down: nobody asked what the trigger is, they just used it. The project's crumb raised it,
       over the module pages under the bar, until the person moved the focus. */
    await wait(50)
    expect($('[role="tooltip"]')).toBeNull()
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
