import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'

import type { Asking } from '../src/host/serviceCalls.ts'
import type { StartOffer, StartState } from '../src/shared/serviceCalls.ts'

/*
 * The host's question before a module has an agent started (`services.call`), rendered: who asks, which
 * agent, where, and the whole text as text; nothing is started by opening it, Start is not where the focus
 * is and waits a moment; what became of it is said and read again on news; and who can when nobody is
 * primary is asked with the cubes Adopt asks with. In a process of its own for the reason
 * `header-menus.test.tsx` gives.
 */

const inChild = process.env.START_DIALOG_DOM === '1'
const TESTS = 11

if (!inChild) {
  test('the start dialog, rendered in a process of its own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], { env: { ...process.env, START_DIALOG_DOM: '1' }, stdout: 'pipe', stderr: 'pipe' })
    const out = `${run.stdout.toString()}${run.stderr.toString()}`
    if (run.exitCode !== 0) console.error(out)
    expect(run.exitCode).toBe(0)
    expect(out).toMatch(new RegExp(`\\b${TESTS} pass`))
  }, 60_000)
}

let React: typeof import('react')
let act: typeof import('react').act
let createRoot: typeof import('react-dom/client').createRoot
let Start: typeof import('../src/canvas/StartDialog.tsx')

beforeAll(async () => {
  if (!inChild) return
  GlobalRegistrator.register()
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  React = await import('react')
  act = React.act
  ;({ createRoot } = await import('react-dom/client'))
  Start = await import('../src/canvas/StartDialog.tsx')
})
afterAll(async () => {
  if (inChild) await GlobalRegistrator.unregister()
})
let unmount: (() => void) | null = null
afterEach(() => {
  if (!inChild) return
  act(() => unmount?.())
  unmount = null
  document.body.innerHTML = ''
})

const ONE = { module: 'stand.one', name: 'One' }
const TWO = { module: 'stand.two', name: 'Two' }
const OFFER: StartOffer = {
  from: { module: 'stand.planner', name: 'Planner' },
  service: 'agent.tasks',
  op: 'start',
  title: 'Wire it up',
  brief: '--yes <b>bold</b>\n[a link](https://e.org)\n<img src=x onerror=alert(1)>',
  agent: ONE,
  choose: [],
  update: [],
  placed: true,
  at: { id: 7, key: 'wide', name: 'Wide' },
  folder: '/Users/somebody/thesis',
  runs: 'It works in the project folder, on the files as they are there now.',
  had: null,
  step: null,
}
const asking = (over: Partial<StartOffer> = {}): Asking => ({ key: 1, call: { module: 'stand.planner', project: 3, kehikko: 'wide', params: { service: 'agent.tasks' } }, from: { epic: 'methods', parts: [] }, offer: { ...OFFER, ...over } })
const state = (over: Partial<StartState> = {}): StartState => ({ id: 5, agent: ONE, title: 'Wire it up', phase: 'starting', why: '', where: 'Wide', session: 'h-1', at: 0, ...over })

function host(answers: { start?: () => StartState; now?: () => StartState; status?: number } = {}) {
  const seen: { path: string; body: any }[] = []
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const at = new URL(url, 'http://127.0.0.1')
    seen.push({ path: at.pathname, body: init?.body ? JSON.parse(String(init.body)) : at.search })
    if (init?.method === 'POST' && answers.status) return Response.json({ ok: false, error: 'It would not.' }, { status: answers.status })
    if (init?.method === 'POST') return Response.json({ ok: true, start: (answers.start ?? (() => state()))() })
    return Response.json({ ok: true, start: (answers.now ?? (() => state()))() })
  }) as unknown as typeof fetch
  return seen
}

interface Drawn {
  closed: boolean[]
  opened: StartState[]
  primary: [number, string][]
  again(news: string): Promise<void>
}
async function draw(one: Asking, { armedAfter = 0, fails = false }: { armedAfter?: number; fails?: boolean } = {}): Promise<Drawn> {
  const el = document.createElement('div')
  document.body.appendChild(el)
  const root = createRoot(el)
  const out: Drawn = { closed: [], opened: [], primary: [], again: async () => {} }
  const dialog = (news: string) => (
    <Start.StartDialog
      asking={one}
      kept="On Wide, in Methods."
      news={news}
      armedAfter={armedAfter}
      makePrimary={async (id, module) => {
        if (fails) throw new Error('it was not saved')
        out.primary.push([id, module])
      }}
      onOpen={(got) => out.opened.push(got)}
      onClose={(dismissed) => out.closed.push(dismissed)}
    />
  )
  await act(async () => root.render(dialog('1')))
  await settle()
  out.again = async (news) => {
    await act(async () => root.render(dialog(news)))
    await settle()
  }
  unmount = () => root.unmount()
  return out
}
const settle = async () => {
  for (let i = 0; i < 4; i++) await act(async () => {})
  await act(async () => new Promise((done) => setTimeout(done, 30)))
}
const get = <T extends HTMLElement>(what: string) => document.querySelector<T>(what)
const press = async (what: string) => {
  await act(async () => get<HTMLButtonElement>(what)!.click())
  await settle()
}

test('who asks, the agent, where it works and is kept, the title and the whole text, as text; nothing is sent by opening it', async () => {
  if (!inChild) return
  const seen = host()
  await draw(asking())
  const row = (name: string) => get(`[data-start-row="${name}"]`)!.textContent
  expect(get('[role="dialog"]')!.textContent).toContain('Planner asks Kehikot to start a conversation with an agent.')
  expect(row('asks')).toContain('Planner')
  expect(row('agent')).toContain('One')
  expect(row('works in')).toContain('/Users/somebody/thesis')
  expect(row('works in')).toContain('in the project folder')
  expect(row('kept')).toContain('On Wide, in Methods.')
  expect(row('title')).toContain('Wire it up')
  const brief = get('[data-start-brief]')!
  expect(brief.textContent).toBe(OFFER.brief)
  expect(brief.children.length).toBe(0)
  expect(get('[data-start-size]')!.textContent).toBe('70 characters, 3 lines')
  expect(seen).toEqual([])
  expect(document.body.textContent).not.toContain('ask again')
})

test('the focus begins on the text, the group is named, and Start waits a moment', async () => {
  if (!inChild) return
  const seen = host()
  await draw(asking(), { armedAfter: 120 })
  expect(document.activeElement).toBe(get('[data-start-brief]'))
  expect(document.getElementById(get('[data-start-brief]')!.getAttribute('aria-labelledby')!)!.textContent).toBe('What it is told, exactly as it is sent')
  const go = get<HTMLButtonElement>('[data-start-go]')!
  expect(go.disabled).toBe(true)
  await press('[data-start-go]')
  expect(seen).toEqual([])
  await act(async () => new Promise((done) => setTimeout(done, 150)))
  expect(go.disabled).toBe(false)
  expect(go.textContent).toBe('Start One')
})

test('Start sends what was shown, says how far it got, and reads it again on news; Open goes there', async () => {
  if (!inChild) return
  let now = state()
  const seen = host({ now: () => now })
  const drawn = await draw(asking())
  await press('[data-start-go]')
  expect(seen[0]).toEqual({ path: '/host/service-calls/start', body: { ...asking().call, from: { epic: 'methods', parts: [] }, agent: 'stand.one', again: false } })
  expect(get('[role="status"]')!.textContent).toBe('One is starting it.')
  expect(get('[data-start-go]')).toBeNull()
  /* In view whatever was scrolled, and where the keyboard is now that Start is gone. */
  expect(get('[data-modal-body]')!.contains(get('[role="status"]'))).toBe(false)
  expect(document.activeElement).toBe(get('[role="status"]'))
  const reads = () => seen.filter((one) => one.path === '/host/service-calls/start' && typeof one.body === 'string').length
  const before = reads()
  now = state({ phase: 'started', session: 'c-1' })
  await drawn.again('2')
  expect(reads()).toBe(before + 1)
  expect(get('[role="status"]')!.textContent).toBe('One started it in a new conversation, kept on Wide.')
  await drawn.again('3')
  expect(reads()).toBe(before + 1)
  await press('[data-start-open]')
  expect(drawn.opened).toEqual([now])
  expect(drawn.closed).toEqual([])
})

test('Cancel and the close button start nothing and are a dismissal; closed once started is not', async () => {
  if (!inChild) return
  const seen = host()
  const first = await draw(asking())
  await press('[data-start-cancel]')
  await press('[data-modal-close]')
  expect(first.closed).toEqual([true, true])
  expect(seen).toEqual([])
  await press('[data-start-go]')
  await press('[data-start-cancel]')
  expect(first.closed).toEqual([true, true, false])
})

test('two presses on Start send one', async () => {
  if (!inChild) return
  const seen = host()
  await draw(asking())
  await act(async () => {
    const go = get<HTMLButtonElement>('[data-start-go]')!
    go.click()
  })
  await act(async () => get<HTMLButtonElement>('[data-start-go]')?.click())
  await settle()
  expect(seen.filter((one) => one.body?.module).length).toBe(1)
})

test('it could not be started: why, and another try; not known: said, and started again only on that press', async () => {
  if (!inChild) return
  let answer = state({ phase: 'failed', why: 'One didn’t start it: it is not signed in.', session: null })
  const seen = host({ start: () => answer })
  await draw(asking())
  await press('[data-start-go]')
  expect(get('[data-start-state="failed"]')!.textContent).toBe('One didn’t start it: it is not signed in.')
  expect(get('[data-start-open]')).toBeNull()
  answer = state({ phase: 'unknown', why: 'One may not have started it.', session: null })
  await press('[data-start-again]')
  expect(seen.at(-1)!.body.again).toBe(false)
  expect(get('[data-start-again]')!.textContent).toBe('Start again')
  await press('[data-start-again]')
  expect(seen.at(-1)!.body.again).toBe(true)
})

test('the host does not answer, or refuses: in words', async () => {
  if (!inChild) return
  host({ status: 400 })
  await draw(asking())
  await press('[data-start-go]')
  expect(get('[data-start-state="failed"]')!.textContent).toBe('It would not.')
  globalThis.fetch = (async () => {
    throw new TypeError('Load failed')
  }) as unknown as typeof fetch
  await press('[data-start-again]')
  expect(get('[data-start-state="unknown"]')!.textContent).toContain('not known whether it was started')
})

test('the same was started a moment ago: shown as it stands, with Open and no Start', async () => {
  if (!inChild) return
  const seen = host()
  const drawn = await draw(asking({ had: state({ phase: 'started', session: 'c-1' }) }))
  expect(get('[data-start-state="started"]')!.textContent).toContain('so it is not started twice')
  expect(get('[data-start-go]')).toBeNull()
  await press('[data-start-open]')
  expect(drawn.opened.length).toBe(1)
  await press('[data-start-cancel]')
  expect(drawn.closed).toEqual([false])
  expect(seen).toEqual([])
})

test('two can and none is primary: the cubes, and the one chosen is made primary first unless the person says not to', async () => {
  if (!inChild) return
  const seen = host()
  const choose = { agent: null, choose: [ONE, TWO] }
  const drawn = await draw(asking(choose))
  expect(get('[role="radiogroup"]')!.getAttribute('aria-label')).toBe('Agents that can start it')
  await press('[data-agent-cube="stand.two"]')
  expect(get('[data-start-go]')!.textContent).toBe('Start Two')
  await press('[data-start-go]')
  expect(drawn.primary).toEqual([[7, 'stand.two']])
  expect(seen[0]!.body.agent).toBe('stand.two')
  act(() => unmount?.())
  document.body.innerHTML = ''
  const not = await draw(asking(choose))
  await press('#start-primary')
  await press('[data-start-go]')
  expect(not.primary).toEqual([])
  act(() => unmount?.())
  document.body.innerHTML = ''
  /* It could not be kept: nothing is started. */
  const before = seen.length
  await draw(asking(choose), { fails: true })
  await press('[data-start-go]')
  expect(get('[data-start-state="failed"]')!.textContent).toContain('nothing was started: it was not saved')
  expect(seen.length).toBe(before)
})

test('nobody can: in words, with the way to add one or the update it needs', async () => {
  if (!inChild) return
  host()
  const none = await draw(asking({ agent: null, placed: false }))
  expect(get('[data-start-none]')!.textContent).toContain('No agent that can start work is on this kehikko.')
  expect(get('[data-start-go]')).toBeNull()
  expect(get('[data-start-add]')!.textContent).toBe('Add an agent module')
  await press('[data-start-add]')
  expect(none.closed).toEqual([true])
  act(() => unmount?.())
  document.body.innerHTML = ''
  await draw(asking({ agent: null, update: [ONE] }))
  expect(get('[data-start-none]')!.textContent).toContain('One on this kehikko cannot start work in this version.')
  expect(get('[data-start-add]')!.textContent).toBe('Update One')
})

test('for a step: its space, the worktree’s folder, branch and base with how old it is, what the agent is given, and making said after Start', async () => {
  if (!inChild) return
  const fetchedAt = Date.now() - 3 * 86_400_000
  const folder = '/Users/somebody/site-worktrees/auth--login--wire-the-login'
  const step: NonNullable<StartOffer['step']> = {
    title: 'Wire the login',
    space: { ids: ['auth', 'login', 'wire-the-login'], names: ['Auth', 'Login', 'Wire the login'], there: false },
    checkout: { outcome: 'none', folder, branch: 'space/auth--login--wire-the-login', base: { branch: 'main', of: 'origin', commit: 'abcdef0123456789', fetchedAt }, notes: ['<b>A note</b> as text.'] },
    takes: [],
  }
  const seen = host({ start: () => state({ making: true, session: null }), now: () => state({ making: true, session: null }) })
  await draw(asking({ step }))
  const text = (row: string) => get(`[data-start-row="${row}"]`)!.textContent!
  expect(text('space')).toContain('Auth › Login › Wire the login (made when you press Start)')
  expect(get('[data-start-folder]')!.textContent).toBe(folder)
  expect(get('[data-start-branch]')!.textContent).toBe('On the branch space/auth--login--wire-the-login.')
  expect(get('[data-start-base]')!.textContent).toBe('It starts from main (abcdef0) as last fetched, 3 days ago. Nothing was fetched for it.')
  expect(text('worktree')).toContain('<b>A note</b> as text.')
  expect(document.querySelector('[data-start-row="worktree"] b')).toBeNull()
  expect(text('works in')).toContain('One cannot be given a folder of its own yet, so it works in the project folder')
  expect(text('kept')).toBe('KeptOn Wide, in Auth › Login › Wire the login.')
  /* Nothing is made by opening it. */
  expect(seen).toEqual([])
  await press('[data-start-go]')
  /* The press, then the start read again while it is making. */
  expect(seen[0]!.body).toMatchObject({ module: 'stand.planner', agent: 'stand.one' })
  expect(get('[data-start-state="starting"]')!.textContent).toContain('Kehikot is making the step’s space and its worktree.')
  act(() => unmount?.())
  document.body.innerHTML = ''
  /* No repository: none, in words; an agent that takes a folder is told the project folder all the same. */
  await draw(asking({ step: { ...step, checkout: { outcome: 'no-git', why: 'This project has no git repository of its own in its folder, so its spaces have no worktree.' }, takes: ['stand.one'] } }))
  expect(text('worktree')).toContain('None')
  expect(text('works in')).toContain('It works in the project folder')
})
