import { afterEach, describe, expect, test } from 'bun:test'
import type { SpaceNode } from 'kehikot-module-protocol'

import type { MapRead } from '../src/shared/map.ts'

/*
 * The Spaces Map (protocol 2.121.0), drawn in a DOM of its own process (the pattern of `space-picker-dom.test.tsx`):
 * every space folded at first, a press unfolds it and the picker stays open while folding, M opens and Esc closes,
 * the filters, icon-only badges with their word as tooltip and spoken name, ghost steps, an agent's link with Take
 * back, and the space picker's map icons.
 */
const inChild = process.env.SPACES_MAP_DOM === '1'
const DOM_TESTS = 16

const TREE: SpaceNode[] = [
  { id: 'auth', name: 'Auth', children: [{ id: 'login', name: 'Login', children: [] }, { id: 'store', name: 'Session store', children: [] }] },
  { id: 'ci', name: 'CI', children: [{ id: 'release', name: 'Release', children: [] }] },
]

/** The spaces the person finished, as the host answers them with the map. */
let finishedKeys: string[] = []

/** A map as the host answers it: Auth with a blocked Login, a working store and a ghost step; CI done. */
function mapOf(unfold: readonly string[]): MapRead {
  const ghost = unfold.includes('auth')
    ? [{ key: 'auth/~kehikot.plans~docs', path: ['auth', '~kehikot.plans~docs'], name: 'Write the docs', state: 'ready' as const, why: 'Nothing holds it. Not started: no space, no folder yet.', ghost: true as const, step: { module: 'kehikot.plans', id: 'docs' }, children: [] }]
    : []
  return {
    project: 1,
    on: true,
    links: { ok: true },
    unfolded: [...unfold],
    finished: [...finishedKeys],
    nodes: [
      {
        key: 'auth',
        path: ['auth'],
        name: 'Auth',
        state: 'working',
        why: '',
        kehikko: 'Wide',
        children: [
          { key: 'auth/login', path: ['auth', 'login'], name: 'Login', state: 'blocked', why: 'It waits for Session store.', watched: 2, kehikko: 'Forms', children: [] },
          { key: 'auth/store', path: ['auth', 'store'], name: 'Session store', state: 'working', why: 'A conversation here is at work.', children: [] },
          ...ghost,
        ],
      },
      { key: 'ci', path: ['ci'], name: 'CI', state: 'done', why: '', children: [{ key: 'ci/release', path: ['ci', 'release'], name: 'Release', state: 'done', why: 'Its step is done.', children: [] }] },
    ],
    edges: [
      { key: 'blocks:auth/store>auth/login', from: 'auth/store', to: 'auth/login', kind: 'blocks', source: 'link', by: { module: 'kehikot.claude', name: 'Claude' }, mark: { session: 's1', why: 'the form needs a session' }, stacked: true },
      { key: 'plan:auth/login>auth/~kehikot.plans~docs', from: 'auth/login', to: 'auth/~kehikot.plans~docs', kind: 'blocks', source: 'plan', plan: 'Journeys' },
      { key: 'shares:auth/login>auth/store', from: 'auth/login', to: 'auth/store', kind: 'shares', source: 'link' },
      /* To a space elsewhere: said in words, never a line. */
      { key: 'shares:auth/store>ci/release', from: 'auth/store', to: 'ci/release', kind: 'shares', source: 'link' },
    ],
  }
}

if (!inChild) {
  test('the Spaces Map, rendered in a process of its own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], { env: { ...process.env, SPACES_MAP_DOM: '1' }, stdout: 'pipe', stderr: 'pipe' })
    const out = `${run.stdout.toString()}${run.stderr.toString()}`
    if (run.exitCode !== 0) console.error(out)
    expect(run.exitCode).toBe(0)
    expect(out).toMatch(new RegExp(`\\b${DOM_TESTS} pass`))
  }, 60_000)
} else {
  describe('the map', async () => {
    const { GlobalRegistrator } = await import('@happy-dom/global-registrator')
    GlobalRegistrator.register()
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const React = await import('react')
    const { createRoot } = await import('react-dom/client')
    const act = React.act
    const { SpacesMap } = await import('../src/canvas/SpacesMap.tsx')
    const { useSpacesMap } = await import('../src/canvas/useSpacesMap.tsx')
    const { SpacePicker } = await import('../src/canvas/SpacePicker.tsx')
    const { TooltipProvider } = await import('../src/components/ui/tooltip.tsx')
    const { spaceHere } = await import('../src/shared/spaces.ts')

    const settle = async () => {
      for (let n = 0; n < 5; n += 1) await act(async () => await new Promise((done) => setTimeout(done, 0)))
    }
    const click = (el: Element) => act(() => void el.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    const $ = (selector: string) => document.querySelector(selector)
    const $$ = (selector: string) => [...document.querySelectorAll(selector)]
    /*
     * How many elements match. A test asserts on counts and attributes, never on elements themselves: a failing
     * `expect(elements).toEqual([])` has the runner print each DOM element whole, and with a map on the page that
     * printing did not end — a failure hung the run instead of failing it.
     */
    const count = (selector: string) => document.querySelectorAll(selector).length

    /* Every map drawn is taken down after its test, also when the test failed before `done`: one left mounted
       would be found by the next test's selectors. */
    const mounted = new Set<() => void>()
    afterEach(() => {
      for (const done of [...mounted]) done()
    })

    async function draw(only: string[][] | null = null) {
      const asked: string[][] = []
      const pressed: [number, string, string][] = []
      let closed = 0
      const host = document.createElement('div')
      document.body.appendChild(host)
      const root = createRoot(host)
      const done = () => {
        if (!mounted.delete(done)) return
        act(() => root.unmount())
        host.remove()
      }
      mounted.add(done)
      act(() =>
        root.render(
          <SpacesMap
            project={{ id: 1, name: 'Thesis' }}
            only={only}
            onClose={() => void (closed += 1)}
            read={async (_project, unfold) => {
              asked.push([...unfold])
              return mapOf(unfold)
            }}
            press={async (project, key, act) => {
              pressed.push([project, key, act])
              return { ok: true }
            }}
          />,
        ),
      )
      await settle()
      return {
        asked,
        pressed,
        closed: () => closed,
        done,
      }
    }

    test('finished spaces leave the map: folded under one Finished line, listed by name only when pressed', async () => {
      finishedKeys = ['ci', 'auth/store']
      try {
        const first = await draw()
        expect(count('[data-map-fold="ci"]')).toBe(0)
        expect(count('[data-map-node="auth/store"]')).toBe(0)
        expect(count('[data-map-fold="auth"]')).toBe(1)
        expect($('[data-map-finished] button')!.textContent).toContain('Finished (2)')
        expect(count('[data-map-finished-row]')).toBe(0)
        click($('[data-map-finished] button')!)
        expect($$('[data-map-finished-row]').map((one) => one.textContent)).toEqual(['Session store', 'CI'])
        first.done()
        finishedKeys = []
        await draw()
        expect(count('[data-map-finished]')).toBe(0)
      } finally {
        finishedKeys = []
      }
    })

    test('every space starts folded: one line each, its counts and a dot per sub-space, nothing unfolded asked', async () => {
      const view = await draw()
      expect(view.asked).toEqual([[]])
      expect($$('[data-map-space]').map((one) => [one.getAttribute('data-map-space'), one.hasAttribute('data-map-folded')])).toEqual([
        ['auth', true],
        ['ci', true],
      ])
      expect(count('[data-map-node]')).toBe(0)
      expect($('[data-map-space="auth"] [data-map-counts]')!.textContent).toBe('1 working · 1 blocked · 0/2 done')
      expect(count('[data-map-space="auth"] [data-map-dots] span')).toBe(2)
      expect($('#spaces-map-title')!.textContent).toBe('Thesis: all spaces')
      /* Each space's one kehikko, by name; none said where none is known. */
      expect($('[data-map-space="auth"] [data-map-kehikko]')!.textContent).toBe('kehikko Wide')
      expect($('[data-map-space="ci"] [data-map-kehikko]')).toBeNull()
      view.done()
    })

    test('a press unfolds one space and asks for it in full; another press folds it again', async () => {
      const view = await draw()
      const fold = $('[data-map-fold="auth"]')!
      expect(fold.getAttribute('aria-label')).toBe('Unfold Auth')
      click(fold)
      await settle()
      expect(view.asked.at(-1)).toEqual(['auth'])
      expect($('[data-map-fold="auth"]')!.getAttribute('aria-expanded')).toBe('true')
      expect($$('[data-map-node]').map((one) => one.getAttribute('data-map-node'))).toEqual(['auth/login', 'auth/store', 'auth/~kehikot.plans~docs'])
      expect($('[data-map-node="auth/login"] [data-map-kehikko]')!.getAttribute('data-map-kehikko')).toBe('Forms')
      expect($('[data-map-space="ci"]')!.hasAttribute('data-map-folded')).toBe(true)
      click($('[data-map-fold="auth"]')!)
      await settle()
      expect(count('[data-map-node]')).toBe(0)
      view.done()
    })

    test('opened for one space: that space unfolded and only it shown, until Show all spaces', async () => {
      const view = await draw([['auth', 'login']])
      expect(view.asked[0]).toEqual(['auth'])
      expect($$('[data-map-space]').map((one) => one.getAttribute('data-map-space'))).toEqual(['auth'])
      expect($('#spaces-map-title')!.textContent).toBe('Thesis: Auth')
      click($('[data-map-show-all]')!)
      expect($$('[data-map-space]').map((one) => one.getAttribute('data-map-space'))).toEqual(['auth', 'ci'])
      view.done()
    })

    test('badges are icons only: the word is the tooltip and the spoken name', async () => {
      const view = await draw([['auth']])
      const badge = $('[data-map-node="auth/login"] [data-state-badge]')!
      expect(badge.getAttribute('role')).toBe('img')
      expect(badge.getAttribute('aria-label')).toBe('blocked')
      expect(badge.getAttribute('title')).toBe('blocked')
      expect(badge.textContent).toBe('')
      expect($('[data-map-node="auth/store"] [data-state-badge]')!.getAttribute('aria-label')).toBe('working')
      view.done()
    })

    test('a step with no space yet is a ghost that says so', async () => {
      const view = await draw([['auth']])
      const ghost = $('[data-map-node="auth/~kehikot.plans~docs"]')!
      expect(ghost.hasAttribute('data-map-ghost')).toBe(true)
      expect(ghost.getAttribute('aria-label')).toBe('Write the docs, ready, not started, no folder yet')
      view.done()
    })

    test('the filters: Hide done hides, Needs me and Blocked dim what they leave out', async () => {
      const view = await draw()
      click($('[data-map-fold="auth"]')!)
      click($('[data-map-fold="ci"]')!)
      await settle()
      expect(count('[data-map-node]')).toBe(4)
      click($('[data-map-filter="hideDone"]')!)
      expect($('[data-map-filter="hideDone"]')!.getAttribute('aria-pressed')).toBe('true')
      expect(count('[data-map-node="ci/release"]')).toBe(0)
      click($('[data-map-filter="blocked"]')!)
      expect($('[data-map-node="auth/login"]')!.hasAttribute('data-map-dim')).toBe(false)
      expect($('[data-map-node="auth/store"]')!.hasAttribute('data-map-dim')).toBe(true)
      view.done()
    })

    test('edges say who waits for whom and whose; an agent’s link has Take back and Keep, the plan’s has neither', async () => {
      const view = await draw([['auth']])
      const agent = $('[data-map-edge="blocks:auth/store>auth/login"]')!
      expect(agent.textContent).toContain('Login waits for Session store')
      expect(agent.textContent).toContain('an agent’s: Claude')
      expect(agent.textContent).toContain('the form needs a session')
      const plan = $('[data-map-edge="plan:auth/login>auth/~kehikot.plans~docs"]')!
      expect(plan.textContent).toContain('from the plan (Journeys)')
      expect(plan.querySelectorAll('[data-map-take-back]').length).toBe(0)
      click(agent.querySelector('[data-map-take-back]')!)
      click(agent.querySelector('[data-map-keep]')!)
      await settle()
      expect(view.pressed).toEqual([
        [1, 'blocks:auth/store>auth/login', 'take-back'],
        [1, 'blocks:auth/store>auth/login', 'keep'],
      ])
      view.done()
    })

    test('edges are drawn: one path per edge between two boxes here, blocks solid with an arrow, shares dashed with dots, the plan’s as blocks', async () => {
      const view = await draw([['auth']])
      const svg = $('[data-map-space="auth"] svg[data-map-lines]')!
      expect(svg.getAttribute('class')).toContain('pointer-events-none')
      const lines = $$('[data-map-space="auth"] [data-map-line]').map((one) => [one.getAttribute('data-map-line'), one.getAttribute('data-map-line-kind'), one.getAttribute('data-map-line-source')])
      expect(lines).toEqual([
        ['blocks:auth/store>auth/login', 'blocks', 'link'],
        ['plan:auth/login>auth/~kehikot.plans~docs', 'blocks', 'plan'],
        ['shares:auth/login>auth/store', 'shares', 'link'],
      ])
      const blocks = $('[data-map-line="blocks:auth/store>auth/login"]')!
      expect(blocks.getAttribute('marker-end')).toBe('url(#map-arrow)')
      expect(blocks.getAttribute('stroke-dasharray')).toBeNull()
      const shares = $('[data-map-line="shares:auth/login>auth/store"]')!
      expect(shares.getAttribute('stroke-dasharray')).toBe('5 5')
      expect([shares.getAttribute('marker-start'), shares.getAttribute('marker-end')]).toEqual(['url(#map-dot)', 'url(#map-dot)'])
      /* The edge to a space elsewhere is in words only. */
      expect(count('[data-map-line="shares:auth/store>ci/release"]')).toBe(0)
      expect(count('[data-map-edge="shares:auth/store>ci/release"]')).toBeGreaterThan(0)
      /* Each line has its label; the plan's says whose. */
      expect($('[data-map-label="plan:auth/login>auth/~kehikot.plans~docs"] [title]')!.getAttribute('title')).toBe('from the plan (Journeys)')
      /* Laid out by blocks: what waits stands right of what it waits for. */
      const left = (key: string) => Number.parseFloat((document.querySelector(`[data-map-drawn] [data-map-node="${key}"]`) as HTMLElement).style.left)
      expect(left('auth/store')).toBeLessThan(left('auth/login'))
      expect(left('auth/login')).toBeLessThan(left('auth/~kehikot.plans~docs'))
      view.done()
    })

    test('a folded space draws no lines', async () => {
      const view = await draw()
      expect(count('[data-map-line]')).toBe(0)
      expect(count('svg[data-map-lines]')).toBe(0)
      view.done()
    })

    test('an agent’s line’s label offers Take back and Keep when pressed', async () => {
      const view = await draw([['auth']])
      const label = $('[data-map-label="blocks:auth/store>auth/login"] button')!
      expect(label.getAttribute('title')).toBe('an agent’s: Claude — “the form needs a session”')
      expect(count('[data-map-label="blocks:auth/store>auth/login"] [data-map-label-menu]')).toBe(0)
      click(label)
      click($('[data-map-label="blocks:auth/store>auth/login"] [data-map-take-back]')!)
      await settle()
      expect(view.pressed).toEqual([[1, 'blocks:auth/store>auth/login', 'take-back']])
      expect(count('[data-map-label="shares:auth/login>auth/store"] button')).toBe(0)
      view.done()
    })

    test('a stacked line carries a stack icon with its words, and a watched node the orchestrator’s eye', async () => {
      const view = await draw([['auth']])
      const { STACKED_SAID, watchedSaid } = await import('../src/shared/map.ts')
      expect($('[data-map-stacked="blocks:auth/store>auth/login"]')!.getAttribute('title')).toBe(STACKED_SAID)
      expect(count('[data-map-stacked="shares:auth/login>auth/store"]')).toBe(0)
      expect($('[data-map-node="auth/login"] [data-map-watched]')!.getAttribute('title')).toBe(watchedSaid(2))
      expect(count('[data-map-node="auth/store"] [data-map-watched]')).toBe(0)
      /* The person's switch, in the edges' words: back to waiting for the merge. */
      click($('[data-map-edge="blocks:auth/store>auth/login"] [data-map-stack]')!)
      await settle()
      expect(view.pressed).toEqual([[1, 'blocks:auth/store>auth/login', 'unstack']])
      view.done()
    })

    test('Esc closes it, and so does Close', async () => {
      const view = await draw()
      act(() => void $('[data-spaces-map]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
      expect(view.closed()).toBe(1)
      click($('[data-map-close]')!)
      expect(view.closed()).toBe(2)
      view.done()
    })

    test('M opens the map and Esc closes it; M typed in a field does nothing; with Map and flows off, M does nothing', async () => {
      let on = true
      globalThis.fetch = (async (url: string) => {
        if (String(url).startsWith('/host/map/setting')) return Response.json({ ok: true, on })
        if (String(url).startsWith('/host/map')) return Response.json({ ok: true, map: mapOf([]) })
        return Response.json({ ok: false })
      }) as never
      function Page() {
        const map = useSpacesMap({ id: 1, name: 'Thesis' })
        return (
          <div>
            <input data-field />
            {map.element}
          </div>
        )
      }
      const host = document.createElement('div')
      document.body.appendChild(host)
      const root = createRoot(host)
      act(() => root.render(<Page />))
      await settle()
      const key = (target: EventTarget, k: string) => act(() => void target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })))
      key($('[data-field]')!, 'm')
      expect(count('[data-spaces-map]')).toBe(0)
      key(window, 'm')
      await settle()
      expect(count('[data-spaces-map]')).toBeGreaterThan(0)
      key($('[data-spaces-map]')!, 'Escape')
      expect(count('[data-spaces-map]')).toBe(0)
      act(() => root.unmount())
      on = false
      const again = createRoot(host)
      act(() => again.render(<Page />))
      await settle()
      key(window, 'm')
      await settle()
      expect(count('[data-spaces-map]')).toBe(0)
      act(() => again.unmount())
      host.remove()
    })

    test('the space picker: a map icon per row opens that space’s map, and the foot opens all or the picked', async () => {
      globalThis.fetch = (async () => Response.json({ ok: false })) as never
      const maps: (string[][] | null)[] = []
      const host = document.createElement('div')
      document.body.appendChild(host)
      const root = createRoot(host)
      const draw = (here: ReturnType<typeof spaceHere>) =>
        act(() =>
          root.render(
            <TooltipProvider>
              <SpacePicker tree={TREE} here={here} all={false} project={{ id: 1, name: 'Thesis' }} onPick={() => {}} onPickAll={() => {}} onEdit={null} defaultOpen onMap={(only) => void maps.push(only)} />
            </TooltipProvider>,
          ),
        )
      draw(spaceHere(TREE, { epic: 'ci', parts: [] }))
      expect($('[data-space-map="auth"]')!.getAttribute('aria-label')).toBe('Map of Auth only')
      expect($('[data-space-map-foot]')!.textContent).toContain('Show all spaces on the map')
      click($('[data-space-map="auth"]')!)
      expect(maps).toEqual([[['auth']]])
      act(() => root.unmount())
      const again = createRoot(host)
      act(() =>
        again.render(
          <TooltipProvider>
            <SpacePicker tree={TREE} here={spaceHere(TREE, { epic: 'auth', parts: ['login', 'store'] })} all={false} project={{ id: 1, name: 'Thesis' }} onPick={() => {}} onPickAll={() => {}} onEdit={null} defaultOpen onMap={(only) => void maps.push(only)} />
          </TooltipProvider>,
        ),
      )
      expect($('[data-space-map-foot]')!.textContent).toContain('Show the 2 picked on the map')
      click($('[data-space-map-foot]')!)
      expect(maps.at(-1)).toEqual([
        ['auth', 'login'],
        ['auth', 'store'],
      ])
      act(() => again.unmount())
      host.remove()
    })

    test('the picker stays open while a space is gone into and back up from; without the map, no icon and no foot', async () => {
      const host = document.createElement('div')
      document.body.appendChild(host)
      const root = createRoot(host)
      act(() =>
        root.render(
          <TooltipProvider>
            <SpacePicker tree={TREE} here={spaceHere(TREE, { epic: 'ci', parts: [] })} all={false} project={{ id: 1, name: 'Thesis' }} onPick={() => {}} onPickAll={() => {}} onEdit={null} defaultOpen onMap={() => {}} />
          </TooltipProvider>,
        ),
      )
      click($('[data-space-row="auth"] [data-space-into]')!)
      expect(count('[data-space-picker]')).toBeGreaterThan(0)
      expect(count('[data-space-map="auth/login"]')).toBeGreaterThan(0)
      click($('[data-space-crumbs] button[data-space-crumb=""]')!)
      expect(count('[data-space-picker]')).toBeGreaterThan(0)
      expect(count('[data-space-map="auth/login"]')).toBe(0)
      act(() => root.unmount())
      const plain = createRoot(host)
      act(() =>
        plain.render(
          <TooltipProvider>
            <SpacePicker tree={TREE} here={null} all={false} project={{ id: 1, name: 'Thesis' }} onPick={() => {}} onPickAll={() => {}} onEdit={null} defaultOpen />
          </TooltipProvider>,
        ),
      )
      expect(count('[data-space-map]')).toBe(0)
      expect(count('[data-space-map-foot]')).toBe(0)
      act(() => plain.unmount())
      host.remove()
    })
  })
}
