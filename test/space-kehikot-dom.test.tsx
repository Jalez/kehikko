import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'

/*
 * Each space's one kehikko (`shared/spaceKehikot.ts`), run as the page runs it: the page's state, going
 * places (`useProjectSwitch`), the kehikko kept (`useSpaceKehikot`), the person's own move to a space and
 * a switch of project as `App.tsx` and `useProjectActions` make them, and the first read of a load
 * (`useCanvases`).
 *
 *   - the space picker opens a space's kehikko, and the person's swap there is the space's; a space with
 *     none of its own uses the nearest space above it that has one, and is not given a row by a look;
 *   - nothing is kept while the switch to it is not yet shown;
 *   - an agent's jump naming no kehikko opens the space's; naming one, that one; Go back restores the
 *     kehikko the person was on, not the memory;
 *   - a remembered kehikko that is gone is passed over, said nowhere;
 *   - another project and back opens the one left in that space, not the project's first;
 *   - a choice made in another window is the one this one goes by once it is back in front;
 *   - a load opens the kehikko last looked at in the space the project stands in.
 *
 * In a process of its own, for the reason `header-menus.test.tsx` gives.
 */

const inChild = process.env.SPACE_KEHIKOT_DOM === '1'
const TESTS = 9

if (!inChild) {
  test('the kehikko last looked at in each space, in a process of its own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], {
      env: { ...process.env, SPACE_KEHIKOT_DOM: '1' },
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
let Memory: typeof import('../src/app/useSpaceKehikot.ts')
let Store: typeof import('../src/host/spaceKehikotStore.ts')
let Canvases: typeof import('../src/app/useCanvases.ts')
let CanvasesClient: typeof import('../src/host/canvasesClient.ts')
let Subject: typeof import('../src/shared/subject.ts')
let Press: typeof import('../src/host/presses.ts')

type Canvas = import('../src/shared/canvases.ts').Canvas
type HeldEpics = import('../src/shared/projects.ts').Epics
type SubjectEdit = import('../src/shared/subject.ts').SubjectEdit
type Subjects = import('../src/shared/subject.ts').Subjects

const realFetch = globalThis.fetch

class FakeStream {
  readyState = 1
  onopen: (() => void) | null = null
  onerror: (() => void) | null = null
  onmessage: ((event: MessageEvent<string>) => void) | null = null
  constructor(readonly url: string) {}
  close() {}
}

beforeAll(async () => {
  if (!inChild) return
  GlobalRegistrator.register({ url: 'http://127.0.0.1:7700/', settings: { disableIframePageLoading: true } })
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  ;(globalThis as { EventSource?: unknown }).EventSource = FakeStream
  React = await import('react')
  act = React.act
  ;({ createRoot } = await import('react-dom/client'))
  Switch = await import('../src/app/useProjectSwitch.ts')
  Memory = await import('../src/app/useSpaceKehikot.ts')
  Store = await import('../src/host/spaceKehikotStore.ts')
  Canvases = await import('../src/app/useCanvases.ts')
  CanvasesClient = await import('../src/host/canvasesClient.ts')
  Subject = await import('../src/shared/subject.ts')
  Press = await import('../src/host/presses.ts')
})

afterAll(async () => {
  if (!inChild) return
  globalThis.fetch = realFetch
  await GlobalRegistrator.unregister()
})

afterEach(() => {
  if (!inChild) return
  globalThis.fetch = realFetch
  Store.resetSpaceKehikot()
  window.localStorage.clear()
  document.body.innerHTML = ''
})

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const project = (id: number) => ({ id, name: `p${id}`, path: `/w/p${id}`, epics: true, git: true, shared: false })
const PROJECTS = [project(1), project(2)]
const ALL_CANVASES = [
  { id: 1, key: 'main', name: 'Main', project: 1, placements: [] },
  { id: 2, key: 'review', name: 'Review', project: 1, placements: [] },
  { id: 3, key: 'write', name: 'Write', project: 1, placements: [] },
  { id: 4, key: 'other', name: 'Other', project: 2, placements: [] },
  { id: 5, key: 'wide', name: 'Wide', project: 2, placements: [] },
] as unknown as Canvas[]
const EPICS = {
  holds: true,
  epics: [
    { slug: 'auth', title: 'Auth', parts: [{ id: 'login', heading: 'Login', refs: [] }] },
    { slug: 'billing', title: 'Billing', parts: [] },
  ],
} as unknown as HeldEpics

/** The host: what it keeps of the memory, every write the page made, and every press answered. */
function host(kept: Record<string, Record<string, string>> = {}) {
  const said = { kept, writes: [] as unknown[], answered: [] as { id: string; ok: boolean; why: string }[] }
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url === '/host/space-kehikot' && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { project: number; space: string; kehikko: string }
      said.writes.push(body)
      ;(said.kept[String(body.project)] ??= {})[body.space] = body.kehikko
      return new Response(JSON.stringify({ ok: true, remembered: said.kept }))
    }
    if (url === '/host/space-kehikot') return new Response(JSON.stringify({ ok: true, remembered: said.kept }))
    if (url === '/host/pressed') said.answered.push(JSON.parse(String(init?.body)))
    return new Response('{}', { status: 200 })
  }) as typeof fetch
  return said
}

/** The page around the hooks, as `App.tsx` keeps it; what it holds, readable. */
async function mount(options: { canvases?: Canvas[]; subjects?: Subjects; openId?: number } = {}) {
  const canvases = options.canvases ?? ALL_CANVASES
  const page = {
    projectId: 1 as number | null,
    openId: 1 as number | null,
    about: null as unknown as import('../src/shared/subject.ts').ProjectSubject,
    trouble: null as string | null,
    switches: 0,
    hook: null as unknown as ReturnType<typeof Switch.useProjectSwitch>,
    jumpedRef: null as unknown as { current: ((order: import('../src/host/canvasesClient.ts').JumpOrder) => void) | null },
    /* The person's own acts. */
    toSpace: (_: SubjectEdit) => {},
    pickKehikko: (_: number) => {},
    onProject: (_: number) => {},
    setShown: (_: boolean) => {},
    setHeld: (_: HeldEpics | null) => {},
  }
  function Page() {
    const [projectId, setProjectId] = React.useState<number | null>(1)
    const [openId, setOpenIdNow] = React.useState<number | null>(options.openId ?? 1)
    const [subjects, setSubjects] = React.useState<Subjects>(options.subjects ?? {})
    /* The epics and which project they are of, as `useHeld` says them (`heldFor`). */
    const [heldOf, setHeldOf] = React.useState<{ held: HeldEpics | null; project: number | null }>({ held: EPICS, project: 1 })
    const held = heldOf.held
    const setHeld = (next: HeldEpics | null) => setHeldOf({ held: next, project: next ? projectRef.current : null })
    const [shown, setShown] = React.useState(true)
    const [, setSelectedBy] = React.useState<Record<number, string | null>>({})
    const [, setShownTo] = React.useState<import('../src/shared/navigate.ts').HeldShow | null>(null)
    const [trouble, setTrouble] = React.useState<string | null>(null)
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
    const openIdRef = React.useRef(openId)
    openIdRef.current = openId
    /* `setOpenId` as `usePageState` makes it: a change of kehikko is a switch (`leavingRef`). */
    const setOpenId = (next: number | null) => {
      if (next !== openIdRef.current) page.switches += 1
      openIdRef.current = next
      setOpenIdNow(next)
    }
    const canvasesRef = React.useRef(canvases)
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
    const presses = React.useMemo(() => new Press.Presses(), [])
    /* `toSpace` and `kehikkoFor` as `App.tsx` makes them. */
    const { toSpace, kehikkoFor } = Memory.useSpaceMoves({ projectId, subjects, canvasesRef, setOpenId, changeSubject })
    /* `onProject` in `useProjectActions`, handed `kehikkoFor`. */
    const onProject = (id: number) => {
      setProjectId(id)
      setOpenId(kehikkoFor(id) ?? CanvasesClient.chooseOpen(canvasesRef.current, CanvasesClient.readOpen(window.localStorage), id))
    }
    const here = canvases.filter((one) => one.project === projectId)
    const hook = Switch.useProjectSwitch({
      projectId,
      openId,
      open,
      about,
      held,
      heldFor: heldOf.project,
      spaceTree: [],
      projects: PROJECTS,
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
      later: { here: () => here, inbox: () => ({ act: () => Promise.resolve() }) as never },
    })
    Switch.useAgentArrival(hook.agentArrival, projectId, held)
    Memory.useSpaceKehikot({ projectId, about, open, shown, canvasesRef })
    Object.assign(page, { projectId, openId, about, trouble, hook, jumpedRef, toSpace, pickKehikko: setOpenId, onProject, setShown, setHeld })
    return null
  }
  const node = document.createElement('div')
  document.body.append(node)
  const root = createRoot(node)
  await act(async () => root.render(<Page />))
  return { page, unmount: () => act(async () => root.unmount()) }
}

/** Long enough for the screen to be polled as arrived (`untilThere` looks every 100 ms). */
const arrive = () => act(async () => wait(260))
const space = (ids: string[]) => ({ space: { ids, picked: [] } })

describe.if(inChild)('the kehikko last looked at in each space', () => {
  test('the space picker opens the space’s kehikko; a swap there is the space’s; a space with none uses the root’s', async () => {
    const said = host()
    const { page, unmount } = await mount()
    /* No space, on Main: kept as no space's. */
    expect(said.writes).toEqual([{ project: 1, space: '', kehikko: 'main' }])
    await act(async () => page.toSpace(space(['auth'])))
    expect(page.openId).toBe(1)
    await act(async () => page.pickKehikko(2))
    await act(async () => page.toSpace(space(['billing'])))
    /* Billing has none of its own: the root's, Main. */
    expect(page.openId).toBe(1)
    await act(async () => page.pickKehikko(3))
    const before = page.switches
    await act(async () => page.toSpace(space(['auth'])))
    expect(page.openId).toBe(2)
    /* One switch: the kehikko and the space in the same breath. */
    expect(page.switches).toBe(before + 1)
    await act(async () => page.toSpace({ scope: 'project' }))
    expect(page.openId).toBe(1)
    await act(async () => page.toSpace(space(['billing'])))
    expect(page.openId).toBe(3)
    expect(said.kept).toEqual({ '1': { '': 'main', auth: 'review', billing: 'write' } })
    await unmount()
  })

  test('a space at any depth has its own, and a child with none uses its parent’s until swapped', async () => {
    const said = host()
    const { page, unmount } = await mount()
    await act(async () => page.toSpace(space(['auth'])))
    await act(async () => page.pickKehikko(2))
    await act(async () => page.toSpace(space(['billing'])))
    await act(async () => page.pickKehikko(3))
    /* auth/login: none of its own, so auth's Review — and that look gives it no row. */
    await act(async () => page.toSpace(space(['auth', 'login'])))
    expect(page.openId).toBe(2)
    expect(said.kept['1']?.['auth/login']).toBeUndefined()
    await act(async () => page.pickKehikko(1))
    await act(async () => page.toSpace(space(['auth'])))
    expect(page.openId).toBe(2)
    await act(async () => page.toSpace(space(['auth', 'login'])))
    expect(page.openId).toBe(1)
    await unmount()
  })

  test('nothing is kept while the switch to it is not yet shown', async () => {
    const said = host()
    const { page, unmount } = await mount()
    await act(async () => page.setShown(false))
    await act(async () => page.toSpace(space(['auth'])))
    await act(async () => page.pickKehikko(2))
    expect(said.writes).toEqual([{ project: 1, space: '', kehikko: 'main' }])
    await act(async () => page.setShown(true))
    expect(said.writes).toEqual([{ project: 1, space: '', kehikko: 'main' }, { project: 1, space: 'auth', kehikko: 'review' }])
    await unmount()
  })

  test('an agent’s jump naming no kehikko opens the space’s; naming one wins; Go back restores the kehikko the person was on', async () => {
    const said = host()
    Store.resetSpaceKehikot({ '1': { auth: 'review', billing: 'write', '': 'write' } })
    const { page, unmount } = await mount()
    await act(async () => page.jumpedRef.current!({ id: 'j1', epic: 'auth' }))
    await arrive()
    expect([page.openId, page.about.epic]).toEqual([2, 'auth'])
    expect(said.answered).toEqual([expect.objectContaining({ id: 'j1', ok: true })])
    await act(async () => page.jumpedRef.current!({ id: 'j2', epic: 'billing', kehikko: 'main' }))
    await arrive()
    expect([page.openId, page.about.epic]).toEqual([1, 'billing'])
    /* Go back is one jump back: Auth, on its kehikko. */
    await act(async () => page.hook.jumpBack())
    await arrive()
    expect([page.openId, page.about.epic]).toEqual([2, 'auth'])
    /* The memory of no space says Write; Back again is to where the person was: Main. */
    await act(async () => page.hook.history.back())
    await arrive()
    expect([page.openId, page.about.epic]).toEqual([1, null])
    expect(page.hook.shownJumpMark).toBeNull()
    await unmount()
  })

  test('a go naming no kehikko (a pinned place) opens the space’s, and one whose kehikko is gone uses the root’s, saying nothing', async () => {
    host()
    Store.resetSpaceKehikot({ '1': { auth: 'review', billing: 'gone' } })
    const { page, unmount } = await mount()
    /* Started, then the screen given its time to arrive, as the jumps are. */
    const go = async (place: import('../src/shared/jump.ts').Place) => {
      let going: Promise<unknown> = Promise.resolve()
      await act(async () => {
        going = page.hook.goPlace(place)
      })
      await arrive()
      return going
    }
    expect(await go({ project: 1, kehikko: null, epic: 'auth', parts: [], step: null })).toMatchObject({ ok: true })
    expect(page.openId).toBe(2)
    await act(async () => page.pickKehikko(3))
    expect(await go({ project: 1, kehikko: null, epic: 'billing', parts: [], step: null })).toMatchObject({ ok: true })
    /* Billing's kehikko is gone: the root's, Main, the one shown at the start. */
    expect([page.openId, page.about.epic, page.trouble]).toEqual([1, 'billing', null])
    /* A swap there is billing's; auth's is Write, picked while in it. */
    await act(async () => page.pickKehikko(2))
    await act(async () => page.toSpace(space(['auth'])))
    expect(page.openId).toBe(3)
    await act(async () => page.toSpace(space(['billing'])))
    expect(page.openId).toBe(2)
    await unmount()
  })

  test('a deleted kehikko remembered for a space is passed over by the picker', async () => {
    host()
    Store.resetSpaceKehikot({ '1': { auth: 'review' } })
    const { page, unmount } = await mount({ canvases: ALL_CANVASES.filter((one) => one.id !== 2) })
    await act(async () => page.toSpace(space(['auth'])))
    expect([page.openId, page.trouble]).toEqual([1, null])
    await unmount()
  })

  test('another project and back opens the kehikko left in that space, not the project’s first', async () => {
    host()
    const { page, unmount } = await mount()
    await act(async () => page.toSpace(space(['auth'])))
    await act(async () => page.pickKehikko(3))
    await act(async () => page.onProject(2))
    expect(page.openId).toBe(4)
    await act(async () => page.pickKehikko(5))
    await act(async () => page.onProject(1))
    expect([page.projectId, page.openId, page.about.epic]).toEqual([1, 3, 'auth'])
    await act(async () => page.onProject(2))
    expect(page.openId).toBe(5)
    await unmount()
  })

  test('a choice made in another window is the one this one goes by once it is back in front', async () => {
    const said = host()
    const { page, unmount } = await mount()
    await act(async () => page.toSpace(space(['auth'])))
    await act(async () => page.pickKehikko(2))
    await act(async () => page.toSpace(space(['billing'])))
    /* The other window, in auth, picked Write. */
    said.kept['1']!.auth = 'write'
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
      await wait(20)
    })
    await act(async () => page.toSpace(space(['auth'])))
    expect(page.openId).toBe(3)
    await unmount()
  })
})

describe.if(inChild)('a load', () => {
  test('opens the kehikko last looked at in the space the project stands in, over the browser’s last', async () => {
    window.localStorage.setItem(CanvasesClient.OPEN_KEY, '1')
    const said = host({ '1': { auth: 'review', '': 'write' } })
    const answers: Record<string, unknown> = {
      '/host/canvases': { canvases: ALL_CANVASES, projects: PROJECTS, subjects: [{ project: 1, epic: 'auth', parts: [], selection: [] }] },
    }
    const inner = globalThis.fetch
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input).split('?')[0]!
      if (answers[path]) return new Response(JSON.stringify(answers[path]))
      return inner(input, init)
    }) as typeof fetch
    const seen = { openId: null as number | null }
    function Page() {
      const [openId, setOpenId] = React.useState<number | null>(null)
      const [projectId, setProjectId] = React.useState<number | null>(null)
      const nothing = React.useRef(null)
      const noop = () => {}
      Canvases.useCanvases({
        openId,
        projectId,
        setCanvases: noop,
        setSubjects: noop,
        setProjects: noop,
        setProjectId,
        setOpenId,
        setTrouble: noop,
        setAskedFor: noop,
        readHeld: async () => false,
        orderedRef: nothing,
        addressedRef: nothing,
        jumpedRef: nothing,
        framedRef: nothing,
        repostRef: nothing,
        inboxWokeRef: nothing,
        relistRef: nothing,
        later: {
          look: async () => {},
          take: noop,
          projectNow: () => projectId,
          noteFold: noop,
          noteArranged: noop,
          heard: { marked: noop, read: noop, rewritten: noop },
        },
      })
      seen.openId = openId
      return null
    }
    const node = document.createElement('div')
    document.body.append(node)
    const root = createRoot(node)
    await act(async () => {
      root.render(<Page />)
      await wait(20)
    })
    expect(seen.openId).toBe(2)
    expect(said.writes).toEqual([])
    await act(async () => root.unmount())
  })
})
