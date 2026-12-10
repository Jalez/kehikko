import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ActivityItem } from 'kehikot-module-protocol'

import { open as openDb } from '../server/projects/canvases.ts'
import { Inbox } from '../server/inbox/inbox.ts'
import { inboxDesk } from '../server/inbox/inboxRoutes.ts'
import { addProject } from '../server/projects/projects.ts'

/*
 * A page that reports a module's list (`POST /host/inbox/report`) is answered with the record, and the
 * host tells every page's stream that the record changed (`inboxChanged`, by revision). That news can
 * come down the stream before the POST's answer, and the page then read the record back
 * (`GET /host/inbox`) for a change it was itself about to be answered with: one read more for every
 * list a module says, which an agent at work says every second. `dev/traffic-counts.drive.mjs` counted
 * it, twice a second with two pages open. The news is judged again once the answer is adopted
 * (`refresh` in `src/canvas/useInbox.ts`); news of a change the page did not make still reads.
 *
 * Driven through `useInbox` against a real store over the real routes (`fetch` is the desk), the
 * news told inside the report's own handling, before its answer is back: the race the stream wins.
 * In a process of its own, as `whats-new-dom.test.tsx` explains.
 */

const inChild = process.env.INBOX_OWN_REPORT_DOM === '1'
const TESTS = 2

if (!inChild) {
  test('a page does not read back the record its own report was answered with, rendered in a process of its own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], {
      env: { ...process.env, INBOX_OWN_REPORT_DOM: '1' },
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

const M = 'kehikot.agent'
const working = (n: number): ActivityItem => ({ id: 'work', state: 'working', label: `working ${n}`, since: Date.now() })
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

type Hook = ReturnType<typeof useInbox>

describe.if(inChild)('a page reporting a module’s list', () => {
  let db: Database
  let folder: string
  let project: number
  let inbox: Inbox
  let hook: Hook | null
  let reads: number
  let unmount: () => void
  const realFetch = globalThis.fetch

  beforeEach(() => {
    db = openDb(':memory:')
    folder = mkdtempSync(join(tmpdir(), 'kehikko-inbox-own-report-'))
    const added = addProject(db, folder, 'a project')
    if (!added.ok) throw new Error(added.why)
    project = added.project.id
    inbox = new Inbox(db)
    reads = 0
    /* The stream's news, told while the report is still being answered. */
    const desk = inboxDesk({ inbox, pathOf: (id) => (id === project ? folder : undefined), changed: (id, rev) => hook?.refresh(id, rev) })
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), 'http://127.0.0.1:4180')
      if (url.pathname === '/host/inbox') reads += 1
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

  async function mount() {
    function Probe() {
      hook = useInbox({
        project,
        projects: [{ id: project, name: 'a project', path: folder }],
        placed: new Set([M]),
        answering: new Set([M]),
        at: { epic: null, parts: [], kehikko: null },
        nameOf: (module) => module,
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

  test('an agent saying what it does, again and again, is answered and never read back', async () => {
    await mount()
    expect(reads).toBe(1)
    for (let n = 1; n <= 3; n += 1) {
      act(() => void hook!.receive(M, [working(n)]))
      await act(async () => wait(20))
    }
    expect(inbox.open(project).map((e) => e.label)).toEqual(['working 3'])
    expect(hook!.live.map((e) => e.label)).toEqual(['working 3'])
    expect(reads).toBe(1)
  })

  test('news of a change somebody else made is still read', async () => {
    await mount()
    expect(reads).toBe(1)
    const out = inbox.report(project, 'kehikot.other', 'Other', [{ id: 'x', state: 'attention', label: 'look at this', since: Date.now() }])
    act(() => hook!.refresh(project, out.rev))
    await act(async () => wait(20))
    expect(reads).toBe(2)
    expect(hook!.live.map((e) => e.label)).toEqual(['look at this'])
  })
})
