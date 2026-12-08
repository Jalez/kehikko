import { describe, expect, test } from 'bun:test'
import type { SpaceNode } from 'kehikot-module-protocol'

const TREE: SpaceNode[] = [
  { id: 'auth', name: 'Auth', children: [{ id: 'login', name: 'Login', children: [] }] },
  { id: 'billing', name: 'Billing', children: [] },
  { id: 'search', name: 'Search', children: [] },
]

/*
 * Finish and Reopen in the space picker (`SpaceSetAside.tsx`), in a DOM of its own process (the pattern of
 * `space-picker-dom.test.tsx`).
 */
const inChild = process.env.SPACE_FINISHED_DOM === '1'
const DOM_TESTS = 3

if (!inChild) {
  test('Finish and Reopen in the picker, rendered in a process of its own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], { env: { ...process.env, SPACE_FINISHED_DOM: '1' }, stdout: 'pipe', stderr: 'pipe' })
    const out = `${run.stdout.toString()}${run.stderr.toString()}`
    if (run.exitCode !== 0) console.error(out)
    expect(run.exitCode).toBe(0)
    expect(out).toMatch(new RegExp(`\\b${DOM_TESTS} pass`))
  }, 60_000)
} else {
  describe('finishing', async () => {
    const { GlobalRegistrator } = await import('@happy-dom/global-registrator')
    GlobalRegistrator.register()
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const React = await import('react')
    const { createRoot } = await import('react-dom/client')
    const act = React.act
    const { SpacePicker } = await import('../src/canvas/SpacePicker.tsx')
    const { TooltipProvider } = await import('../src/components/ui/tooltip.tsx')
    const { spaceHere } = await import('../src/shared/spaces.ts')
    type Door = import('../src/host/finishClient.ts').FinishDoor
    globalThis.fetch = (async () => Response.json({ ok: false })) as never

    const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 0))))
    async function draw(door: Door | null, finished: string[] = []) {
      const host = document.createElement('div')
      document.body.appendChild(host)
      const root = createRoot(host)
      const calls: string[] = []
      const stub: Door | null = door && {
        finished: async (project) => (calls.push(`finished ${project}`), finished),
        finish: async (project, space) => (calls.push(`finish ${space.join('/')}`), door.finish(project, space)),
        reopen: async (project, space) => (calls.push(`reopen ${space.join('/')}`), door.reopen(project, space)),
      }
      act(() =>
        root.render(
          <TooltipProvider>
            <SpacePicker
              tree={TREE}
              here={spaceHere(TREE, { epic: 'auth', parts: [] })}
              all={false}
              project={{ id: 1, name: 'Thesis' }}
              onPick={() => {}}
              onPickAll={() => {}}
              onEdit={async () => ({ outcome: 'changed', why: '', path: null })}
              defaultOpen
              finishing={stub}
            />
          </TooltipProvider>,
        ),
      )
      await settle()
      return { calls, done: () => (act(() => root.unmount()), host.remove()) }
    }
    const rowKeys = () => [...document.querySelectorAll('[role="option"][data-space-row]:not([data-space-head])')].map((one) => one.getAttribute('data-space-row'))
    /* Finish space is on the space gone into: go in, and press it there. */
    const finishIn = (key: string) => {
      click(document.querySelector(`[data-space-row="${key}"] [data-space-into]`)!)
      click(document.querySelector(`[data-space-head] [data-space-finish]`)!)
    }
    const click = (el: Element) => act(() => void el.dispatchEvent(new MouseEvent('click', { bubbles: true })))

    test('Finish folds the space away at once, under Set aside, and Reopen puts it back without taking the list into it', async () => {
      const view = await draw({ finished: async () => [], finish: async () => ({ ok: true, said: [] }), reopen: async () => ({ ok: true, said: [] }) })
      expect(rowKeys()).toEqual(['auth', 'billing', 'search'])
      /* Never on a row among its siblings. */
      expect(document.querySelector('[data-space-finish]')).toBeNull()
      finishIn('search')
      await settle()
      /* Finished, it leaves the view at once and the list is back in the space above it. */
      expect(rowKeys()).toEqual(['auth', 'billing'])
      const fold = document.querySelector('[data-space-set-aside] button')!
      expect(fold.textContent).toContain('Set aside (1)')
      click(fold)
      const set = document.querySelector('[data-space-set-aside-row="search"]')!
      expect(set.getAttribute('data-set-aside')).toBe('finished')
      /* Drawn with the row every list draws: the eye's slot first, its actions after the name. */
      expect(set.querySelector('[data-row-actions]')).not.toBeNull()
      click(set.querySelector('[data-space-reopen]')!)
      await settle()
      expect(rowKeys()).toEqual(['auth', 'billing', 'search'])
      expect(document.querySelector('[data-space-set-aside]')).toBeNull()
      expect(view.calls).toEqual(['finished 1', 'finish search', 'reopen search'])
      view.done()
    })

    test('what was kept is said, and a refusal puts the space back', async () => {
      const view = await draw({ finished: async () => [], finish: async (_p, space) => (space[0] === 'search' ? { ok: true, said: ['/w/search was kept: it has 1 untracked file'] } : { ok: false, why: 'No such space.' }), reopen: async () => ({ ok: true, said: [] }) })
      finishIn('search')
      await settle()
      expect(document.querySelector('[role="alert"]')!.textContent).toContain('it has 1 untracked file')
      finishIn('billing')
      await settle()
      /* Back where the list now is, the space above it. */
      expect(rowKeys()).toContain('billing')
      expect(document.querySelector('[role="alert"]')!.textContent).toBe('No such space.')
      view.done()
    })

    test('finished spaces read from the host are folded; with no door there is no Finish at all', async () => {
      const one = await draw({ finished: async () => [], finish: async () => ({ ok: true, said: [] }), reopen: async () => ({ ok: true, said: [] }) }, ['billing'])
      expect(rowKeys()).toEqual(['auth', 'search'])
      one.done()
      const none = await draw(null)
      click(document.querySelector('[data-space-row="search"] [data-space-into]')!)
      expect(document.querySelector('[data-space-finish]')).toBeNull()
      click(document.querySelector('[data-space-crumbs] button')!)
      expect(rowKeys()).toEqual(['auth', 'billing', 'search'])
      none.done()
    })
  })
}
