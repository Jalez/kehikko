import { describe, expect, test } from 'bun:test'
import type { SpaceNode } from 'kehikot-module-protocol'

const TREE: SpaceNode[] = [
  { id: 'auth', name: 'Auth', children: [{ id: 'login', name: 'Login', children: [] }] },
  { id: 'billing', name: 'Billing', children: [] },
  { id: 'search', name: 'Search', children: [] },
]

/*
 * Finish and Reopen in the space picker (`SpaceFinished.tsx`), in a DOM of its own process (the pattern of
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
    const rowKeys = () => [...document.querySelectorAll('[role="option"][data-space-row]')].map((one) => one.getAttribute('data-space-row'))
    const click = (el: Element) => act(() => void el.dispatchEvent(new MouseEvent('click', { bubbles: true })))

    test('Finish folds the space away at once, under Finished, and Reopen puts it back', async () => {
      const view = await draw({ finished: async () => [], finish: async () => ({ ok: true, said: [] }), reopen: async () => ({ ok: true, said: [] }) })
      expect(rowKeys()).toEqual(['auth', 'billing', 'search'])
      click(document.querySelector('[data-space-row="search"] [data-space-finish]')!)
      await settle()
      expect(rowKeys()).toEqual(['auth', 'billing'])
      const fold = document.querySelector('[data-space-finished] button')!
      expect(fold.textContent).toContain('Finished (1)')
      click(fold)
      click(document.querySelector('[data-space-finished-row="search"] [data-space-reopen]')!)
      await settle()
      expect(rowKeys()).toEqual(['auth', 'billing', 'search'])
      expect(document.querySelector('[data-space-finished]')).toBeNull()
      expect(view.calls).toEqual(['finished 1', 'finish search', 'reopen search'])
      view.done()
    })

    test('what was kept is said, and a refusal puts the space back', async () => {
      const view = await draw({ finished: async () => [], finish: async (_p, space) => (space[0] === 'search' ? { ok: true, said: ['/w/search was kept: it has 1 untracked file'] } : { ok: false, why: 'No such space.' }), reopen: async () => ({ ok: true, said: [] }) })
      click(document.querySelector('[data-space-row="search"] [data-space-finish]')!)
      await settle()
      expect(document.querySelector('[role="alert"]')!.textContent).toContain('it has 1 untracked file')
      click(document.querySelector('[data-space-row="billing"] [data-space-finish]')!)
      await settle()
      expect(rowKeys()).toContain('billing')
      expect(document.querySelector('[role="alert"]')!.textContent).toBe('No such space.')
      view.done()
    })

    test('finished spaces read from the host are folded; with no door there is no Finish at all', async () => {
      const one = await draw({ finished: async () => [], finish: async () => ({ ok: true, said: [] }), reopen: async () => ({ ok: true, said: [] }) }, ['billing'])
      expect(rowKeys()).toEqual(['auth', 'search'])
      one.done()
      const none = await draw(null)
      expect(document.querySelector('[data-space-finish]')).toBeNull()
      expect(rowKeys()).toEqual(['auth', 'billing', 'search'])
      none.done()
    })
  })
}
