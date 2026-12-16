import { describe, expect, test } from 'bun:test'
import type { SpaceNode } from 'kehikot-module-protocol'

const TREE: SpaceNode[] = [
  {
    id: 'auth',
    name: 'Auth',
    children: [
      { id: 'login', name: 'Login', children: [{ id: 'errors', name: 'Errors', children: [{ id: 'copy', name: 'Copy', children: [] }] }] },
      { id: 'signup', name: 'Sign-up', children: [] },
    ],
  },
  { id: 'billing', name: 'Billing', children: [{ id: 'invoices', name: 'Invoices', children: [] }] },
  { id: 'search', name: 'Search', children: [] },
]

/*
 * The list itself, opened, in a DOM of its own process (the pattern of `onboarding-dom.test.tsx`).
 */
const inChild = process.env.SPACE_PICKER_DOM === '1'
const DOM_TESTS = 22

if (!inChild) {
  test('the picker’s list, rendered in a process of its own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], {
      env: { ...process.env, SPACE_PICKER_DOM: '1' },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const out = `${run.stdout.toString()}${run.stderr.toString()}`
    if (run.exitCode !== 0) console.error(out)
    expect(run.exitCode).toBe(0)
    expect(out).toMatch(new RegExp(`\\b${DOM_TESTS} pass`))
  }, 60_000)
} else {
  describe('the list, opened', async () => {
    const { GlobalRegistrator } = await import('@happy-dom/global-registrator')
    GlobalRegistrator.register()
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const React = await import('react')
    const { createRoot } = await import('react-dom/client')
    const act = React.act
    const { SpacePicker } = await import('../src/canvas/SpacePicker.tsx')
    const { TooltipProvider } = await import('../src/components/ui/tooltip.tsx')
    const { spaceHere } = await import('../src/shared/spaces.ts')
    const store = await import('../src/host/pickerStore.ts')
    type Activity = import('../src/host/spaceRecency.ts').SpaceActivity
    const sent: Array<{ url: string; body: unknown }> = []
    globalThis.fetch = (async (url: string, init?: { body?: string }) => {
      const body = init?.body ? JSON.parse(init.body) : undefined
      sent.push({ url, body })
      if (url === '/host/settings') return Response.json({ ok: true, picker: { projects: 'recent', epics: 'recent', kehikot: 'recent', ...body?.picker } })
      return Response.json({ ok: false })
    }) as never
    /* Thursday 12 November 2026, 15:00 local. */
    const NOW = new Date(2026, 10, 12, 15, 0).getTime()
    const HOUR = 3_600_000

    function draw(here: ReturnType<typeof spaceHere> = null, activity: Activity[] = [], opts: { clock?: () => number; regroupEvery?: number; kehikkoOf?: (space: string) => string | null; onEdit?: Parameters<typeof SpacePicker>[0]['onEdit'] } = {}) {
      const picks: Array<[string[], string[] | undefined]> = []
      const host = document.createElement('div')
      document.body.appendChild(host)
      const root = createRoot(host)
      /* Opened as the breadcrumbs' All spaces… opens it: from outside (`PlaceCrumbs.tsx`). */
      let setOpen = (_: boolean) => {}
      function Picker() {
        const [open, setOpenNow] = React.useState(true)
        setOpen = setOpenNow
        return <SpacePicker tree={TREE} here={here} all={false} project={{ id: 1, name: 'Thesis' }} onPick={(ids, picked) => picks.push([ids, picked])} onPickAll={() => picks.push([[], undefined])} onEdit={opts.onEdit ?? null} open={open} onOpenChange={setOpenNow} activity={activity} clock={opts.clock ?? (() => NOW)} regroupEvery={opts.regroupEvery} kehikkoOf={opts.kehikkoOf} />
      }
      act(() =>
        root.render(
          <TooltipProvider>
            <Picker />
          </TooltipProvider>,
        ),
      )
      return {
        picks,
        reopen: () => act(() => setOpen(true)),
        done: () => {
          act(() => root.unmount())
          host.remove()
        },
      }
    }
    const rowKeys = () => [...document.querySelectorAll('[role="gridcell"][data-space-row]:not([data-space-head])')].map((one) => one.getAttribute('data-space-row'))
    const press = (key: string) =>
      act(() => {
        document.querySelector('[role="grid"]')!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
      })

    const row = (key: string) => document.querySelector(`[data-space-row="${key}"]`)!
    const into = (key: string) => row(key).querySelector<HTMLElement>('[data-space-into]')!
    const head = () => document.querySelector<HTMLElement>('[data-space-head]')!
    const crumbs = () => [...document.querySelectorAll('[data-space-crumbs] [data-space-crumb]')].map((one) => one.textContent)
    const crumb = (key: string) => document.querySelector<HTMLElement>(`[data-space-crumbs] button[data-space-crumb="${key}"]`)!
    const click = (el: Element) => act(() => void el.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    const typeIn = (text: string) =>
      act(() => {
        const input = document.querySelector('[data-space-filter]') as HTMLInputElement
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })

    test('it keeps the structure ARIA asks for: a named dialog, a grid of rows whose cells hold the buttons, with a row open under it', async () => {
      const { checkUi } = await import('./ui/invariants.js')
      const view = draw(null, [], { onEdit: async () => ({ outcome: 'changed' }) as never })
      click(into('auth'))
      click(head().querySelector('[data-space-move]')!)
      click(head().querySelector('[data-space-add]')!)
      expect(document.querySelector('[data-space-move-targets]')!.closest('[role="gridcell"]')).not.toBeNull()
      expect(document.querySelector('[role="dialog"]')!.getAttribute('aria-label')).toBe('Spaces')
      const broken = checkUi(document, { layout: false }).filter((one) => ['no-control-in-control', 'dialog-named', 'owned-roles'].includes(one.rule))
      expect(broken.map((one) => `${one.rule} — ${one.where} — ${one.detail}`)).toEqual([])
      view.done()
    })

    test('it opens on the root space, called Root, drawn as any space, with the selection inside', () => {
      const view = draw()
      expect(document.querySelector('[role="grid"]')!.getAttribute('aria-label')).toBe('Root and the spaces in it')
      /* The root space is the first row, called Root: no "All spaces", no breadcrumb above it. */
      expect(head().getAttribute('data-space-row')).toBe('')
      expect(head().textContent).toContain('Root')
      expect(document.body.textContent).not.toContain('All spaces')
      expect(document.querySelector('[data-space-crumbs]')).toBeNull()
      expect(rowKeys()).toEqual(['auth', 'billing', 'search'])
      view.done()
    })

    test('going into a space shows its children the same way, and the breadcrumb goes back up to any step', () => {
      const view = draw()
      click(into('auth'))
      expect(rowKeys()).toEqual(['auth/login', 'auth/signup'])
      expect(head().getAttribute('data-space-row')).toBe('auth')
      expect(crumbs()).toEqual(['Root'])
      expect(document.querySelector('[role="grid"]')!.getAttribute('aria-label')).toBe('Auth and the spaces in it')
      click(into('auth/login'))
      click(into('auth/login/errors'))
      expect(rowKeys()).toEqual(['auth/login/errors/copy'])
      expect(crumbs()).toEqual(['Root', 'Auth', 'Login'])
      /* One step up, or straight to the root: the project. */
      click(crumb('auth'))
      expect(rowKeys()).toEqual(['auth/login', 'auth/signup'])
      click(crumb(''))
      expect(rowKeys()).toEqual(['auth', 'billing', 'search'])
      expect(document.querySelector('[data-space-crumbs]')).toBeNull()
      view.done()
    })

    test('a row holding the current space says so, at any depth; one that does not, does not', () => {
      const view = draw(spaceHere(TREE, { epic: 'auth', parts: ['login'], space: { ids: ['auth', 'login', 'errors'], picked: [] } }))
      /* It opens at the current space, three deep: its own sub-spaces. */
      expect(rowKeys()).toEqual(['auth/login/errors/copy'])
      click(crumb(''))
      expect(into('auth').getAttribute('aria-label')).toBe('go into Auth, 4 spaces under it (contains the current space)')
      expect(row('auth').querySelector('[data-space-holds-current]')).not.toBeNull()
      expect(into('billing').getAttribute('aria-label')).toBe('go into Billing, 1 space under it')
      expect(row('billing').querySelector('[data-space-holds-current]')).toBeNull()
      click(into('auth'))
      expect(row('auth/login').querySelector('[data-space-holds-current]')).not.toBeNull()
      /* A space with nothing in it can be gone into too, with no count. */
      expect(row('auth/signup').querySelector('[data-space-into]')!.getAttribute('aria-label')).toBe('go into Sign-up')
      view.done()
    })

    test('a search finds at every depth in one list, each saying where it is; clearing it returns to the space shown', () => {
      const view = draw()
      click(into('billing'))
      typeIn('copy')
      expect(rowKeys()).toEqual(['auth/login/errors/copy'])
      expect(row('auth/login/errors/copy').querySelector('[data-space-where]')!.textContent).toBe('in Auth › Login › Errors')
      typeIn('')
      expect(rowKeys()).toEqual(['billing/invoices'])
      expect(row('billing/invoices').querySelector('[data-space-where]')).toBeNull()
      view.done()
    })

    test('the keyboard: Right goes in, Left goes up, at every depth', () => {
      const view = draw()
      press('ArrowRight')
      expect(rowKeys()).toEqual(['auth/login', 'auth/signup'])
      press('ArrowRight')
      expect(rowKeys()).toEqual(['auth/login/errors'])
      press('ArrowLeft')
      expect(rowKeys()).toEqual(['auth/login', 'auth/signup'])
      /* Back up, the focus is on the space come up out of. */
      expect(row('auth/login').getAttribute('data-focused')).toBe('true')
      press('ArrowLeft')
      expect(rowKeys()).toEqual(['auth', 'billing', 'search'])
      press('ArrowLeft')
      expect(rowKeys()).toEqual(['auth', 'billing', 'search'])
      view.done()
    })

    test('each space says the kehikko in use in it, quietly and as text; one with none says nothing', () => {
      const used: Record<string, string> = { '': 'Overview', auth: 'Writing <b>desk</b>', 'auth/login': 'Review' }
      const view = draw(undefined, [], { kehikkoOf: (space) => used[space] ?? null })
      const said = (key: string) => row(key).querySelector('[data-space-kehikko]')
      expect(said('auth')!.textContent).toBe('Writing <b>desk</b>')
      expect(said('auth')!.querySelector('*')).toBeNull()
      expect(said('auth')!.getAttribute('title')).toBe('The kehikko in use in Auth: Writing <b>desk</b>')
      expect(said('billing')).toBeNull()
      expect(document.querySelector('[data-space-picker] a')).toBeNull()
      /* The space shown says its own on its row: the root space, the project, too. */
      expect(said('')!.textContent).toBe('Overview')
      click(into('auth'))
      expect(said('auth/login')!.textContent).toBe('Review')
      expect(said('auth/signup')).toBeNull()
      expect(said('auth')!.textContent).toBe('Writing <b>desk</b>')
      view.done()
      /* Without the memory, nothing is said anywhere. */
      const plain = draw()
      expect(document.querySelector('[data-space-kehikko]')).toBeNull()
      plain.done()
    })

    test('the current row among its siblings: an eye in a slot every row keeps, and no head style of its own', () => {
      const view = draw(spaceHere(TREE, { epic: 'auth', parts: ['login'] }))
      click(crumb('auth'))
      expect(rowKeys()).toEqual(['auth/login', 'auth/signup'])
      const here = row('auth/login')
      /* Come up out of it, the focus is on it. */
      expect(here.getAttribute('data-focused')).toBe('true')
      expect(here.getAttribute('aria-current')).toBe('location')
      expect(here.querySelector('[data-here]')!.getAttribute('title')).toBe('You are here')
      expect(here.querySelector('[data-here] svg')).not.toBeNull()
      /* Every row has the slot; only the current one has an eye in it. */
      expect(row('auth/signup').querySelector('[data-here]')).toBeNull()
      expect(row('auth/signup').firstElementChild!.className).toBe(here.firstElementChild!.className)
      /* The space shown on top looks like any row: no head style of its own. */
      expect(head().className).toBe(row('auth/signup').className)
      expect([...here.querySelectorAll('button')].some((one) => one.textContent === 'Login')).toBe(false)
      /* No "Current space" block above the list. */
      expect(document.querySelector('[data-current-place]')).toBeNull()
      expect(document.body.textContent).not.toContain('Current space')
      view.done()
    })

    test('the root space is picked like any space, and is current, with its eye, when the whole project is open', () => {
      const view = draw(spaceHere(TREE, { epic: 'auth', parts: [] }))
      click(crumb(''))
      click([...head().querySelectorAll('button')].find((one) => one.textContent === 'Root')!)
      expect(view.picks).toEqual([[[], undefined]])
      view.done()
      const whole = draw(null)
      expect(head().getAttribute('aria-current')).toBe('location')
      expect(head().querySelector('[data-here]')).not.toBeNull()
      /* In the bar the root is the project, by its name (`place-crumbs.test.ts`). */
      whole.done()
    })

    test('it opens AT the space you are in, the same at every depth: Root, one deep, three deep', () => {
      const at = () => ({ head: head().getAttribute('data-space-row'), current: head().getAttribute('aria-current'), rows: rowKeys(), crumbs: crumbs() })
      /* Root: Root's children. */
      let view = draw(null)
      expect(at()).toEqual({ head: '', current: 'location', rows: ['auth', 'billing', 'search'], crumbs: [] })
      view.done()
      /* One deep: its own sub-spaces, and the way up to Root. */
      view = draw(spaceHere(TREE, { epic: 'auth', parts: [] }))
      expect(at()).toEqual({ head: 'auth', current: 'location', rows: ['auth/login', 'auth/signup'], crumbs: ['Root'] })
      expect(head().querySelector('[data-here] svg')).not.toBeNull()
      expect(row('auth/login').getAttribute('data-focused')).toBe('true')
      view.done()
      /* Three deep: the same. */
      view = draw(spaceHere(TREE, { epic: 'auth', parts: ['login'], space: { ids: ['auth', 'login', 'errors'], picked: [] } }))
      expect(at()).toEqual({ head: 'auth/login/errors', current: 'location', rows: ['auth/login/errors/copy'], crumbs: ['Root', 'Auth', 'Login'] })
      /* The way up is one press to its parent. */
      click(crumb('auth/login'))
      expect(rowKeys()).toEqual(['auth/login/errors'])
      view.done()
    })

    test('a space with no sub-spaces still opens at itself: an empty list and "+ new space…", never the level above', () => {
      const view = draw(spaceHere(TREE, { epic: 'search', parts: [] }), [], { onEdit: async () => ({ outcome: 'changed', why: '', path: null }) as never })
      expect(head().getAttribute('data-space-row')).toBe('search')
      expect(head().getAttribute('aria-current')).toBe('location')
      expect(rowKeys()).toEqual([])
      expect(crumbs()).toEqual(['Root'])
      expect(document.querySelector('[data-tour="new-space"]')!.textContent).toContain('new space…')
      view.done()
    })

    test('closed and opened again, it is back at the space you are in, whatever was gone into', () => {
      const view = draw(spaceHere(TREE, { epic: 'auth', parts: ['login'] }))
      expect(rowKeys()).toEqual(['auth/login/errors'])
      click(crumb(''))
      click(into('billing'))
      expect(rowKeys()).toEqual(['billing/invoices'])
      act(() => void document.querySelector('[data-space-picker]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
      view.reopen()
      expect(head().getAttribute('data-space-row')).toBe('auth/login')
      expect(rowKeys()).toEqual(['auth/login/errors'])
      view.done()
    })

    test('the keyboard goes into a space and picks in it', () => {
      const view = draw()
      press('ArrowDown')
      press('ArrowRight')
      expect(rowKeys()).toEqual(['billing/invoices'])
      press('Enter')
      expect(view.picks).toEqual([[['billing', 'invoices'], undefined]])
      view.done()
    })

    test('the filter finds a deep space, and Enter picks it', () => {
      const view = draw()
      typeIn('copy')
      expect(rowKeys()).toEqual(['auth/login/errors/copy'])
      const input = document.querySelector('[data-space-filter]') as HTMLInputElement
      act(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
      expect(view.picks).toEqual([[['auth', 'login', 'errors', 'copy'], undefined]])
      view.done()
    })

    const flush = () => act(async () => {})
    const headingsNow = () => [...document.querySelectorAll('[data-space-heading]')].map((one) => one.textContent)
    const typeFilter = (text: string) =>
      act(() => {
        const input = document.querySelector('[data-space-filter]') as HTMLInputElement
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
        set.call(input, text)
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })

    test('a dot on each row with its state in words; a row shows the worst inside it', () => {
      const view = draw(spaceHere(TREE, { epic: 'search', parts: [] }), [
        { state: 'attention', place: { epic: 'auth', space: ['auth', 'login', 'errors'] }, entered: NOW - HOUR, live: true },
        { state: 'working', place: { epic: 'billing', parts: ['invoices'] }, entered: NOW - HOUR, live: true },
        { state: 'done', place: { epic: 'search' }, entered: NOW - HOUR, live: false },
      ])
      click(crumb(''))
      const dot = (key: string) => document.querySelector(`[data-space-row="${key}"] [data-activity]`)
      /* Auth and Billing stand for what is inside them: their subtrees' worst shows on them, said in words. */
      expect(dot('auth')!.getAttribute('data-activity')).toBe('attention')
      expect(dot('auth')!.getAttribute('aria-label')).toBe('inside Auth — needs your attention')
      expect(dot('billing')!.getAttribute('data-activity')).toBe('working')
      expect(dot('billing')!.getAttribute('role')).toBe('img')
      /* A put-away item marks nothing. */
      expect(dot('search')).toBeNull()
      /* Gone into, the child shows its own. */
      act(() => (document.querySelector('[data-space-row="billing"] [data-space-into]') as HTMLElement).click())
      expect(dot('billing/invoices')!.getAttribute('aria-label')).toBe('Invoices — working')
      /* The closed control saying something goes on in another space is the breadcrumbs' last part now (`place-crumbs-dom.test.tsx`). */
      view.done()
    })

    test('the order switch, the same one the project and kehikko menus have: Recent by default with time headings, A–Z on request, remembered and sent', async () => {
      store.resetPickerStore()
      store.adoptVisits({ projects: {}, epics: { '1/search': NOW - 10 * 60_000 }, kehikot: {}, spaces: {} })
      const activity: Activity[] = [{ state: 'done', place: { epic: 'billing' }, entered: NOW - 26 * HOUR, live: false }]
      let view = draw(spaceHere(TREE, { epic: 'search', parts: [] }), activity)
      click(crumb(''))
      const group = document.querySelector('[role="radiogroup"]')!
      expect(group.getAttribute('aria-label')).toBe('order of spaces')
      const radio = (word: string) => [...group.querySelectorAll<HTMLElement>('[role="radio"]')].find((one) => one.textContent === word)!
      /* Activity order is the default, never alphabetical: Search visited ten minutes ago; Billing had activity yesterday; Auth never. */
      expect(radio('Recent').getAttribute('aria-checked')).toBe('true')
      expect(rowKeys()).toEqual(['search', 'billing', 'auth'])
      expect(headingsNow()).toEqual(['Last hour', 'Yesterday', 'Not visited yet'])
      const billing = document.querySelector('[data-space-row="billing"]')!
      expect(document.getElementById(billing.getAttribute('aria-describedby')!)!.textContent).toBe('Yesterday')
      expect(document.querySelector('[data-space-heading]')!.getAttribute('aria-hidden')).toBe('true')
      expect(billing.querySelector('button[title]')!.getAttribute('title')).toBe('Activity 1 d ago')

      /* An explicit name sort is respected. */
      act(() => radio('A–Z').click())
      await flush()
      expect(sent.some((one) => one.url === '/host/settings' && JSON.stringify(one.body) === JSON.stringify({ picker: { epics: 'az' } }))).toBe(true)
      expect(radio('A–Z').getAttribute('aria-checked')).toBe('true')
      expect(rowKeys()).toEqual(['auth', 'billing', 'search'])
      expect(headingsNow()).toEqual([])
      view.done()

      /* Remembered: drawn again, it is still A–Z. */
      view = draw(spaceHere(TREE, { epic: 'search', parts: [] }), activity)
      click(crumb(''))
      expect(document.querySelector('[data-sort-switch="epics"] [data-order="az"]')!.getAttribute('aria-checked')).toBe('true')
      expect(rowKeys()).toEqual(['auth', 'billing', 'search'])
      view.done()
      store.resetPickerStore()
    })

    test('"Just now" heads the list, and a space regroups into it while the list stays open', async () => {
      store.resetPickerStore()
      let clockNow = NOW
      store.adoptVisits({ projects: {}, epics: { '1/search': NOW - 4 * 60_000, '1/billing': NOW - 30 * 60_000 }, kehikot: {}, spaces: {} })
      const view = draw(spaceHere(TREE, { epic: 'auth', parts: [] }), [], { clock: () => clockNow, regroupEvery: 10 })
      click(crumb(''))
      expect(rowKeys()).toEqual(['search', 'billing', 'auth'])
      expect(headingsNow()).toEqual(['Just now', 'Last hour', 'Not visited yet'])
      /* Two minutes pass with the list open: Search is now six minutes old, so it leaves "Just now". */
      clockNow = NOW + 2 * 60_000
      await act(async () => {
        await new Promise((done) => setTimeout(done, 40))
      })
      expect(headingsNow()).toEqual(['Last hour', 'Not visited yet'])
      view.done()
    })

    test('search finds at every depth, ordered by match, with no headings', async () => {
      await act(async () => {
        await store.setSort('epics', 'recent')
      })
      const view = draw(spaceHere(TREE, { epic: 'search', parts: [] }))
      click(crumb(''))
      expect(headingsNow().length).toBeGreaterThan(0)
      typeFilter('in')
      expect(headingsNow()).toEqual([])
      /* Invoices starts with "in"; Billing and Login only hold it. */
      expect(rowKeys()).toEqual(['billing/invoices', 'billing', 'auth/login'])
      typeFilter('inv')
      expect(rowKeys()).toEqual(['billing/invoices'])
      expect(headingsNow()).toEqual([])
      typeFilter('')
      expect(headingsNow().length).toBeGreaterThan(0)
      store.resetPickerStore()
      view.done()
    })

    test('every space is grouped under its own headings, the same as the root', async () => {
      store.resetPickerStore()
      store.adoptVisits({ projects: {}, epics: { '1/billing': NOW - 30 * 60_000 }, kehikot: {}, spaces: { '1/auth/login': NOW - 26 * HOUR } })
      const view = draw(spaceHere(TREE, { epic: 'search', parts: [] }))
      click(crumb(''))
      expect(headingsNow()).toEqual(['Last hour', 'Yesterday', 'Not visited yet'])
      click(into('auth'))
      expect(headingsNow()).toEqual(['Yesterday', 'Not visited yet'])
      /* One child in one group is headed too: deep or not, a space's list reads the same. */
      click(into('auth/login'))
      expect(headingsNow()).toEqual(['Not visited yet'])
      view.done()
      store.resetPickerStore()
    })

    test('siblings under the current space carry checkboxes, for picking several', () => {
      const view = draw(spaceHere(TREE, { epic: 'auth', parts: [] }))
      /* It opens in the space, so they are there at once; at the root they are not drawn. */
      expect(document.querySelectorAll('[data-space-check]').length).toBe(2)
      click(crumb(''))
      expect(document.querySelectorAll('[data-space-check]').length).toBe(0)
      click(into('auth'))
      expect(document.querySelectorAll('[data-space-check]').length).toBe(2)
      act(() => (document.querySelector('[data-space-row="auth/signup"] [data-space-check]') as HTMLElement).click())
      expect(view.picks).toEqual([[['auth'], ['signup']]])
      view.done()
    })

    test('a new space’s kehikko is chosen beside its name: the parent’s unless a new empty one, one of the project’s, or a copy of one, is picked', async () => {
      const edits: unknown[] = []
      const host = document.createElement('div')
      document.body.appendChild(host)
      const root = createRoot(host)
      const onEdit = async (edit: unknown) => {
        edits.push(edit)
        return { outcome: 'changed', why: '', path: null }
      }
      act(() =>
        root.render(
          <TooltipProvider>
            <SpacePicker tree={TREE} here={null} all={false} project={{ id: 1, name: 'Thesis' }} onPick={() => {}} onPickAll={() => {}} onEdit={onEdit} defaultOpen clock={() => NOW} kehikot={[{ key: 'main', name: 'Main' }, { key: 'wide', name: 'Wide' }]} />
          </TooltipProvider>,
        ),
      )
      const name = (text: string) =>
        act(() => {
          const input = document.querySelector('input[aria-label="the new space\'s name"]') as HTMLInputElement
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
          input.dispatchEvent(new Event('input', { bubbles: true }))
        })
      const summarize = (text: string) =>
        act(() => {
          const input = document.querySelector('input[data-space-summary]') as HTMLInputElement
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
          input.dispatchEvent(new Event('input', { bubbles: true }))
        })
      const choose = (value: string) =>
        act(() => {
          const select = document.querySelector('select[data-new-space-kehikko]') as HTMLSelectElement
          Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, value)
          select.dispatchEvent(new Event('change', { bubbles: true }))
        })
      const enter = () =>
        act(async () => {
          document.querySelector('input[aria-label="the new space\'s name"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
        })
      click(row('auth').querySelector('[data-space-add]')!)
      const options = [...document.querySelectorAll('select[data-new-space-kehikko] option')].map((one) => one.textContent)
      expect(options).toEqual(['its kehikko: the parent space’s', 'a new empty one', 'Main', 'Wide', 'a copy of Main', 'a copy of Wide'])
      name('Tokens')
      /* A new space says what it provides: none, or over 10 words, is said on the form and nothing is sent. */
      expect(document.querySelector('[data-space-summary-count]')!.textContent).toContain('0/10 words')
      await enter()
      expect(edits).toEqual([])
      expect(document.body.textContent).toContain('A space needs a summary')
      summarize('one two three four five six seven eight nine ten eleven')
      expect(document.querySelector('[data-space-summary-count]')!.textContent).toContain('at most 10 words; this one has 11')
      expect(document.querySelector('input[data-space-summary]')!.getAttribute('aria-invalid')).toBe('true')
      await enter()
      expect(edits).toEqual([])
      summarize('Issues and checks access tokens')
      expect(document.querySelector('[data-space-summary-count]')!.textContent).toContain('5/10 words')
      await enter()
      click(row('auth').querySelector('[data-space-add]')!)
      name('Keys')
      summarize('Signing keys')
      choose('use:wide')
      await enter()
      click(row('auth').querySelector('[data-space-add]')!)
      name('Audit')
      summarize('Who did what, when')
      choose('from:main')
      await enter()
      click(row('auth').querySelector('[data-space-add]')!)
      name('Scratch')
      summarize('Loose notes')
      choose('new')
      await enter()
      expect(edits).toEqual([
        { create: { parent: ['auth'], name: 'Tokens', summary: 'Issues and checks access tokens' } },
        { create: { parent: ['auth'], name: 'Keys', summary: 'Signing keys', kehikko: { use: 'wide' } } },
        { create: { parent: ['auth'], name: 'Audit', summary: 'Who did what, when', kehikko: { from: { kehikko: 'main' } } } },
        { create: { parent: ['auth'], name: 'Scratch', summary: 'Loose notes', kehikko: {} } },
      ])
      act(() => root.unmount())
      host.remove()
    })

    test('a space’s summary is given or changed from its row: what it provides, said back as the describe edit', async () => {
      const edits: unknown[] = []
      const host = document.createElement('div')
      document.body.appendChild(host)
      const root = createRoot(host)
      const onEdit = async (edit: unknown) => {
        edits.push(edit)
        return { outcome: 'changed', why: '', path: null }
      }
      act(() =>
        root.render(
          <TooltipProvider>
            <SpacePicker tree={TREE} here={null} all={false} project={{ id: 1, name: 'Thesis' }} onPick={() => {}} onPickAll={() => {}} onEdit={onEdit} defaultOpen clock={() => NOW} />
          </TooltipProvider>,
        ),
      )
      click(row('auth').querySelector('[data-space-describe]')!)
      const box = document.querySelector('input[data-space-summary]') as HTMLInputElement
      expect(box.getAttribute('aria-label')).toBe('what Auth provides')
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, 'Sign-in, sessions and password resets')
        box.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await act(async () => {
        box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      })
      expect(edits).toEqual([{ describe: { path: ['auth'], summary: 'Sign-in, sessions and password resets' } }])
      act(() => root.unmount())
      host.remove()
    })
  })
}
