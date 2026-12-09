import { afterEach, describe, expect, test } from 'bun:test'

import type { SpaceNode } from 'kehikot-module-protocol'

import type { ParentLine, ParentsView } from '../src/shared/orchestrator.ts'

/*
 * Parent spaces on the page (protocol 2.128.0), drawn in a DOM of its own process: Settings › Project, always there
 * (the limits, the depth, the answering switch, off by default; no space is chosen), each space's own switch in its
 * menu in the space picker — Root's by the same rule as any space's — and the bar's line with a Log per busy parent,
 * Take back per act (none for an answer), Stop and Resume per parent. None of it needs a map. Nothing says
 * "orchestrator".
 */
const inChild = process.env.PARENTS_DOM === '1'
const DOM_TESTS = 6

const TREE: SpaceNode[] = [
  { id: 'auth', name: 'Auth', children: [{ id: 'login', name: 'Login', children: [] }, { id: 'store', name: 'Session store', children: [] }] },
  { id: 'ci', name: 'CI', children: [] },
]

function lineOf(over: Partial<ParentLine> = {}): ParentLine {
  return {
    id: 7,
    ids: ['auth'],
    names: ['Auth'],
    off: false,
    stoppedAt: null,
    live: [{ module: 'stand.one', name: 'One', session: 'c-auth' }],
    atWork: 2,
    queued: 0,
    watches: [{ id: 'wabc', about: 'Auth › Login', when: 'done', why: 'release after login', until: '2026-12-05T10:00:00.000Z', log: 3 }],
    log: [
      { id: 4, act: 'answer', said: 'Answered a question meant for the person', at: Date.now(), takenBack: null, canTakeBack: false },
      { id: 3, act: 'watch', said: 'Watching Auth › Login: done', at: Date.now(), takenBack: null, canTakeBack: true },
      { id: 2, act: 'link', said: 'Linked Login blocks Store', at: Date.now(), takenBack: null, canTakeBack: true },
      { id: 1, act: 'start', said: 'Started “Login” in Auth › Login with One', at: Date.now(), takenBack: null, canTakeBack: true },
    ],
    ...over,
  }
}

function viewOf(over: Partial<ParentsView> = {}, parents: ParentLine[] = [lineOf({ id: 1, ids: [], names: ['Root'], atWork: 0, watches: [], log: [], live: [] }), lineOf()]): ParentsView {
  return { settings: { atWork: 3, startsAnHour: 8, depth: 2, answersForMe: false }, never: false, parents, ...over }
}

if (!inChild) {
  test('parent spaces’ settings and line, rendered in a process of its own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], { env: { ...process.env, PARENTS_DOM: '1' }, stdout: 'pipe', stderr: 'pipe' })
    const out = `${run.stdout.toString()}${run.stderr.toString()}`
    if (run.exitCode !== 0) console.error(out)
    expect(run.exitCode).toBe(0)
    expect(out).toMatch(new RegExp(`\\b${DOM_TESTS} pass`))
  }, 60_000)
} else {
  describe('parent spaces on the page', async () => {
    const { GlobalRegistrator } = await import('@happy-dom/global-registrator')
    GlobalRegistrator.register()
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const React = await import('react')
    const { createRoot } = await import('react-dom/client')
    const act = React.act
    const { ProjectParents } = await import('../src/canvas/Settings.tsx')
    const { ParentsLine } = await import('../src/canvas/ParentsLine.tsx')
    const { SpacePicker } = await import('../src/canvas/SpacePicker.tsx')
    const { TooltipProvider } = await import('../src/components/ui/tooltip.tsx')

    const settle = async () => {
      for (let n = 0; n < 5; n += 1) await act(async () => await new Promise((done) => setTimeout(done, 0)))
    }
    const click = (el: Element) => act(() => void el.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    const $ = (selector: string) => document.querySelector(selector)
    const count = (selector: string) => document.querySelectorAll(selector).length

    const mounted = new Set<() => void>()
    afterEach(() => {
      for (const done of [...mounted]) done()
    })
    function mount(element: React.ReactElement) {
      const host = document.createElement('div')
      document.body.appendChild(host)
      const root = createRoot(host)
      const done = () => {
        if (!mounted.delete(done)) return
        act(() => root.unmount())
        host.remove()
      }
      mounted.add(done)
      act(() => root.render(element))
      return { done, rerender: (next: React.ReactElement) => act(() => root.render(next)) }
    }

    const PROJECT = { id: 1, name: 'Thesis', git: true, home: false, missing: false }

    function settingsDoor(view: ParentsView) {
      const sent: unknown[] = []
      return {
        sent,
        door: {
          load: async () => view,
          save: async (_p: number, change: unknown) => (sent.push(change), { ok: true as const, view }),
          switch: async (_p: number, space: readonly string[], off: boolean) => (sent.push({ switch: space.join('/'), off }), { ok: true as const, view }),
          stop: async () => ({ ok: true as const, view }),
          resume: async () => ({ ok: true as const, view }),
          takeBack: async () => ({ ok: true as const, view }),
        },
      }
    }

    test('Settings: always there; the limits as numbers, the answering switch off, where each space’s switch is, and what work a space started never does', async () => {
      const { door, sent } = settingsDoor(viewOf())
      mount(<ProjectParents project={PROJECT} door={door} />)
      await settle()
      expect($('[data-parents-settings]')?.textContent).not.toMatch(/orchestrator/i)
      expect((['atWork', 'startsAnHour', 'depth'] as const).map((which) => ($(`[data-parents-count="${which}"]`) as HTMLInputElement).value)).toEqual(['3', '8', '2'])
      expect(($('[data-parents-count="depth"]') as HTMLInputElement).max).toBe('3')
      expect($('[data-parents-answers] [role="switch"]')?.getAttribute('aria-checked')).toBe('false')
      expect($('[data-parents-never]')?.textContent).toContain('which only you answer')
      expect($('[data-parents-switch-where]')?.textContent).toContain('own menu in the space picker')
      expect(count('[data-parents-root]')).toBe(0)
      click($('[data-parents-answers] [role="switch"]')!)
      await settle()
      expect(sent).toEqual([{ answersForMe: true }])
      expect(count('select')).toBe(0)
    })

    test('the space picker: a space with sub-spaces has its switch in its own menu, Root the same as any, and a press switches it', async () => {
      globalThis.fetch = (async () => Response.json({ ok: false })) as never
      const off = lineOf({ id: 7, ids: ['auth'], names: ['Auth'], off: true })
      const { door, sent } = settingsDoor(viewOf({}, [lineOf({ id: 1, ids: [], names: ['Root'], atWork: 0, watches: [], log: [], live: [] }), off]))
      mount(
        <TooltipProvider>
          <SpacePicker tree={TREE} here={null} all project={{ id: 1, name: 'Thesis' }} onPick={() => {}} onPickAll={() => {}} onEdit={null} defaultOpen parents={door} />
        </TooltipProvider>,
      )
      await settle()
      const root = $('[data-space-row=""] [data-space-parent]')!
      expect([root.getAttribute('aria-label'), root.getAttribute('aria-checked')]).toEqual(['Root: runs its sub-spaces', 'true'])
      /* Only on the space gone into: a child row carries none. */
      expect(count('[data-space-row="auth"] [data-space-parent]')).toBe(0)
      click(root)
      await settle()
      click($('[data-space-row="auth"] [data-space-into]')!)
      await settle()
      const auth = $('[data-space-row="auth"] [data-space-parent]')!
      expect([auth.getAttribute('aria-label'), auth.getAttribute('aria-checked')]).toEqual(['Auth: runs its sub-spaces', 'false'])
      expect(auth.getAttribute('aria-description')).toBe('Auth does not run its sub-spaces: its conversation is an ordinary one, and its sub-spaces work with you directly.')
      click(auth)
      await settle()
      expect(sent).toEqual([{ switch: '', off: true }, { switch: 'auth', off: false }])
    })

    test('the line: a space running its sub-spaces, its counts, its Log with Take back per act but an answer, and Stop', async () => {
      const pressed: string[] = []
      const view = viewOf()
      const door = {
        stop: async (_p: number, parent: number) => (pressed.push(`stop ${parent}`), { ok: true as const, view: viewOf({}, [lineOf({ stoppedAt: Date.now() })]) }),
        resume: async (_p: number, parent: number) => (pressed.push(`resume ${parent}`), { ok: true as const, view }),
        takeBack: async (_p: number, parent: number, id: number) => (pressed.push(`take-back ${parent} ${id}`), { ok: true as const, view, said: 'The link was removed.' }),
      }
      let shown = view
      const screen = mount(<ParentsLine project={1} view={shown} onView={(next) => void (shown = next)} door={door} />)
      expect($('[data-parents-said]')?.textContent).toBe('Auth is running its sub-spaces · 2 at work · 1 watch')
      click($('[data-parents-log-button]')!)
      await settle()
      expect(count('[data-parent-act]')).toBe(4)
      expect(count('[data-take-back]')).toBe(3)
      expect($('[data-parent-act="4"] [data-take-back]')).toBeNull()
      expect($('[data-parent-act="4"]')?.textContent).toContain('an answer cannot be taken back')
      expect($('[data-parent-log="auth"]')?.textContent).toContain('One c-auth')
      click($('[data-take-back="2"]')!)
      await settle()
      expect(pressed).toEqual(['take-back 7 2'])
      click($('[data-parents-line] > [data-parents-stop="auth"]')!)
      await settle()
      expect(pressed.at(-1)).toBe('stop 7')
      screen.rerender(<ParentsLine project={1} view={shown} onView={(next) => void (shown = next)} door={door} />)
      expect($('[data-parents-said]')?.textContent).toBe('Auth’s sub-spaces are stopped · 2 at work · 1 watch')
      click($('[data-parents-line] > [data-parents-resume="auth"]')!)
      await settle()
      expect(pressed.at(-1)).toBe('resume 7')
    })

    test('the line: several busy spaces fold into a count, each with its own Log and Stop', async () => {
      const pressed: string[] = []
      const view = viewOf({}, [lineOf(), lineOf({ id: 9, ids: ['ci'], names: ['CI'], watches: [], log: [] })])
      const door = {
        stop: async (_p: number, parent: number) => (pressed.push(`stop ${parent}`), { ok: true as const, view }),
        resume: async () => ({ ok: true as const, view }),
        takeBack: async () => ({ ok: true as const, view }),
      }
      mount(<ParentsLine project={1} view={view} onView={() => {}} door={door} />)
      expect($('[data-parents-said]')?.textContent).toBe('2 spaces are running their sub-spaces')
      expect(count('[data-parents-line] > [data-parents-stop]')).toBe(0)
      click($('[data-parents-log-button]')!)
      await settle()
      expect(count('[data-parent-log]')).toBe(2)
      click($('[data-parent-log="ci"] [data-parents-stop="ci"]')!)
      await settle()
      expect(pressed).toEqual(['stop 9'])
    })

    test('after Stop the line says, in words, what could not be stopped and that it is held', async () => {
      const words = 'Stopped. One run could not be stopped by its module; Kehikot holds it apart: nothing reaches it or comes from it, and its acting calls are refused. Start 4: One can’t stop a run yet.'
      const door = {
        stop: async () => ({ ok: true as const, view: viewOf({}, [lineOf({ stoppedAt: Date.now() })]), said: words }),
        resume: async () => ({ ok: true as const, view: viewOf() }),
        takeBack: async () => ({ ok: false as const, why: '' }),
      }
      let shown = viewOf()
      const screen = mount(<ParentsLine project={1} view={shown} onView={(next) => void (shown = next)} door={door} />)
      click($('[data-parents-line] > [data-parents-stop="auth"]')!)
      await settle()
      screen.rerender(<ParentsLine project={1} view={shown} onView={(next) => void (shown = next)} door={door} />)
      expect($('[data-parents-stop-said]')?.textContent).toBe(words)
      expect($('[data-parents-stop-said]')?.getAttribute('title')).toBe(words)
    })

    test('the line: nothing is drawn with no space at work', () => {
      const door = { stop: async () => ({ ok: false as const, why: '' }), resume: async () => ({ ok: false as const, why: '' }), takeBack: async () => ({ ok: false as const, why: '' }) }
      mount(<ParentsLine project={1} view={viewOf({}, [lineOf({ atWork: 0, watches: [] })])} onView={() => {}} door={door} />)
      mount(<ParentsLine project={1} view={viewOf({}, [lineOf({ id: null })])} onView={() => {}} door={door} />)
      mount(<ParentsLine project={1} view={null} onView={() => {}} door={door} />)
      expect(count('[data-parents-line]')).toBe(0)
    })
  })
}
