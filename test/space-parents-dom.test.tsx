import { expect, test } from 'bun:test'
import type { SpaceNode } from 'kehikot-module-protocol'

/** Auth › Sign-up is also listed under Billing (#675). */
const TREE: SpaceNode[] = [
  {
    id: 'auth',
    name: 'Auth',
    children: [
      { id: 'login', name: 'Login', children: [] },
      { id: 'signup', name: 'Sign-up', alsoUnder: ['billing'], children: [] },
    ],
  },
  { id: 'billing', name: 'Billing', children: [{ id: 'invoices', name: 'Invoices', children: [] }] },
  { id: 'search', name: 'Search', children: [] },
]

/*
 * The space picker with a space under two parents, in a DOM of its own process (the pattern of `space-picker-dom.test.tsx`).
 */
const inChild = process.env.SPACE_PARENTS_DOM === '1'
const DOM_TESTS = 3

if (!inChild) {
  test('a space under two parents in the picker, rendered in a process of its own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], { env: { ...process.env, SPACE_PARENTS_DOM: '1' }, stdout: 'pipe', stderr: 'pipe' })
    const out = `${run.stdout.toString()}${run.stderr.toString()}`
    if (run.exitCode !== 0) console.error(out)
    expect(run.exitCode).toBe(0)
    expect(out).toMatch(new RegExp(`\\b${DOM_TESTS} pass`))
  }, 60_000)
} else {
  const { GlobalRegistrator } = await import('@happy-dom/global-registrator')
  GlobalRegistrator.register()
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const React = await import('react')
  const { createRoot } = await import('react-dom/client')
  const act = React.act
  const { SpacePicker } = await import('../src/canvas/SpacePicker.tsx')
  const { TooltipProvider } = await import('../src/components/ui/tooltip.tsx')
  globalThis.fetch = (async () => Response.json({ ok: false })) as never

  const edits: unknown[] = []
  function draw() {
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
          <SpacePicker tree={TREE} here={null} all={false} project={{ id: 1, name: 'Thesis' }} onPick={() => {}} onPickAll={() => {}} onEdit={onEdit} defaultOpen activity={[]} clock={() => 0} />
        </TooltipProvider>,
      ),
    )
    return () => {
      act(() => root.unmount())
      host.remove()
    }
  }
  const rowKeys = () => [...document.querySelectorAll('[role="gridcell"][data-space-row]:not([data-space-head])')].map((one) => one.getAttribute('data-space-row'))
  const row = (key: string) => document.querySelector(`[data-space-row="${key}"]`)!
  const click = async (el: Element) => {
    await act(async () => void el.dispatchEvent(new MouseEvent('click', { bubbles: true })))
  }

  test('it is a sub-space of both parents, marked with where else it is', async () => {
    const done = draw()
    await click(row('auth').querySelector('[data-space-into]')!)
    expect(rowKeys()).toEqual(['auth/login', 'auth/signup'])
    expect(row('auth/signup').querySelector('[data-space-parents="home"]')!.textContent).toBe('also under Billing')
    await click(document.querySelector('[data-space-crumbs] button[data-space-crumb=""]')!)
    await click(row('billing').querySelector('[data-space-into]')!)
    /* Under Billing by its home path, marked with its home. */
    expect(rowKeys()).toEqual(['billing/invoices', 'auth/signup'])
    expect(row('auth/signup').querySelector('[data-space-parents="listed"]')!.textContent).toBe('home: Auth')
    done()
  })

  test('"Remove from here" unlists it from the space shown only', async () => {
    const done = draw()
    edits.length = 0
    await click(row('billing').querySelector('[data-space-into]')!)
    expect(row('auth/signup').querySelector('[data-space-remove]')).toBeNull()
    await click(row('auth/signup').querySelector('[data-space-unlist]')!)
    expect(edits).toEqual([{ removeParent: { path: ['auth', 'signup'], parent: ['billing'] } }])
    done()
  })

  test('"Also show under…" on the space gone into offers the parents the writer would take', async () => {
    const done = draw()
    edits.length = 0
    await click(row('auth').querySelector('[data-space-into]')!)
    await click(row('auth/login').querySelector('[data-space-into]')!)
    await click(document.querySelector('[data-space-head] [data-space-also]')!)
    const offered = [...document.querySelectorAll('[data-space-also-to]')].map((one) => one.getAttribute('data-space-also-to'))
    expect(offered.sort()).toEqual(['auth/signup', 'billing', 'billing/invoices', 'search'])
    await click(document.querySelector('[data-space-also-to="search"]')!)
    expect(edits).toEqual([{ addParent: { path: ['auth', 'login'], parent: ['search'] } }])
    done()
  })
}
