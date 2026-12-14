import { afterEach, describe, expect, test } from 'bun:test'

import { NEWS_SAFETY_MS, type SpaceNode } from 'kehikot-module-protocol'

import type { ParentLine, ParentsView } from '../src/shared/orchestrator.ts'

/*
 * Parent spaces on the page (protocol 2.128.0), drawn in a DOM of its own process: Settings › Project, always there
 * (the limits, the depth, the answering switch, off by default; no space is chosen), each space's own switch in its
 * menu in the space picker — Root's by the same rule as any space's, switched on through the header's Start — and the
 * ONE control in a space's header, always there: Plan sub-spaces with none, Organize when they are not one chain,
 * Start sub-spaces while it does not run them, Stop while it does, Organize in a small menu beside those two, the same
 * at Root and at every depth; read again on news, never polled. Its acts are Inbox items, not drawn here. None of it
 * needs a map. Nothing says "orchestrator".
 */
const inChild = process.env.PARENTS_DOM === '1'
const DOM_TESTS = 17

const TREE: SpaceNode[] = [
  { id: 'auth', name: 'Auth', children: [{ id: 'login', name: 'Login', children: [] }, { id: 'store', name: 'Session store', children: [] }] },
  { id: 'ci', name: 'CI', children: [] },
]

function lineOf(over: Partial<ParentLine> = {}): ParentLine {
  return {
    id: 7,
    ids: ['auth'],
    names: ['Auth'],
    shape: 'chain',
    off: false,
    stoppedAt: null,
    live: [{ module: 'stand.one', name: 'One', session: 'c-auth' }],
    conversation: { module: 'stand.one', name: 'One', session: 'c-auth' },
    atWork: 2,
    queued: 0,
    watches: [{ id: 'wabc', about: 'Auth › Login', when: 'done', why: 'release after login', until: '2026-12-05T10:00:00.000Z', log: 3 }],
    ...over,
  }
}

function viewOf(over: Partial<ParentsView> = {}, parents: ParentLine[] = [lineOf({ id: 1, ids: [], names: ['Root'], atWork: 0, watches: [], live: [], conversation: null }), lineOf()]): ParentsView {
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
    const { SubSpaces } = await import('../src/canvas/SubSpaces.tsx')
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
          start: async (_p: number, space: readonly string[]) => (sent.push({ start: space.join('/') }), { ok: true as const, view }),
          stop: async () => ({ ok: true as const, view }),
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

    test('Settings: a limit past its bounds is refused in words and not saved; one inside them is saved as typed (#741)', async () => {
      const { door, sent } = settingsDoor(viewOf())
      mount(<ProjectParents project={PROJECT} door={door} />)
      await settle()
      const input = $('[data-parents-count="atWork"]') as HTMLInputElement
      expect(input.max).toBe('100')
      const enter = async (text: string) => {
        await act(async () => {
          input.focus()
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
          input.dispatchEvent(new Event('input', { bubbles: true }))
        })
        await act(async () => void input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
        await settle()
      }
      await enter('101')
      expect(sent).toEqual([])
      expect(input.value).toBe('3')
      expect($('[data-parents-settings] [role="alert"]')?.textContent).toBe('At work at once: 101 is more than 100, the most Kehikot allows. It is still what it was.')
      await enter('30')
      expect(sent).toEqual([{ atWork: 30 }])
      expect($('[data-parents-settings] [role="alert"]')).toBeNull()
    })

    test('Settings: message limits, each Off or a number with no most; a switch turns one off or back on (#776)', async () => {
      const { door, sent } = settingsDoor(viewOf({ settings: { atWork: 3, startsAnHour: 8, depth: 2, answersForMe: false, messagesPerMinute: 6, messagesPerHour: null } }))
      mount(<ProjectParents project={PROJECT} door={door} />)
      await settle()
      expect(($('[data-message-limit-count="messagesPerMinute"]') as HTMLInputElement).value).toBe('6')
      expect($('[data-message-limit-count="messagesPerHour"]')).toBeNull()
      expect($('[data-message-limit-switch="messagesPerHour"]')?.getAttribute('aria-checked')).toBe('false')
      click($('[data-message-limit-switch="messagesPerMinute"]')!)
      await settle()
      click($('[data-message-limit-switch="messagesPerHour"]')!)
      await settle()
      expect(sent).toEqual([{ messagesPerMinute: null }, { messagesPerHour: 60 }])
      const input = $('[data-message-limit-count="messagesPerMinute"]') as HTMLInputElement | null
      expect(input === null || input.max !== '100').toBe(true)
    })

    test('the space picker: a space with sub-spaces has its switch in its own menu, Root the same as any, and a press switches it', async () => {
      globalThis.fetch = (async () => Response.json({ ok: false })) as never
      const off = lineOf({ id: 7, ids: ['auth'], names: ['Auth'], off: true })
      const { door, sent } = settingsDoor(viewOf({}, [lineOf({ id: 1, ids: [], names: ['Root'], atWork: 0, watches: [], live: [], conversation: null }), off]))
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
      /* Off is the switch; on is the header's Start, the one path. */
      expect(sent).toEqual([{ switch: '', off: true }, { start: 'auth' }])
    })

    for (const at of [
      { ids: [] as string[], name: 'Root', id: 1 },
      { ids: ['auth'], name: 'Auth', id: 7 },
      { ids: ['auth', 'login', 'errors'], name: 'Errors', id: 11 },
    ]) {
      test(`${at.name}: Start sub-spaces while it does not run them, Stop while it does — one control`, async () => {
        const pressed: string[] = []
        const running = lineOf({ id: at.id, ids: at.ids, names: at.ids.length ? ['Auth', at.name].slice(-at.ids.length) : ['Root'], atWork: 1, watches: [] })
        const idle = { ...running, off: true, atWork: 0 }
        let shown = viewOf({}, [idle])
        const door = {
          start: async (_p: number, space: readonly string[]) => (pressed.push(`start ${space.join('/')}`), { ok: true as const, view: viewOf({}, [running]), said: 'Started.' }),
          stop: async (_p: number, parent: number) => (pressed.push(`stop ${parent}`), { ok: true as const, view: viewOf({}, [{ ...running, stoppedAt: Date.now() }]) }),
          ask: async () => ({ ok: false as const, why: '' }),
          cancel: async () => ({ ok: false as const, why: '' }),
        }
        const draw = () => <SubSpaces project={1} space={at.ids} name={at.name} view={shown} onView={(next) => void (shown = next)} door={door} />
        const screen = mount(draw())
        expect(count('[data-sub-spaces]')).toBe(1)
        expect($('[data-sub-spaces]')?.textContent).toBe('Start sub-spaces')
        expect($('[data-sub-spaces]')?.getAttribute('aria-label')).toBe(`Start sub-spaces of ${at.name}`)
        click($('[data-sub-spaces="start"]')!)
        await settle()
        expect(pressed).toEqual([`start ${at.ids.join('/')}`])
        screen.rerender(draw())
        expect($('[data-sub-spaces]')?.textContent).toBe('Stop')
        expect($('[data-sub-spaces-said]')?.textContent).toBe('Started.')
        click($('[data-sub-spaces="stop"]')!)
        await settle()
        expect(pressed.at(-1)).toBe(`stop ${at.id}`)
        screen.rerender(draw())
        expect($('[data-sub-spaces]')?.textContent).toBe('Start sub-spaces')
        /* No "is running its sub-spaces" line, and no log beside it. */
        expect(document.body.textContent).not.toContain('running its sub-spaces')
      })
    }

    test('Stop is never silent: "Stopping…" while in hand, one press sent, and what it came to stands open without a hover', async () => {
      const pressed: number[] = []
      let answer: (got: { ok: true; view: ParentsView; said: string } | { ok: false; why: string }) => void = () => {}
      const running = lineOf({ id: 7, atWork: 1, watches: [] })
      let shown = viewOf({}, [running])
      const door = {
        start: async () => ({ ok: false as const, why: '' }),
        stop: (_p: number, parent: number) => (pressed.push(parent), new Promise<Parameters<typeof answer>[0]>((done) => void (answer = done))),
        ask: async () => ({ ok: false as const, why: '' }),
        cancel: async () => ({ ok: false as const, why: '' }),
      }
      const draw = () => (
        <TooltipProvider>
          <SubSpaces project={1} space={['auth']} name="Auth" view={shown} onView={(next) => void (shown = next)} door={door} />
        </TooltipProvider>
      )
      const screen = mount(draw())
      const button = () => $('[data-sub-spaces]') as HTMLButtonElement
      expect(button().textContent).toBe('Stop')
      click(button())
      await settle()
      /* In hand: it says so, it is busy, and a second press sends nothing on top. */
      expect(button().textContent).toBe('Stopping…')
      expect(button().getAttribute('aria-busy')).toBe('true')
      click(button())
      await settle()
      expect(pressed).toEqual([7])
      /* Refused: the reason stands open in the tooltip, no hover needed, and is an alert. */
      await act(async () => answer({ ok: false, why: 'Only this host’s page may press that.' }))
      await settle()
      expect(button().textContent).toBe('Stop')
      expect($('[data-word="refused"]')?.textContent).toContain('Only this host’s page may press that.')
      expect($('[data-sub-spaces-said]')?.getAttribute('role')).toBe('alert')
      /* Taken: what it came to stands open, then the true state. */
      click(button())
      await settle()
      expect(pressed).toEqual([7, 7])
      await act(async () => answer({ ok: true, view: viewOf({}, [{ ...running, stoppedAt: Date.now(), atWork: 0 }]), said: 'Stopped. Nothing it started was at work.' }))
      await settle()
      expect($('[data-word="noted"]')?.textContent).toContain('Stopped. Nothing it started was at work.')
      screen.rerender(draw())
      expect(button().textContent).toBe('Start sub-spaces')
    })

    test('Start says why it cannot: no conversation there, or Never; nothing before the view is read', async () => {
      const door = { start: async () => ({ ok: false as const, why: '' }), stop: async () => ({ ok: false as const, why: '' }), ask: async () => ({ ok: false as const, why: '' }), cancel: async () => ({ ok: false as const, why: '' }) }
      mount(<SubSpaces project={1} space={['auth']} name="Auth" view={viewOf({}, [lineOf({ live: [], conversation: null, atWork: 0, watches: [] })])} onView={() => {}} door={door} />)
      const start = $('[data-sub-spaces="start"]') as HTMLButtonElement
      expect(start.disabled).toBe(true)
      expect(start.getAttribute('aria-description')).toBe('No conversation in Auth can run its sub-spaces. Start one there first.')
      mounted.forEach((done) => done())
      mount(<SubSpaces project={1} space={['auth']} name="Auth" view={viewOf({ never: true }, [lineOf({ atWork: 0, watches: [], off: true })])} onView={() => {}} door={door} />)
      expect(($('[data-sub-spaces="start"]') as HTMLButtonElement).disabled).toBe(true)
      mounted.forEach((done) => done())
      mount(<SubSpaces project={1} space={['auth']} name="Auth" view={null} onView={() => {}} door={door} />)
      expect(count('[data-sub-spaces]')).toBe(0)
    })

    /* The table the person approved, one rule at Root and at every depth (`subSpacesControl`). */
    for (const at of [
      { ids: [] as string[], name: 'Root', id: 1 },
      { ids: ['auth'], name: 'Auth', id: 7 },
      { ids: ['auth', 'login'], name: 'Login', id: 9 },
    ]) {
      test(`${at.name}: always there — Plan sub-spaces with none, Organize when not one chain, Start, Stop; the small menu beside Start and Stop only`, () => {
        const door = { start: async () => ({ ok: false as const, why: '' }), stop: async () => ({ ok: false as const, why: '' }), ask: async () => ({ ok: false as const, why: '' }), cancel: async () => ({ ok: false as const, why: '' }) }
        const base = lineOf({ id: at.id, ids: at.ids, names: at.ids.length ? [at.name] : ['Root'], atWork: 0, watches: [], off: true })
        const states: [string, ParentLine[], string][] = [
          ['plan', [], 'Plan sub-spaces'],
          ['organize', [{ ...base, shape: 'loose' }], 'Organize'],
          ['start', [base], 'Start sub-spaces'],
          ['stop', [{ ...base, off: false, atWork: 1 }], 'Stop'],
        ]
        for (const [state, parents, word] of states) {
          mount(<SubSpaces project={1} space={at.ids} name={at.name} view={viewOf({}, parents)} onView={() => {}} door={door} />)
          expect([$('[data-sub-spaces]')?.getAttribute('data-sub-spaces'), $('[data-sub-spaces]')?.textContent]).toEqual([state, word])
          expect(count('[data-sub-spaces-menu]')).toBe(state === 'start' || state === 'stop' ? 1 : 0)
          if (state === 'plan') expect($('[data-sub-spaces]')?.getAttribute('aria-label')).toBe(`Plan sub-spaces for ${at.name}`)
          if (state === 'organize') expect($('[data-sub-spaces]')?.getAttribute('aria-description')).toBe(`Ask ${at.name}’s conversation to put its sub-spaces in order as one roadmap. Nothing changes until you say yes.`)
          mounted.forEach((done) => done())
        }
      })
    }

    test('Plan sub-spaces is never silent: "Asking…" while in hand, one press sent, what it came to stands open and is said to a screen reader', async () => {
      const asked: unknown[] = []
      let answer: (got: { ok: true; view: ParentsView; said: string } | { ok: false; why: string }) => void = () => {}
      const door = {
        start: async () => ({ ok: false as const, why: '' }),
        stop: async () => ({ ok: false as const, why: '' }),
        ask: (_p: number, space: readonly string[], kind: string, kehikko: string | null) => (asked.push([space.join('/'), kind, kehikko]), new Promise<Parameters<typeof answer>[0]>((done) => void (answer = done))),
        cancel: async () => ({ ok: false as const, why: '' }),
      }
      mount(
        <TooltipProvider>
          <SubSpaces project={1} space={['ci']} name="CI" kehikko="wide" view={viewOf()} onView={() => {}} door={door} />
        </TooltipProvider>,
      )
      const button = () => $('[data-sub-spaces]') as HTMLButtonElement
      expect(button().textContent).toBe('Plan sub-spaces')
      click(button())
      await settle()
      expect(button().textContent).toBe('Asking…')
      expect(button().getAttribute('aria-busy')).toBe('true')
      click(button())
      await settle()
      expect(asked).toEqual([['ci', 'plan', 'wide']])
      await act(async () => answer({ ok: false, why: 'No agent that can start work is on this kehikko. Add an agent module to it.' }))
      await settle()
      expect(button().textContent).toBe('Plan sub-spaces')
      expect($('[data-word="refused"]')?.textContent).toContain('No agent that can start work is on this kehikko.')
      expect($('[data-sub-spaces-said]')?.getAttribute('role')).toBe('alert')
      click(button())
      await settle()
      await act(async () => answer({ ok: true, view: viewOf(), said: 'Asked. One will propose a shape here and wait for your yes.' }))
      await settle()
      expect(asked.length).toBe(2)
      expect($('[data-word="noted"]')?.textContent).toContain('Asked. One will propose a shape here and wait for your yes.')
      expect([$('[data-sub-spaces-said]')?.getAttribute('role'), $('[data-sub-spaces-said]')?.textContent]).toEqual(['status', 'Asked. One will propose a shape here and wait for your yes.'])
    })

    test('the small menu beside Start and Stop: Organize sub-spaces, at any time, asks the same way', async () => {
      const asked: unknown[] = []
      const door = {
        start: async () => ({ ok: false as const, why: '' }),
        stop: async () => ({ ok: false as const, why: '' }),
        ask: async (_p: number, space: readonly string[], kind: string) => (asked.push([space.join('/'), kind]), { ok: true as const, view: viewOf(), said: 'Asked.' }),
        cancel: async () => ({ ok: false as const, why: '' }),
      }
      for (const running of [false, true]) {
        mount(
          <TooltipProvider>
            <SubSpaces project={1} space={['auth']} name="Auth" view={viewOf({}, [lineOf({ off: !running, atWork: running ? 1 : 0, watches: [] })])} onView={() => {}} door={door} />
          </TooltipProvider>,
        )
        const trigger = $('[data-sub-spaces-menu]')!
        expect(trigger.getAttribute('aria-label')).toBe('More for Auth’s sub-spaces')
        await act(async () => {
          trigger.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
          trigger.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
        })
        await settle()
        const item = $('[data-sub-spaces-item="organize"]') as HTMLElement
        expect(item.textContent).toContain('Organize sub-spaces')
        click(item)
        await settle()
        mounted.forEach((done) => done())
      }
      expect(asked).toEqual([['auth', 'organize'], ['auth', 'organize']])
    })

    for (const at of [
      { ids: [] as string[], name: 'Root' },
      { ids: ['auth', 'login'], name: 'Login' },
    ]) {
      test(`${at.name}: a request in hand, as the server holds it, is "Planning sub-spaces…" with an X that cancels it; then the control is itself again`, async () => {
        const cancelled: string[] = []
        let answer: (got: { ok: true; view: ParentsView; said: string } | { ok: false; why: string }) => void = () => {}
        const planning = viewOf({ planning: [{ space: at.ids, kind: 'plan', at: 1 }] })
        let shown = planning
        const door = {
          start: async () => ({ ok: false as const, why: '' }),
          stop: async () => ({ ok: false as const, why: '' }),
          ask: async () => ({ ok: false as const, why: '' }),
          cancel: (_p: number, space: readonly string[]) => (cancelled.push(space.join('/')), new Promise<Parameters<typeof answer>[0]>((done) => void (answer = done))),
        }
        const draw = () => (
          <TooltipProvider>
            <SubSpaces project={1} space={at.ids} name={at.name} view={shown} onView={(next) => void (shown = next)} door={door} />
          </TooltipProvider>
        )
        const screen = mount(draw())
        const control = $('[data-sub-spaces="planning"]') as HTMLButtonElement
        expect(control.textContent).toBe('Planning sub-spaces…')
        expect(control.getAttribute('aria-label')).toBe(`Planning sub-spaces for ${at.name}…`)
        expect([control.getAttribute('aria-busy'), control.getAttribute('aria-disabled')]).toEqual(['true', 'true'])
        const x = () => $('[data-sub-spaces-cancel]') as HTMLButtonElement
        expect(x().getAttribute('aria-label')).toBe('Cancel planning')
        /* Another space's request is not this one's. */
        shown = viewOf({ planning: [{ space: ['ci'], kind: 'plan', at: 1 }] })
        screen.rerender(draw())
        expect($('[data-sub-spaces-cancel]')).toBeNull()
        shown = planning
        screen.rerender(draw())
        /* Cancel: busy while in hand, one press sent. */
        click(x())
        await settle()
        expect(x().getAttribute('aria-label')).toBe('Cancelling…')
        click(x())
        await settle()
        expect(cancelled).toEqual([at.ids.join('/')])
        await act(async () => answer({ ok: true, view: viewOf({ planning: [] }, []), said: `Cancelled. ${at.name}’s conversation had not read the request yet, so it was taken back.` }))
        await settle()
        screen.rerender(draw())
        expect($('[data-sub-spaces-cancel]')).toBeNull()
        expect($('[data-sub-spaces]')?.textContent).toBe('Plan sub-spaces')
        expect($('[data-word="noted"]')?.textContent).toContain('Cancelled.')
        expect($('[data-sub-spaces-said]')?.textContent).toContain('so it was taken back')
      })
    }

    test('the parents are pushed: read again on the page’s reads’ news, not on the spaces’ news, and one slow safety-net timer', async () => {
      const { useParents } = await import('../src/canvas/SubSpaces.tsx')
      const { announceSpacesChanged } = await import('../src/host/spacesNews.ts')
      const { announceReadsChanged } = await import('../src/host/readsNews.ts')
      let loads = 0
      const door = { load: async () => (loads++, viewOf()) }
      function Probe() {
        useParents(1, door)
        return null
      }
      const intervals: unknown[] = []
      const real = window.setInterval
      const realGlobal = globalThis.setInterval
      window.setInterval = ((...args: Parameters<typeof setInterval>) => (intervals.push(args), real(...args))) as typeof setInterval
      globalThis.setInterval = window.setInterval
      try {
        mount(<Probe />)
        await settle()
        expect(loads).toBe(1)
        /* Protocol 2.179.0: the spaces' news moves the parents' view only through the host's `reads: parents`. */
        act(() => announceSpacesChanged(1))
        await settle()
        expect(loads).toBe(1)
        act(() => announceReadsChanged(1, 'parents'))
        await settle()
        /* Another read's news, or another project's, reads nothing again. */
        act(() => announceReadsChanged(1, 'afters'))
        await settle()
        act(() => announceSpacesChanged(2))
        await settle()
        expect(loads).toBe(2)
        /* Push is never the only way: one timer, on the safety net's slow clock (`followParents`). */
        expect(intervals.map((args) => (args as unknown[])[1])).toEqual([NEWS_SAFETY_MS])
      } finally {
        window.setInterval = real
        globalThis.setInterval = realGlobal
      }
    })
  })
}
