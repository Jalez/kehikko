import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'

/*
 * The adoption dialog with the kehikko's agent (protocol 2.91.0), rendered: opening it starts a new
 * session of its primary (or only) agent in one call, and it STAYS — saying who has the item and where,
 * showing the conversation, then the agent's proposal with one press, and every failure in words. It
 * closes on the person's close and on an adoption, nothing else, and it moves nothing on the canvas.
 * With several agents and none primary the cubes come first, with "make it the primary"; with none, the
 * picker. In a process of its own for the reason `header-menus.test.tsx` gives.
 */

const inChild = process.env.ADOPT_DIALOG_DOM === '1'
const TESTS = 15

if (!inChild) {
  test('the adoption dialog, rendered in a process of its own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], { env: { ...process.env, ADOPT_DIALOG_DOM: '1' }, stdout: 'pipe', stderr: 'pipe' })
    const out = `${run.stdout.toString()}${run.stderr.toString()}`
    if (run.exitCode !== 0) console.error(out)
    expect(run.exitCode).toBe(0)
    expect(out).toMatch(new RegExp(`\\b${TESTS} pass`))
  }, 60_000)
}

let React: typeof import('react')
let act: typeof import('react').act
let createRoot: typeof import('react-dom/client').createRoot
let Adopt: typeof import('../src/canvas/AdoptDialog.tsx')
let OnCanvas: typeof import('../src/app/Adopting.tsx')

beforeAll(async () => {
  if (!inChild) return
  GlobalRegistrator.register({ settings: { disableIframePageLoading: true } })
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  React = await import('react')
  act = React.act
  ;({ createRoot } = await import('react-dom/client'))
  Adopt = await import('../src/canvas/AdoptDialog.tsx')
  OnCanvas = await import('../src/app/Adopting.tsx')
})

afterAll(async () => {
  if (!inChild) return
  await GlobalRegistrator.unregister()
})

let unmount: (() => void) | null = null
afterEach(() => {
  if (!inChild) return
  act(() => unmount?.())
  unmount = null
  document.body.innerHTML = ''
})

const ITEM = { ref: '!7', title: 'Fix it', url: 'https://example.org/7', repo: 'g/app', host: 'example.org' }
const EPICS = [{ epic: 'auth', title: 'Auth', parts: [], refs: [] }]

function adoption(over: Record<string, unknown>) {
  return { outcome: 'ok', why: '', item: ITEM, epics: EPICS, suggested: null, conversations: [], agent: null, proposal: null, ...over }
}

const AT = { id: 3, key: 'k1', name: 'Wide' }
const STARTING = { module: 'kehikot.b', name: 'B', phase: 'starting', view: null, why: '', where: 'Wide' }
const STARTED = { ...STARTING, phase: 'started', view: '/app?session=c-1' }

/** The host's routes, faked: what `/host/inbox/adoption` answers next, and every request seen. */
function host(answers: () => Record<string, unknown>, task: { result?: unknown; fail?: boolean; status?: number; body?: unknown } = {}) {
  const seen: { path: string; query: string; body: unknown }[] = []
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const at = new URL(url, 'http://127.0.0.1')
    seen.push({ path: at.pathname, query: at.search, body: init?.body ? JSON.parse(String(init.body)) : null })
    if (at.pathname === '/host/inbox/adoption') return Response.json({ ok: true, adoption: answers() })
    if (at.pathname === '/host/inbox/run-start') {
      if (task.fail) throw new TypeError('Load failed')
      if (task.status) return Response.json(task.body ?? null, { status: task.status })
      /* One call: the session, or why not. */
      return Response.json({ ok: true, result: { task: task.result ?? STARTED, run: null } })
    }
    if (at.pathname === '/host/inbox/run-stop') return Response.json({ ok: true, result: { outcome: 'stopped', why: '' } })
    if (at.pathname === '/host/inbox/adopt') return Response.json({ ok: true, result: { outcome: 'adopted', said: 'Added to Auth', brought: [], why: '' } })
    return Response.json({ ok: false }, { status: 404 })
  }) as unknown as typeof fetch
  return seen
}

async function render(node: React.ReactNode) {
  const el = document.createElement('div')
  document.body.appendChild(el)
  const root = createRoot(el)
  await act(async () => root.render(node))
  for (let i = 0; i < 4; i++) await act(async () => {})
  unmount = () => root.unmount()
}

const button = (text: string) => [...document.querySelectorAll('button')].find((one) => one.textContent?.trim() === text) as HTMLButtonElement | undefined

const ITEM_KEY = { module: 'kehikko.tracker', id: 'x' }
const settle = async () => {
  for (let i = 0; i < 4; i++) await act(async () => {})
  await act(async () => new Promise((done) => setTimeout(done, 30)))
}

test('the kehikko’s primary agent is started in one call, where the person stands, and the dialog stays', async () => {
  if (!inChild) return
  const seen = host(() => adoption({ agent: { module: 'kehikot.b', name: 'B' }, at: AT }), { result: STARTING })
  const closed: (string | null)[] = []
  const shown: string[] = []
  await render(
    <Adopt.AdoptDialog
      project={1}
      item={ITEM_KEY}
      kehikko="k1"
      from={{ epic: 'auth', parts: ['login'] }}
      onShow={(module) => shown.push(module)}
      onClose={(said) => closed.push(said)}
    />,
  )
  await settle()
  expect(seen[0]!.query).toContain('kehikko=k1')
  const tasks = seen.filter((one) => one.path === '/host/inbox/run-start')
  expect(tasks).toHaveLength(1)
  expect(tasks[0]!.body).toMatchObject({ project: 1, items: ['x'], kehikko: 'k1', agent: 'kehikot.b', from: { epic: 'auth', parts: ['login'] }, pressed: true })
  expect(seen.map((one) => one.path)).toEqual(['/host/inbox/adoption', '/host/inbox/run-start'])
  /* Accepted at once (protocol 2.99.0), and the dialog is still there: it once closed here. */
  expect(closed).toEqual([])
  expect(document.querySelector('[data-adopt-task="starting"]')!.textContent).toContain('Starting B…')
  /* Nothing was moved, lit or focused on the canvas by starting it. */
  expect(shown).toEqual([])
  await act(async () => button('Close')!.click())
  expect(closed).toEqual([null])
})

test('the host’s news is read again: started, with where it is kept and its own page; then its proposal, adopted with one press', async () => {
  if (!inChild) return
  let now: Record<string, unknown> = { agent: { module: 'kehikot.b', name: 'B' }, at: AT }
  const seen = host(() => adoption(now), { result: STARTING })
  const closed: (string | null)[] = []
  const shown: string[] = []
  const dialog = (news: number) => (
    <Adopt.AdoptDialog
      project={1}
      item={ITEM_KEY}
      kehikko="k1"
      news={news}
      frameOf={(module) => ({ entry: `http://${module}.invalid/app`, storage: true, themed: (address) => `${address}&theme=dark` })}
      onShow={(module) => shown.push(module)}
      onClose={(said) => closed.push(said)}
    />
  )
  const el = document.createElement('div')
  document.body.appendChild(el)
  const root = createRoot(el)
  unmount = () => root.unmount()
  await act(async () => root.render(dialog(1)))
  await settle()
  expect(document.querySelector('[data-adopt-view]')).toBeNull()
  now = { ...now, task: STARTED }
  await act(async () => root.render(dialog(2)))
  await settle()
  expect(document.querySelector('[data-adopt-task="started"]')!.textContent).toContain('B started in a new conversation, kept on Wide.')
  const frame = document.querySelector<HTMLIFrameElement>('iframe[data-adopt-view]')!
  expect(frame.getAttribute('src')).toBe('http://kehikot.b.invalid/app?session=c-1&theme=dark')
  expect(document.querySelector('[data-adopt-confirm]')).toBeNull()
  now = { ...now, proposal: { epic: 'auth', parts: [], conversations: [], why: 'Same repository.' } }
  await act(async () => root.render(dialog(3)))
  await settle()
  /* The same conversation is still shown, not loaded again. */
  expect(document.querySelector('iframe[data-adopt-view]')).toBe(frame)
  expect(document.querySelector('[data-adopt-proposal="auth"]')!.textContent).toContain('Same repository.')
  expect(closed).toEqual([])
  await act(async () => document.querySelector<HTMLButtonElement>('[data-adopt-show]')!.click())
  expect(shown).toEqual(['kehikot.b'])
  await act(async () => document.querySelector<HTMLButtonElement>('[data-adopt-confirm="proposal"]')!.click())
  await settle()
  expect(closed).toEqual(['Added to Auth'])
  expect(seen.filter((one) => one.path === '/host/inbox/run-start')).toHaveLength(1)
})

test('the agent’s view is greeted as a protocol conversation, and lands in the dialog on the question its session asks', async () => {
  if (!inChild) return
  host(() => adoption({ agent: { module: 'kehikot.b', name: 'B' }, at: AT, task: { ...STARTED, session: 'c-1' } }))
  const asked: string[] = []
  const cleared: unknown[] = []
  const keys = [{ module: 'kehikot.b', id: 'q', entered: 1 }]
  const framed = { id: 'kehikot.b', name: 'B', entry: 'http://kehikot.b.invalid/app', declares: { protocol: '2.121.0', uses: [], storage: false }, build: null }
  const { toWireContext } = await import('../src/host/context.ts')
  await render(
    <Adopt.AdoptDialog
      project={1}
      item={ITEM_KEY}
      kehikko="k1"
      frameOf={(module) => ({
        entry: `http://${module}.invalid/app`,
        storage: false,
        themed: (address) => address,
        greeted: { framed, context: toWireContext({ epic: null, project: null } as never, 'dark'), ask: async () => ({ ok: true, data: null }) } as never,
        landing: (session) => (asked.push(session), { item: 'q', keys, clear: (got) => void cleared.push(got) }),
      })}
      onClose={() => {}}
    />,
  )
  await settle()
  const frame = document.querySelector<HTMLIFrameElement>('iframe[data-adopt-view]')!
  expect(frame.getAttribute('data-framed-view')).toBe('kehikot.b')
  expect(frame.getAttribute('src')).toBe('http://kehikot.b.invalid/app?session=c-1')
  expect(asked).toEqual(['c-1'])
  const sent: Record<string, unknown>[] = []
  const inside = { postMessage: (message: unknown) => void sent.push(message as Record<string, unknown>) }
  Object.defineProperty(frame, 'contentWindow', { value: inside, configurable: true })
  const { MESSAGE, PROTOCOL } = await import('kehikot-module-protocol')
  act(() => void frame.dispatchEvent(new Event('load')))
  act(() => void window.dispatchEvent(new MessageEvent('message', { data: { type: MESSAGE.READY, id: 'kehikot.b', protocol: PROTOCOL }, source: inside as never, origin: 'null' })))
  const opened = sent.find((one) => one.type === MESSAGE.OPENED)!
  expect(opened.item).toBe('q')
  act(() => void window.dispatchEvent(new MessageEvent('message', { data: { type: MESSAGE.LANDED, protocol: PROTOCOL, item: 'q', go: opened.go, landed: 'conversation', why: 'further up' }, source: inside as never, origin: 'null' })))
  expect(cleared).toEqual([keys])
})

test('opened again while the agent works, or after it proposed: nothing is started twice', async () => {
  if (!inChild) return
  const seen = host(() => adoption({ agent: { module: 'kehikot.b', name: 'B' }, at: AT, task: STARTED }))
  await render(<Adopt.AdoptDialog project={1} item={ITEM_KEY} kehikko="k1" onClose={() => {}} />)
  await settle()
  expect(seen.some((one) => one.path === '/host/inbox/run-start')).toBe(false)
  expect(document.querySelector('[data-adopt-task="started"]')).not.toBeNull()
  act(() => unmount?.())
  document.body.innerHTML = ''
  /* An agent proposed from a conversation the host no longer follows: its one press, even with none primary. */
  const again = host(() => adoption({ taskAgents: [{ module: 'kehikot.a', name: 'A' }, { module: 'kehikot.b', name: 'B' }], proposal: { epic: 'auth', parts: [], conversations: [], why: 'Same repository.' } }))
  await render(<Adopt.AdoptDialog project={1} item={ITEM_KEY} kehikko="k1" onClose={() => {}} />)
  await settle()
  expect(again.some((one) => one.path === '/host/inbox/run-start')).toBe(false)
  expect(document.querySelector('[data-adopt-choose]')).toBeNull()
  expect(document.querySelector('[data-adopt-confirm="proposal"]')!.textContent).toBe('Adopt into Auth')
})

test('Close only closes; Cancel adoption stops the run that holds the item, and closes', async () => {
  if (!inChild) return
  const seen = host(() => adoption({ agent: { module: 'kehikot.b', name: 'B' }, at: AT, task: STARTED, run: 5 }))
  const closed: (string | null)[] = []
  await render(<Adopt.AdoptDialog project={1} item={ITEM_KEY} kehikko="k1" onClose={(said) => closed.push(said)} />)
  await settle()
  expect(button('Cancel adoption')).toBeDefined()
  await act(async () => button('Close')!.click())
  expect(seen.some((one) => one.path === '/host/inbox/run-stop')).toBe(false)
  await act(async () => button('Cancel adoption')!.click())
  await settle()
  expect(seen.find((one) => one.path === '/host/inbox/run-stop')!.body).toEqual({ project: 1, run: 5, pressed: true })
  expect(closed).toEqual([null, null])
})

test('while the agent works the person may choose a space themselves, and go back to it', async () => {
  if (!inChild) return
  const closed: (string | null)[] = []
  const seen = host(() => adoption({ agent: { module: 'kehikot.b', name: 'B' }, at: AT, task: STARTED }))
  await render(<Adopt.AdoptDialog project={1} item={ITEM_KEY} kehikko="k1" onClose={(said) => closed.push(said)} />)
  await settle()
  expect(document.querySelector('[data-adopt-picker]')).toBeNull()
  await act(async () => button('Choose a space myself')!.click())
  expect(document.querySelector('[data-adopt-picker]')).not.toBeNull()
  await act(async () => button('Back to B')!.click())
  expect(document.querySelector('[data-adopt-picker]')).toBeNull()
  await act(async () => button('Choose a space myself')!.click())
  await act(async () => document.querySelector<HTMLButtonElement>('[data-adopt-confirm="picker"]')!.click())
  await settle()
  expect(seen.find((one) => one.path === '/host/inbox/adopt')!.body).toMatchObject({ epic: 'auth' })
  expect(closed).toEqual(['Added to Auth'])
})

test('a reread that fails leaves the dialog as it stands', async () => {
  if (!inChild) return
  let now: Record<string, unknown> = { agent: { module: 'kehikot.b', name: 'B' }, at: AT, task: STARTED }
  host(() => adoption(now))
  const closed: (string | null)[] = []
  const el = document.createElement('div')
  document.body.appendChild(el)
  const root = createRoot(el)
  unmount = () => root.unmount()
  await act(async () => root.render(<Adopt.AdoptDialog project={1} item={ITEM_KEY} kehikko="k1" news={1} onClose={(said) => closed.push(said)} />))
  await settle()
  now = { outcome: 'declined', why: 'No.', item: null }
  await act(async () => root.render(<Adopt.AdoptDialog project={1} item={ITEM_KEY} kehikko="k1" news={2} onClose={(said) => closed.push(said)} />))
  await settle()
  expect(document.querySelector('[data-adopt-task="started"]')).not.toBeNull()
  expect(document.querySelector('[data-adopt-dialog]')!.textContent).toContain('Adopt !7')
  expect(closed).toEqual([])
})

test('several agents and none primary: the cubes, made primary unless the person says not to, then started', async () => {
  if (!inChild) return
  const several = () => adoption({ at: AT, taskAgents: [{ module: 'kehikot.a', name: 'A' }, { module: 'kehikot.b', name: 'B' }] })
  const open = async (keep: boolean) => {
    const seen = host(several, { result: STARTING })
    const made: [number, string][] = []
    await render(<Adopt.AdoptDialog project={1} item={ITEM_KEY} kehikko="k1" makePrimary={async (id, module) => void made.push([id, module])} onClose={() => {}} />)
    await settle()
    const ask = document.querySelector('[data-adopt-choose]')!
    expect([...ask.querySelectorAll('[data-agent-cube]')].map((one) => one.getAttribute('data-agent-cube'))).toEqual(['kehikot.a', 'kehikot.b'])
    expect(ask.querySelector('[data-agent-becomes]')!.textContent).toContain('Make it this kehikko’s primary agent')
    /* Nothing is started, and the picker waits, until the person chooses. */
    expect(seen.some((one) => one.path === '/host/inbox/run-start')).toBe(false)
    expect(document.querySelector('[data-adopt-picker]')).toBeNull()
    await act(async () => ask.querySelector<HTMLButtonElement>('[data-agent-cube="kehikot.b"]')!.click())
    if (!keep) await act(async () => document.querySelector<HTMLButtonElement>('#adopt-primary')!.click())
    await act(async () => document.querySelector<HTMLButtonElement>('[data-adopt-confirm="agent"]')!.click())
    await settle()
    expect(document.querySelector('[data-adopt-choose]')).toBeNull()
    const tasks = seen.filter((one) => one.path === '/host/inbox/run-start')
    expect(tasks).toHaveLength(1)
    expect(tasks[0]!.body).toMatchObject({ agent: 'kehikot.b' })
    act(() => unmount?.())
    document.body.innerHTML = ''
    return made
  }
  expect(await open(true)).toEqual([[3, 'kehikot.b']])
  expect(await open(false)).toEqual([])
})

test('agents on no container of the kehikko: asked between, and none of them offered as its primary', async () => {
  if (!inChild) return
  host(() => adoption({ at: AT, placed: false, taskAgents: [{ module: 'kehikot.a', name: 'A' }, { module: 'kehikot.b', name: 'B' }] }))
  await render(<Adopt.AdoptDialog project={1} item={ITEM_KEY} kehikko="k1" onClose={() => {}} />)
  await settle()
  expect(document.querySelector('[data-adopt-choose]')!.textContent).toContain('No agent is on this kehikko.')
  expect(document.querySelector('#adopt-primary')).toBeNull()
})

test('no agent module that can: the picker alone; and “choose myself” from the cubes is the picker too', async () => {
  if (!inChild) return
  const seen = host(() => adoption({ taskAgents: [] }))
  await render(<Adopt.AdoptDialog project={1} item={{ module: 'kehikko.tracker', id: 'x' }} kehikko="k1" onClose={() => {}} />)
  expect(document.querySelector('[data-adopt-picker]')).not.toBeNull()
  expect(document.querySelector('[data-adopt-choose]')).toBeNull()
  expect(seen.some((one) => one.path === '/host/inbox/run-start')).toBe(false)
  act(() => unmount?.())
  document.body.innerHTML = ''
  host(() => adoption({ taskAgents: [{ module: 'kehikot.a', name: 'A' }, { module: 'kehikot.b', name: 'B' }] }))
  await render(<Adopt.AdoptDialog project={1} item={{ module: 'kehikko.tracker', id: 'x' }} kehikko="k1" onClose={() => {}} />)
  await act(async () => button('Choose a space myself')!.click())
  expect(document.querySelector('[data-adopt-choose]')).toBeNull()
  expect(document.querySelector('[data-adopt-picker]')).not.toBeNull()
})

test('the agent did not start: why, in its words, and the picker; never “did not answer”', async () => {
  if (!inChild) return
  const closed: (string | null)[] = []
  const seen = host(() => adoption({ agent: { module: 'kehikot.b', name: 'B' } }), { result: { ...STARTING, phase: 'failed', why: 'B didn’t start a session: its program is not signed in.' } })
  await render(<Adopt.AdoptDialog project={1} item={{ module: 'kehikko.tracker', id: 'x' }} kehikko="k1" onClose={(said) => closed.push(said)} />)
  await act(async () => new Promise((done) => setTimeout(done, 40)))
  expect(document.querySelector('[data-adopt-task="failed"]')!.textContent).toBe('B didn’t start a session: its program is not signed in.')
  expect(document.querySelector('[data-adopt-picker]')).not.toBeNull()
  expect(closed).toEqual([])
  /* And another try, on the person's press. */
  await act(async () => button('Try again')!.click())
  await settle()
  expect(seen.filter((one) => one.path === '/host/inbox/run-start')).toHaveLength(2)
})

test('the host failed: its reason, not “HTTP 500”', async () => {
  if (!inChild) return
  host(() => adoption({ agent: { module: 'kehikot.b', name: 'B' } }), {
    status: 500,
    body: { ok: false, error: 'Kehikot failed while answering POST /host/inbox/run-start: Body already used', why: 'Kehikot failed while answering POST /host/inbox/run-start: Body already used' },
  })
  await render(<Adopt.AdoptDialog project={1} item={{ module: 'kehikko.tracker', id: 'x' }} kehikko="k1" onClose={() => {}} />)
  await act(async () => new Promise((done) => setTimeout(done, 40)))
  const said = document.querySelector('[data-adopt-task="failed"]')!.textContent!
  expect(said).toBe('Kehikot failed while answering POST /host/inbox/run-start: Body already used. Nothing was changed.')
  expect(said).not.toContain('HTTP 500')
})

test('the host’s server could not be reached: said as that, with its reason', async () => {
  if (!inChild) return
  host(() => adoption({ agent: { module: 'kehikot.b', name: 'B' } }), { fail: true })
  await render(<Adopt.AdoptDialog project={1} item={{ module: 'kehikko.tracker', id: 'x' }} kehikko="k1" onClose={() => {}} />)
  const said = document.querySelector('[data-adopt-task="failed"]')!.textContent!
  expect(said).toContain('could not be reached (Load failed)')
  expect(said).not.toContain('did not answer.')
})

test('only confident conversations are listed; the twenty that only worked in the repository fold under one line', async () => {
  if (!inChild) return
  const conversation = (session: string, match: string, reason: string) => ({ module: 'kehikot.b', program: 'B CLI', session, title: session, folder: '', lastActive: 1, match, reason, placed: null, comes: false })
  host(() =>
    adoption({
      taskAgents: [],
      conversations: [conversation('made-it', 'created', 'created !7'), ...Array.from({ length: 20 }, (_, i) => conversation(`other-${i}`, 'folder', 'worked in this repository'))],
    }),
  )
  await render(<Adopt.AdoptDialog project={1} item={{ module: 'kehikko.tracker', id: 'x' }} kehikko="k1" onClose={() => {}} />)
  const list = document.querySelector('[data-adopt-conversations]')!
  expect([...list.querySelectorAll('li')].map((one) => one.getAttribute('data-adopt-match'))).toEqual(['created'])
  const more = list.querySelector<HTMLButtonElement>('[data-adopt-more]')!
  expect(more.textContent).toContain('20 other conversations worked in this repository')
  expect(more.getAttribute('aria-expanded')).toBe('false')
  await act(async () => more.click())
  expect(list.querySelectorAll('[data-adopt-folded] li')).toHaveLength(20)
})

test('an item of another project: neither the open kehikko nor the space open here goes with it, and no container is shown', async () => {
  if (!inChild) return
  const open = async (projectId: number) => {
    const seen = host(() => adoption({ agent: { module: 'kehikot.b', name: 'B' }, at: AT }), { result: STARTED })
    await render(
      <OnCanvas.Adopting
        adopting={{ project: 2, item: ITEM_KEY }}
        projectId={projectId}
        open={{ key: 'open1', placements: [] }}
        from={{ epic: 'here', parts: [] }}
        news="1"
        registry={null}
        theme="dark"
        onPlacements={() => {}}
        onShown={() => {}}
        onClose={() => {}}
        onOpenRun={() => {}}
      />,
    )
    await settle()
    const asked = seen.find((one) => one.path === '/host/inbox/run-start')!.body
    const shows = document.querySelector('[data-adopt-show]') !== null
    act(() => unmount?.())
    document.body.innerHTML = ''
    return { asked, read: seen[0]!.query, shows }
  }
  const elsewhere = await open(1)
  expect(elsewhere.asked).toMatchObject({ project: 2, kehikko: null, from: { epic: null, parts: [] } })
  expect(elsewhere.read).not.toContain('kehikko=')
  expect(elsewhere.shows).toBe(false)
  const here = await open(2)
  expect(here.asked).toMatchObject({ project: 2, kehikko: 'open1', from: { epic: 'here', parts: [] } })
  expect(here.shows).toBe(true)
})
