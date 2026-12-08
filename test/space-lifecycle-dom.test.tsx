import { describe, expect, test } from 'bun:test'
import type { SpaceNode } from 'kehikot-module-protocol'

const TREE: SpaceNode[] = [
  { id: 'auth', name: 'Auth', children: [{ id: 'login', name: 'Login', children: [] }] },
  { id: 'billing', name: 'Billing', children: [] },
]

/*
 * Move to… on the space gone into, and the Set aside list (`SpacePicker.tsx`, `SpaceSetAside.tsx`), in a
 * DOM of its own process (the pattern of `space-finished-dom.test.tsx`).
 */
const inChild = process.env.SPACE_LIFECYCLE_DOM === '1'
const DOM_TESTS = 5

if (!inChild) {
  test('Move to… and Deleted in the picker, rendered in a process of its own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], { env: { ...process.env, SPACE_LIFECYCLE_DOM: '1' }, stdout: 'pipe', stderr: 'pipe' })
    const out = `${run.stdout.toString()}${run.stderr.toString()}`
    if (run.exitCode !== 0) console.error(out)
    expect(run.exitCode).toBe(0)
    expect(out).toMatch(new RegExp(`\\b${DOM_TESTS} pass`))
  }, 60_000)
} else {
  describe('a space’s lifecycle in the picker', async () => {
    const { GlobalRegistrator } = await import('@happy-dom/global-registrator')
    GlobalRegistrator.register()
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const React = await import('react')
    const { createRoot } = await import('react-dom/client')
    const act = React.act
    const { SpacePicker } = await import('../src/canvas/SpacePicker.tsx')
    const { TooltipProvider } = await import('../src/components/ui/tooltip.tsx')
    const { spaceHere } = await import('../src/shared/spaces.ts')
    type Door = import('../src/host/spaceLifeClient.ts').SpaceLifeDoor
    type Deleted = import('../src/host/spaceLifeClient.ts').DeletedSpace
    type Edit = import('../src/canvas/SpacePicker.tsx').SpaceEditAsked
    type Answer = import('../src/canvas/SpacePicker.tsx').SpaceEditAnswer
    globalThis.fetch = (async () => Response.json({ ok: false })) as never

    const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 0))))
    const click = (el: Element) => act(() => void el.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    async function draw(options: { edit?: (edit: Edit) => Answer; deleted?: Deleted[]; door?: Partial<Door> | null; picked?: string[]; tree?: SpaceNode[] }) {
      const host = document.createElement('div')
      document.body.appendChild(host)
      const root = createRoot(host)
      const calls: string[] = []
      const edits: Edit[] = []
      const tree = options.tree ?? TREE
      /* The host's list: what is restored or deleted for good leaves it. */
      let listed = [...(options.deleted ?? [])]
      const drop = (path: readonly string[]) => (listed = listed.filter((one) => one.path.join('/') !== path.join('/')))
      const door: Door | null =
        options.door === null
          ? null
          : {
              deleted: async (project) => (calls.push(`deleted ${project}`), listed),
              purgePreview: async (_project, path) => (calls.push(`preview ${path.join('/')}`), `Deleting ${path.join('/')} permanently takes 3 tracker items. Press again to delete it permanently.`),
              restore: async (_project, path) => (calls.push(`restore ${path.join('/')}`), drop(path), { ok: true, path: [...path] }),
              purge: async (_project, path) => (calls.push(`purge ${path.join('/')}`), drop(path), { ok: true, path: null }),
              ...options.door,
            }
      const picks: string[] = []
      act(() =>
        root.render(
          <TooltipProvider>
            <SpacePicker
              tree={tree}
              here={spaceHere(tree, { epic: 'billing', parts: [] })}
              all={false}
              project={{ id: 1, name: 'Thesis' }}
              onPick={(ids) => picks.push(ids.join('/'))}
              onPickAll={() => picks.push('(root)')}
              onEdit={async (edit) => (edits.push(edit), options.edit ? options.edit(edit) : { outcome: 'changed', why: '', path: null })}
              defaultOpen
              deleting={door}
            />
          </TooltipProvider>,
        ),
      )
      await settle()
      return { calls, edits, picks, done: () => (act(() => root.unmount()), host.remove()) }
    }
    const into = (key: string) => click(document.querySelector(`[data-space-row="${key}"] [data-space-into]`)!)
    const headKey = () => document.querySelector('[data-space-head]')!.getAttribute('data-space-row')

    test('Move to… is on the space gone into only, lists Root and every space not inside it, and moves it with the move writer', async () => {
      const view = await draw({ edit: (edit) => ({ outcome: 'changed', why: '', path: 'move' in edit ? [...edit.move.parent, edit.move.path.at(-1)!] : null }) })
      /* Never on a row among its siblings, nor on Root. */
      expect(document.querySelector('[data-space-move]')).toBeNull()
      into('auth')
      into('auth/login')
      expect(headKey()).toBe('auth/login')
      click(document.querySelector('[data-space-head] [data-space-move]')!)
      const targets = [...document.querySelectorAll('[data-space-move-to]')].map((one) => one.getAttribute('data-space-move-to'))
      expect(targets).toEqual(['', 'billing'])
      expect(document.querySelector('[data-space-move-to=""]')!.textContent).toBe('Root')
      click(document.querySelector('[data-space-move-to="billing"]')!)
      await settle()
      expect(view.edits).toEqual([{ move: { path: ['auth', 'login'], parent: ['billing'] } }])
      /* Nothing was picked: what the project is on is not moved by the list. The targets close. */
      expect(view.picks).toEqual([])
      expect(document.querySelector('[data-space-move-targets]')).toBeNull()
      view.done()
    })

    test('a refused move says why and leaves the list where it was', async () => {
      const view = await draw({ edit: () => ({ outcome: 'declined', why: 'billing already holds a space login.', path: null }) })
      into('auth')
      into('auth/login')
      click(document.querySelector('[data-space-head] [data-space-move]')!)
      click(document.querySelector('[data-space-move-to="billing"]')!)
      await settle()
      expect(document.querySelector('[role="alert"]')!.textContent).toBe('billing already holds a space login.')
      expect(headKey()).toBe('auth/login')
      view.done()
    })

    test('Set aside folds at the foot: Restore is one press, Delete permanently… two, the first saying what goes', async () => {
      const view = await draw({ deleted: [{ path: ['search'], name: 'Search', at: 2, parentGone: false, under: 0 }, { path: ['auth', 'old'], name: 'Old', at: 1, parentGone: false, under: 1 }] })
      const fold = document.querySelector('[data-space-set-aside] button')!
      expect(fold.textContent).toContain('Set aside (2)')
      expect(document.querySelector('[data-space-set-aside-row]')).toBeNull()
      click(fold)
      expect(document.querySelector('[data-space-set-aside-row="search"]')!.getAttribute('data-set-aside')).toBe('deleted')
      click(document.querySelector('[data-space-set-aside-row="search"] [data-space-restore]')!)
      await settle()
      /* Done leaves the list at once. */
      expect(document.querySelector('[data-space-set-aside-row="search"]')).toBeNull()
      click(document.querySelector('[data-space-set-aside-row="auth/old"] [data-space-purge]')!)
      await settle()
      expect(document.querySelector('[data-space-purge-why]')!.textContent).toContain('permanently takes 3 tracker items')
      expect(view.calls).not.toContain('purge auth/old')
      click(document.querySelector('[data-space-set-aside-row="auth/old"] [data-space-purge]')!)
      await settle()
      expect(view.calls.filter((one) => !one.startsWith('deleted'))).toEqual(['restore search', 'preview auth/old', 'purge auth/old'])
      view.done()
    })

    test('each space lists what was set aside under it, at any depth; Root lists all of it', async () => {
      const view = await draw({
        deleted: [
          { path: ['search'], name: 'Search', at: 3, parentGone: false, under: 0 },
          { path: ['auth', 'old'], name: 'Old', at: 2, parentGone: false, under: 0 },
          { path: ['auth', 'login', 'gone'], name: 'Gone', at: 1, parentGone: false, under: 0 },
        ],
      })
      const listed = () => {
        const fold = document.querySelector<HTMLElement>('[data-space-set-aside] button')
        if (!fold) return []
        if (fold.getAttribute('aria-expanded') !== 'true') click(fold)
        return [...document.querySelectorAll('[data-space-set-aside-row]')].map((one) => one.getAttribute('data-space-set-aside-row'))
      }
      expect(listed()).toEqual(['search', 'auth/old', 'auth/login/gone'])
      into('auth')
      expect(listed()).toEqual(['auth/old', 'auth/login/gone'])
      into('auth/login')
      expect(listed()).toEqual(['auth/login/gone'])
      click(document.querySelector('[data-space-crumbs] button[data-space-crumb=""]')!)
      into('billing')
      expect(listed()).toEqual([])
      view.done()
    })

    test('nothing deleted, or no door: no Set aside list; Delete space… asks once with the server’s preview', async () => {
      const none = await draw({ door: null })
      expect(document.querySelector('[data-space-set-aside]')).toBeNull()
      none.done()
      const view = await draw({ edit: (edit) => ('remove' in edit && !edit.remove.confirm ? { outcome: 'confirm', why: 'Filed under Auth: 2 tracker items. Press again to delete it.', path: null } : { outcome: 'changed', why: '', path: null }) })
      expect(document.querySelector('[data-space-set-aside]')).toBeNull()
      into('auth')
      click(document.querySelector('[data-space-head] [data-space-remove]')!)
      await settle()
      expect(document.body.textContent).toContain('Filed under Auth: 2 tracker items.')
      click(document.querySelector('[data-space-head] [data-space-remove]')!)
      await settle()
      expect(view.edits).toEqual([{ remove: { path: ['auth'], confirm: false } }, { remove: { path: ['auth'], confirm: true } }])
      /* Deleted on the person's press, the list goes up to the space it was in at once, whatever the tree says yet. */
      expect(headKey()).toBe('')
      view.done()
    })
  })
}
