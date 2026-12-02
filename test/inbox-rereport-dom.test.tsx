import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ActivityItem } from 'kehikot-module-protocol'

import { open as openDb } from '../server/projects/canvases.ts'
import { Inbox } from '../server/inbox/inbox.ts'
import type { Present } from '../src/shared/inbox.ts'
import { inboxDesk } from '../server/inbox/inboxRoutes.ts'
import { addProject } from '../server/projects/projects.ts'

/*
 * Jalez/kehikko#195, the page's half: a module's new page that does not say
 * its list again within its grace has what the old page said closed, as
 * `unreported`; one that does keeps it. A module that stops answering closes
 * nothing; one taken off every kehikko of the project does. The host's own items
 * are never closed for having no container. Driven through `useInbox` against a real store,
 * over the real routes (`fetch` is the desk).
 *
 * In a process of its own, as `whats-new-dom.test.tsx` explains.
 */

const inChild = process.env.INBOX_REREPORT_DOM === '1'
const TESTS = 11

if (!inChild) {
  test('a module’s new page re-reports or its old word closes, rendered in a process of its own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], {
      env: { ...process.env, INBOX_REREPORT_DOM: '1' },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const out = `${run.stdout.toString()}${run.stderr.toString()}`
    if (run.exitCode !== 0) console.error(out)
    expect(run.exitCode).toBe(0)
    expect(out).toMatch(new RegExp(`\\b${TESTS} pass`))
  }, 120_000)
}

let React: typeof import('react')
let act: typeof import('react').act
let createRoot: typeof import('react-dom/client').createRoot
let useInbox: typeof import('../src/canvas/useInbox.ts').useInbox

beforeAll(async () => {
  if (!inChild) return
  GlobalRegistrator.register()
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  React = await import('react')
  act = React.act
  ;({ createRoot } = await import('react-dom/client'))
  ;({ useInbox } = await import('../src/canvas/useInbox.ts'))
})

afterAll(async () => {
  if (!inChild) return
  await GlobalRegistrator.unregister()
})

const item = (id: string, state: ActivityItem['state'] = 'attention'): ActivityItem => ({ id, state, label: id, since: 5 })
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

type Hook = ReturnType<typeof useInbox>

describe.if(inChild)('a module’s new page', () => {
  let db: Database
  let folder: string
  let project: number
  let inbox: Inbox
  let hook: Hook | null
  let posts: Record<string, unknown>[]
  let quiet: Set<string>
  let present: Present | null
  let set: (next: { placed?: string[]; answering?: string[] | null }) => Promise<void>
  let unmount: () => void
  const realFetch = globalThis.fetch

  beforeEach(() => {
    db = openDb(':memory:')
    folder = mkdtempSync(join(tmpdir(), 'kehikko-inbox-rereport-'))
    const added = addProject(db, folder, 'a project')
    if (!added.ok) throw new Error(added.why)
    project = added.project.id
    inbox = new Inbox(db)
    posts = []
    quiet = new Set()
    present = null
    inbox.freshBy({ quiet: (id) => quiet.has(id), trackersRead: () => null })
    const desk = inboxDesk({ inbox, pathOf: (id) => (id === project ? folder : undefined), present: () => present, changed: () => undefined })
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), 'http://127.0.0.1:4180')
      if (url.pathname.endsWith('/report')) posts.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
      const response = await desk.route(new Request(url, init), url)
      return response ?? new Response('{}', { status: 404 })
    }) as typeof fetch
    hook = null
  })
  afterEach(() => {
    act(() => unmount())
    globalThis.fetch = realFetch
    db.close()
    rmSync(folder, { recursive: true, force: true })
  })

  async function mount(alive: ReadonlySet<string>, answering: ReadonlySet<string> | null = alive) {
    function Probe() {
      const [at, setAt] = React.useState<{ placed: ReadonlySet<string>; answering: ReadonlySet<string> | null }>({ placed: alive, answering })
      set = (next) =>
        act(async () =>
          setAt((was) => ({
            placed: next.placed ? new Set(next.placed) : was.placed,
            answering: next.answering === undefined ? was.answering : next.answering && new Set(next.answering),
          })),
        )
      hook = useInbox({
        project,
        projects: [{ id: project, name: 'a project', path: folder }],
        ...at,
        at: { epic: null, parts: [], kehikko: null },
        nameOf: (module) => module,
        graceMs: 30,
        rereportMs: 60,
      })
      return null
    }
    const node = document.createElement('div')
    document.body.append(node)
    const root = createRoot(node)
    await act(async () => root.render(<Probe />))
    unmount = () => root.unmount()
    /* The first read of the record. */
    await act(async () => wait(20))
  }

  test('one that says nothing: what the last page said closes as unreported, after the grace and not before', async () => {
    inbox.report(project, 'kehikot.paper', 'Paper', [item('review:e:main.tex')])
    await mount(new Set(['kehikot.paper']))
    expect(hook!.live.map((e) => e.id)).toEqual(['review:e:main.tex'])
    act(() => hook!.greeted('kehikot.paper'))
    await act(async () => wait(20))
    expect(inbox.open(project).map((e) => e.id)).toEqual(['review:e:main.tex'])
    await act(async () => wait(100))
    expect(inbox.all(project).map((e) => [e.id, e.how])).toEqual([['review:e:main.tex', 'unreported']])
    expect(hook!.live).toEqual([])
  })

  test('one that says its list again keeps what is still true', async () => {
    inbox.report(project, 'kehikot.claude', 'Claude', [item('s')])
    await mount(new Set(['kehikot.claude']))
    act(() => hook!.greeted('kehikot.claude'))
    act(() => void hook!.receive('kehikot.claude', [item('s')]))
    await act(async () => wait(120))
    expect(inbox.open(project).map((e) => [e.id, e.how])).toEqual([['s', null]])
    expect(hook!.live.map((e) => e.id)).toEqual(['s'])
  })

  const M = 'kehikot.agent'
  const opened = () => inbox.all(project).map((e) => [e.id, e.closed === null, e.how])

  test('one that stops answering keeps what it had open, and nothing is posted for it', async () => {
    inbox.report(project, M, 'Agent', [item('a'), item('w', 'working')])
    await mount(new Set([M]))
    await set({ answering: [] })
    await act(async () => wait(100))
    expect(opened()).toEqual([['a', true, null], ['w', true, null]])
    expect(hook!.live.map((e) => e.id).sort()).toEqual(['a', 'w'])
    expect(posts).toEqual([])
  })

  test('answering again with the same list keeps it, with no news and no sound; with an empty one it closes', async () => {
    inbox.report(project, M, M, [item('a')])
    await mount(new Set([M]), new Set())
    const was = inbox.open(project)[0]!
    await set({ answering: [M] })
    act(() => hook!.greeted(M))
    act(() => void hook!.receive(M, [item('a')]))
    /* Never out of sight while the server is asked. */
    expect(hook!.live.map((e) => e.id)).toEqual(['a'])
    await act(async () => wait(120))
    expect(inbox.open(project)).toMatchObject([{ id: 'a', entered: was.entered, opened: was.opened }])
    expect(inbox.moves(project)).toHaveLength(1)
    act(() => void hook!.receive(M, []))
    await act(async () => wait(30))
    expect(opened()).toEqual([['a', false, 'listed']])
  })

  test('a page greeted while its server is down is not taken to have said nothing; its grace begins when it answers', async () => {
    inbox.report(project, M, 'Agent', [item('a')])
    await mount(new Set([M]), new Set())
    act(() => hook!.greeted(M))
    await act(async () => wait(200))
    expect(opened()).toEqual([['a', true, null]])
    await set({ answering: [M] })
    await act(async () => wait(150))
    expect(opened()).toEqual([['a', false, 'unreported']])
  })

  test('one taken off every kehikko of the project closes as gone, after the grace; put back within it, it does not', async () => {
    inbox.report(project, M, 'Agent', [item('a')])
    await mount(new Set([M]))
    await set({ placed: [] })
    await act(async () => wait(10))
    await set({ placed: [M] })
    await act(async () => wait(60))
    expect(opened()).toEqual([['a', true, null]])
    await set({ placed: [] })
    await act(async () => wait(80))
    expect(opened()).toEqual([['a', false, 'gone']])
    expect(posts).toHaveLength(1)
    expect(posts[0]).toMatchObject({ unplaced: true })
  })

  test('one the server still has on a kehikko of the project keeps its own, and is asked of once', async () => {
    inbox.report(project, M, 'Agent', [item('a')])
    present = { modules: null, kehikot: null, epics: null, placed: new Set([M]) }
    await mount(new Set([M]))
    await set({ placed: [] })
    await act(async () => wait(80))
    await set({ placed: [] })
    await act(async () => wait(80))
    expect(opened()).toEqual([['a', true, null]])
    expect(posts).toHaveLength(1)
  })

  test('a list that says nothing new is posted again after a minute and not before: when it was heard', async () => {
    await mount(new Set([M]))
    const real = Date.now
    try {
      act(() => void hook!.receive(M, [item('a')]))
      act(() => void hook!.receive(M, [item('a')]))
      await act(async () => wait(20))
      expect(posts).toHaveLength(1)
      const first = inbox.open(project)[0]!.heard!
      Date.now = () => real() + 61_000
      act(() => void hook!.receive(M, [item('a')]))
      await act(async () => wait(20))
      expect(posts).toHaveLength(2)
      expect(inbox.open(project)[0]!.heard! - first).toBeGreaterThanOrEqual(61_000)
      expect(hook!.live[0]!.heard).toBe(inbox.open(project)[0]!.heard!)
    } finally {
      Date.now = real
    }
  })

  test('the host’s own items, and a module never on a kehikko of this project, stand without a container', async () => {
    inbox.report(project, 'kehikko', 'Kehikot', [item('place-ask:x')], { origin: 'host' })
    inbox.report(project, 'kehikot.elsewhere', 'Elsewhere', [item('a')])
    await mount(new Set())
    await act(async () => wait(100))
    expect(inbox.all(project).map((e) => [e.module, e.closed === null])).toEqual([
      ['kehikko', true],
      ['kehikot.elsewhere', true],
    ])
  })

  test('the same record read again with another word on its modules is taken: a host that started again', async () => {
    inbox.report(project, M, 'Agent', [item('a')])
    quiet.add(M)
    await mount(new Set([M]))
    expect(hook!.live[0]!.quiet).toBe(true)
    quiet.clear()
    await act(async () => {
      hook!.refresh()
      await wait(20)
    })
    expect(hook!.live[0]!.quiet).toBeUndefined()
  })

  test('a working item of a module that is not running can be dismissed, and of one that is cannot', async () => {
    inbox.report(project, M, 'Agent', [item('w', 'working')])
    inbox.report(project, 'kehikot.live', 'Live', [item('w', 'working')])
    quiet.add(M)
    await mount(new Set([M, 'kehikot.live']))
    act(() => hook!.dismiss(hook!.live))
    expect(hook!.live.map((e) => e.module)).toEqual(['kehikot.live'])
    await act(async () => wait(30))
    expect(hook!.live.map((e) => e.module)).toEqual(['kehikot.live'])
  })
})
