import { afterEach, describe, expect, test } from 'bun:test'
import type { ModuleContext } from 'kehikot-module-protocol'

import type { StepAsked, StepPageRead } from '../src/host/stepRecord.ts'

/*
 * A step's own page (protocol 2.124.0), drawn in a DOM of its own process (the pattern of `spaces-map-dom.test.tsx`):
 * rows as plain text with more a press away, a link through the tracker reading, a Take back as data only, the
 * contributed sections framed on their module's origin, folded over the canvas, and opened from the Map and a jump.
 */
const inChild = process.env.STEP_PAGE_DOM === '1'
const DOM_TESTS = 6

const PAGE: StepPageRead = {
  step: { module: 'kehikot.plans', epic: 'auth', id: 'docs', title: 'Write the docs', n: 3 },
  rows: [
    { id: 'r1', at: '2026-12-04T09:00:00.000Z', by: { module: 'kehikko' }, kind: 'state', text: 'Agent was started on it.' },
    { id: 'r2', at: '2026-12-04T09:30:00.000Z', by: { module: 'kehikot.agent', session: 's1' }, kind: 'said', text: '<b>Not bold</b> https://example.com', more: 'line one\nline two' },
    { id: 'r3', at: '2026-12-04T09:45:00.000Z', by: { module: 'kehikot.agent' }, kind: 'link', text: 'Linked the change', ref: '!81' },
    { id: 'r4', at: '2026-12-04T09:50:00.000Z', by: { module: 'kehikot.agent', person: true }, kind: 'changed', text: 'Ticked Done when', takeBack: { op: 'undo-1' } },
  ],
  earlier: false,
  sections: [
    { module: 'kehikot.plans', id: 'turn', title: 'Whose turn', view: '/app?s=docs' },
    { module: 'kehikot.gone', id: 'links', title: 'Links', view: '/app?s=docs' },
  ],
  links: { '!81': { title: 'Docs for auth', state: 'open' } },
}

const NOW = Date.parse('2026-12-04T10:00:00.000Z')

if (!inChild) {
  test('the step page, rendered in a process of its own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], { env: { ...process.env, STEP_PAGE_DOM: '1' }, stdout: 'pipe', stderr: 'pipe' })
    const out = `${run.stdout.toString()}${run.stderr.toString()}`
    if (run.exitCode !== 0) console.error(out)
    expect(run.exitCode).toBe(0)
    expect(out).toMatch(new RegExp(`\\b${DOM_TESTS} pass`))
  }, 60_000)
} else {
  describe('the step page', async () => {
    const { GlobalRegistrator } = await import('@happy-dom/global-registrator')
    /* A frame's address is checked, never loaded: nothing answers at a test's module origin. */
    GlobalRegistrator.register({ settings: { disableIframePageLoading: true } })
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const React = await import('react')
    const { createRoot } = await import('react-dom/client')
    const act = React.act
    const { StepPage, StepDock } = await import('../src/canvas/StepPage.tsx')
    const { SpacesMap } = await import('../src/canvas/SpacesMap.tsx')
    const { announceStepShown } = await import('../src/host/stepRecord.ts')

    const settle = async () => {
      for (let n = 0; n < 5; n += 1) await act(async () => await new Promise((done) => setTimeout(done, 0)))
    }
    const click = (el: Element | null) => act(() => void el!.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    const $ = (selector: string) => document.querySelector(selector)
    const $$ = (selector: string) => [...document.querySelectorAll(selector)]
    const count = (selector: string) => document.querySelectorAll(selector).length

    const registry = {
      presences: [{ id: 'kehikot.plans', name: 'Plans', condition: 'ready', module: { id: 'kehikot.plans', name: 'Plans', entry: 'http://127.0.0.1:4700/app', declares: { uses: [] }, build: null } }, { id: 'kehikot.agent', name: 'Agent', condition: 'ready' }],
      sweep: { dir: '', rejected: [] },
      protocol: 2,
    } as never
    const context = { content: [] } as unknown as ModuleContext

    const mounted = new Set<() => void>()
    afterEach(() => {
      for (const done of [...mounted]) done()
    })
    function mount(node: React.ReactNode) {
      const host = document.createElement('div')
      document.body.appendChild(host)
      const root = createRoot(host)
      const done = () => {
        if (!mounted.delete(done)) return
        act(() => root.unmount())
        host.remove()
      }
      mounted.add(done)
      act(() => root.render(node))
      return done
    }
    const reads: StepAsked[] = []
    const read = async (_project: number, step: StepAsked) => {
      reads.push(step)
      return PAGE
    }

    test('rows are plain text: who, when, the line; more a press away', async () => {
      mount(<StepPage project={1} step={{ epic: 'auth', module: 'kehikot.plans', id: 'docs' }} registry={registry} theme="light" context={context} canvas={null} read={read} now={() => NOW} />)
      await settle()
      expect($('[data-step-title]')!.textContent).toBe('Step 3: Write the docs')
      expect($$('[data-step-who]').map((one) => one.textContent)).toEqual(['Kehikot', 'Agent', 'Agent', 'You'])
      expect($$('[data-step-when]').map((one) => one.textContent)).toEqual(['1 h ago', '30 min ago', '15 min ago', '10 min ago'])
      const said = $('[data-step-row="r2"] [data-step-text]')!
      expect(said.textContent).toBe('<b>Not bold</b> https://example.com')
      expect(said.querySelector('b')).toBeNull()
      expect(count('[data-step-page] a')).toBe(0)
      expect(count('[data-step-more-text]')).toBe(0)
      await click($('[data-step-row="r2"] [data-step-more]'))
      expect($('[data-step-more-text]')!.textContent).toBe('line one\nline two')
      expect($('[data-step-row="r2"] [data-step-more]')!.getAttribute('aria-expanded')).toBe('true')
    })

    test('a link row through the tracker reading; a Take back is data, never a button', async () => {
      mount(<StepPage project={1} step={{ epic: 'auth', module: 'kehikot.plans', id: 'docs' }} registry={registry} theme="light" context={context} canvas={null} read={read} now={() => NOW} />)
      await settle()
      expect($('[data-step-row="r3"] [data-step-link]')!.textContent).toBe('!81 · Docs for auth · open')
      const back = $('[data-step-row="r4"] [data-step-take-back]')!
      expect(back.getAttribute('data-step-take-back')).toBe('undo-1')
      expect(back.tagName).toBe('SPAN')
      expect(count('[data-step-row="r4"] button')).toBe(0)
    })

    test('sections in their order, each framed on its own module’s origin; one not running says so', async () => {
      mount(<StepPage project={1} step={{ epic: 'auth', module: 'kehikot.plans', id: 'docs' }} registry={registry} theme="light" context={context} canvas={null} read={read} now={() => NOW} />)
      await settle()
      expect($$('[data-step-section]').map((one) => one.getAttribute('data-step-section'))).toEqual(['kehikot.plans turn', 'kehikot.gone links'])
      const frame = $('[data-step-section-frame]') as HTMLIFrameElement
      expect(new URL(frame.getAttribute('src')!).origin).toBe('http://127.0.0.1:4700')
      expect(frame.getAttribute('src')).toContain('s=docs')
      expect(count('[data-step-section="kehikot.gone links"] [data-step-section-missing]')).toBe(1)
      await click($('[data-step-section="kehikot.plans turn"] [data-step-section-fold]'))
      expect(count('[data-step-section-frame]')).toBe(0)
    })

    test('folded, it is one row; unfolded on a press', async () => {
      mount(<StepPage project={1} step={{ epic: 'auth', n: 3 }} folded registry={registry} theme="light" context={context} canvas={null} read={read} now={() => NOW} />)
      await settle()
      expect(count('[data-step-body]')).toBe(0)
      expect($('[data-step-count]')!.textContent).toBe('4 rows')
      expect($('[data-step-fold]')!.getAttribute('aria-expanded')).toBe('false')
      await click($('[data-step-fold]'))
      expect(count('[data-step-row]')).toBe(4)
    })

    test('a jump to a step opens it over the canvas, folded; × closes it; another project takes it away', async () => {
      reads.length = 0
      const done = mount(<StepDock project={1} registry={registry} theme="light" context={context} canvas={null} read={read} />)
      await settle()
      expect(count('[data-step-dock]')).toBe(0)
      act(() => announceStepShown({ project: 1, epic: 'auth', n: 3 }))
      await settle()
      expect(count('[data-step-dock] [data-step-folded]')).toBe(1)
      expect(reads.at(-1)).toEqual({ epic: 'auth', n: 3 })
      await click($('[data-step-close]'))
      expect(count('[data-step-dock]')).toBe(0)
      act(() => announceStepShown({ project: 2, epic: 'auth', n: 1 }))
      await settle()
      expect(count('[data-step-dock]')).toBe(0)
      done()
    })

    test('the Map: a step’s node, even one not started, opens its page in the side panel', async () => {
      reads.length = 0
      mount(
        <SpacesMap
          project={{ id: 1, name: 'Thesis' }}
          only={[['auth']]}
          onClose={() => {}}
          read={async () => ({
            project: 1,
            on: true,
            links: { ok: true },
            unfolded: ['auth'],
            nodes: [{ key: 'auth', path: ['auth'], name: 'Auth', state: 'ready', why: '', children: [{ key: 'auth/~kehikot.plans~docs', path: ['auth', '~kehikot.plans~docs'], name: 'Write the docs', state: 'ready', why: 'Not started.', ghost: true, step: { module: 'kehikot.plans', id: 'docs' }, children: [] }] }],
            edges: [],
          })}
          panel={{ entries: [], registry, theme: 'light', context, canvas: null, kehikkoName: () => null, went: () => {}, openPlace: () => {}, views: new Map() }}
          stepRead={read}
        />,
      )
      await settle()
      await click($('[data-map-node="auth/~kehikot.plans~docs"]'))
      await settle()
      expect(count('[data-map-step-panel] [data-step-page]')).toBe(1)
      expect(count('[data-map-step-panel] [data-step-folded]')).toBe(0)
      expect(count('[data-map-panel]')).toBe(0)
      expect(reads.at(-1)).toEqual({ epic: 'auth', module: 'kehikot.plans', id: 'docs' })
    })
  })
}
