import { describe, expect, test } from 'bun:test'
import type { SpaceNode } from 'kehikot-module-protocol'

import { joinCheckouts, type CheckoutGit, type Checkouts } from '../src/shared/checkouts.ts'

/*
 * The checkouts in the space picker's list (`SpaceCheckouts.tsx`), opened in a DOM of its own process
 * (the pattern of `space-picker-dom.test.tsx`).
 */

const TREE: SpaceNode[] = [
  { id: 'auth', name: 'Auth', children: [{ id: 'login', name: 'Login', children: [] }, { id: 'copy', name: 'Copy', children: [] }] },
  { id: 'billing', name: 'Billing', children: [] },
  { id: 'search', name: 'Search', children: [{ id: 'index', name: 'Index', children: [] }] },
]
const LONG = `feat/${'very-long-'.repeat(15)}name`
const HOSTILE = '<img src=x onerror=alert(1)> https://example.com'

const tree = (folder: string, branch: string | null, more: Partial<CheckoutGit> = {}): CheckoutGit => ({ folder, branch, main: false, bare: false, head: '1234567890', locked: null, gone: false, ...more })
const change = (n: number, branch: string, spaces: string[], state = 'open') => ({ host: 'h', repo: 'a/b', ref: `gh#${n}`, number: n, state, branch, spaces })
const ALL: Checkouts = joinCheckouts({
  project: '/p',
  own: '/p',
  repositories: [{
    name: 'p',
    key: '.',
    remotes: [{ host: 'h', repo: 'a/b' }],
    worktrees: [tree('/p', 'main', { main: true }), tree('/p/a', LONG), tree('/p/l1', 'l1'), tree('/p/l2', 'l2'), tree('/p/i', 'index'), tree(`/x/${HOSTILE}`, HOSTILE, { locked: 'by hand' }), tree('/p/g', null, { gone: true })],
  }],
  owned: [
    { space: 'auth', repository: '.', folder: '/p/a', branch: LONG },
    { space: 'auth/login', repository: '.', folder: '/p/l1', branch: 'l1' },
    { space: 'search/index', repository: '.', folder: '/p/i', branch: 'index' },
  ],
  /* l2 is a checkout somebody made, on the branch of a change Login holds: not Login's own. */
  changes: [change(1, LONG, ['auth']), change(2, 'l1', ['auth/login']), change(3, 'l2', ['auth/login'], 'merged'), change(4, 'index', ['search/index'])],
  sessions: [{ key: 's', folders: ['/p/l1'], space: null }],
})

const inChild = process.env.SPACE_CHECKOUTS_DOM === '1'
const DOM_TESTS = 9

if (!inChild) {
  test('the checkouts in the picker’s list, rendered in a process of its own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], { env: { ...process.env, SPACE_CHECKOUTS_DOM: '1' }, stdout: 'pipe', stderr: 'pipe' })
    const out = `${run.stdout.toString()}${run.stderr.toString()}`
    if (run.exitCode !== 0) console.error(out)
    expect(run.exitCode).toBe(0)
    expect(out).toMatch(new RegExp(`\\b${DOM_TESTS} pass`))
  }, 60_000)
} else {
  describe('the checkouts in the list', async () => {
    const { GlobalRegistrator } = await import('@happy-dom/global-registrator')
    GlobalRegistrator.register()
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const React = await import('react')
    const { createRoot } = await import('react-dom/client')
    const act = React.act
    const { SpacePicker } = await import('../src/canvas/SpacePicker.tsx')
    const { TooltipProvider } = await import('../src/components/ui/tooltip.tsx')
    const { spaceHere } = await import('../src/shared/spaces.ts')
    globalThis.fetch = (async () => Response.json({ ok: false })) as never

    let projects = 100
    interface Reading {
      project: number
      signal: AbortSignal
      answer(all: Checkouts | null): Promise<void>
      fail(): Promise<void>
    }
    function draw(opts: { project?: number; tree?: SpaceNode[]; none?: boolean } = {}) {
      const reads: Reading[] = []
      const picks: string[][] = []
      const read = (project: number, signal: AbortSignal) =>
        new Promise<Checkouts | null>((done, failed) => {
          reads.push({
            project,
            signal,
            answer: (all) => act(async () => void done(all)),
            fail: () => act(async () => void failed(new Error('no'))),
          })
        })
      const host = document.createElement('div')
      document.body.appendChild(host)
      const root = createRoot(host)
      const id = opts.project ?? projects++
      const spaces = opts.tree ?? TREE
      act(() =>
        root.render(
          <TooltipProvider>
            <SpacePicker tree={spaces} here={spaceHere(spaces, { epic: 'auth', parts: [] })} all={false} project={{ id, name: 'P' }} onPick={(ids) => picks.push(ids)} onPickAll={() => {}} onEdit={null} defaultOpen readCheckouts={opts.none ? null : read} checkoutsEvery={40} />
          </TooltipProvider>,
        ),
      )
      return {
        id,
        reads,
        picks,
        done: () => {
          act(() => root.unmount())
          host.remove()
        },
      }
    }
    const row = (key: string) => document.querySelector(`[data-space-row="${key}"]`)!
    const line = (key: string) => row(key)?.querySelector('[data-space-checkouts]')?.textContent ?? null
    const rowKeys = () => [...document.querySelectorAll('[role="option"][data-space-row]:not([data-space-head])')].map((one) => one.getAttribute('data-space-row'))
    const loose = () => document.querySelector('[data-loose-checkouts]')
    const click = (el: Element) => act(() => void el.dispatchEvent(new MouseEvent('click', { bubbles: true })))

    test('the list is there before git answers, and the rows are the same rows after', async () => {
      const view = draw()
      expect(rowKeys()).toEqual(['auth', 'billing', 'search'])
      expect(loose()).toBeNull()
      const before = ['auth', 'billing', 'search'].map(row)
      expect(view.reads.map((one) => one.project)).toEqual([view.id])
      await view.reads[0]!.answer(ALL)
      expect(['auth', 'billing', 'search'].map(row)).toEqual(before)
      /* Nothing came between two rows or above the list: each line is inside its row, the rest is the last thing. */
      expect([...document.querySelectorAll('[data-space-checkouts]')].every((one) => one.closest('[role="option"][data-space-row]'))).toBe(true)
      expect(document.querySelector('[data-space-picker]')!.lastElementChild).toBe(loose())
      view.done()
    })

    test('a row says its own checkout, or what is inside it; gone into, each child its own', async () => {
      const view = draw()
      await view.reads[0]!.answer(ALL)
      expect(line('auth')).toBe(`${LONG} · gh#1 open`)
      expect(line('billing')).toBeNull()
      expect(line('search')).toBe('1 checkout inside')
      click(row('search').querySelector('[data-space-into]')!)
      expect(line('search/index')).toBe('index · gh#4 open')
      click(document.querySelector('[data-space-crumbs] button[data-space-crumb=""]')!)
      click(row('auth').querySelector('[data-space-into]')!)
      expect(line('auth/login')).toBe('l1 · gh#2 open · 1 agent')
      /* The space gone into says its own on its row at the top, as it did among its siblings. */
      expect(line('auth')).toBe(`${LONG} · gh#1 open`)
      view.done()
    })

    test('a screen reader hears the line in the row’s name and the whole of its own checkout in its description', async () => {
      const view = draw()
      await view.reads[0]!.answer(ALL)
      /* A row with none is described by what it was. */
      expect(row('billing').getAttribute('aria-describedby') ?? '').not.toContain('checkouts')
      click(row('auth').querySelector('[data-space-into]')!)
      const login = row('auth/login')
      const ids = login.getAttribute('aria-describedby')!.split(' ')
      const said = ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ')
      expect(said).toContain('l1 · l1 · gh#2 open · 1 agent in it')
      expect(said).not.toContain('l2')
      expect(login.querySelector('[data-space-checkouts]')!.getAttribute('title')).toBe('l1 · l1 · gh#2 open · 1 agent in it')
      view.done()
    })

    test('the rest is counted at the foot and one press shows it, in words and as text', async () => {
      const view = draw()
      await view.reads[0]!.answer(ALL)
      const button = loose()!.querySelector('button')!
      expect(button.textContent).toBe('Other checkouts (3): git checkouts of this project that are no space’s own')
      expect(document.body.textContent).not.toContain('Not in a space')
      expect(button.getAttribute('aria-expanded')).toBe('false')
      click(button)
      expect(button.getAttribute('aria-expanded')).toBe('true')
      const list = document.getElementById('loose-checkouts')!
      expect(list.getAttribute('tabindex')).toBe('0')
      expect(list.getAttribute('aria-label')).toBeTruthy()
      expect([...list.querySelectorAll('li')].map((one) => one.textContent)).toEqual(['l2l2gh#3 merged · about Auth › Login', `${HOSTILE}/x/${HOSTILE}locked: by hand · outside the project`, 'no branch (at 1234567)gits folder is not there'])
      expect(list.querySelector('img, a, button, input')).toBeNull()
      expect(view.picks).toEqual([])
      view.done()
    })

    test('nothing in it acts: no button but the one that opens the list', async () => {
      const view = draw()
      await view.reads[0]!.answer(ALL)
      click(loose()!.querySelector('button')!)
      expect(loose()!.querySelectorAll('button, a, input').length).toBe(1)
      expect(document.querySelectorAll('[data-space-checkouts] button, [data-space-checkouts] a').length).toBe(0)
      view.done()
    })

    test('a project with no repository, a host that does not answer and a picker that reads none: as before', async () => {
      const view = draw()
      await view.reads[0]!.answer(null)
      expect(document.querySelector('[data-space-checkouts], [data-loose-checkouts]')).toBeNull()
      view.done()
      const failed = draw()
      await failed.reads[0]!.fail()
      expect(document.querySelector('[data-space-checkouts], [data-loose-checkouts]')).toBeNull()
      failed.done()
      const none = draw({ none: true })
      expect(none.reads).toHaveLength(0)
      none.done()
    })

    test('git that did not answer is said, not taken for none', async () => {
      const view = draw()
      await view.reads[0]!.answer({ checkouts: [], spaces: {}, loose: [], unread: 2 })
      expect(loose()!.textContent).toContain('Git did not answer for 2 repositories')
      expect(loose()!.querySelector('button')).toBeNull()
      view.done()
    })

    test('opened again it starts from what was last said; closed, nothing is read and a read under way is dropped', async () => {
      const first = draw()
      await first.reads[0]!.answer(ALL)
      await act(() => new Promise((done) => setTimeout(done, 60)))
      /* Read again while it is open, one at a time. */
      expect(first.reads).toHaveLength(2)
      await act(() => new Promise((done) => setTimeout(done, 90)))
      expect(first.reads).toHaveLength(2)
      first.done()
      expect(first.reads[1]!.signal.aborted).toBe(true)
      const again = draw({ project: first.id })
      expect(line('auth')).toBe(`${LONG} · gh#1 open`)
      again.done()
      const other = draw()
      expect(line('auth')).toBeNull()
      other.done()
    })

    test('2000 spaces and 100 checkouts: every row is there, and only those with a checkout say one', async () => {
      const many: SpaceNode[] = Array.from({ length: 2000 }, (_one, i) => ({ id: i === 0 ? 'auth' : `s${i}`, name: `Space ${i}`, children: [] }))
      const all = joinCheckouts({
        project: '/p', own: '/p', sessions: [],
        repositories: [{ name: 'p', key: '.', remotes: [{ host: 'h', repo: 'a/b' }], worktrees: Array.from({ length: 100 }, (_one, i) => tree(`/p/w${i}`, `b${i}`)) }],
        owned: Array.from({ length: 60 }, (_one, i) => ({ space: `s${i + 1}`, repository: '.', folder: `/p/w${i}`, branch: `b${i}` })),
        changes: Array.from({ length: 60 }, (_one, i) => change(i, `b${i}`, [`s${i + 1}`])),
      })
      const view = draw({ tree: many })
      expect(rowKeys()).toHaveLength(2000)
      const began = performance.now()
      await view.reads[0]!.answer(all)
      console.log(`checkouts drawn into 2000 rows in ${Math.round(performance.now() - began)} ms`)
      expect(document.querySelectorAll('[data-space-checkouts]')).toHaveLength(60)
      expect(loose()!.textContent).toContain('Other checkouts (40)')
      view.done()
    }, 30_000)
  })
}
