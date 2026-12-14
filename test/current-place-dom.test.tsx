import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import type { SpaceNode } from 'kehikot-module-protocol'

/*
 * The open project, space and kehikko in their menus, rendered and pressed: each
 * is a row of its list like the others (`MenuRow`), marked by its eye and no
 * choice, its actions reached by mouse and by keyboard. In a process of its own,
 * as `header-menus.test.tsx` explains: Radix decides at load whether it has a DOM.
 */

const inChild = process.env.CURRENT_PLACE_DOM === '1'
const TESTS = 27

if (!inChild) {
  test('the current place in each menu, rendered in a process of its own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], {
      env: { ...process.env, CURRENT_PLACE_DOM: '1' },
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
let Projects: typeof import('../src/canvas/Projects.tsx').Projects
let Canvases: typeof import('../src/canvas/Canvases.tsx').Canvases
let SpacePicker: typeof import('../src/canvas/SpacePicker.tsx').SpacePicker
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
  ;({ Projects } = await import('../src/canvas/Projects.tsx'))
  ;({ Canvases } = await import('../src/canvas/Canvases.tsx'))
  ;({ SpacePicker } = await import('../src/canvas/SpacePicker.tsx'))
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

const trigger = (label: string) => document.querySelector<HTMLElement>(`[aria-label="${label}"]`)!
const menu = () => document.querySelector<HTMLElement>('[data-slot="dropdown-menu-content"]')
const popover = () => document.querySelector<HTMLElement>('[data-space-picker]')
/* The list's rows: every item drawn by `MenuRow`, which keeps the eye's slot first. */
const rows = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].filter((one) => one.firstElementChild?.matches('span.size-3'))
const names = () => rows().map((one) => one.querySelector('span.truncate')!.textContent ?? '')
const current = () => document.querySelector<HTMLElement>('[role="menuitem"][aria-current="true"]')!
const named = (word: string) => rows().find((one) => (one.querySelector('span.truncate')!.textContent ?? '') === word)!
const focused = () => document.activeElement as HTMLElement
const labelOf = (el: HTMLElement) => el.getAttribute('aria-label') ?? el.textContent ?? ''

async function openMenu(label: string) {
  await act(async () => void trigger(label).dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 })))
  expect(menu()).not.toBeNull()
}
/* Radix reads the keyboard from the document and opens on Enter. */
async function openByKey(label: string) {
  await act(async () => {
    trigger(label).focus()
    trigger(label).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  })
  await act(async () => void (await new Promise((done) => setTimeout(done, 20))))
  expect(menu()).not.toBeNull()
}
/* The whole of a press, as the pointer makes it: what Radix listens for and the click. */
async function press(el: Element) {
  await act(async () => {
    el.dispatchEvent(new MouseEvent('pointermove', { bubbles: true }))
    el.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
    el.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, button: 0 }))
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  })
  await act(async () => void (await new Promise((done) => setTimeout(done, 5))))
}
const key = (name: string, init: KeyboardEventInit = {}) =>
  act(async () => {
    focused().dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...init }))
    await new Promise((done) => setTimeout(done, 5))
  })

const project = (id: number, name: string, more: object = {}) => ({ id, name, path: `/p/${name}`, epics: true, git: true, shared: true, ...more })
const canvas = (id: number, name: string, placements = 0) => ({ id, key: `k${id}`, name, project: 1, placements: Array.from({ length: placements }, (_, i) => ({ i: `m${i}` })), connections: undefined }) as never

function drawProjects(projects = [project(1, 'mango'), project(2, 'apple'), project(3, 'zebra')], open: ReturnType<typeof project> | null = projects[0]!) {
  return mount(
    <Projects
      projects={projects as never}
      open={open as never}
      onOpen={(id) => heard.push(`open ${id}`)}
      onAdd={() => heard.push('add')}
      onShare={() => heard.push('share')}
      onForget={(id) => heard.push(`forget ${id}`)}
      onLocate={(id) => heard.push(`locate ${id}`)}
    />,
  )
}

function drawKehikot(canvases = [canvas(1, 'Wide', 3), canvas(2, 'Narrow'), canvas(3, 'Alpha')], open = canvases[0]) {
  return mount(
    <Canvases
      canvases={canvases}
      open={open ?? null}
      onOpen={(id) => heard.push(`open ${id}`)}
      onSettings={(id) => heard.push(`settings ${id}`)}
      onCreate={() => heard.push('create')}
      onDelete={(id) => heard.push(`delete ${id}`)}
    />,
  )
}

const leaf = (id: string, name: string, children: SpaceNode[] = []): SpaceNode => ({ id, name, children })
const TREE = [leaf('auth', 'Auth', [leaf('login', 'Login', [leaf('errors', 'Errors')]), leaf('signup', 'Sign-up')]), leaf('billing', 'Billing'), leaf('search', 'Search')]
async function drawSpaces({ epic = 'auth', parts = ['login'], tree = TREE, all = false, edit = true }: { epic?: string; parts?: string[]; tree?: SpaceNode[]; all?: boolean; edit?: boolean } = {}) {
  await mount(
    <SpacePicker
      tree={tree}
      here={all ? null : spaceHere(tree, { epic, parts })}
      all={all}
      project={{ id: 1, name: 'Thesis' }}
      onPick={(ids, picked) => heard.push(`pick ${ids.join('/')}${picked ? ` [${picked.join(',')}]` : ''}`)}
      onPickAll={() => heard.push('all')}
      onEdit={
        edit
          ? async (asked) => {
              heard.push(JSON.stringify(asked))
              if ('remove' in asked && !asked.remove.confirm) return { outcome: 'confirm', why: 'Two spaces go with it.', path: null }
              return { outcome: 'changed', why: '', path: null }
            }
          : null
      }
      defaultOpen
    />,
  )
  await act(async () => void (await new Promise((done) => setTimeout(done, 20))))
}
const row = (path: string) => document.querySelector<HTMLElement>(`[data-space-row="${path}"]`)!
const into = (path: string) => row(path).querySelector<HTMLElement>('[data-space-into]')!
const typeIn = (el: HTMLInputElement, text: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, text)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })

describe('the project menu', () => {
  if (!inChild) return

  test('the open one is a row of the list, in its place, with its eye, and no choice: pressing it does nothing', async () => {
    await drawProjects()
    await openMenu('Other projects')
    expect(document.querySelector('[data-current-place]')).toBeNull()
    expect(document.body.textContent).not.toContain('Current project')
    expect(document.body.textContent).not.toContain('Other projects')
    expect(names()).toEqual(['apple', 'mango', 'zebra'])
    const open = current()
    expect(open.getAttribute('role')).toBe('menuitem')
    expect(open.textContent).toContain('mango')
    expect(open.querySelector('[data-here]')!.getAttribute('title')).toBe('You are here')
    expect(open.querySelector('[data-here] svg')).not.toBeNull()
    /* Every row keeps the eye's slot, the same look; only the open one has the eye in it. */
    expect(named('apple').querySelector('[data-here]')).toBeNull()
    expect(named('apple').firstElementChild!.className).toBe(open.firstElementChild!.className)
    for (const part of [open, open.querySelector('span.truncate')!]) {
      await press(part)
      expect(menu()).not.toBeNull()
    }
    expect(heard).toEqual([])
  })

  test('another row opens that project', async () => {
    store.noteVisit({ project: 3 }, 100)
    await drawProjects()
    await openMenu('Other projects')
    expect(names()[0]).toBe('zebra')
    await press(named('zebra'))
    expect(heard).toEqual(['open 3'])
    expect(menu()).toBeNull()
  })

  test('its remove keeps its two presses, and shutting the menu disarms it', async () => {
    await drawProjects()
    await openMenu('Other projects')
    await press(current().querySelector('[aria-label="forget mango"]')!)
    expect(heard).toEqual([])
    expect(menu()).not.toBeNull()
    expect(current().textContent).toContain('forget it, and its kehikot?')
    await key('Escape')
    await openMenu('Other projects')
    expect(current().querySelector('[aria-label="forget mango"]')).not.toBeNull()
    await press(current().querySelector('[aria-label="forget mango"]')!)
    await press([...current().querySelectorAll('button')].find((one) => one.textContent === 'forget it, and its kehikot?')!)
    expect(heard).toEqual(['forget 1'])
  })

  test('the keyboard: opened on the order switch, down through every row; Enter on the open one does nothing, Delete removes in two presses', async () => {
    await drawProjects()
    await openByKey('Other projects')
    expect(focused().getAttribute('role')).toBe('menuitemradio')
    const seen: string[] = []
    for (let i = 0; i < 3; i += 1) {
      await key('ArrowDown')
      seen.push((focused().textContent ?? '').trim())
    }
    expect(seen.slice(1)).toEqual(['apple', 'mango'])
    expect(focused().getAttribute('aria-current')).toBe('true')
    await key('Enter')
    expect(heard).toEqual([])
    expect(menu()).not.toBeNull()
    await key('Delete')
    await key('Delete', { repeat: true })
    expect(heard).toEqual([])
    await key('Delete')
    expect(heard).toEqual(['forget 1'])
  })

  test('a project whose folder is gone keeps its words and its locate', async () => {
    await drawProjects([project(1, 'mango', { missing: true }), project(2, 'apple')])
    await openMenu('Other projects')
    expect(current().textContent).toContain('moved or renamed')
    await press(current().querySelector('[aria-label="locate mango"]')!)
    expect(heard).toEqual(['locate 1'])
  })

  test('no others: one line says so, and the keyboard starts on adding one', async () => {
    await drawProjects([project(1, 'mango')])
    await openByKey('Other projects')
    expect(document.querySelector('[data-no-others]')!.textContent).toBe('No other projects.')
    expect(focused().getAttribute('data-tour')).toBe('add-project')
  })

  test('with none open no row has the eye, and every project is listed', async () => {
    await drawProjects(undefined, null)
    await openMenu('Other projects')
    expect(document.querySelector('[aria-current]')).toBeNull()
    expect(names()).toEqual(['apple', 'mango', 'zebra'])
  })

  /* Which project each row's gear opened the settings of (`openProjectSettings`). */
  const settingsOf = async (then: () => Promise<void>) => {
    const { onOpenProjectSettings } = await import('../src/host/openSettings.ts')
    const opened: number[] = []
    const off = onOpenProjectSettings((id) => void opened.push(id))
    await then()
    off()
    return opened
  }
  const gear = (name: string) => named(name).querySelector<HTMLElement>('[data-project-settings]')!

  test('every project’s row has its own settings gear, and there is no separate settings item, app setting or appearance', async () => {
    await drawProjects()
    await openMenu('Other projects')
    for (const one of ['apple', 'mango', 'zebra']) {
      expect(gear(one).getAttribute('role')).toBe('button')
      expect(gear(one).getAttribute('aria-label')).toBe(`Settings for ${one}`)
      expect(gear(one).querySelector('svg')).not.toBeNull()
    }
    const items = () => [...document.querySelectorAll('[role="menuitem"]')].map((one) => one.textContent?.trim())
    expect(items()).not.toContain('project settings…')
    /* No app-wide "settings…" here: that is the gear in the strip. Nor appearance: that is App settings. */
    expect(items()).not.toContain('settings…')
    expect(document.querySelector('[data-appearance-link]')).toBeNull()
    expect(items()).not.toContain('appearance…')
    act(() => unmount?.())
    document.body.innerHTML = ''
    /* With none open, each row still has its gear. */
    await drawProjects(undefined, null)
    await openMenu('Other projects')
    expect(document.querySelectorAll('[data-project-settings]').length).toBe(3)
  })

  test('the row opens the project and the gear its settings: two targets, the gear’s press never the row’s', async () => {
    await drawProjects()
    await openMenu('Other projects')
    expect(await settingsOf(() => press(gear('mango')))).toEqual([1])
    expect(heard).toEqual([])
    /* The menu closed, so the window takes focus. */
    expect(menu()).toBeNull()
    await openMenu('Other projects')
    expect(await settingsOf(() => press(named('zebra')))).toEqual([])
    expect(heard).toEqual(['open 3'])
  })

  test('the keyboard reaches the gear: Tab from the row, Enter opens its settings, Shift+Tab goes back to the row', async () => {
    await drawProjects()
    await openByKey('Other projects')
    const apple = named('apple')
    await act(async () => apple.focus())
    await key('Tab')
    expect(focused()).toBe(gear('apple'))
    await key('Tab', { shiftKey: true })
    expect(focused()).toBe(apple)
    await key('Tab')
    expect(await settingsOf(() => key('Enter'))).toEqual([2])
    expect(heard).toEqual([])
  })

  test('the gear on another project’s row opens that project’s settings, not the open one’s, and opens no project', async () => {
    await drawProjects()
    await openMenu('Other projects')
    expect(current().textContent).toContain('mango')
    expect(await settingsOf(() => press(gear('zebra')))).toEqual([3])
    expect(heard).toEqual([])
  })
})

describe('the kehikko menu', () => {
  if (!inChild) return

  test('the open one is a row of the list with its eye and no choice: pressing it does nothing and leaves the menu open', async () => {
    await drawKehikot()
    await openMenu('switch kehikko')
    expect(document.querySelector('[data-current-place]')).toBeNull()
    expect(document.body.textContent).not.toContain('Use another kehikko here')
    const open = current()
    expect(open.textContent).toContain('Wide')
    expect(open.querySelector('[data-here] svg')).not.toBeNull()
    for (const part of [open, open.querySelector('span.truncate')!]) {
      await press(part)
      expect(menu()).not.toBeNull()
    }
    expect(heard).toEqual([])
    expect(rows().map((one) => one.querySelector('span.truncate')!.textContent)).toEqual(['Alpha', 'Narrow', 'Wide'])
  })

  test('its size stays', async () => {
    await drawKehikot()
    await openMenu('switch kehikko')
    expect(current().textContent).toContain('3')
  })

  test('its gear opens its settings', async () => {
    await drawKehikot()
    await openMenu('switch kehikko')
    await press(current().querySelector('[aria-label="settings for Wide"]')!)
    expect(heard).toEqual(['settings 1'])
    expect(menu()).toBeNull()
  })

  test('the keyboard: the order, then every row; Enter on another opens it', async () => {
    await drawKehikot()
    await openByKey('switch kehikko')
    const seen = [labelOf(focused())]
    for (let i = 0; i < 3; i += 1) {
      await key('ArrowDown')
      seen.push(focused().querySelector('span.truncate')?.textContent ?? labelOf(focused()))
    }
    expect(seen).toEqual(['A–Z', 'Recent', 'Alpha', 'Narrow'])
    await key('ArrowUp')
    await key('Enter')
    expect(heard).toEqual(['open 3'])
  })

  test('F2 is the open one’s settings anywhere but on another row, and another’s on its row', async () => {
    await drawKehikot()
    await openByKey('switch kehikko')
    await key('F2')
    expect(heard).toEqual(['settings 1'])
    await openByKey('switch kehikko')
    for (let i = 0; i < 2; i += 1) await key('ArrowDown')
    expect(focused().querySelector('span.truncate')!.textContent).toBe('Alpha')
    await key('F2')
    expect(heard).toEqual(['settings 1', 'settings 3'])
  })

  test('its remove is two presses, by the X or by Delete; the repeats of a held key are none', async () => {
    await drawKehikot()
    await openByKey('switch kehikko')
    for (let i = 0; i < 4; i += 1) await key('ArrowDown')
    expect(focused().getAttribute('aria-current')).toBe('true')
    await key('Delete')
    await key('Delete', { repeat: true })
    expect(heard).toEqual([])
    expect(current().textContent).toContain('remove it?')
    await key('Delete')
    expect(heard).toEqual(['delete 1'])
  })

  test('the only one: its remove is flat with the reason, and one line says there are no others', async () => {
    await drawKehikot([canvas(1, 'Wide')])
    await openMenu('switch kehikko')
    const flat = current().querySelector<HTMLElement>('[aria-description="the only kehikko cannot be removed"]')!
    expect(flat.hasAttribute('disabled')).toBe(true)
    await press(flat)
    await press(flat)
    expect(heard).toEqual([])
    expect(document.querySelector('[data-no-others]')!.textContent).toBe('No other kehikko to use here.')
    expect(document.querySelector('[data-sort-switch]')).toBeNull()
  })
})

describe('the space picker', () => {
  if (!inChild) return
  const head = () => document.querySelector<HTMLElement>('[data-space-head]')!
  const list = () => document.querySelector<HTMLElement>('[role="listbox"]')!

  test('no block above the list: the space you are in is its own row, marked and no choice, and typing goes to the filter', async () => {
    await drawSpaces()
    expect(document.querySelector('[data-current-place]')).toBeNull()
    expect(focused().hasAttribute('data-space-filter')).toBe(true)
    /* It opens at the space you are in, Login, its own row on top; one step up, Login is among Auth's children. */
    expect(head().getAttribute('data-space-row')).toBe('auth/login')
    expect(head().getAttribute('aria-current')).toBe('location')
    await press(document.querySelector<HTMLElement>('[data-space-crumbs] button[data-space-crumb="auth"]')!)
    const current = row('auth/login')
    expect(current.getAttribute('aria-current')).toBe('location')
    expect(current.querySelector('[data-here]')).not.toBeNull()
    for (const part of [current, current.querySelector('span.truncate')!]) await press(part)
    expect([...current.querySelectorAll('button')].some((one) => one.textContent === 'Login')).toBe(false)
    expect(heard).toEqual([])
    expect(popover()).not.toBeNull()
    /* Not lit under the pointer (the list came in with the focus on it: the pointer moves it off first). */
    await act(async () => void row('auth/signup').dispatchEvent(new MouseEvent('mouseover', { bubbles: true })))
    expect(row('auth/signup').hasAttribute('data-focused')).toBe(true)
    await act(async () => void current.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })))
    expect(current.hasAttribute('data-focused')).toBe(false)
    /* The space above it, gone into, is one press away on its own row. */
    await press([...head().querySelectorAll('button')].find((one) => one.textContent === 'Auth')!)
    expect(heard).toEqual(['pick auth'])
    expect(popover()).toBeNull()
  })

  test('Enter on the current one does nothing, in the list and from the filter', async () => {
    await drawSpaces({ epic: 'billing', parts: [] })
    await act(async () => list().focus())
    expect(row('billing').hasAttribute('data-focused')).toBe(true)
    await key('Enter')
    const filter = document.querySelector<HTMLInputElement>('[data-space-filter]')!
    await typeIn(filter, 'bill')
    await act(async () => filter.focus())
    await key('Enter')
    expect(heard).toEqual([])
    expect(popover()).not.toBeNull()
    await typeIn(filter, 'sear')
    await key('Enter')
    expect(heard).toEqual(['pick search'])
  })

  test('Finish space and Delete space… are on the space gone into, never on a child row, and never on the root', async () => {
    await drawSpaces()
    await press(document.querySelector<HTMLElement>('[data-space-crumbs] button[data-space-crumb=""]')!)
    /* The root space: add and its map, no rename, no Finish, no deletion. */
    expect(head().querySelector('[data-space-add]')).not.toBeNull()
    expect(head().querySelector('[aria-label="rename Thesis"]')).toBeNull()
    expect(head().querySelector('[data-space-remove]')).toBeNull()
    expect(document.querySelector('[data-space-finish]')).toBeNull()
    expect(document.querySelector('[data-space-remove]')).toBeNull()
    await press(into('auth'))
    expect(head().querySelector('[data-space-remove]')!.getAttribute('aria-label')).toBe('delete Auth')
    expect(head().querySelector('[aria-label="rename Auth"]')).not.toBeNull()
    expect(row('auth/login').querySelector('[data-space-remove]')).toBeNull()
    expect(row('auth/login').querySelector('[aria-label="rename Login"]')).not.toBeNull()
  })

  test('Delete space… asks once, with what goes, and deletes on the second press', async () => {
    await drawSpaces({ parts: [] })

    await press(head().querySelector('[data-space-remove]')!)
    expect(popover()!.textContent).toContain('Two spaces go with it.')
    expect(head().querySelector('[data-space-remove]')!.getAttribute('aria-label')).toBe('really delete Auth')
    await press(head().querySelector('[data-space-remove]')!)
    expect(heard.map((one) => JSON.parse(one).remove.confirm)).toEqual([false, true])
  })

  test('F2 renames the focused space, at any depth', async () => {
    await drawSpaces({ parts: [] })

    await act(async () => list().focus())
    await key('F2')
    const box = document.querySelector<HTMLInputElement>('[aria-label="the space\'s name"]')!
    expect(box.value).toBe('Login')
    await typeIn(box, 'Sign in')
    await act(async () => box.focus())
    await key('Enter')
    expect(heard).toEqual([JSON.stringify({ rename: { path: ['auth', 'login'], name: 'Sign in' } })])
  })

  test('the whole project open is the root space: called Root, current, and no "All spaces" anywhere', async () => {
    await drawSpaces({ all: true })
    expect(head().getAttribute('aria-current')).toBe('location')
    expect(head().textContent).toContain('Root')
    expect(document.querySelector('[data-space-all]')).toBeNull()
    expect(document.body.textContent).not.toContain('All spaces')
    await press(head())
    expect(heard).toEqual([])
  })

  test('several picked: they are ticked, and the space above them is one press up', async () => {
    await drawSpaces({ parts: ['login', 'signup'] })
    expect(head().getAttribute('data-space-row')).toBe('auth')
    expect(head().getAttribute('aria-current')).toBeNull()

    expect(row('auth/login').getAttribute('aria-selected')).toBe('true')
    expect(row('auth/signup').getAttribute('aria-selected')).toBe('true')
    await press([...head().querySelectorAll('button')].find((one) => one.textContent === 'Auth')!)
    expect(heard).toEqual(['pick auth'])
  })

  test('"new space…" makes a space in the space shown: the project at the root, the space gone into at any depth', async () => {
    await drawSpaces({ all: true })
    const make = async (name: string, summary: string) => {
      await press(document.querySelector<HTMLElement>('[data-tour="new-space"]')!)
      const box = document.querySelector<HTMLInputElement>('[data-tour="space-form"]')!
      await typeIn(box, name)
      await typeIn(document.querySelector<HTMLInputElement>('input[data-space-summary]')!, summary)
      await act(async () => box.focus())
      await key('Enter')
      return box.placeholder
    }
    expect(await make('Search', 'Finds things by their words')).toBe('A space in Root')
    await press(into('auth'))
    expect(await make('Reset', 'Gets a forgotten password back')).toBe('A space in Auth')
    expect(heard).toEqual([
      JSON.stringify({ create: { parent: [], name: 'Search', summary: 'Finds things by their words' } }),
      JSON.stringify({ create: { parent: ['auth'], name: 'Reset', summary: 'Gets a forgotten password back' } }),
    ])
  })

  test('no others: one line says so; no actions where nothing may be edited', async () => {
    await drawSpaces({ tree: [leaf('auth', 'Auth')], parts: [], edit: false })
    expect(document.querySelector('[data-no-others]')!.textContent).toBe('No other spaces.')
    expect(document.querySelector('[data-space-add], [data-space-remove]')).toBeNull()
  })
})
