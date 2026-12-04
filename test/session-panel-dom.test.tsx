import { afterEach, describe, expect, test } from 'bun:test'
import { MESSAGE, PROTOCOL } from 'kehikot-module-protocol'

import type { Entry } from '../src/shared/inbox.ts'
import type { AgentView } from '../src/host/sessionPanel.ts'

/*
 * The Spaces Map's side panel (protocol 2.121.0), drawn in a DOM of its own process (the pattern of
 * `spaces-map-dom.test.tsx`): a framed view greeted as a real protocol conversation, `kehikot.opened` with `go` sent
 * once it answered, and only the entries captured as it was framed put away once it landed; the list with its
 * activity text and never the conversation's; 1 of N; the fallback line for a module older than the contract; and
 * Go to it opening the map on its node with the panel framing that session.
 */
const inChild = process.env.SESSION_PANEL_DOM === '1'
const DOM_TESTS = 9

let n = 0
function entry(over: Partial<Entry> = {}): Entry {
  n += 1
  return {
    module: 'kehikot.a',
    name: 'A',
    id: `item-${n}`,
    state: 'working',
    label: `doing ${n}`,
    place: { epic: 'auth', parts: [], space: ['auth', 'login'], kehikko: 'dev' },
    priority: 'normal',
    refs: [],
    session: 's1',
    entered: 1000 + n,
    opened: 1000 + n,
    closed: null,
    how: null,
    seen: null,
    dismissed: null,
    origin: 'activity',
    ...over,
  } as Entry
}
const ask = (over: Partial<Entry> = {}) => entry({ state: 'attention', question: { text: 'SECRET question words', choices: [] }, label: 'Asks you', ...over })

const FRAMED = (id: string, protocol = '2.121.0') => ({
  id,
  name: id === 'kehikot.a' ? 'A' : 'B',
  entry: `http://${id}.invalid/app`,
  declares: { protocol, uses: [], storage: false },
  build: null,
})
const registry = { presences: [{ id: 'kehikot.a', condition: 'ready', module: FRAMED('kehikot.a') }, { id: 'kehikot.b', condition: 'ready', module: FRAMED('kehikot.b', '2.115.1') }] } as never
const VIEWS: ReadonlyMap<string, AgentView> = new Map([
  ['kehikot.a', { module: 'kehikot.a', name: 'A', view: '/app?session={session}', current: true }],
  ['kehikot.b', { module: 'kehikot.b', name: 'B', view: '/app?session={session}', current: false }],
])

if (!inChild) {
  test('the side panel, rendered in a process of its own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], { env: { ...process.env, SESSION_PANEL_DOM: '1' }, stdout: 'pipe', stderr: 'pipe' })
    const out = `${run.stdout.toString()}${run.stderr.toString()}`
    if (run.exitCode !== 0) console.error(out)
    expect(run.exitCode).toBe(0)
    expect(out).toMatch(new RegExp(`\\b${DOM_TESTS} pass`))
  }, 60_000)
} else {
  describe('the side panel', async () => {
    const { GlobalRegistrator } = await import('@happy-dom/global-registrator')
    /* No frame's page is fetched: the pages are stood in for (`page`), and nothing reaches a network. */
    GlobalRegistrator.register({ settings: { disableIframePageLoading: true } })
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const React = await import('react')
    const { createRoot } = await import('react-dom/client')
    const act = React.act
    const { FramedView } = await import('../src/canvas/FramedView.tsx')
    const { SessionPanel } = await import('../src/canvas/SessionPanel.tsx')
    const { SpacesMap } = await import('../src/canvas/SpacesMap.tsx')
    const { toWireContext } = await import('../src/host/context.ts')
    const { threadOf } = await import('../src/shared/inbox.ts')
    const context = toWireContext({ epic: 'auth', project: null } as never, 'dark')

    const settle = async () => {
      for (let i = 0; i < 5; i += 1) await act(async () => await new Promise((done) => setTimeout(done, 0)))
    }
    const click = (el: Element) => act(() => void el.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    const $ = (selector: string) => document.querySelector(selector)
    const text = (selector: string) => document.querySelector(selector)?.textContent ?? null
    const mounted = new Set<() => void>()
    afterEach(() => {
      for (const done of [...mounted]) done()
    })
    function draw(node: React.ReactNode) {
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
      return { done, root }
    }

    /** The page inside a frame, as far as the host sees it: what it was sent, and a way to say something from it. */
    function page(frame: HTMLIFrameElement) {
      const sent: Record<string, unknown>[] = []
      const window_ = { postMessage: (message: unknown) => void sent.push(message as Record<string, unknown>), focus: () => undefined }
      Object.defineProperty(frame, 'contentWindow', { value: window_, configurable: true })
      return {
        sent,
        load: () => act(() => void frame.dispatchEvent(new Event('load'))),
        say: (data: unknown) => act(() => void window.dispatchEvent(new MessageEvent('message', { data, source: window_ as never, origin: 'null' }))),
        of: (type: string) => sent.filter((one) => one.type === type),
      }
    }

    function framed(land: { item: string; keys: { module: string; id: string; entered: number }[] } | null, built: string | null = null) {
      const cleared: unknown[] = []
      const gone: unknown[] = []
      const drawn = draw(
        <FramedView
          framed={{ ...FRAMED('kehikot.a'), build: built ? ({ protocol: built } as never) : null }}
          src="http://kehikot.a.invalid/app?session=c-1"
          title="A"
          context={context}
          ask={async () => ({ ok: true, data: null })}
          land={land && { ...land, clear: (keys) => void cleared.push(keys), done: (one) => void gone.push(one) }}
        />,
      )
      const frame = $('iframe[data-framed-view]') as HTMLIFrameElement
      return { ...drawn, frame, cleared, gone, page: page(frame) }
    }

    const KEYS = [
      { module: 'kehikot.a', id: 'q1', entered: 5 },
      { module: 'kehikot.a', id: 'w1', entered: 6 },
    ]

    test('greeted on load as a protocol conversation; opened with go only once it answered; landing clears only what was captured', async () => {
      const f = framed({ item: 'q1', keys: KEYS })
      f.page.load()
      expect(f.page.of(MESSAGE.HELLO).length).toBe(1)
      expect(f.page.of(MESSAGE.OPENED).length).toBe(0)
      f.page.say({ type: MESSAGE.READY, id: 'kehikot.a', protocol: PROTOCOL })
      const opened = f.page.of(MESSAGE.OPENED)
      expect(opened.length).toBe(1)
      expect(opened[0]).toMatchObject({ item: 'q1' })
      const go = String(opened[0]!.go)
      expect(go).toMatch(/^go_[A-Za-z0-9_-]{12}$/)
      /* Another token, or another item, is nobody's answer. */
      f.page.say({ type: MESSAGE.LANDED, protocol: PROTOCOL, item: 'q1', go: 'go_somebodyelse', landed: 'question' })
      f.page.say({ type: MESSAGE.LANDED, protocol: PROTOCOL, item: 'other', go, landed: 'question' })
      expect(f.cleared).toEqual([])
      f.page.say({ type: MESSAGE.LANDED, protocol: PROTOCOL, item: 'q1', go, landed: 'question' })
      expect(f.cleared).toEqual([KEYS])
      expect(f.gone).toEqual([{ landed: 'question', why: '', cleared: true }])
      /* A page that loads again is greeted again, and asked to land no second time. */
      f.page.load()
      f.page.say({ type: MESSAGE.READY, id: 'kehikot.a', protocol: PROTOCOL })
      expect(f.page.of(MESSAGE.HELLO).length).toBe(2)
      expect(f.page.of(MESSAGE.OPENED).length).toBe(1)
    })

    test('landed nowhere clears nothing; a frame taken away before it answered sends nothing and clears nothing; no question, no opened', async () => {
      const f = framed({ item: 'q1', keys: KEYS })
      f.page.load()
      f.page.say({ type: MESSAGE.READY, id: 'kehikot.a', protocol: PROTOCOL })
      const go = String(f.page.of(MESSAGE.OPENED)[0]!.go)
      f.page.say({ type: MESSAGE.LANDED, protocol: PROTOCOL, item: 'q1', go, landed: 'none', why: 'not here' })
      expect(f.cleared).toEqual([])
      f.done()
      const g = framed({ item: 'q1', keys: KEYS })
      g.page.load()
      g.done()
      await new Promise((done) => setTimeout(done, 1700))
      expect(g.page.of(MESSAGE.OPENED).length).toBe(0)
      expect(g.cleared).toEqual([])
      const h = framed(null)
      h.page.load()
      h.page.say({ type: MESSAGE.READY, id: 'kehikot.a', protocol: PROTOCOL })
      expect(h.page.of(MESSAGE.OPENED).length).toBe(0)
    })

    test('a page that speaks the landing: silence past the old 1.5 s clears nothing, and a landing at 3.9 s is still heard', async () => {
      const f = framed({ item: 'q1', keys: KEYS }, '2.121.0')
      f.page.load()
      f.page.say({ type: MESSAGE.READY, id: 'kehikot.a', protocol: PROTOCOL })
      const go = String(f.page.of(MESSAGE.OPENED)[0]!.go)
      await new Promise((done) => setTimeout(done, 1700))
      expect(f.cleared).toEqual([])
      expect(f.gone).toEqual([])
      f.page.say({ type: MESSAGE.LANDED, protocol: PROTOCOL, item: 'q1', go, landed: 'conversation', why: 'further up' })
      expect(f.cleared).toEqual([KEYS])
    })

    function panel(entries: Entry[], over: Record<string, unknown> = {}) {
      const went: unknown[][] = []
      const opened: Entry[] = []
      draw(
        <SessionPanel
          project={1}
          path={['auth', 'login']}
          name="Login"
          views={VIEWS}
          entries={entries}
          registry={registry}
          theme="dark"
          context={context}
          canvas={null}
          kehikkoName={(key) => (key === 'dev' ? 'Development' : null)}
          went={(project, keys) => void went.push([project, keys])}
          openPlace={(one) => void opened.push(one)}
          {...over}
        />,
      )
      return { went, opened }
    }

    test('none waits: the list, “kehikko · module · last line” from the Inbox, never the conversation; the person opens one', async () => {
      panel([entry({ session: 's1', label: 'ran the tests' }), entry({ module: 'kehikot.b', name: 'B', session: 's2', label: 'reading the plan', question: { text: 'SECRET question words', choices: [] } })])
      await settle()
      expect($('[data-map-panel-list]')).not.toBeNull()
      expect($('iframe')).toBeNull()
      const rows = [...document.querySelectorAll('[data-map-panel-row]')].map((one) => one.textContent)
      expect(rows.length).toBe(2)
      expect(rows.join('|')).toContain('Development · B')
      expect(rows.join('|')).toContain('reading the plan')
      expect(rows.join('|')).toContain('Development · A')
      expect(document.body.textContent).not.toContain('SECRET')
      await click($('[data-map-panel-row="kehikot.a\u0000s1"]')!)
      await settle()
      const frame = $('iframe[data-framed-view="kehikot.a"]') as HTMLIFrameElement
      expect(frame.getAttribute('src')).toBe('http://kehikot.a.invalid/app?session=s1')
      await click($('[data-map-panel-back]')!)
      await settle()
      expect($('[data-map-panel-list]')).not.toBeNull()
      /* Kept warm, hidden, not taken down. */
      expect(($('iframe[data-framed-view="kehikot.a"]') as HTMLIFrameElement).hidden).toBe(true)
    })

    test('waiting: framed at once, 1 of N, ◂ ▸ round; the session id is encoded; one live and one warm', async () => {
      panel([ask({ session: 'a/b?c=1&d#e', entered: 10 }), ask({ session: 'w2', entered: 20 })])
      await settle()
      expect(text('[data-map-panel-count]')).toBe('1 of 2 waiting')
      const live = () => [...document.querySelectorAll<HTMLIFrameElement>('iframe[data-framed-view]')].filter((one) => !one.hidden).map((one) => one.getAttribute('src'))
      expect(live()).toEqual(['http://kehikot.a.invalid/app?session=a%2Fb%3Fc%3D1%26d%23e'])
      await click($('[data-map-panel-next]')!)
      await settle()
      expect(text('[data-map-panel-count]')).toBe('2 of 2 waiting')
      expect(live()).toEqual(['http://kehikot.a.invalid/app?session=w2'])
      expect(document.querySelectorAll('iframe[data-framed-view]').length).toBe(2)
      await click($('[data-map-panel-next]')!)
      await settle()
      expect(text('[data-map-panel-count]')).toBe('1 of 2 waiting')
      await click($('[data-map-panel-prev]')!)
      await settle()
      expect(text('[data-map-panel-count]')).toBe('2 of 2 waiting')
    })

    test('a module older than the contract: one line and Open kehikko, which goes to the place; nothing framed', async () => {
      const question = ask({ module: 'kehikot.b', name: 'B', session: 'old' })
      const { opened } = panel([question])
      await settle()
      expect(text('[data-map-panel-fallback="kehikot.b"]')).toContain("B can't show this conversation here yet.")
      expect($('iframe')).toBeNull()
      await click($('[data-map-panel-fallback] button')!)
      expect(opened.map((one) => one.id)).toEqual([question.id])
    })

    test('a module that is not answering is not framed either', async () => {
      panel([ask({ module: 'kehikot.c', name: 'C', session: 'x' })])
      await settle()
      expect(text('[data-map-panel-fallback="kehikot.c"]')).toContain("C can't show this conversation here yet.")
    })

    async function map(focus: { path: string[]; thread: string | null } | null, entries: Entry[]) {
      draw(
        <SpacesMap
          project={{ id: 1, name: 'Thesis' }}
          only={[['auth', 'login']]}
          onClose={() => undefined}
          read={async () => ({
            project: 1,
            on: true,
            links: { ok: true },
            unfolded: ['auth'],
            edges: [],
            nodes: [{ key: 'auth', path: ['auth'], name: 'Auth', state: 'you', why: '', children: [{ key: 'auth/login', path: ['auth', 'login'], name: 'Login', state: 'you', why: '', children: [] }] }],
          })}
          panel={{ entries, registry, theme: 'dark', context, canvas: null, kehikkoName: () => null, went: () => undefined, openPlace: () => undefined, views: VIEWS }}
          focus={focus}
        />,
      )
      await settle()
    }

    test('Go to it: the map opens on the node with the panel framing that session', async () => {
      const mine = ask({ session: 'mine', entered: 10 })
      const other = ask({ session: 'other', entered: 5 })
      await map({ path: ['auth', 'login'], thread: threadOf(mine) }, [mine, other])
      expect($('[data-map-panel="auth/login"]')).not.toBeNull()
      const live = [...document.querySelectorAll<HTMLIFrameElement>('iframe[data-framed-view]')].filter((one) => !one.hidden)
      expect(live.map((one) => one.getAttribute('src'))).toEqual(['http://kehikot.a.invalid/app?session=mine'])
      expect(text('[data-map-panel-count]')).toBe('2 of 2 waiting')
    })

    test('a box pressed opens its sessions in the panel; pressed again, the panel closes', async () => {
      await map(null, [entry({ session: 's1', label: 'at work' })])
      expect($('[data-map-panel]')).toBeNull()
      await click($('[data-map-node="auth/login"][role="button"]')!)
      await settle()
      expect($('[data-map-panel="auth/login"]')).not.toBeNull()
      expect(text('[data-map-panel-last]')).toBe('at work')
      await click($('[data-map-node="auth/login"][role="button"]')!)
      await settle()
      expect($('[data-map-panel]')).toBeNull()
    })
  })
}
