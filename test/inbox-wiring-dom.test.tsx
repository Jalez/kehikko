import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'

import { announceReadsChanged } from '../src/host/readsNews.ts'

/*
 * The Inbox as the page wires it (`useInboxWiring`, `app/useInboxWiring.ts`),
 * run with the page's own state around it:
 *
 *   - "Next that needs me" is Alt+Shift+N, by `code`, never in a text field
 *     and never with Ctrl or ⌘: with the Inbox's module not on this kehikko it
 *     opens the bar's panel; with it here, it lights that container, hands it
 *     the keyboard and tells it the next item, and the next press the one after;
 *   - the item Next told is the one a module's page may open without a press
 *     of its own (`inbox.open`), and no other;
 *   - the bar's count says how many need the person and offers to add the
 *     Inbox's module where it is not.
 *
 * In a process of its own, for the reason `header-menus.test.tsx` gives.
 */

const inChild = process.env.INBOX_WIRING_DOM === '1'
const TESTS = 12

if (!inChild) {
  test('the Inbox as the page wires it, in a process of its own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], {
      env: { ...process.env, INBOX_WIRING_DOM: '1' },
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
let Hook: typeof import('../src/app/useInboxWiring.ts')

type Entry = import('../src/shared/inbox.ts').Entry

const realFetch = globalThis.fetch

beforeAll(async () => {
  if (!inChild) return
  GlobalRegistrator.register({ url: 'http://127.0.0.1:7700/', settings: { disableIframePageLoading: true } })
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  globalThis.fetch = (async () => new Response('{}', { status: 404 })) as unknown as typeof fetch
  React = await import('react')
  act = React.act
  ;({ createRoot } = await import('react-dom/client'))
  Hook = await import('../src/app/useInboxWiring.ts')
})

afterAll(async () => {
  if (!inChild) return
  globalThis.fetch = realFetch
  await GlobalRegistrator.unregister()
})

afterEach(() => {
  if (!inChild) return
  document.body.innerHTML = ''
})

const INBOX = 'kehikot.inbox'
const entry = (id: string, entered: number): Entry =>
  ({
    module: 'kehikot.agent',
    name: 'Agent',
    id,
    state: 'attention',
    label: `Item ${id}`,
    priority: 'normal',
    refs: [],
    entered,
    opened: entered,
    closed: null,
    how: null,
    seen: null,
    dismissed: null,
  }) as unknown as Entry
const ENTRIES = [entry('a', 1), entry('b', 2)]

/** The page around the hook: what it pressed, lit, opened and drew, readable. */
interface Around {
  placed: boolean
  /** The protocol the Inbox's module says it was built with. */
  built?: string
  projectId?: number
  entries?: readonly Entry[]
  others?: readonly import('../src/canvas/useInbox.ts').Elsewhere[]
  namesOf?: (project: number) => import('../src/shared/activity.ts').Namer
}
const NAMELESS = { epic: () => null, part: () => null, kehikko: () => null }
const namesOf = () => NAMELESS
const NO_ONE: Around['others'] = []
async function mount(around: Around) {
  let set: (next: Partial<Around>) => void = () => {}
  const page = {
    told: [] as unknown[],
    opened: [] as Entry[],
    openedIn: [] as (number | null | undefined)[],
    inboxOpen: false,
    hook: null as unknown as ReturnType<typeof Hook.useInboxWiring>,
    inboxAskRef: null as unknown as { current: NonNullable<import('../src/host/ask.ts').CanvasControls['inbox']> },
  }
  const presses = {
    inbox: (id: string, signal: unknown) => {
      page.told.push(['inbox', id, signal])
      return true
    },
    focus: (id: string) => {
      page.told.push(['focus', id])
      return true
    },
  } as unknown as import('../src/host/presses.ts').Presses
  const muted = new Set<string>()
  const inboxOf = (entries: readonly Entry[], others: NonNullable<Around['others']>) =>
    ({
    open: entries,
    others,
    all: entries,
    live: entries,
    earlier: [],
    rev: 1,
    muted,
    act: () => {},
    answer: () => {},
    use: () => {},
    see: () => {},
  }) as unknown as Parameters<typeof Hook.useInboxWiring>[0]['inbox']
  const registry = {
    presences: [{ id: INBOX, name: 'Inbox', condition: 'ready', icon: null, module: { version: '1.0.0', build: { protocol: around.built ?? '2.112.0' }, declares: { uses: ['inbox:person'] } } }],
    sweep: { dir: '', rejected: [] },
  } as unknown as import('../src/host/registry.ts').RegistryView
  const open = { key: 'main', placements: around.placed ? [{ i: INBOX }] : [] }
  const project = { name: 'p1' }
  const projects = [1, 2, 3].map((id) => ({ id, name: `p${id}`, path: `/w/p${id}`, epics: true, git: true, shared: false }))
  const about = { epic: null, parts: [], selection: [] } as unknown as Parameters<typeof Hook.useInboxWiring>[0]['about']
  function Page() {
    const [inboxOpen, setInboxOpen] = React.useState(false)
    const [now, setNow] = React.useState(around)
    set = (next) => setNow((was) => ({ ...was, ...next }))
    const inbox = React.useMemo(() => inboxOf(now.entries ?? ENTRIES, now.others ?? NO_ONE!), [now.entries, now.others])
    const inboxAskRef = React.useRef<NonNullable<import('../src/host/ask.ts').CanvasControls['inbox']>>(() => Promise.resolve({ ok: false, reason: 'failed', error: '' }) as never)
    const hook = Hook.useInboxWiring({
      inbox,
      registry,
      open,
      projectId: now.projectId ?? 1,
      project,
      projects,
      about,
      presses,
      moduleName: (id) => id,
      activityNames: { epic: () => null, part: () => null, kehikko: () => null },
      namesOf: now.namesOf ?? namesOf,
      flashContainer: (module) => page.told.push(['flash', module]),
      inboxOpen,
      setInboxOpen,
      goToEntry: (one, project) => {
        page.opened.push(one)
        page.openedIn.push(project)
      },
      setTrouble: () => {},
      onPlaceRef: { current: () => {} },
      inboxAskRef,
    })
    Object.assign(page, { inboxOpen, hook, inboxAskRef })
    return null
  }
  const node = document.createElement('div')
  document.body.append(node)
  const root = createRoot(node)
  await act(async () => root.render(<Page />))
  return { page, change: (next: Partial<Around>) => act(async () => set(next)), unmount: () => act(async () => root.unmount()) }
}

const chord = (more: Partial<KeyboardEventInit> = {}, target: EventTarget = window) =>
  act(async () => {
    target.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyN', key: 'N', altKey: true, shiftKey: true, bubbles: true, ...more }))
  })

describe.if(inChild)('useInboxWiring', () => {
  test('Next with the Inbox not on this kehikko opens the panel; not from a text field, not with Ctrl', async () => {
    const { page, unmount } = await mount({ placed: false })
    const field = document.createElement('input')
    document.body.append(field)
    await chord({}, field)
    await chord({ ctrlKey: true })
    expect(page.inboxOpen).toBe(false)
    await chord()
    expect(page.inboxOpen).toBe(true)
    expect(page.told.filter((one) => (one as unknown[])[0] === 'inbox' && ((one as unknown[])[2] as { kind: string }).kind === 'next')).toEqual([])
    await unmount()
  })

  test('Next with the Inbox here lights it, hands it the keyboard and tells it the next item, then the one after', async () => {
    const { page, unmount } = await mount({ placed: true })
    page.told.length = 0
    await chord()
    expect(page.inboxOpen).toBe(false)
    expect(page.told).toEqual([
      ['flash', INBOX],
      ['focus', INBOX],
      ['inbox', INBOX, { kind: 'next', rev: 1, next: { module: 'kehikot.agent', id: 'a' } }],
      /* The next item moved on, which is news to the Inbox modules here. */
      ['inbox', INBOX, { kind: 'changed', rev: 1 }],
    ])
    page.told.length = 0
    await chord()
    expect(page.told).toContainEqual(['inbox', INBOX, { kind: 'next', rev: 1, next: { module: 'kehikot.agent', id: 'b' } }])
    await unmount()
  })

  test('the desktop app’s event is the chord: the same panel, the same items, and none of it after the page is gone', async () => {
    const raise = () => act(async () => void window.dispatchEvent(new Event('kehikot:next')))
    const away = await mount({ placed: false })
    await raise()
    expect(away.page.inboxOpen).toBe(true)
    await away.unmount()

    const { page, unmount } = await mount({ placed: true })
    /* A field the person types in does not hold a menu item back. */
    const field = document.createElement('input')
    document.body.append(field)
    field.focus()
    page.told.length = 0
    await raise()
    expect(page.told.slice(0, 2)).toEqual([['flash', INBOX], ['focus', INBOX]])
    /* One walk: the chord goes on from where the event left it. */
    await chord()
    expect(nextsOf(page)).toEqual([{ module: 'kehikot.agent', id: 'a' }, { module: 'kehikot.agent', id: 'b' }])
    await unmount()
    page.told.length = 0
    await raise()
    expect(page.told).toEqual([])
  })

  test('the item Next told may be opened by the Inbox page without a press, and no other', async () => {
    const { page, unmount } = await mount({ placed: true })
    const refused = await page.inboxAskRef.current(INBOX, 'inbox.open', { module: 'kehikot.agent', id: 'a' }, false)
    expect(refused).toMatchObject({ ok: true, data: { outcome: 'declined' } })
    expect(page.opened).toEqual([])
    await chord()
    const other = await page.inboxAskRef.current(INBOX, 'inbox.open', { module: 'kehikot.agent', id: 'b' }, false)
    expect(other).toMatchObject({ ok: true, data: { outcome: 'declined' } })
    const told = await page.inboxAskRef.current(INBOX, 'inbox.open', { module: 'kehikot.agent', id: 'a' }, false)
    expect(told).toMatchObject({ ok: true, data: { outcome: 'opened' } })
    expect(page.opened.map((one) => one.id)).toEqual(['a'])
    await unmount()
  })

  const elsewhere = (id: number, rev: number, entries: readonly Entry[]) => ({ project: { id, name: `p${id}`, path: `/w/p${id}` }, rev, entries })
  const nextsOf = (page: { told: unknown[] }) =>
    (page.told as unknown[][]).filter((one) => one[0] === 'inbox' && (one[2] as { kind: string }).kind === 'next').map((one) => (one[2] as { next: unknown }).next)
  const changedOf = (page: { told: unknown[] }) => (page.told as unknown[][]).filter((one) => one[0] === 'inbox' && (one[2] as { kind: string }).kind === 'changed').length

  test('Next goes on through every project, with its project when it is another, and after the switch that makes', async () => {
    /* The same key in two projects, pressing alike; a later one in a third. */
    const mine = [entry('same', 1)]
    const { page, change, unmount } = await mount({ placed: true, entries: mine, others: [elsewhere(2, 1, [entry('same', 1)]), elsewhere(3, 1, [entry('late', 2)])] })
    await chord()
    await chord()
    expect(nextsOf(page)).toEqual([{ module: 'kehikot.agent', id: 'same' }, { module: 'kehikot.agent', id: 'same', project: 2 }])
    /* Its page opens it without a press of its own: that project's, and not this one's of the same key. */
    const wrong = await page.inboxAskRef.current(INBOX, 'inbox.open', { module: 'kehikot.agent', id: 'same' }, false)
    expect(wrong).toMatchObject({ ok: true, data: { outcome: 'declined' } })
    const right = await page.inboxAskRef.current(INBOX, 'inbox.open', { module: 'kehikot.agent', id: 'same', project: 2 }, false)
    expect(right).toMatchObject({ ok: true, data: { outcome: 'opened' } })
    expect(page.openedIn).toEqual([2])
    /* Project 2 is open now: the walk goes on to the third, never back to the one it came from. */
    await change({ projectId: 2, entries: [entry('same', 1)], others: [elsewhere(1, 1, mine), elsewhere(3, 1, [entry('late', 2)])] })
    await chord()
    expect(nextsOf(page).at(-1)).toEqual({ module: 'kehikot.agent', id: 'late', project: 3 })
    await unmount()
  })

  test('a page from before the project was said is not told another project’s item: the host goes there', async () => {
    for (const built of ['2.104.1', 'unsaid']) {
      const { page, unmount } = await mount({ placed: true, built, entries: [], others: [elsewhere(2, 1, [entry('x', 1)])] })
      await chord()
      expect(nextsOf(page)).toEqual([])
      expect(page.opened.map((one) => one.id)).toEqual(['x'])
      expect(page.openedIn).toEqual([2])
      await unmount()
    }
    const mine = await mount({ placed: true, built: '2.104.1', entries: [entry('a', 1)], others: [elsewhere(2, 1, [entry('x', 2)])] })
    await chord()
    expect(nextsOf(mine.page)).toEqual([{ module: 'kehikot.agent', id: 'a' }])
    expect(mine.page.opened).toEqual([])
    /* Once the host went on, the one it told before is not open to the page any more. */
    await chord()
    expect(mine.page.opened.map((one) => one.id)).toEqual(['x'])
    expect(await mine.page.inboxAskRef.current(INBOX, 'inbox.open', { module: 'kehikot.agent', id: 'a' }, false)).toMatchObject({ data: { outcome: 'declined' } })
    await mine.unmount()
  })

  test('another project’s record that changed at the same count is told, and one that did not change is not', async () => {
    const was = [entry('x', 5)]
    const { page, change, unmount } = await mount({ placed: true, others: [elsewhere(2, 1, was)] })
    page.told.length = 0
    await change({ others: [elsewhere(2, 1, was)] })
    expect(changedOf(page)).toBe(0)
    await change({ others: [elsewhere(2, 2, [entry('y', 5)])] })
    expect(changedOf(page)).toBe(1)
    await unmount()
  })

  test('a module that stopped running is told though the revision did not move, here and elsewhere', async () => {
    /* Finished ones, so that what Next goes to is not what changed. */
    const done = { ...entry('x', 5), state: 'done' } as Entry
    const { page, change, unmount } = await mount({ placed: true, entries: [done], others: [elsewhere(2, 1, [done])] })
    page.told.length = 0
    await change({ entries: [{ ...done, quiet: true, heard: 4 }] })
    expect(changedOf(page)).toBe(1)
    await change({ others: [elsewhere(2, 1, [{ ...done, quiet: true }])] })
    expect(changedOf(page)).toBe(2)
    await change({ entries: [{ ...entry('x', 5), quiet: true } as Entry], others: [elsewhere(2, 2, [{ ...entry('x', 5), quiet: true } as Entry])] })
    /* It still counts; a space's dot says "working" only of one that is running. */
    expect(page.hook.inboxCount?.look.number).toBe('2')
    expect(page.hook.inboxCount?.items[0]!.text).toContain('not running, may be out of date')
    expect(page.hook.spaceActivity.map((one) => one.live)).toEqual([true])
    await change({ entries: [{ ...entry('w', 5), state: 'working', quiet: true } as Entry] })
    expect(page.hook.spaceActivity.map((one) => one.live)).toEqual([false])
    await change({ entries: [{ ...entry('w', 5), state: 'working' } as Entry] })
    expect(page.hook.spaceActivity.map((one) => one.live)).toEqual([true])
    await unmount()
  })

  test('what another project’s places are called is told when it is read', async () => {
    const placed = [{ ...entry('x', 5), place: { kehikko: 'k1' } } as Entry]
    const others = [elsewhere(2, 1, placed)]
    const { page, change, unmount } = await mount({ placed: true, others })
    page.told.length = 0
    await change({ namesOf: () => ({ ...NAMELESS, kehikko: () => 'Wide' }) })
    expect(changedOf(page)).toBe(1)
    const read = (await page.inboxAskRef.current(INBOX, 'inbox.read', {}, false)) as { data: { elsewhere: { items: { place?: unknown }[] }[] } }
    expect(read.data.elsewhere[0]!.items[0]!.place).toEqual({ kehikko: 'Wide' })
    await unmount()
  })

  test('the line after an adopt in another project is read for that project, and again when the host says it moved', async () => {
    const asked: string[] = []
    const before = globalThis.fetch
    let said = 'Added to Auth'
    globalThis.fetch = (async (url: string) => {
      if (!String(url).startsWith('/host/inbox/afters')) return new Response('{}', { status: 404 })
      asked.push(String(url))
      const mine = String(url).endsWith('project=2')
      return Response.json({ afters: mine ? [{ module: 'kehikko.trackers', id: 'n', said, undo: true }] : [] })
    }) as unknown as typeof fetch
    const notice = { ...entry('n', 5), module: 'kehikko.trackers', origin: 'host', place: { epic: 'auth' } } as Entry
    const { page, change, unmount } = await mount({ placed: true, entries: [notice], others: [elsewhere(2, 1, [notice]), elsewhere(3, 1, [entry('x', 5)])] })
    const lines = async () => {
      const read = (await page.inboxAskRef.current(INBOX, 'inbox.read', {}, false)) as { data: { items: { after?: unknown }[]; elsewhere: { items: { after?: unknown }[] }[] } }
      return [read.data.items[0]!.after, read.data.elsewhere[0]!.items[0]!.after]
    }
    expect(await lines()).toEqual([undefined, { said: 'Added to Auth', undo: true }])
    /* A project with no tracker item is not asked. */
    expect(asked.some((url) => url.endsWith('project=3'))).toBe(false)
    said = 'Not tracked any more'
    page.told.length = 0
    await change({ others: [elsewhere(2, 2, [notice])] })
    /* A new revision of the record alone is not read again, nor news of another read: only news that its adoption records moved (#548). */
    expect(asked.filter((url) => url.endsWith('project=2'))).toHaveLength(1)
    await act(async () => announceReadsChanged(2, 'drafts'))
    expect(asked.filter((url) => url.endsWith('project=2'))).toHaveLength(1)
    await act(async () => announceReadsChanged(2, 'afters'))
    expect(asked.filter((url) => url.endsWith('project=2'))).toHaveLength(2)
    expect((await lines())[1]).toEqual({ said: 'Not tracked any more', undo: true })
    /* Told once for the record and once for the line. */
    expect(changedOf(page)).toBe(2)
    globalThis.fetch = before
    await unmount()
  })

  test('items say who by the registered name, and its icon’s key', async () => {
    const { page, unmount } = await mount({ placed: true, entries: [{ ...entry('a', 1), module: INBOX, name: 'Old name' } as Entry], others: [] })
    const read = (await page.inboxAskRef.current(INBOX, 'inbox.read', {}, false)) as { data: { items: { by: string }[] } }
    expect(read.data.items[0]!.by).toBe('Inbox')
    await unmount()
  })

  test('the bar’s count says what needs the person, writes the chord as this computer does, and offers to add the Inbox where it is not', async () => {
    const was = Object.getOwnPropertyDescriptor(navigator, 'platform')
    for (const [platform, said] of [['MacIntel', '⌥⇧N'], ['Win32', 'Alt+Shift+N'], ['Linux x86_64', 'Alt+Shift+N']] as const) {
      Object.defineProperty(navigator, 'platform', { value: platform, configurable: true })
      const { page, unmount } = await mount({ placed: false })
      expect(page.hook.inboxCount?.look.label).toBe(`Inbox — 2 need you (${said} for the next that needs you)`)
      await unmount()
    }
    if (was) Object.defineProperty(navigator, 'platform', was)
    else delete (navigator as unknown as Record<string, unknown>)['platform']

    const away = await mount({ placed: false })
    expect(away.page.hook.inboxCount?.placedHere).toBe(false)
    expect(away.page.hook.inboxCount?.offer?.label).toBe('Add Inbox to this kehikko')
    expect(away.page.hook.inboxCount?.items.length).toBe(2)
    await away.unmount()
    const here = await mount({ placed: true })
    expect(here.page.hook.inboxCount?.placedHere).toBe(true)
    expect(here.page.hook.inboxCount?.offer).toBeNull()
    await here.unmount()
  })
})
