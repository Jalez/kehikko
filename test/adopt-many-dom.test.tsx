import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'

/*
 * Adopting several items with one conversation, rendered: the dialog (`AdoptManyDialog.tsx`) starts the
 * agent ONCE for all of them, lists each with its proposal, and takes the person's confirm per item or all
 * as proposed, a take-out and a space of their own; Close only closes, Cancel adoption stops. The cards
 * (`AdoptCard.tsx`) say each run's state in words with named buttons, and act on press. Titles are text.
 * In a process of its own for the reason `header-menus.test.tsx` gives.
 */

const inChild = process.env.ADOPT_MANY_DOM === '1'
const TESTS = 8

if (!inChild) {
  test('adopting several items, rendered in a process of its own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], { env: { ...process.env, ADOPT_MANY_DOM: '1' }, stdout: 'pipe', stderr: 'pipe' })
    const out = `${run.stdout.toString()}${run.stderr.toString()}`
    if (run.exitCode !== 0) console.error(out)
    expect(run.exitCode).toBe(0)
    expect(out).toMatch(new RegExp(`\\b${TESTS} pass`))
  }, 60_000)
}

let React: typeof import('react')
let act: typeof import('react').act
let createRoot: typeof import('react-dom/client').createRoot
let Many: typeof import('../src/canvas/AdoptManyDialog.tsx')
let Card: typeof import('../src/canvas/AdoptCard.tsx')
let OnCanvas: typeof import('../src/app/Adopting.tsx')

beforeAll(async () => {
  if (!inChild) return
  GlobalRegistrator.register({ settings: { disableIframePageLoading: true } })
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  React = await import('react')
  act = React.act
  ;({ createRoot } = await import('react-dom/client'))
  Many = await import('../src/canvas/AdoptManyDialog.tsx')
  Card = await import('../src/canvas/AdoptCard.tsx')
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

const HOSTILE = '<img src=x onerror="window.hacked=1"> **bold**'
const KEYS = ['a', 'b', 'c'].map((id) => ({ module: 'kehikko.trackers', id }))
const EPICS = [
  { epic: 'results', title: 'Results', parts: [{ id: 'charts', name: 'Charts' }], refs: [] },
  { epic: 'auth', title: 'Auth', parts: [], refs: [] },
]
const read = (id: string, over: Record<string, unknown> = {}) => ({
  outcome: 'ok',
  why: '',
  item: { ref: `!${id}`, title: id === 'c' ? HOSTILE : `Change ${id}`, url: '', repo: 'g/app', host: 'example.org' },
  epics: EPICS,
  suggested: null,
  conversations: [],
  agent: { module: 'kehikot.c', name: 'Claude' },
  proposal: null,
  at: { id: 3, key: 'k1', name: 'Wide' },
  ...over,
})
const results = { epic: 'results', parts: [], conversations: [], why: 'Same repository.', said: 'Results', real: true }
const runOf = (over: Record<string, unknown> = {}) => ({
  id: 9,
  project: 1,
  projectName: 'App',
  agent: { module: 'kehikot.c', name: 'Claude' },
  phase: 'working',
  why: '',
  view: '/app?session=t-1',
  where: 'Wide',
  kehikko: 'k1',
  items: ['a', 'b', 'c'].map((id) => ({ id, ref: `!${id}`, title: id === 'c' ? HOSTILE : `Change ${id}`, state: 'waiting', proposal: null, said: '' })),
  needs: null,
  sessions: [] as string[],
  at: 1,
  ended: null,
  ...over,
})

/** The host's routes, faked; every request seen. */
function host(answers: { reads?: (id: string) => Record<string, unknown>; run?: () => Record<string, unknown>; runs?: () => unknown[] } = {}) {
  const seen: { path: string; body: any }[] = []
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const at = new URL(url, 'http://127.0.0.1')
    seen.push({ path: at.pathname, body: init?.body ? JSON.parse(String(init.body)) : null })
    if (at.pathname === '/host/inbox/adoption') {
      const id = at.searchParams.get('id')!
      return Response.json({ ok: true, adoption: answers.reads?.(id) ?? read(id) })
    }
    if (at.pathname === '/host/inbox/run-start') return Response.json({ ok: true, result: { task: { module: 'kehikot.c', name: 'Claude', phase: 'started', view: '/app?session=t-1', why: '', where: 'Wide' }, run: answers.run?.() ?? runOf() } })
    if (at.pathname === '/host/inbox/run') return Response.json({ ok: true, run: answers.run?.() ?? runOf() })
    if (at.pathname === '/host/adoptions') return Response.json({ ok: true, runs: answers.runs?.() ?? [] })
    if (at.pathname === '/host/inbox/adopt') return Response.json({ ok: true, result: { outcome: 'adopted', said: 'Added', brought: [], why: '' } })
    if (at.pathname === '/host/inbox/run-stop') return Response.json({ ok: true, result: { outcome: 'stopped', why: '' } })
    if (at.pathname.startsWith('/host/inbox/run-')) return Response.json({ ok: true, result: { outcome: 'done', why: '' } })
    return Response.json({ ok: false }, { status: 404 })
  }) as unknown as typeof fetch
  return seen
}

async function render(node: React.ReactNode) {
  const el = document.createElement('div')
  document.body.appendChild(el)
  const root = createRoot(el)
  await act(async () => root.render(node))
  for (let i = 0; i < 6; i++) await act(async () => {})
  await act(async () => new Promise((done) => setTimeout(done, 30)))
  unmount = () => root.unmount()
  return root
}
const settle = async () => {
  for (let i = 0; i < 6; i++) await act(async () => {})
  await act(async () => new Promise((done) => setTimeout(done, 30)))
}
const q = <T extends Element = HTMLButtonElement>(selector: string) => document.querySelector<T>(selector)

test('ONE conversation for all of them, started once, each listed newest first; a hostile title is text', async () => {
  if (!inChild) return
  const seen = host()
  const closed: unknown[] = []
  await render(<Many.AdoptManyDialog project={1} items={KEYS} kehikko="k1" from={{ epic: null, parts: [] }} onClose={(said) => closed.push(said)} />)
  const starts = seen.filter((one) => one.path === '/host/inbox/run-start')
  expect(starts).toHaveLength(1)
  expect(starts[0]!.body).toMatchObject({ project: 1, items: ['a', 'b', 'c'], kehikko: 'k1', agent: 'kehikot.c', pressed: true })
  expect([...document.querySelectorAll('[data-adopt-item]')].map((one) => one.getAttribute('data-adopt-item'))).toEqual(['a', 'b', 'c'])
  expect(q('[data-adopt-item="c"]')!.textContent).toContain(HOSTILE)
  expect(document.querySelector('img')).toBeNull()
  expect((globalThis as { hacked?: number }).hacked).toBeUndefined()
  /* Close only closes: nothing is stopped. */
  await act(async () => q('[data-adopt-close]')!.click())
  expect(closed).toEqual([null])
  expect(seen.some((one) => one.path === '/host/inbox/run-stop')).toBe(false)
})

test('opened again from its card: the run as it stands, nothing started', async () => {
  if (!inChild) return
  const seen = host()
  await render(<Many.AdoptManyDialog project={1} items={KEYS} run={9} kehikko="k1" onClose={() => {}} />)
  expect(seen.some((one) => one.path === '/host/inbox/run-start')).toBe(false)
  expect(seen.some((one) => one.path === '/host/inbox/run')).toBe(true)
  /* One of them in a run already, opened from the Inbox: that run, never a second. */
  document.body.innerHTML = ''
  const again = host({ reads: (id) => read(id, { run: 9 }) })
  await render(<Many.AdoptManyDialog project={1} items={KEYS} kehikko="k1" onClose={() => {}} />)
  expect(again.some((one) => one.path === '/host/inbox/run-start')).toBe(false)
})

test('per item: confirm the proposal, take one out, a space of the person’s own; and all as proposed', async () => {
  if (!inChild) return
  let now = runOf({ items: runOf().items.map((one: any, i: number) => (i < 2 ? { ...one, state: 'proposed', proposal: results } : one)) })
  const seen = host({ run: () => now })
  await render(<Many.AdoptManyDialog project={1} items={KEYS} run={9} kehikko="k1" onClose={() => {}} />)
  expect(q('[data-adopt-item="a"]')!.textContent).toContain('Proposed: Results. Same repository.')
  await act(async () => q('[data-adopt-item="a"] [data-adopt-item-confirm]')!.click())
  await settle()
  expect(seen.filter((one) => one.path === '/host/inbox/adopt').map((one) => one.body)).toEqual([expect.objectContaining({ id: 'a', epic: 'results', parts: [], pressed: true })])
  await act(async () => q('[data-adopt-item="b"] [data-adopt-out]')!.click())
  await settle()
  expect(seen.find((one) => one.path === '/host/inbox/run-out')!.body).toEqual({ project: 1, run: 9, item: 'b', pressed: true })
  const pick = q<HTMLSelectElement>('[data-adopt-item="c"] [data-adopt-own-pick]')!
  expect(pick.getAttribute('aria-label')).toBe('Choose a space for !c')
  await act(async () => {
    pick.value = 'results/charts'
    pick.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await act(async () => q('[data-adopt-item="c"] [data-adopt-own]')!.click())
  await settle()
  expect(seen.filter((one) => one.path === '/host/inbox/adopt').at(-1)!.body).toMatchObject({ id: 'c', epic: 'results', parts: ['charts'] })
  /* All as proposed: one press, each proposed item adopted. */
  now = runOf({ items: runOf().items.map((one: any) => ({ ...one, state: 'proposed', proposal: results })) })
  document.body.innerHTML = ''
  const all = host({ run: () => now })
  await render(<Many.AdoptManyDialog project={1} items={KEYS} run={9} kehikko="k1" onClose={() => {}} />)
  expect(q('[data-adopt-all]')!.textContent).toBe('Adopt all as proposed (3)')
  await act(async () => q('[data-adopt-all]')!.click())
  await settle()
  expect(all.filter((one) => one.path === '/host/inbox/adopt').map((one) => one.body.id)).toEqual(['a', 'b', 'c'])
})

test('Cancel adoption stops it and closes; needs you is said in words', async () => {
  if (!inChild) return
  const seen = host({ run: () => runOf({ needs: 'May I push?' }) })
  const closed: unknown[] = []
  await render(<Many.AdoptManyDialog project={1} items={KEYS} run={9} kehikko="k1" onClose={(said) => closed.push(said)} />)
  expect(q('[data-adopt-needs]')!.textContent).toContain('Needs you: Claude asks: May I push?')
  await act(async () => q('[data-adopt-stop]')!.click())
  await settle()
  expect(seen.find((one) => one.path === '/host/inbox/run-stop')!.body).toEqual({ project: 1, run: 9, pressed: true })
  expect(closed).toEqual([null])
})

test('the cards: one per run, stacked, each a named region whose state is a word, its buttons named and reachable', async () => {
  if (!inChild) return
  const opened: number[] = []
  host({ runs: () => [runOf({ id: 2, needs: 'May I push?' }), runOf({ id: 1, items: [runOf().items[0]] })] })
  await render(<Card.AdoptCards news="1" onOpen={(run) => opened.push(run.id)} />)
  const cards = [...document.querySelectorAll('[data-adopt-card]')]
  expect(cards.map((one) => one.getAttribute('data-adopt-card-state'))).toEqual(['needs-you', 'working'])
  expect(cards[0]!.getAttribute('aria-label')).toBe('Adoption in App: Needs you. Claude asks: May I push?')
  expect(cards[0]!.querySelector('[data-adopt-card-badge]')!.textContent).toContain('Needs you')
  expect(cards[1]!.querySelector('[data-adopt-card-line]')!.textContent).toBe('Adopting !a with Claude…')
  const buttons = [...cards[1]!.querySelectorAll('button')]
  expect(buttons.map((one) => one.textContent)).toEqual(['Open', 'Stop'])
  for (const one of buttons) expect(one.tabIndex).not.toBe(-1)
  expect(buttons[1]!.getAttribute('aria-label')).toBe('Stop: Adopting !a with Claude…')
  await act(async () => (cards[0]!.querySelector('[data-adopt-card-act="open"]') as HTMLButtonElement).click())
  expect(opened).toEqual([2])
})

test('a card’s Stop, Confirm, Undo and Close act on the person’s press, and it is read again after', async () => {
  if (!inChild) return
  const seen = host({
    runs: () => [
      runOf({ id: 3, items: [{ ...runOf().items[0], state: 'proposed', proposal: results }] }),
      runOf({ id: 4, phase: 'done', ended: 1, items: [{ ...runOf().items[0], state: 'adopted', into: 'Results' }] }),
    ],
  })
  await render(<Card.AdoptCards news="1" onOpen={() => {}} />)
  const card = (id: number) => q(`[data-adopt-card="${id}"]`)!
  expect(card(3).querySelector('[data-adopt-card-line]')!.textContent).toBe('Claude proposes Results')
  expect(card(4).querySelector('[data-adopt-card-line]')!.textContent).toBe('Adopted !a into Results.')
  await act(async () => (card(3).querySelector('[data-adopt-card-act="confirm"]') as HTMLButtonElement).click())
  await settle()
  expect(seen.find((one) => one.path === '/host/inbox/adopt')!.body).toMatchObject({ id: 'a', epic: 'results', kehikko: 'k1', pressed: true })
  await act(async () => (card(3).querySelector('[data-adopt-card-act="stop"]') as HTMLButtonElement).click())
  await settle()
  expect(seen.find((one) => one.path === '/host/inbox/run-stop')!.body).toEqual({ project: 1, run: 3, pressed: true })
  await act(async () => (card(4).querySelector('[data-adopt-card-act="undo"]') as HTMLButtonElement).click())
  await settle()
  expect(seen.find((one) => one.path === '/host/inbox/run-undo')!.body).toEqual({ project: 1, run: 4, pressed: true })
  await act(async () => (card(4).querySelector('[data-adopt-card-act="close"]') as HTMLButtonElement).click())
  await settle()
  expect(seen.find((one) => one.path === '/host/inbox/run-dismiss')!.body).toEqual({ project: 1, run: 4 })
  expect(seen.filter((one) => one.path === '/host/adoptions').length).toBeGreaterThan(4)
})

test('a card’s Open opens its run; the dialog’s framed conversation lands on its question, by the run’s conversation', async () => {
  if (!inChild) return
  host({ runs: () => [runOf({ id: 2, needs: 'May I push?', sessions: ['h-1', 'c-1'] })], run: () => runOf({ id: 2, needs: 'May I push?', sessions: ['h-1', 'c-1'] }) })
  const opened: number[] = []
  await render(
    <OnCanvas.Adopting
      adopting={null}
      projectId={1}
      open={{ key: 'k1', placements: [] }}
      from={{ epic: null, parts: [] }}
      news="1"
      registry={null}
      theme="dark"
      onPlacements={() => {}}
      onShown={() => {}}
      onClose={() => {}}
      onOpenRun={(run) => opened.push(run.id)}
    />,
  )
  await act(async () => (q('[data-adopt-card="2"] [data-adopt-card-act="open"]') as HTMLButtonElement).click())
  expect(opened).toEqual([2])
  document.body.innerHTML = ''
  const landed: string[] = []
  const frameOf = () => ({ entry: 'http://agent.invalid/app', storage: true, themed: (address: string) => address, landing: (session: string) => (landed.push(session), null) })
  await render(<Many.AdoptManyDialog project={1} items={KEYS} run={2} kehikko="k1" frameOf={frameOf} onClose={() => {}} />)
  expect(landed).toEqual(['c-1'])
})

test('no runs: no cards; the host not answering leaves what is drawn', async () => {
  if (!inChild) return
  let answer: unknown[] | null = [runOf()]
  host({ runs: () => answer as unknown[] })
  const root = await render(<Card.AdoptCards news="1" onOpen={() => {}} />)
  expect(document.querySelectorAll('[data-adopt-card]')).toHaveLength(1)
  globalThis.fetch = (async () => {
    throw new TypeError('Load failed')
  }) as unknown as typeof fetch
  await act(async () => root.render(<Card.AdoptCards news="2" onOpen={() => {}} />))
  await settle()
  expect(document.querySelectorAll('[data-adopt-card]')).toHaveLength(1)
  answer = []
  host({ runs: () => answer as unknown[] })
  await act(async () => root.render(<Card.AdoptCards news="3" onOpen={() => {}} />))
  await settle()
  expect(document.querySelectorAll('[data-adopt-card]')).toHaveLength(0)
})
