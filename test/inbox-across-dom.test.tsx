import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { open as openDb } from '../server/projects/canvases.ts'
import { Inbox } from '../server/inbox/inbox.ts'
import { inboxDesk } from '../server/inbox/inboxRoutes.ts'
import { addProject } from '../server/projects/projects.ts'

/*
 * The other projects in the page's Inbox:
 *
 *  - one module's list over two projects ends with both at the server's revision: the answer about
 *    one is not dropped because the other's report is still out;
 *  - the names of their spaces (`useInboxNames`): read for a project with an item whose space is not
 *    known by name, once for each revision, and again when its spaces changed.
 *
 * In a process of its own, as `whats-new-dom.test.tsx` explains.
 */

const inChild = process.env.INBOX_ACROSS_DOM === '1'
const TESTS = 5

if (!inChild) {
  test('the other projects in the page’s Inbox, in a process of its own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], {
      env: { ...process.env, INBOX_ACROSS_DOM: '1' },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const out = `${run.stdout.toString()}${run.stderr.toString()}`
    if (run.exitCode !== 0) console.error(out)
    expect(run.exitCode).toBe(0)
    expect(out).toMatch(new RegExp(`\\b${TESTS} pass`))
  }, 60_000)
}

let React: typeof import('react')
let act: typeof import('react').act
let createRoot: typeof import('react-dom/client').createRoot
let useInbox: typeof import('../src/canvas/useInbox.ts').useInbox
let useInboxNames: typeof import('../src/app/useInboxNames.ts').useInboxNames
let Names: typeof import('../src/host/inboxNames.ts')

beforeAll(async () => {
  if (!inChild) return
  GlobalRegistrator.register()
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  React = await import('react')
  act = React.act
  ;({ createRoot } = await import('react-dom/client'))
  ;({ useInbox } = await import('../src/canvas/useInbox.ts'))
  ;({ useInboxNames } = await import('../src/app/useInboxNames.ts'))
  Names = await import('../src/host/inboxNames.ts')
})

afterAll(async () => {
  if (!inChild) return
  await GlobalRegistrator.unregister()
})

type Entry = import('../src/shared/inbox.ts').Entry
type Elsewhere = import('../src/canvas/useInbox.ts').Elsewhere

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const realFetch = globalThis.fetch

describe.if(inChild)('one list over two projects', () => {
  let db: Database
  const folders: string[] = []
  const paths = new Map<number, string>()
  let inbox: Inbox
  let unmount: () => void = () => undefined

  beforeEach(() => {
    db = openDb(':memory:')
    for (const name of ['one', 'two']) {
      const folder = mkdtempSync(join(tmpdir(), 'kehikko-inbox-across-'))
      folders.push(folder)
      const added = addProject(db, folder, name)
      if (!added.ok) throw new Error(added.why)
      paths.set(added.project.id, folder)
    }
    inbox = new Inbox(db)
    const desk = inboxDesk({ inbox, pathOf: (id) => paths.get(id), changed: () => undefined })
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), 'http://127.0.0.1:4180')
      await wait(5)
      return (await desk.route(new Request(url, init), url)) ?? new Response('{}', { status: 404 })
    }) as typeof fetch
  })
  afterEach(() => {
    act(() => unmount())
    globalThis.fetch = realFetch
    db.close()
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
    paths.clear()
  })

  test('both end at the server’s revision, the other project’s with its entries', async () => {
    const [mine, other] = [...paths.keys()] as [number, number]
    const projects = [...paths].map(([id, path]) => ({ id, name: `p${id}`, path }))
    let hook: ReturnType<typeof useInbox> | null = null
    function Probe() {
      hook = useInbox({ project: mine, projects, placed: new Set(['a.module']), answering: new Set(['a.module']), at: { epic: null, parts: [], kehikko: null }, nameOf: () => 'A', graceMs: 10_000, rereportMs: 10_000 })
      return null
    }
    const root = createRoot(document.body.appendChild(document.createElement('div')))
    await act(async () => root.render(<Probe />))
    unmount = () => root.unmount()
    await act(async () => wait(40))
    await act(async () => {
      /* The other project's report is answered while this one's waits behind it. */
      hook!.receive('a.module', [
        { id: 'x', state: 'attention', label: 'x', since: 5, project: paths.get(other)! },
        { id: 'x', state: 'attention', label: 'x', since: 5, project: paths.get(mine)! },
      ])
      await wait(80)
    })
    expect(inbox.rev(other)).toBeGreaterThan(0)
    expect(hook!.rev).toBe(inbox.rev(mine))
    expect(hook!.others.map((one) => ({ id: one.project.id, rev: one.rev, ids: one.entries.map((e) => e.id) }))).toEqual([{ id: other, rev: inbox.rev(other), ids: ['x'] }])
  })

  test('a notice proposed to be kept is held and counted there, and is no news: no toast, no sound', async () => {
    const [mine, other] = [...paths.keys()] as [number, number]
    const projects = [...paths].map(([id, path]) => ({ id, name: `p${id}`, path }))
    let hook: ReturnType<typeof useInbox> | null = null
    const told: string[] = []
    function Probe() {
      hook = useInbox({ project: mine, projects, placed: new Set(['a.module']), answering: new Set(['a.module']), at: { epic: null, parts: [], kehikko: null }, nameOf: () => 'A', graceMs: 10_000, rereportMs: 10_000, notify: (entry) => told.push(entry.module) })
      return null
    }
    const root = createRoot(document.body.appendChild(document.createElement('div')))
    await act(async () => root.render(<Probe />))
    unmount = () => root.unmount()
    await act(async () => wait(40))
    inbox.report(other, 'kehikko.notices', 'Notice board', [{ id: 'notice:1:1', state: 'attention', label: 'Keep this notice? x', priority: 'low' }], { origin: 'host' })
    inbox.report(other, 'b.module', 'B', [{ id: 'y', state: 'attention', label: 'y' }])
    await act(async () => {
      hook!.refresh(other, inbox.rev(other))
      await wait(40)
    })
    expect(hook!.others[0]!.entries.map((one) => one.module).sort()).toEqual(['b.module', 'kehikko.notices'])
    expect(told).toEqual(['b.module'])
  })
})

describe.if(inChild)('the names of the other projects’ spaces', () => {
  const entry = (place?: Entry['place']): Entry => ({
    module: 'a.module', name: 'A', id: 'x', state: 'attention', label: 'x', priority: 'normal', refs: [],
    entered: 1, opened: 1, closed: null, how: null, seen: null, dismissed: null, origin: 'activity',
    ...(place ? { place } : {}),
  })
  const elsewhere = (id: number, rev: number, ...entries: Entry[]): Elsewhere => ({ project: { id, name: `p${id}`, path: `/w/p${id}` }, rev, entries })
  let asked: number[]
  let answer: (project: number) => Promise<Response> | Response
  let held: ReturnType<typeof useInboxNames>
  let set: (others: readonly Elsewhere[]) => void
  let unmount: () => void

  const spaces = (title: string) => Response.json({ holds: true, epics: [{ slug: 'auth', title, parts: [] }], spaces: [{ id: 'auth', name: title, children: [] }] })

  async function mount(others: readonly Elsewhere[]) {
    function Probe() {
      const [now, setNow] = React.useState(others)
      set = setNow
      held = useInboxNames(now)
      return null
    }
    const root = createRoot(document.body.appendChild(document.createElement('div')))
    await act(async () => root.render(<Probe />))
    unmount = () => root.unmount()
    await act(async () => wait(5))
  }
  const show = (...others: Elsewhere[]) => act(async () => {
    set(others)
    await wait(5)
  })
  const change = (project: number | null) => act(async () => {
    Names.spacesChanged(project)
    await wait(5)
  })

  beforeEach(() => {
    asked = []
    answer = () => spaces('Sign-in')
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const project = Number(new URL(String(input), 'http://127.0.0.1:4180').searchParams.get('project'))
      asked.push(project)
      return answer(project)
    }) as typeof fetch
  })
  afterEach(() => {
    act(() => unmount())
    globalThis.fetch = realFetch
  })

  test('read only for a project with an item that names a space not known, and once for each revision', async () => {
    await mount([elsewhere(2, 1, entry({ epic: 'auth' })), elsewhere(3, 1, entry()), elsewhere(4, 1, entry({ kehikko: 'k' }))])
    expect(asked).toEqual([2])
    expect(Names.namerOf(held[2]!, []).epic('auth')).toBe('Sign-in')
    await show(elsewhere(2, 2, entry({ epic: 'auth' })))
    expect(asked).toEqual([2])
    /* A space it has not heard of: read again, once. */
    await show(elsewhere(2, 3, entry({ epic: 'newer' })))
    await show(elsewhere(2, 3, entry({ epic: 'newer' })))
    expect(asked).toEqual([2, 2])
  })

  test('read again when its spaces changed, whichever project that is, and not for one never read', async () => {
    await mount([elsewhere(2, 1, entry({ epic: 'auth' }))])
    answer = () => spaces('Doors')
    await change(3)
    await show(elsewhere(2, 1, entry({ epic: 'auth' })), elsewhere(3, 1, entry()))
    expect(asked).toEqual([2])
    await change(2)
    expect(asked).toEqual([2, 2])
    expect(Names.namerOf(held[2]!, []).epic('auth')).toBe('Doors')
    /* Changed while it was the open project, so not among the others: read when it is again. */
    await show()
    await change(2)
    answer = () => spaces('Gates')
    expect(asked).toEqual([2, 2])
    await show(elsewhere(2, 1, entry({ epic: 'auth' })))
    expect(Names.namerOf(held[2]!, []).epic('auth')).toBe('Gates')
    await change(null)
    expect(asked).toEqual([2, 2, 2, 2])
  })

  test('an answer a later read overtook is dropped, and a failed read keeps what is held', async () => {
    let late: (response: Response) => void = () => undefined
    answer = () => new Promise<Response>((resolve) => (late = resolve))
    await mount([elsewhere(2, 1, entry({ epic: 'auth' }))])
    answer = () => spaces('New')
    await change(2)
    await act(async () => {
      late(spaces('Old'))
      await wait(5)
    })
    expect(Names.namerOf(held[2]!, []).epic('auth')).toBe('New')
    answer = () => new Response('{}', { status: 500 })
    await change(2)
    expect(Names.namerOf(held[2]!, []).epic('auth')).toBe('New')
  })
})
