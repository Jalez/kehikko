import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'

/*
 * Every go from the Inbox leaves a Go back mark (`shared/jump.ts`), run as the
 * page wires it: going places (`useProjectSwitch`), the Inbox's record and its
 * go (`useInboxRecord`), the arrivals in another project, and the mark and the
 * line drawn.
 *
 *   - a go moves at once and leaves one mark that says where the person was;
 *     Go back restores the project, kehikko, space, parts, picks and the
 *     canvas's scroll, and the mark goes;
 *   - a go that lands where they are leaves none;
 *   - a second go goes back to where the second began;
 *   - the mark goes when dismissed or when they move themselves, and their own
 *     moves leave none;
 *   - what is gone meanwhile is said, and a go that stopped short says it in
 *     the one mark;
 *   - an offer's "Take me there" and an agent's jump leave the one same mark.
 *
 * In a process of its own, for the reason `header-menus.test.tsx` gives.
 */

const inChild = process.env.GO_BACK_DOM === '1'
const TESTS = 15

if (!inChild) {
  test('Go back after a go from the Inbox, in a process of its own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], {
      env: { ...process.env, GO_BACK_DOM: '1' },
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
let Switch: typeof import('../src/app/useProjectSwitch.ts')
let Wiring: typeof import('../src/app/useInboxWiring.ts')
let Subject: typeof import('../src/shared/subject.ts')
let Press: typeof import('../src/host/presses.ts')
let Mark: typeof import('../src/canvas/JumpMark.tsx')
let Line: typeof import('../src/canvas/WentTo.tsx')

type Canvas = import('../src/shared/canvases.ts').Canvas
type HeldEpics = import('../src/shared/projects.ts').Epics
type Entry = import('../src/shared/inbox.ts').Entry
type SubjectEdit = import('../src/shared/subject.ts').SubjectEdit

const realFetch = globalThis.fetch

beforeAll(async () => {
  if (!inChild) return
  GlobalRegistrator.register({ url: 'http://127.0.0.1:7700/', settings: { disableIframePageLoading: true } })
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  React = await import('react')
  act = React.act
  ;({ createRoot } = await import('react-dom/client'))
  Switch = await import('../src/app/useProjectSwitch.ts')
  Wiring = await import('../src/app/useInboxWiring.ts')
  Subject = await import('../src/shared/subject.ts')
  Press = await import('../src/host/presses.ts')
  Mark = await import('../src/canvas/JumpMark.tsx')
  Line = await import('../src/canvas/WentTo.tsx')
  globalThis.fetch = (async () => new Response('{}', { status: 404 })) as unknown as typeof fetch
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

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const PROJECTS = [1, 2, 3].map((id) => ({ id, name: `p${id}`, path: `/w/p${id}`, epics: true, git: true, shared: false }))
const CANVASES = [
  { id: 1, key: 'main', name: 'Main', project: 1, placements: [{ i: 'x.agent' }] },
  { id: 2, key: 'side', name: 'Side', project: 1, placements: [{ i: 'x.agent' }, { i: 'x.review' }] },
  { id: 3, key: 'other', name: 'Other', project: 2, placements: [{ i: 'x.agent' }] },
  { id: 4, key: 'third', name: 'Third', project: 2, placements: [{ i: 'x.agent' }] },
] as unknown as Canvas[]
const part = (id: string) => ({ id, heading: id.toUpperCase(), refs: [] })
const EPICS = {
  holds: true,
  epics: [
    { slug: 'alpha', title: 'Alpha', parts: [part('a1'), part('a2'), part('a3')] },
    { slug: 'beta', title: 'Beta', parts: [] },
  ],
} as unknown as HeldEpics

const entry = (id: string, place?: Entry['place'], more: Partial<Entry> = {}): Entry =>
  ({ module: 'x.agent', name: 'Agent', id, state: 'attention', label: `Item ${id}`, priority: 'normal', refs: [], entered: 1, opened: 1, closed: null, how: null, seen: null, dismissed: null, ...(place ? { place } : {}), ...more }) as unknown as Entry

async function mount() {
  const page = {
    projectId: 1 as number | null,
    openId: 1 as number | null,
    about: null as unknown as import('../src/shared/subject.ts').ProjectSubject,
    trouble: null as string | null,
    surface: { scrollTop: 0, scrollLeft: 0 },
    go: (_: Entry, __?: number) => {},
    jump: null as unknown as { current: ((order: import('../src/host/canvasesClient.ts').JumpOrder) => void) | null },
    /* The person's own pickers. */
    setOpenId: (_: number | null) => {},
    onProject: (_: number) => {},
    edit: (_: SubjectEdit) => {},
    setHeld: (_: HeldEpics | null) => {},
    setCanvases: (_: Canvas[]) => {},
    setProjects: (_: typeof PROJECTS) => {},
    pending: () => null as unknown,
    /* The bar's Back. */
    back: () => {},
  }
  function Page() {
    const [projects, setProjects] = React.useState(PROJECTS)
    const [canvases, setCanvases] = React.useState(CANVASES)
    const [projectId, setProjectId] = React.useState<number | null>(1)
    const [openId, setOpenId] = React.useState<number | null>(1)
    const [subjects, setSubjects] = React.useState<import('../src/shared/subject.ts').Subjects>({})
    /* The epics and which project they are of, as `useHeld` says them (`heldFor`). */
    const [heldOf, setHeldOf] = React.useState<{ held: HeldEpics | null; project: number | null }>({ held: EPICS, project: 1 })
    const held = heldOf.held
    const setHeld = (next: HeldEpics | null) => setHeldOf({ held: next, project: next ? projectRef.current : null })
    const [, setSelectedBy] = React.useState<Record<number, string | null>>({})
    const [, setShownTo] = React.useState<import('../src/shared/navigate.ts').HeldShow | null>(null)
    const [trouble, setTrouble] = React.useState<string | null>(null)
    /* The project's epics are cleared when it changes and read again there, as `App.tsx` does. */
    const first = React.useRef(true)
    React.useEffect(() => {
      if (first.current) {
        first.current = false
        return
      }
      setHeld(null)
    }, [projectId])
    const about = Subject.subjectOf(subjects, projectId)
    const open = canvases.find((one) => one.id === openId) ?? null
    const openRef = React.useRef(open)
    openRef.current = open
    const canvasesRef = React.useRef(canvases)
    canvasesRef.current = canvases
    const projectRef = React.useRef(projectId)
    projectRef.current = projectId
    const changeSubject = (edit: SubjectEdit) => {
      const id = projectRef.current
      if (id !== null) setSubjects((was) => Subject.withEdit(was, id, edit))
    }
    const changeSubjectRef = React.useRef(changeSubject)
    changeSubjectRef.current = changeSubject
    const setSelectedByRef = React.useRef(setSelectedBy)
    const gotoHereRef = React.useRef<(call: import('../src/host/ask.ts').HereCall, from?: string) => import('../src/host/ask.ts').GotoAnswer>(() => ({ outcome: 'declined', epic: null, why: '' }))
    const walkStepRef = React.useRef<(target: { epic: string; step: number }, from: string) => void>(() => {})
    const jumpedRef = React.useRef<((order: import('../src/host/canvasesClient.ts').JumpOrder) => void) | null>(null)
    const surface = React.useRef(page.surface as unknown as HTMLElement)
    const whenShownRef = React.useRef((then: () => void) => then())
    const presses = React.useMemo(() => new Press.Presses(), [])
    const onProject = (id: number) => {
      setProjectId(id)
      setOpenId(canvases.find((one) => one.project === id)?.id ?? null)
    }
    const here = React.useMemo(() => canvases.filter((one) => one.project === projectId), [canvases, projectId])
    const kehikkoRef = React.useRef(open)
    const activityRef = React.useRef((() => {}) as never)
    const inboxWokeRef = React.useRef(null)
    const legacyNoticeRef = React.useRef(() => {})
    const showLinkRef = React.useRef(() => {})
    const hook = Switch.useProjectSwitch({
      projectId,
      openId,
      open,
      about,
      held,
      heldFor: heldOf.project,
      spaceTree: [],
      projects,
      subjects,
      presses,
      openRef,
      canvasesRef,
      projectRef,
      setOpenId,
      onProject,
      changeSubjectRef,
      setSelectedByRef,
      setShownTo,
      setTrouble,
      gotoHereRef,
      walkStepRef,
      jumpedRef,
      surface,
      whenShownRef,
      later: { here: () => here, inbox: () => ({ act: () => Promise.resolve() }) as never },
    })
    const record = Wiring.useInboxRecord({
      registry: null,
      here,
      canvases,
      about,
      open,
      projectId,
      projects,
      held,
      presses,
      setOpenId,
      onProject,
      setTrouble,
      reactsOf: (id) => (id === 'x.review' ? ['selection'] : []),
      whenShownRef,
      gotoHereRef,
      changeSubjectRef,
      projectRef,
      setSelectedByRef,
      showLinkRef,
      takeOfferRef: hook.takeOfferRef,
      origin: hook.origin,
      leaveMark: hook.leaveMark,
      kehikkoRef,
      activityRef,
      inboxWokeRef,
      legacyNoticeRef,
    })
    Wiring.useInboxArrival(record.goElsewhere, projectId, held, record.placeGo.go)
    Switch.useAgentArrival(hook.agentArrival, projectId, held)
    Object.assign(page, {
      projectId,
      openId,
      about,
      trouble,
      go: record.goToEntry,
      jump: jumpedRef,
      setOpenId,
      onProject,
      edit: changeSubject,
      setHeld,
      setCanvases,
      setProjects,
      pending: () => record.goElsewhere.current,
      back: hook.history.back,
    })
    return (
      <>
        <Line.WentTo note={record.placeGo.note} onClose={record.placeGo.clearNote} />
        <Mark.JumpMark mark={hook.shownJumpMark} back={hook.history.previous} gone={hook.shownJumpGone} onBack={hook.jumpBack} onClose={() => hook.setJumpMark(null)} />
      </>
    )
  }
  const node = document.createElement('div')
  document.body.append(node)
  const root = createRoot(node)
  await act(async () => root.render(<Page />))
  return { page, run: (what: () => void) => act(async () => what()), unmount: () => act(async () => root.unmount()) }
}

const marks = () => [...document.querySelectorAll('[data-jump-mark]')]
const text = () => marks().map((one) => one.querySelector('p')!.textContent).join('|')
const line = () => document.querySelector('[data-went-to]')?.textContent ?? null
const back = () => act(async () => document.querySelector<HTMLButtonElement>('[data-jump-back]')!.click())
/** Long enough for the screen to be polled as arrived (`untilThere` looks every 100 ms). */
const arrive = () => act(async () => wait(260))

describe.if(inChild)('Go back after a go from the Inbox', () => {
  test('a go moves at once and leaves one mark; Go back restores the kehikko, space, parts, picks and scroll', async () => {
    const { page, run, unmount } = await mount()
    await run(() => page.edit({ epic: 'alpha', parts: ['a1', 'a2'], selection: ['#1', '#2'] }))
    page.surface.scrollTop = 340
    await run(() => page.go(entry('a', { kehikko: 'side', epic: 'beta' })))
    expect([page.openId, page.about.epic]).toEqual([2, 'beta'])
    expect(text()).toBe('Went here from the Inbox. You were at Alpha › A1, A2 · Main.')
    page.surface.scrollTop = 0
    await back()
    await arrive()
    expect([page.openId, page.about.epic, page.about.parts, page.about.selection]).toEqual([1, 'alpha', ['a1', 'a2'], ['#1', '#2']])
    expect(page.surface.scrollTop).toBe(340)
    expect(marks()).toEqual([])
    await unmount()
  })

  test('from all spaces, and back to all spaces', async () => {
    const { page, run, unmount } = await mount()
    await run(() => page.edit({ scope: 'project' }))
    await run(() => page.go(entry('a', { kehikko: 'main', epic: 'beta' })))
    expect(text()).toBe('Went here from the Inbox. You were at Root · Main.')
    await back()
    await arrive()
    expect([page.about.scope, page.about.epic]).toEqual(['project', null])
    await unmount()
  })

  test('into another project and back', async () => {
    const { page, run, unmount } = await mount()
    await run(() => page.edit({ epic: 'alpha', parts: ['a1'] }))
    await run(() => page.go(entry('a', { kehikko: 'third', epic: 'beta' }), 2))
    /* On its way: nothing is marked until it landed. */
    expect(page.projectId).toBe(2)
    expect(marks()).toEqual([])
    await run(() => page.setHeld(EPICS))
    expect([page.openId, page.about.epic]).toEqual([4, 'beta'])
    expect(text()).toBe('Went here from the Inbox. You were at p1 › Alpha › A1 · Main.')
    await back()
    await run(() => page.setHeld(EPICS))
    await arrive()
    expect([page.projectId, page.openId, page.about.epic, page.about.parts]).toEqual([1, 1, 'alpha', ['a1']])
    expect(marks()).toEqual([])
    await unmount()
  })

  test('a go that lands where they are leaves none, and takes no standing mark away', async () => {
    const { page, run, unmount } = await mount()
    /* Every item names its space (#561): an item naming only a kehikko goes nowhere. */
    await run(() => page.edit({ epic: 'alpha' }))
    await run(() => page.go(entry('a', { kehikko: 'main', epic: 'alpha' })))
    expect(marks()).toEqual([])
    await run(() => page.go(entry('b', { kehikko: 'side', epic: 'alpha' })))
    await run(() => page.go(entry('c', { kehikko: 'side', epic: 'alpha' })))
    expect(text()).toBe('Went here from the Inbox. You were at Alpha · Main.')
    await unmount()
  })

  test('a second go goes back to where IT began, with one mark', async () => {
    const { page, run, unmount } = await mount()
    await run(() => page.go(entry('a', { kehikko: 'side', epic: 'alpha' })))
    await run(() => page.go(entry('b', { kehikko: 'main', epic: 'beta' })))
    expect(marks()).toHaveLength(1)
    expect(text()).toBe('Went here from the Inbox. You were at Alpha · Side.')
    await back()
    await arrive()
    expect([page.openId, page.about.epic]).toEqual([2, 'alpha'])
    expect(marks()).toEqual([])
    await unmount()
  })

  test('a go pressed while one is on its way to another project: one mark, to where the first began, and the first is not made later', async () => {
    const { page, run, unmount } = await mount()
    await run(() => page.edit({ epic: 'alpha' }))
    await run(() => page.go(entry('a', { kehikko: 'third', epic: 'alpha' }), 2))
    await run(() => page.go(entry('b', { kehikko: 'other', epic: 'alpha' }), 2))
    expect(page.pending()).toBeNull()
    expect(text()).toBe('Went here from the Inbox. You were at p1 › Alpha · Main.')
    await run(() => page.setHeld(EPICS))
    expect(page.openId).toBe(3)
    await unmount()
  })

  test('a go left before it landed is over: no mark then, and none on a later visit', async () => {
    const { page, run, unmount } = await mount()
    await run(() => page.go(entry('a', { kehikko: 'third', epic: 'alpha' }), 2))
    await run(() => page.onProject(1))
    await run(() => page.setHeld(EPICS))
    await run(() => page.onProject(2))
    await run(() => page.setHeld(EPICS))
    expect(page.openId).toBe(3)
    expect(marks()).toEqual([])
    await unmount()
  })

  test('it goes when closed and when they move themselves, also if they come back; their own moves leave none', async () => {
    const { page, run, unmount } = await mount()
    await run(() => page.setOpenId(2))
    await run(() => page.edit({ epic: 'alpha' }))
    expect(marks()).toEqual([])
    await run(() => page.go(entry('a', { kehikko: 'main', epic: 'alpha' })))
    expect(marks()).toHaveLength(1)
    await act(async () => document.querySelector<HTMLButtonElement>('[data-jump-mark] [aria-label="Close"]')!.click())
    expect(marks()).toEqual([])
    await run(() => page.go(entry('b', { kehikko: 'side', epic: 'alpha' })))
    expect(marks()).toHaveLength(1)
    await run(() => page.edit({ epic: 'beta' }))
    expect(marks()).toEqual([])
    await run(() => page.edit({ epic: 'alpha' }))
    expect(marks()).toEqual([])
    await unmount()
  })

  test('a notice that only picks: the mark is about the picks, and goes once they pick', async () => {
    const { page, run, unmount } = await mount()
    await run(() => page.setOpenId(2))
    await run(() => page.edit({ epic: 'alpha', selection: ['#1'] }))
    const notice = entry('n', { epic: 'alpha' }, { module: 'kehikko.trackers', origin: 'host', refs: ['#9'] } as Partial<Entry>)
    await run(() => page.go(notice))
    expect(page.about.selection).toEqual(['#9'])
    expect(text()).toBe('Picked #9 from the Inbox. You had #1 picked.')
    await back()
    await arrive()
    expect(page.about.selection).toEqual(['#1'])
    await run(() => page.go(notice))
    expect(marks()).toHaveLength(1)
    await run(() => page.edit({ selection: ['#4'] }))
    expect(marks()).toEqual([])
    await unmount()
  })

  test('a go that stops short says why in the one mark; one that moved nothing says it in the line', async () => {
    const { page, run, unmount } = await mount()
    await run(() => page.go(entry('a', { kehikko: 'gone', epic: 'alpha' })))
    expect(marks()).toHaveLength(1)
    expect(document.querySelector('[data-jump-note]')!.textContent).toBe('The kehikko Agent spoke from is gone, so nothing is lit.')
    expect(line()).toBeNull()
    await run(() => page.go(entry('b', { kehikko: 'gone', epic: 'alpha' })))
    expect(line()).toContain('The kehikko Agent spoke from is gone')
    expect(marks()).toHaveLength(1)
    await unmount()
  })

  test('a go refused once in another project still leaves the way back, and says why in the mark', async () => {
    const { page, run, unmount } = await mount()
    await run(() => page.go(entry('a', { kehikko: 'third', epic: 'alpha', parts: ['zz'] }), 2))
    await run(() => page.setHeld(EPICS))
    expect([page.projectId, page.openId]).toEqual([2, 3])
    expect(text()).toBe('Went here from the Inbox. You were at p1 › Root · Main.')
    expect(document.querySelector('[data-jump-note]')!.textContent).toBe('alpha holds no space zz.')
    expect(line()).toBeNull()
    await unmount()
  })

  test('Go back takes the mark away also when it can move nothing, and says why', async () => {
    const { page, run, unmount } = await mount()
    await run(() => page.edit({ epic: 'alpha' }))
    await run(() => page.go(entry('a', { kehikko: 'main', epic: 'beta' })))
    await run(() => page.setHeld({ ...EPICS, epics: [EPICS.epics[1]!] } as HeldEpics))
    await back()
    expect(page.trouble).toBe('Go back stopped short: This project has no space alpha.')
    expect([page.openId, page.about.epic]).toEqual([1, 'beta'])
    expect(marks()).toEqual([])
    await unmount()
  })

  test('what is gone meanwhile is said: the kehikko, the project, and the space when Go back finds it gone', async () => {
    const { page, run, unmount } = await mount()
    await run(() => page.edit({ epic: 'alpha' }))
    await run(() => page.go(entry('a', { kehikko: 'side', epic: 'beta' })))
    await run(() => page.setCanvases(CANVASES.filter((one) => one.id !== 1)))
    expect(document.querySelector('[data-jump-gone]')!.textContent).toBe('The kehikko Main is gone; Go back returns to the rest.')
    await back()
    await arrive()
    expect([page.openId, page.about.epic]).toEqual([2, 'alpha'])
    /* The space is gone: the kehikko is gone back to, and why is said. */
    await run(() => page.setCanvases(CANVASES))
    await run(() => page.go(entry('b', { kehikko: 'main', epic: 'beta' })))
    await run(() => page.setHeld({ ...EPICS, epics: [EPICS.epics[1]!] } as HeldEpics))
    await back()
    await arrive()
    expect(page.trouble).toBe('Go back stopped short: This project has no space alpha.')
    expect([page.openId, page.about.epic]).toEqual([2, 'beta'])
    /* The project is gone: no Go back. */
    await run(() => page.setHeld(EPICS))
    await run(() => page.go(entry('c', { kehikko: 'third', epic: 'alpha' }), 2))
    await run(() => page.setHeld(EPICS))
    await run(() => page.setProjects(PROJECTS.slice(1)))
    expect(document.querySelector('[data-jump-gone]')!.textContent).toBe('p1 is no longer a project here, so there is no going back.')
    expect(document.querySelector('[data-jump-back]')).toBeNull()
    await unmount()
  })

  test('an offer’s "Take me there" goes back to where the person was, dropping the mark that stood', async () => {
    const { page, run, unmount } = await mount()
    await run(() => page.go(entry('a', { kehikko: 'side', epic: 'alpha' })))
    await run(() => page.go(entry('o', { epic: 'beta' }, { origin: 'offer', go: {} } as Partial<Entry>)))
    await arrive()
    expect(text()).toBe('Went here on Agent’s offer. You were at Alpha · Side.')
    await back()
    await arrive()
    expect([page.openId, page.about.epic]).toEqual([2, 'alpha'])
    await unmount()
  })

  test('an agent’s jumps are a step each: Back undoes one per press, back to the go the person made', async () => {
    const { page, run, unmount } = await mount()
    await run(() => page.go(entry('a', { kehikko: 'side', epic: 'alpha' })))
    await run(() => page.jump.current!({ id: 'j1', epic: 'beta' }))
    await arrive()
    expect(text()).toBe('Jumped here by an agent.')
    await run(() => page.jump.current!({ id: 'j2', kehikko: 'main' }))
    await arrive()
    expect(marks()).toHaveLength(1)
    await back()
    await arrive()
    expect([page.openId, page.about.epic]).toEqual([2, 'beta'])
    await run(() => page.back())
    await arrive()
    expect([page.openId, page.about.epic]).toEqual([2, 'alpha'])
    await unmount()
  })
})
