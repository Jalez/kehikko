import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ActivityItem } from 'kehikot-module-protocol'

import { open as openDb } from '../server/projects/canvases.ts'
import { Inbox } from '../server/inbox/inbox.ts'
import { inboxDesk } from '../server/inbox/inboxRoutes.ts'
import { activityRowsFor } from '../server/inbox/inboxText.ts'
import { addProject } from '../server/projects/projects.ts'
import { foldNameless, isNameless, withNameless, type Entry } from '../src/shared/inbox.ts'

/*
 * Items that identify nothing — no place, and a label of only their module's generic words — are one
 * row per module, with the folder; and a dismissal, of one or of many, is taken back by one press.
 *
 * Rendered in a process of its own, as `whats-new-dom.test.tsx` explains.
 */

const inChild = process.env.INBOX_NAMELESS_DOM === '1'
const CHILD_TESTS = 5

if (!inChild) {
  test('rendered, in a process of its own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], {
      env: { ...process.env, INBOX_NAMELESS_DOM: '1' },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const out = `${run.stdout.toString()}${run.stderr.toString()}`
    if (run.exitCode !== 0) console.error(out)
    expect(run.exitCode).toBe(0)
    expect(out).toMatch(new RegExp(`\\b${CHILD_TESTS} pass`))
  }, 120_000)
}

const entry = (id: string, label: string, more: Partial<Entry> = {}): Entry => ({
  module: 'kehikot.helper',
  name: 'Helper',
  id,
  state: 'attention',
  label,
  priority: 'normal',
  refs: [],
  entered: 10,
  opened: 10,
  closed: null,
  how: null,
  seen: null,
  dismissed: null,
  origin: 'activity',
  ...more,
})

describe.if(!inChild)('what identifies nothing', () => {
  test('is a label of only its module’s name and words for a kind of thing, at no place', () => {
    for (const label of ['Helper session', 'helper', 'Session', 'New conversation', 'Helper background task', '']) expect(isNameless(entry('a', label))).toBe(true)
    for (const label of ['Helper session 1a2b3c4d', 'portal (main) · 1a2b3c4d', 'fix the session', 'Other session']) expect(isNameless(entry('a', label))).toBe(false)
  })

  test('never one with a place, a question, an event, an offer, or the host’s own', () => {
    const bare = 'Helper session'
    expect(isNameless(entry('a', bare, { place: { epic: 'thesis' } }))).toBe(false)
    expect(isNameless(entry('a', bare, { place: { kehikko: '4072c9e5' } }))).toBe(false)
    expect(isNameless(entry('a', bare, { place: { parts: [] } }))).toBe(true)
    expect(isNameless(entry('a', bare, { question: { text: 'Which?', choices: [], to: { module: 'kehikot.helper', session: 's' } } }))).toBe(false)
    expect(isNameless(entry('a', bare, { named: { id: 'x', says: 'X' } }))).toBe(false)
    expect(isNameless(entry('a', bare, { origin: 'offer' }))).toBe(false)
    expect(isNameless(entry('a', 'session', { module: 'kehikko.trackers', name: 'Tracker' }))).toBe(false)
  })

  test('is one row per module and state, with how many and the folder; nothing else is touched', () => {
    const list = [
      entry('a', 'Helper session'),
      entry('b', 'Fix the login'),
      entry('c', 'Helper session'),
      entry('d', 'Helper session', { state: 'done' }),
      entry('e', 'Other session', { module: 'kehikot.other', name: 'Other' }),
      entry('f', 'Helper session', { dismissed: 10 }),
    ]
    expect(foldNameless(list, 'portal').map((one) => [one.id, one.label])).toEqual([
      ['a', '2 × Helper session, in portal'],
      ['b', 'Fix the login'],
      ['d', 'Helper session, in portal'],
      ['e', 'Other session, in portal'],
      ['f', 'Helper session'],
    ])
    expect(foldNameless(list, null)[0]!.label).toBe('2 × Helper session')
    const named = [entry('b', 'Fix the login')]
    expect(foldNameless(named, 'portal')).toBe(named)
    /* An act on the row is an act on what it stands for, and on nothing else. */
    expect(withNameless(list, [{ module: 'kehikot.helper', id: 'a' }]).map((one) => one.id)).toEqual(['a', 'c'])
    expect(withNameless(list, [{ module: 'kehikot.helper', id: 'b' }]).map((one) => one.id)).toEqual(['b'])
  })
})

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
  if (inChild) await GlobalRegistrator.unregister()
})

const bare = (id: string, since = 5): ActivityItem => ({ id, state: 'attention', label: 'Helper session', since })
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe.if(inChild)('through the page’s Inbox', () => {
  let db: Database
  let root: string
  let folder: string
  let project: number
  let inbox: Inbox
  let hook: ReturnType<typeof useInbox> | null
  let told: Entry[]
  let unmount: () => void = () => {}
  const realFetch = globalThis.fetch

  beforeEach(async () => {
    db = openDb(':memory:')
    root = mkdtempSync(join(tmpdir(), 'kehikko-inbox-nameless-'))
    folder = join(root, 'portal')
    mkdirSync(folder)
    const added = addProject(db, folder, 'a project')
    if (!added.ok) throw new Error(added.why)
    project = added.project.id
    inbox = new Inbox(db)
    const desk = inboxDesk({ inbox, pathOf: (id) => (id === project ? folder : undefined), changed: () => undefined })
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), 'http://127.0.0.1:4180')
      return (await desk.route(new Request(url, init), url)) ?? new Response('{}', { status: 404 })
    }) as typeof fetch
    hook = null
    told = []
    function Probe() {
      hook = useInbox({
        project,
        projects: [{ id: project, name: 'a project', path: folder }],
        placed: new Set(['kehikot.helper']),
        answering: new Set(['kehikot.helper']),
        at: { epic: null, parts: [], kehikko: null },
        nameOf: () => 'Helper',
        notify: (one) => told.push(one),
      })
      return null
    }
    inbox.report(project, 'kehikot.helper', 'Helper', [bare('a'), bare('b'), bare('c'), { id: 'n', state: 'attention', label: 'Fix the login', since: 6 }])
    const node = document.createElement('div')
    document.body.append(node)
    const at = createRoot(node)
    await act(async () => at.render(<Probe />))
    unmount = () => at.unmount()
    await act(async () => wait(20))
  })
  afterEach(() => {
    act(() => unmount())
    globalThis.fetch = realFetch
    db.close()
    rmSync(root, { recursive: true, force: true })
  })

  const labels = () => hook!.live.map((one) => one.label).sort()
  const key = (id: string) => ({ module: 'kehikot.helper', id })
  const doing = (what: () => void) =>
    act(async () => {
      what()
      await wait(30)
    })

  test('three are one row, which says how many and the folder; the record keeps all of them', () => {
    expect(labels()).toEqual(['3 × Helper session, in portal', 'Fix the login'])
    expect(inbox.open(project)).toHaveLength(4)
    /* An agent reading the Inbox reads the same rows. */
    expect(activityRowsFor(inbox, db, project).map((one) => one.label).sort()).toEqual(labels())
  })

  test('dismissing the row dismisses all it stands for, and Undo brings back all of them', async () => {
    await doing(() => hook!.act('dismiss', [key('a')]))
    expect(labels()).toEqual(['Fix the login'])
    expect(inbox.open(project).filter((one) => one.dismissed === one.entered).map((one) => one.id).sort()).toEqual(['a', 'b', 'c'])
    await doing(() => expect(hook!.undismiss(key('a'))).toBe(3))
    expect(labels()).toEqual(['3 × Helper session, in portal', 'Fix the login'])
    expect(inbox.open(project).every((one) => one.dismissed === null)).toBe(true)
    /* Once. */
    expect(hook!.undismiss(key('a'))).toBeNull()
  })

  test('Undo takes back the last dismissal only, and never one made before it', async () => {
    await doing(() => hook!.act('dismiss', [key('n')]))
    await doing(() => hook!.act('dismiss', [key('a')]))
    expect(hook!.undismiss(key('n'))).toBeNull()
    await doing(() => void hook!.undismiss(key('b')))
    expect(labels()).toEqual(['3 × Helper session, in portal'])
  })

  test('what was dismissed stays so when the module says the same again, and when it gives it a name', async () => {
    await doing(() => hook!.act('dismiss', [key('a')]))
    await doing(() => void hook!.receive('kehikot.helper', [{ ...bare('a'), label: 'portal · 1a2b3c4d' }, bare('b'), bare('c')]))
    expect(labels()).toEqual([])
  })

  test('several at once are told once', async () => {
    await doing(() => void hook!.receive('kehikot.helper', [bare('a'), bare('b'), bare('c'), bare('x', 50), bare('y', 50), { id: 'z', state: 'attention', label: 'Other thing', since: 50 }]))
    expect(told.map((one) => one.label).sort()).toEqual(['2 × Helper session, in portal', 'Other thing'])
  })
})
