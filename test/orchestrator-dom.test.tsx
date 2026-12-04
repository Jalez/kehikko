import { afterEach, describe, expect, test } from 'bun:test'

import type { OrchestratorView } from '../src/shared/orchestrator.ts'

/*
 * The project orchestrator on the page (protocol 2.122.0), drawn in a DOM of its own process (the pattern of
 * `spaces-map-dom.test.tsx`): Settings › Project under Map and flows (the space picker, the limits, the depth, the
 * answering switch, off by default, and nothing without the Map), and the bar's line with its Log, Take back per act
 * (none for an answer), Stop and Resume.
 */
const inChild = process.env.ORCHESTRATOR_DOM === '1'
const DOM_TESTS = 8

function viewOf(over: Partial<OrchestratorView> = {}): OrchestratorView {
  return {
    mapOn: true,
    space: { ids: ['orch'], names: ['Project orchestrator'] },
    settings: { atWork: 3, startsAnHour: 8, depth: 2, answersForMe: false },
    bound: { module: 'stand.one', name: 'One', session: 'c-orch' },
    starting: false,
    on: true,
    stoppedAt: null,
    atWork: 2,
    watches: [{ id: 'wabc', about: 'CI', when: 'done', why: 'release after CI', until: '2026-12-05T10:00:00.000Z', log: 3 }],
    queued: 0,
    log: [
      { id: 4, act: 'answer', said: 'Answered a question meant for the person', at: Date.now(), takenBack: null, canTakeBack: false },
      { id: 3, act: 'watch', said: 'Watching CI: done', at: Date.now(), takenBack: null, canTakeBack: true },
      { id: 2, act: 'link', said: 'Linked Auth blocks CI', at: Date.now(), takenBack: null, canTakeBack: true },
      { id: 1, act: 'start', said: 'Started “Auth work” in Auth with One', at: Date.now(), takenBack: null, canTakeBack: true },
    ],
    spaces: [
      { ids: ['orch'], names: ['Project orchestrator'] },
      { ids: ['auth'], names: ['Auth'] },
      { ids: ['auth', 'login'], names: ['Auth', 'Login'] },
    ],
    never: false,
    orchestrating: [{ ids: ['auth'], names: ['Auth'], by: 'orchestrator' }],
    ...over,
  }
}

if (!inChild) {
  test('the orchestrator’s settings and line, rendered in a process of its own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], { env: { ...process.env, ORCHESTRATOR_DOM: '1' }, stdout: 'pipe', stderr: 'pipe' })
    const out = `${run.stdout.toString()}${run.stderr.toString()}`
    if (run.exitCode !== 0) console.error(out)
    expect(run.exitCode).toBe(0)
    expect(out).toMatch(new RegExp(`\\b${DOM_TESTS} pass`))
  }, 60_000)
} else {
  describe('the orchestrator on the page', async () => {
    const { GlobalRegistrator } = await import('@happy-dom/global-registrator')
    GlobalRegistrator.register()
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const React = await import('react')
    const { createRoot } = await import('react-dom/client')
    const act = React.act
    const { ProjectOrchestrator } = await import('../src/canvas/Settings.tsx')
    const { OrchestratorLine } = await import('../src/canvas/OrchestratorLine.tsx')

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

    function settingsDoor(view: OrchestratorView) {
      const saved: unknown[] = []
      const bound: string[] = []
      return {
        saved,
        bound,
        door: {
          load: async () => view,
          save: async (_p: number, change: unknown) => {
            saved.push(change)
            return { ok: true as const, view }
          },
          bind: async (_p: number, how: 'newest' | 'start') => {
            bound.push(how)
            return { ok: true as const, view }
          },
          stop: async () => ({ ok: true as const, view }),
          resume: async () => ({ ok: true as const, view }),
          takeBack: async () => ({ ok: true as const, view }),
          orchestrating: async (_p: number, space: readonly string[], on: boolean) => {
            saved.push({ orchestrating: space.join('/'), on })
            return { ok: true as const, view }
          },
        },
      }
    }

    test('Settings: each top-level space has the person’s switch for its own orchestrating, and a press is sent (host E)', async () => {
      const { door, saved } = settingsDoor(viewOf())
      mount(<ProjectOrchestrator project={PROJECT} mapOn door={door} />)
      await settle()
      expect([...document.querySelectorAll('[data-orchestrating-space]')].map((one) => one.getAttribute('data-orchestrating-space'))).toEqual(['orch', 'auth'])
      expect($('[data-orchestrating-space="auth"] [role="switch"]')?.getAttribute('aria-checked')).toBe('true')
      expect($('[data-orchestrating-space="auth"]')?.textContent).toContain('Turned on by the orchestrator')
      expect($('[data-orchestrating-space="orch"] [role="switch"]')?.getAttribute('aria-checked')).toBe('false')
      click($('[data-orchestrating-space="auth"] [role="switch"]')!)
      await settle()
      expect(saved).toEqual([{ orchestrating: 'auth', on: false }])
    })

    test('Settings: nothing to choose while Map and flows is off', async () => {
      const { door } = settingsDoor(viewOf())
      mount(<ProjectOrchestrator project={PROJECT} mapOn={false} door={door} />)
      await settle()
      expect($('[data-orchestrator-needs-map]')?.textContent).toBe('The orchestrator needs Map and flows on in this project.')
      expect(count('[data-orchestrator-space]')).toBe(0)
    })

    test('Settings: the space picker lists every space, and a choice is sent', async () => {
      const { door, saved } = settingsDoor(viewOf())
      mount(<ProjectOrchestrator project={PROJECT} mapOn door={door} />)
      await settle()
      const select = $('[data-orchestrator-space]') as HTMLSelectElement
      expect([...select.options].map((one) => one.textContent)).toEqual(['None', 'Project orchestrator', 'Auth', 'Auth › Login'])
      expect(select.value).toBe('orch')
      act(() => {
        select.value = 'auth/login'
        select.dispatchEvent(new Event('change', { bubbles: true }))
      })
      await settle()
      expect(saved).toEqual([{ space: ['auth', 'login'] }])
      expect($('[data-orchestrator-binding]')?.textContent).toContain('Bound: a conversation of One (c-orch).')
    })

    test('Settings: the limits and depth as numbers, the answering switch off, and what it never does', async () => {
      const { door } = settingsDoor(viewOf())
      mount(<ProjectOrchestrator project={PROJECT} mapOn door={door} />)
      await settle()
      expect((['atWork', 'startsAnHour', 'depth'] as const).map((which) => ($(`[data-orchestrator-count="${which}"]`) as HTMLInputElement).value)).toEqual(['3', '8', '2'])
      expect(($('[data-orchestrator-count="atWork"]') as HTMLInputElement).max).toBe('10')
      expect(($('[data-orchestrator-count="startsAnHour"]') as HTMLInputElement).max).toBe('30')
      expect(($('[data-orchestrator-count="depth"]') as HTMLInputElement).max).toBe('3')
      expect($('[data-orchestrator-answers] [role="switch"]')?.getAttribute('aria-checked')).toBe('false')
      expect($('[data-orchestrator-never]')?.textContent).toContain('which only you answer')
    })

    test('Settings: unbound, Start one is offered and pressed', async () => {
      const { door, bound } = settingsDoor(viewOf({ bound: null }))
      mount(<ProjectOrchestrator project={PROJECT} mapOn door={door} />)
      await settle()
      click($('[data-orchestrator-bind="start"]')!)
      await settle()
      expect(bound).toEqual(['start'])
    })

    test('the line: running things, its counts, its Log with Take back per act but an answer, and Stop', async () => {
      const pressed: string[] = []
      const view = viewOf()
      const door = {
        stop: async () => (pressed.push('stop'), { ok: true as const, view: viewOf({ stoppedAt: Date.now(), on: false }) }),
        resume: async () => (pressed.push('resume'), { ok: true as const, view }),
        takeBack: async (_p: number, id: number) => (pressed.push(`take-back ${id}`), { ok: true as const, view, said: 'The link was removed.' }),
      }
      let shown = view
      const screen = mount(<OrchestratorLine project={1} view={shown} onView={(next) => void (shown = next)} door={door} />)
      expect($('[data-orchestrator-said]')?.textContent).toBe('Orchestrator is running things · 2 at work · 1 watch')
      click($('[data-orchestrator-log-button]')!)
      await settle()
      expect(count('[data-orchestrator-act]')).toBe(4)
      expect(count('[data-take-back]')).toBe(3)
      expect($('[data-orchestrator-act="4"] [data-take-back]')).toBeNull()
      expect($('[data-orchestrator-act="4"]')?.textContent).toContain('an answer cannot be taken back')
      click($('[data-take-back="2"]')!)
      await settle()
      expect(pressed).toEqual(['take-back 2'])
      click($('[data-orchestrator-stop]')!)
      await settle()
      expect(pressed).toEqual(['take-back 2', 'stop'])
      screen.rerender(<OrchestratorLine project={1} view={shown} onView={(next) => void (shown = next)} door={door} />)
      expect($('[data-orchestrator-said]')?.textContent).toBe('Orchestrator stopped · 2 at work · 1 watch')
      expect(count('[data-orchestrator-stop]')).toBe(0)
      click($('[data-orchestrator-resume]')!)
      await settle()
      expect(pressed.at(-1)).toBe('resume')
    })

    test('after Stop the line says, in words, what could not be stopped and that it is held (host slice H3)', async () => {
      const words = 'Stopped. One run could not be stopped by its module; Kehikot holds it apart: nothing reaches it or comes from it, and its acting calls are refused. Start 4: One can’t stop a run yet.'
      const door = {
        stop: async () => ({ ok: true as const, view: viewOf({ stoppedAt: Date.now(), on: false }), said: words }),
        resume: async () => ({ ok: true as const, view: viewOf() }),
        takeBack: async () => ({ ok: false as const, why: '' }),
      }
      let shown = viewOf()
      const screen = mount(<OrchestratorLine project={1} view={shown} onView={(next) => void (shown = next)} door={door} />)
      click($('[data-orchestrator-stop]')!)
      await settle()
      screen.rerender(<OrchestratorLine project={1} view={shown} onView={(next) => void (shown = next)} door={door} />)
      expect($('[data-orchestrator-said]')?.textContent).toBe('Orchestrator stopped · 2 at work · 1 watch')
      expect($('[data-orchestrator-stop-said]')?.textContent).toBe(words)
      expect($('[data-orchestrator-stop-said]')?.getAttribute('title')).toBe(words)
      click($('[data-orchestrator-resume]')!)
      await settle()
      screen.rerender(<OrchestratorLine project={1} view={shown} onView={(next) => void (shown = next)} door={door} />)
      expect($('[data-orchestrator-said]')?.textContent).toBe('Orchestrator is running things · 2 at work · 1 watch')
      expect($('[data-orchestrator-stop-said]')).toBeNull()
    })

    test('the line: nothing is drawn with no orchestrator, or with Map and flows off', () => {
      const door = { stop: async () => ({ ok: false as const, why: '' }), resume: async () => ({ ok: false as const, why: '' }), takeBack: async () => ({ ok: false as const, why: '' }) }
      mount(<OrchestratorLine project={1} view={viewOf({ space: null })} onView={() => {}} door={door} />)
      mount(<OrchestratorLine project={1} view={viewOf({ mapOn: false })} onView={() => {}} door={door} />)
      mount(<OrchestratorLine project={1} view={null} onView={() => {}} door={door} />)
      expect(count('[data-orchestrator-line]')).toBe(0)
    })
  })
}
