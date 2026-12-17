import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/*
 * A module's page reloaded, by an agent and by the person, rendered:
 *
 *   - the page's half of `reload_container` with the layer of pages, the frames' watchers and the
 *     header's presses around it: an order gives ONE frame a new document and answers when it has
 *     answered; every other frame keeps its own; an order is judged again here, on whether the person
 *     has been in that document, and refused without a new one; heard twice, it is one reload; the
 *     container is marked with who and why until the person takes the mark away;
 *   - "Reload page" in every container's Container menu: one press, two where the module holds live
 *     sessions, disabled with the reason where there is no page or a pinned version;
 *   - "Agents may reload its page" in the module's settings window.
 *
 * In a process of its own, for the reason `header-menus.test.tsx` gives.
 */

const inChild = process.env.RELOAD_DOM === '1'
const TESTS = 20

if (!inChild) {
  test('a module’s page reloaded, rendered in a process of its own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], { env: { ...process.env, RELOAD_DOM: '1' }, stdout: 'pipe', stderr: 'pipe' })
    const out = `${run.stdout.toString()}${run.stderr.toString()}`
    if (run.exitCode !== 0) console.error(out)
    expect(run.exitCode).toBe(0)
    expect(out).toMatch(new RegExp(`\\b${TESTS} pass`))
  }, 60_000)
}

type FrameOrder = import('../src/host/canvasesClient.ts').FrameOrder
type Presence = import('../src/host/registry.ts').Presence
type FramedModule = import('../src/host/registry.ts').FramedModule

let React: typeof import('react')
let act: typeof import('react').act
let createRoot: typeof import('react-dom/client').createRoot
let Hook: typeof import('../src/app/useAgentReloads.ts')
let Frames: typeof import('../src/app/useFrames.ts')
let Headers: typeof import('../src/app/useHeaders.ts')
let Layer: typeof import('../src/canvas/Frames.tsx')
let Use: typeof import('../src/host/frameUse.ts')
let Press: typeof import('../src/host/presses.ts')
let Store: typeof import('../src/host/footerStore.ts')
let Ctx: typeof import('../src/host/context.ts')
let Box: typeof import('../src/canvas/Container.tsx')
let Reloading: typeof import('../src/canvas/Reloading.tsx')
let TooltipProvider: typeof import('../src/components/ui/tooltip.tsx').TooltipProvider
let width = 380

const realFetch = globalThis.fetch
const posted: { url: string; body: Record<string, unknown> }[] = []
let answer: (url: string, body: Record<string, unknown>) => unknown = () => ({})

beforeAll(async () => {
  if (!inChild) return
  GlobalRegistrator.register({ url: 'http://127.0.0.1:7700/', settings: { disableIframePageLoading: true } })
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => width })
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
    if (init?.method === 'POST') posted.push({ url: String(input), body })
    const said = answer(String(input), body)
    return said === null ? new Response('no', { status: 500 }) : new Response(JSON.stringify(said), { status: 200 })
  }) as typeof fetch
  React = await import('react')
  act = React.act
  ;({ createRoot } = await import('react-dom/client'))
  Hook = await import('../src/app/useAgentReloads.ts')
  /* Fetched by the page with its first order; here before it, so that an order takes one turn of the loop. */
  await import('../src/app/frameOrder.ts')
  Frames = await import('../src/app/useFrames.ts')
  Headers = await import('../src/app/useHeaders.ts')
  Layer = await import('../src/canvas/Frames.tsx')
  Use = await import('../src/host/frameUse.ts')
  Press = await import('../src/host/presses.ts')
  Store = await import('../src/host/footerStore.ts')
  Ctx = await import('../src/host/context.ts')
  Box = await import('../src/canvas/Container.tsx')
  Reloading = await import('../src/canvas/Reloading.tsx')
  ;({ TooltipProvider } = await import('../src/components/ui/tooltip.tsx'))
})

afterAll(async () => {
  if (!inChild) return
  globalThis.fetch = realFetch
  await GlobalRegistrator.unregister()
})

let unmount: (() => void) | null = null
afterEach(() => {
  if (!inChild) return
  act(() => unmount?.())
  unmount = null
  posted.length = 0
  answer = () => ({})
  width = 380
  document.body.innerHTML = ''
})

const nothing = () => {}
const inert = <T,>() => new Proxy({}, { get: () => nothing }) as T
const A = 'kehikot.a'
const B = 'kehikot.b'
const framed = (id: string) =>
  ({
    id, name: id, version: '1.0.0', summary: '', entry: `http://127.0.0.1:7999/${id}`, icon: null, health: null, mcp: null,
    modes: [{ id: 'main', label: 'Main', scope: 'project' }], extensions: { emits: [], consumes: [] }, declares: { uses: [] },
  }) as unknown as FramedModule
const run = (id: string, state = 'idle') => ({ kind: 'run', id, label: id, agents: true, state, result: null, disabled: null, confirm: false })
const toggle = { kind: 'toggle', id: 'wide', label: 'Wide', checked: false, agents: true, disabled: null }

/** The page: two modules' frames, and everything that keeps what an agent's reload is judged by. */
async function page() {
  const uses = new Use.FrameUses()
  const presses = new Press.Presses()
  presses.item = (() => Promise.resolve({ ok: true, why: '' })) as unknown as typeof presses.item
  const footerStore = new Store.FooterStore()
  const at = {
    open: { id: 7, placements: [{ i: A, version: null as string | null }, { i: B, version: null as string | null }] },
    expanded: null as { id: string } | null,
    headers: { [A]: [run('sync'), toggle] } as unknown as import('../src/shared/header.ts').Headers,
  }
  const out = {
    uses,
    presses,
    at,
    hook: null as unknown as ReturnType<typeof Hook.useAgentReloads>,
    press: null as unknown as ReturnType<typeof Headers.useHeaderPresses>,
    framedRef: null as unknown as { current: ((order: FrameOrder) => void) | null },
    watch: null as unknown as ReturnType<typeof Frames.useFrameWatchers>,
  }
  function Page() {
    const [generations, setGenerations] = React.useState<Record<string, number>>({})
    const framedRef = React.useRef<((order: FrameOrder) => void) | null>(null)
    const byIdRef = React.useRef(new Map([[A, { id: A, name: 'Alpha' }], [B, { id: B, name: 'Beta' }]]) as unknown as ReadonlyMap<string, Presence>)
    const hook = Hook.useAgentReloads({
      uses,
      headersRef: { get current() { return at.headers } },
      byIdRef,
      openRef: { get current() { return at.open } },
      expandedRef: { get current() { return at.expanded } },
      setGenerations,
      framedRef,
    })
    const press = Headers.useHeaderPresses({
      headers: at.headers,
      headersRef: { get current() { return at.headers } },
      footerStore,
      presses,
      byIdRef,
      openRef: { get current() { return at.open } },
      setPressNotes: nothing,
      orderedRef: React.useRef(null),
      onUse: (id) => uses.used(id),
    })
    const ref = <T,>(value: T) => ({ current: value })
    const watch = Frames.useFrameWatchers({
      covers: inert(), setDrawingOf: nothing, setLoadingOf: nothing, setLive: nothing, setSaid: nothing, setHeaders: nothing, footerStore,
      reveals: inert(), presses, onHeight: nothing, onOffer: nothing, onClearable: nothing, onRefreshable: nothing, onClickMove: nothing,
      inboxGreetedRef: ref(nothing), pressedAtRef: ref(new Map()), lookRef: ref(null), findsRef: ref(inert()), uses,
    } as unknown as Parameters<typeof Frames.useFrameWatchers>[0])
    Object.assign(out, { hook, press, framedRef, watch })
    return (
      <Layer.Frames
        framings={[A, B].map((id) => ({
          module: framed(id), generation: generations[id] ?? 0, rect: { x: 0, y: 0, width: 400, height: 300 }, shown: true, away: false, state: null,
          pinned: false, prompt: null, filters: {}, scope: { level: 'project' } as unknown as import('kehikot-module-protocol').ModuleScope, covers: null,
        }))}
        context={Ctx.toWireContext({ epic: null, project: null }, 'light')}
        canvas={inert()}
        bus={{ join: nothing, leave: nothing } as unknown as import('../src/host/events.ts').EventBus}
        presses={presses}
        watcherFor={watch.watcherFor}
        onDocument={watch.onDocument}
        moving={null}
      />
    )
  }
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => root.render(<Page />))
  unmount = () => root.unmount()
  const frame = (id: string) => host.querySelector<HTMLIFrameElement>(`[data-frame="${id}"] iframe`)!
  const greet = (id: string) => act(async () => out.watch.watcherFor(id).ready(2, null as never, false))
  let n = 0
  const order = (over: Partial<FrameOrder> = {}): FrameOrder => ({ id: `o${++n}`, kehikko: 7, module: A, do: 'reload', by: 'Agents (Wide)', reason: 'the list is stuck', ...over })
  const send = async (over: Partial<FrameOrder> = {}) => {
    const one = order(over)
    await act(async () => out.framedRef.current!(one))
    await act(() => Bun.sleep(1))
    return one
  }
  const said = (id: string) => posted.filter((one) => one.url === '/host/pressed' && one.body.id === id).map((one) => one.body)
  return { ...out, get hook() { return out.hook }, frame, greet, send, order, said, live: out }
}

describe.if(inChild)('an agent’s reload, on the page that has the frame', () => {
  test('one frame gets a new document, the answer comes when that one answers, and every other frame keeps its own', async () => {
    const p = await page()
    await p.greet(A)
    await p.greet(B)
    const [a, b] = [p.frame(A), p.frame(B)]
    const one = await p.send()
    expect(p.frame(A)).not.toBe(a)
    expect(a.isConnected).toBe(false)
    expect(p.frame(B)).toBe(b)
    /* Not answered by the document that was there, and not before the new one. */
    expect(p.said(one.id)).toEqual([])
    await p.greet(B)
    expect(p.said(one.id)).toEqual([])
    await p.greet(A)
    expect(p.said(one.id)).toMatchObject([{ ok: true, reloaded: { ms: expect.any(Number) }, frame: { framed: true, used: false, greeted: true } }])
  })

  test('a page that reloaded to a document nobody has been in can be reloaded again', async () => {
    const p = await page()
    await p.greet(A)
    p.uses.used(A)
    await p.send()
    const a = p.frame(A)
    /* Refused: it has been used. The person's own reload gives it a new one. */
    expect(p.frame(A)).toBe(a)
    p.uses.fresh(A, false)
    await p.greet(A)
    await p.send()
    expect(p.frame(A)).not.toBe(a)
  })

  test('the container is marked with who and why, until the person takes it away', async () => {
    const p = await page()
    await p.greet(A)
    expect(p.live.hook.reloadMarks).toEqual({})
    await p.send()
    expect(p.live.hook.reloadMarks).toEqual({ [A]: { by: 'Agents (Wide)', reason: 'the list is stuck' } })
    await act(async () => p.live.hook.clearReloadMark(B))
    expect(Object.keys(p.live.hook.reloadMarks)).toEqual([A])
    await act(async () => p.live.hook.clearReloadMark(A))
    expect(p.live.hook.reloadMarks).toEqual({})
  })

  test('a look says what is known and does nothing', async () => {
    const p = await page()
    await p.greet(A)
    const a = p.frame(A)
    const one = await p.send({ do: 'look' })
    expect(p.said(one.id)).toMatchObject([{ ok: true, frame: { framed: true, focused: false, used: false, greeted: true, large: false, running: false } }])
    expect(p.said(one.id)[0]).not.toHaveProperty('reloaded')
    expect(p.frame(A)).toBe(a)
    expect(p.live.hook.reloadMarks).toEqual({})
  })

  test('the host’s own question is answered whatever kehikko is open, and does nothing', async () => {
    const p = await page()
    await p.greet(A)
    const a = p.frame(A)
    const one = await p.send({ do: 'spare', kehikko: 99, by: 'Kehikot' })
    expect(p.said(one.id)).toMatchObject([{ ok: true, says: 'spare' }])
    expect(p.frame(A)).toBe(a)
    expect(p.live.hook.reloadMarks).toEqual({})
  })

  test('an order heard on two streams is one reload', async () => {
    const p = await page()
    await p.greet(A)
    const one = await p.send()
    const a = p.frame(A)
    await act(async () => p.live.framedRef.current!(one))
    await act(() => Bun.sleep(1))
    expect(p.frame(A)).toBe(a)
    await p.greet(A)
    expect(p.said(one.id)).toHaveLength(1)
  })

  /** A reload that the page refuses: the same document, no mark, and these words. */
  async function refused(words: string, before: (p: Awaited<ReturnType<typeof page>>) => unknown): Promise<void> {
    const p = await page()
    await p.greet(A)
    await act(async () => void (await before(p)))
    const a = p.frame(A)
    const one = await p.send()
    const said = p.said(one.id)
    expect(said.map((each) => each.ok)).toEqual([false])
    expect(String(said[0]!.why)).toContain(words)
    expect(String(said[0]!.why).endsWith('Nothing was reloaded.')).toBe(true)
    expect(p.frame(A), words).toBe(a)
    expect(p.live.hook.reloadMarks).toEqual({})
    act(() => unmount?.())
    unmount = null
    document.body.innerHTML = ''
    posted.length = 0
  }

  test('refused: the keyboard is in it', () => refused('may be typing', (p) => p.frame(A).focus()))

  test('refused: the person was in it since it loaded', async () => {
    await refused('has used Alpha’s page', (p) => p.uses.used(A))
    /* A press inside it, as a page that says its presses does. */
    await refused('has used Alpha’s page', (p) => p.live.watch.watcherFor(A).pointer!('down', 1))
    /* A run pressed in its header, and its page may be running it. A switch of a view leaves nothing. */
    await refused('has used Alpha’s page', (p) => p.live.press.onPressItem(A, { item: 'sync' }))
    const p = await page()
    await p.greet(A)
    await act(async () => void (await p.live.press.onPressItem(A, { item: 'wide', value: true })))
    expect(p.uses.of(A).used).toBe(false)
    await act(async () => void (await p.live.press.onFooterPressItem(A, { item: 'ask', text: 'words' } as never)))
    expect(p.uses.of(A).used).toBe(true)
    /* A file dragged out of another page and let go over it. */
    expect(p.uses.of(B).used).toBe(false)
    const under = { tagName: 'IFRAME' }
    const box = () => ({ left: 0, top: 0, width: 10, height: 10 })
    p.presses.dropFrames = () => [{ id: A, element: {}, box, opensFiles: false, drop: nothing }, { id: B, element: under, box, opensFiles: true, drop: nothing }]
    const real = document.elementFromPoint
    document.elementFromPoint = () => under as unknown as Element
    try {
      await act(async () => p.live.watch.watcherFor(A).drag!({ phase: 'end', file: {} as never, at: { x: 1, y: 1 }, dropped: false }))
    } finally {
      document.elementFromPoint = real
    }
    expect(p.uses.of(B).used).toBe(true)
  })

  test('refused: shown large, running, no longer there, or on another kehikko', async () => {
    await refused('shown large', (p) => (p.at.expanded = { id: A }))
    await refused('is running something', (p) => (p.at.headers = { [A]: [run('sync', 'busy')] } as unknown as typeof p.at.headers))
    await refused('kehikot.a is not on kehikko 7 any more', (p) => (p.at.open.placements = [{ i: B, version: null }]))
    await refused('does not have kehikko 7 open any more', (p) => (p.at.open.id = 8))
    await refused('pinned to a version', (p) => (p.at.open.placements[0]!.version = 'v1.0.0'))
    /* Another module shown large, or focused, is not this one's. */
    const p = await page()
    await p.greet(A)
    p.at.expanded = { id: B }
    await act(async () => p.frame(B).focus())
    const a = p.frame(A)
    await p.send()
    expect(p.frame(A)).not.toBe(a)
  })

  test('what counts is kept as each document comes and goes: a page that reloads itself in place, and one that goes', async () => {
    const p = await page()
    await p.greet(A)
    p.uses.used(A)
    await act(async () => p.live.watch.onDocument(A, 'replaced'))
    expect(p.uses.of(A)).toEqual({ framed: true, used: false, greeted: false })
    await act(async () => p.frame(A).focus())
    await act(async () => p.live.watch.onDocument(A, 'replaced'))
    expect(p.uses.of(A).used).toBe(true)
    await act(async () => p.live.watch.onDocument(A, 'unmounted'))
    expect(p.uses.of(A).framed).toBe(false)
  })

  test('the page hears the keyboard go into a frame, and hands the order and the marks on', () => {
    /* `App.tsx` is not rendered here: what it has to say is read. */
    const app = readFileSync(join(import.meta.dir, '..', 'src', 'App.tsx'), 'utf8')
    expect(app).toContain('frameUses.clicked(event)')
    expect(app).toContain('onUse: (id) => frameUses.used(id),')
    expect(app).toContain('uses: frameUses,')
    expect(app).toMatch(/useAgentReloads\(\{ uses: frameUses, headersRef, byIdRef, openRef, expandedRef, setGenerations, framedRef \}\)/)
  })
})

const presence = { id: A, at: 'http://127.0.0.1:7990', condition: 'ready', reached: true, name: 'Alpha', line: '', dir: '/a', run: 1, agent: { kind: 'none' }, module: framed(A) } as unknown as Presence

async function container(over: Partial<import('../src/canvas/containerProps.ts').ContainerProps> = {}) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const out = { reloaded: 0, seen: 0 }
  await act(async () => {
    root.render(
      <TooltipProvider>
        <Box.Container
          presence={presence} showing={{ kind: 'page' }} fault={null} body={nothing} grow={false} onGrow={nothing} pinned={false} onPin={nothing}
          collapsed={false} onCollapse={nothing} onPress={async () => ({ ok: true, why: '' })} filters={[]} chosen={{}} onChoose={nothing} onEverything={nothing}
          clear={null} onClear={nothing} refresh={undefined} refreshEvery={null} onRefresh={nothing} onRefreshEvery={nothing} selected={false} onSelect={nothing}
          onPrompts={nothing} onTools={nothing} onStarted={nothing} onRemove={nothing} kehikko="thesis" space={null}
          onReload={() => void (out.reloaded += 1)} onReloadSeen={() => void (out.seen += 1)}
          {...over}
        />
      </TooltipProvider>,
    )
  })
  unmount = () => root.unmount()
  return out
}
const row = () => document.querySelector<HTMLElement>('[data-frame="reload"]')
async function openMenu(menu = 'frame') {
  await act(async () => {
    document.querySelector<HTMLElement>(`header [data-menu="${menu}"]`)!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
    document.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, button: 0 }))
  })
}
const click = () => act(async () => row()!.click())

describe.if(inChild)('"Reload page" in the Container menu', () => {
  test('a press reloads, once; before Restart module, at every width', async () => {
    const out = await container()
    await openMenu()
    expect(row()!.textContent).toBe('Reload page')
    const rows = [...document.querySelectorAll('[data-frame]')].map((one) => one.getAttribute('data-frame'))
    expect(rows.indexOf('restart')).toBe(rows.indexOf('reload') + 1)
    await click()
    expect(out.reloaded).toBe(1)
    act(() => unmount?.())
    unmount = null
    document.body.innerHTML = ''
    width = 200
    await container()
    await openMenu('more')
    expect(row()).not.toBeNull()
  })

  test('a module that holds live sessions takes two presses, and the first says why', async () => {
    const out = await container({ presence: { ...presence, module: { ...framed(A), holds: ['live-sessions'] } as FramedModule } })
    await openMenu()
    await click()
    expect(out.reloaded).toBe(0)
    expect(row()!.textContent).toBe('Press again: it may end what runs in it')
    await click()
    expect(out.reloaded).toBe(1)
  })

  test('disabled with the reason for a pinned version and for a module that is not running, never left out', async () => {
    for (const [over, words] of [
      [{ version: 'v1.0.0' }, 'pinned version'],
      [{ presence: { ...presence, condition: 'silent', reached: false, module: undefined } as unknown as Presence }, 'It is not running'],
    ] as const) {
      const out = await container(over)
      await openMenu()
      expect(row()!.hasAttribute('data-disabled')).toBe(true)
      expect(row()!.querySelector('[data-reason]')!.textContent).toContain(words)
      await click()
      expect(out.reloaded).toBe(0)
      act(() => unmount?.())
      unmount = null
      document.body.innerHTML = ''
    }
  })
})

describe.if(inChild)('the mark of an agent’s reload', () => {
  test('says who and why as text, in the header, and a press takes it away; no mark, nothing drawn', async () => {
    const out = await container({ reloaded: { by: 'Agents (Wide)', reason: '<b>the list</b> is stuck' } })
    const mark = document.querySelector<HTMLElement>('header [data-reloaded-by]')!
    expect(mark.getAttribute('aria-label')).toBe('reloaded by Agents (Wide): “<b>the list</b> is stuck” — take this mark away')
    expect(mark.querySelector('b')).toBeNull()
    await act(async () => mark.click())
    expect(out.seen).toBe(1)
    act(() => unmount?.())
    document.body.innerHTML = ''
    await container()
    expect(document.querySelector('[data-reloaded-by]')).toBeNull()
  })
})

describe.if(inChild)('"Agents may reload its page"', () => {
  async function setting() {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => root.render(<Reloading.AgentsMayReload module={A} name="Alpha" />))
    unmount = () => root.unmount()
    return () => host.querySelector<HTMLElement>('[role="switch"]')
  }

  test('read from the host, changed there by a press, and what the host kept is what is shown', async () => {
    let rule = 'yes'
    answer = (url, body) => {
      if (!url.startsWith('/host/agent-reload')) return {}
      if (body.reload) rule = String(body.reload)
      return { module: A, reload: rule }
    }
    const control = await setting()
    expect(control()!.getAttribute('aria-checked')).toBe('true')
    await act(async () => control()!.click())
    expect(posted).toEqual([{ url: '/host/agent-reload', body: { module: A, reload: 'never' } }])
    expect(control()!.getAttribute('aria-checked')).toBe('false')
    await act(async () => control()!.click())
    expect(rule).toBe('yes')
  })

  test('not read: nothing is claimed; not kept: it stays as it was, and says so', async () => {
    answer = () => null
    expect((await setting())()).toBeNull()
    act(() => unmount?.())
    document.body.innerHTML = ''
    answer = (_url, body) => (body.reload ? null : { module: A, reload: 'yes' })
    const control = await setting()
    await act(async () => control()!.click())
    expect(control()!.getAttribute('aria-checked')).toBe('true')
    expect(document.querySelector('[role="status"]')!.textContent).toContain('did not keep the change')
  })
})

describe.if(inChild)('"Agents may restart it"', () => {
  async function setting() {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => root.render(<Reloading.AgentsMayRestart module={A} name="Alpha" />))
    unmount = () => root.unmount()
    return {
      select: () => host.querySelector<HTMLSelectElement>('select'),
      overWork: () => host.querySelector<HTMLElement>('[role="switch"]'),
    }
  }

  test('ask me by default; never hides “even while it runs something”; each change is the host’s to keep', async () => {
    let rule: { restart: string; overWork: boolean } = { restart: 'ask', overWork: false }
    answer = (url, body) => {
      if (!url.startsWith('/host/agent-restart')) return {}
      rule = { restart: typeof body.restart === 'string' ? body.restart : rule.restart, overWork: typeof body.overWork === 'boolean' ? body.overWork : rule.overWork }
      return { module: A, ...rule }
    }
    const shown = await setting()
    expect(shown.select()!.value).toBe('ask')
    expect([...shown.select()!.options].map((one) => one.textContent)).toEqual(['Never', 'Ask me', 'Allowed'])
    expect(shown.overWork()!.getAttribute('aria-checked')).toBe('false')
    await act(async () => shown.overWork()!.click())
    expect(posted.at(-1)).toEqual({ url: '/host/agent-restart', body: { module: A, overWork: true } })
    expect(shown.overWork()!.getAttribute('aria-checked')).toBe('true')
    await act(async () => {
      shown.select()!.value = 'never'
      shown.select()!.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(posted.at(-1)).toEqual({ url: '/host/agent-restart', body: { module: A, restart: 'never' } })
    expect(shown.overWork()).toBeNull()
  })

  test('not read: nothing is claimed', async () => {
    answer = () => null
    expect((await setting()).select()).toBeNull()
  })
})

describe.if(inChild)('the mark of an agent’s restart', () => {
  test('is read from the host, says restarted by whom and why, and a press takes it off at the host', async () => {
    answer = (url) => (url.startsWith('/host/agent-restarts') ? { marks: { [A]: { by: 'an agent', reason: 'it hung', did: 'restarted', id: 7 } } } : {})
    let marks: Record<string, import('../src/shared/frameReload.ts').ReloadMark> = {}
    let clear: (id: string) => void = () => {}
    function Probe() {
      const got = Hook.useAgentReloads({
        uses: new Use.FrameUses(),
        headersRef: { current: {} },
        byIdRef: { current: new Map() },
        openRef: { current: null },
        expandedRef: { current: null },
        setGenerations: () => {},
        framedRef: { current: null },
      })
      marks = got.reloadMarks
      clear = got.clearReloadMark
      return null
    }
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => root.render(<Probe />))
    await act(async () => {
      await Bun.sleep(5)
    })
    unmount = () => root.unmount()
    expect(marks[A]).toEqual({ by: 'an agent', reason: 'it hung', did: 'restarted', id: 7 })
    expect((await import('../src/shared/frameReload.ts')).markSaid(marks[A]!)).toBe('restarted by an agent: “it hung”')
    await act(async () => clear(A))
    expect(posted.at(-1)).toEqual({ url: '/host/agent-restarts/seen', body: { id: 7 } })
    expect(marks[A]).toBeUndefined()
  })
})
