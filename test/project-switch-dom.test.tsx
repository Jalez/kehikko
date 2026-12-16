import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'

/*
 * Going places (`app/useProjectSwitch.ts`), run as the page runs it: the
 * page's state, the hook, and the arrival that carries a jump on in another
 * project (`useAgentArrival`).
 *
 *   - an agent's `jump` within the project moves the kehikko and the epic,
 *     answers the press once the screen is there, and leaves a mark whose
 *     Go back — the page's Back — restores the person's place exactly and
 *     takes the mark away; Back and Forward are disabled at their ends;
 *   - two jumps are two steps of the history, one Back each;
 *   - ⌘[ and ⌘] (Ctrl off a Mac) press Back and Forward, not from a field;
 *   - a jump into another project waits for that project's epics: not while
 *     the project left's epics still stand, not while the new ones are read,
 *     only once they land — and is one step of the history;
 *   - a second jump while one into another project waits answers the first
 *     as declined.
 *
 * In a process of its own, for the reason `header-menus.test.tsx` gives.
 */

const inChild = process.env.PROJECT_SWITCH_DOM === '1'
const TESTS = 6

if (!inChild) {
  test('going places, in a process of its own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], {
      env: { ...process.env, PROJECT_SWITCH_DOM: '1' },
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
let Hook: typeof import('../src/app/useProjectSwitch.ts')
let Subject: typeof import('../src/shared/subject.ts')
let Press: typeof import('../src/host/presses.ts')

type Canvas = import('../src/shared/canvases.ts').Canvas
type HeldEpics = import('../src/shared/projects.ts').Epics

const realFetch = globalThis.fetch

beforeAll(async () => {
  if (!inChild) return
  GlobalRegistrator.register({ url: 'http://127.0.0.1:7700/', settings: { disableIframePageLoading: true } })
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  React = await import('react')
  act = React.act
  ;({ createRoot } = await import('react-dom/client'))
  Hook = await import('../src/app/useProjectSwitch.ts')
  Subject = await import('../src/shared/subject.ts')
  Press = await import('../src/host/presses.ts')
})

afterAll(async () => {
  if (!inChild) return
  await GlobalRegistrator.unregister()
})

afterEach(() => {
  if (!inChild) return
  globalThis.fetch = realFetch
  document.body.innerHTML = ''
})

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const project = (id: number) => ({ id, name: `p${id}`, path: `/w/p${id}`, epics: true, git: true, shared: false })
const PROJECTS = [project(1), project(2)]
const CANVASES = [
  { id: 1, key: 'main', name: 'Main', project: 1, placements: [] },
  { id: 2, key: 'side', name: 'Side', project: 1, placements: [] },
  { id: 3, key: 'other', name: 'Other', project: 2, placements: [] },
] as unknown as Canvas[]
const EPICS = { holds: true, epics: [{ slug: 'alpha', parts: [] }, { slug: 'beta', parts: [] }] } as unknown as HeldEpics
/* The project's tree of spaces, as the page holds it; set by a test before it mounts. */
let TREE: import('../src/shared/spaceHeld.ts').HeldNode[] = []

/** Every press answered to the host, in order. */
function host() {
  const answered: { id: string; ok: boolean; why: string }[] = []
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === '/host/pressed') answered.push(JSON.parse(String(init?.body)))
    return new Response('{}', { status: 200 })
  }) as typeof fetch
  return answered
}

/** The page's state around the hook, as `App.tsx` keeps it; what it holds, readable. */
async function mount() {
  const page = {
    projectId: 1 as number | null,
    openId: 1 as number | null,
    epic: null as string | null,
    space: null as string[] | null,
    held: EPICS as HeldEpics | null,
    hook: null as unknown as ReturnType<typeof Hook.useProjectSwitch>,
    jumpedRef: null as unknown as { current: ((order: import('../src/host/canvasesClient.ts').JumpOrder) => void) | null },
    setHeld: (_: HeldEpics | null) => {},
  }
  function Page() {
    const [projectId, setProjectId] = React.useState<number | null>(1)
    const [openId, setOpenId] = React.useState<number | null>(1)
    const [subjects, setSubjects] = React.useState<import('../src/shared/subject.ts').Subjects>({})
    /* The epics and which project they are of, as `useHeld` says them (`heldFor`). */
    const [heldOf, setHeldOf] = React.useState<{ held: HeldEpics | null; project: number | null }>({ held: EPICS, project: 1 })
    const held = heldOf.held
    const setHeld = (next: HeldEpics | null) => setHeldOf({ held: next, project: next ? projectRef.current : null })
    const [, setSelectedBy] = React.useState<Record<number, string | null>>({})
    const [, setShownTo] = React.useState<import('../src/shared/navigate.ts').HeldShow | null>(null)
    const [, setTrouble] = React.useState<string | null>(null)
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
    const open = CANVASES.find((one) => one.id === openId) ?? null
    const openRef = React.useRef(open)
    openRef.current = open
    const canvasesRef = React.useRef(CANVASES)
    const projectRef = React.useRef(projectId)
    projectRef.current = projectId
    const changeSubject = (edit: import('../src/shared/subject.ts').SubjectEdit) => {
      const id = projectRef.current
      if (id !== null) setSubjects((was) => Subject.withEdit(was, id, edit, TREE))
    }
    const changeSubjectRef = React.useRef(changeSubject)
    changeSubjectRef.current = changeSubject
    const setSelectedByRef = React.useRef(setSelectedBy)
    const gotoHereRef = React.useRef<(call: import('../src/host/ask.ts').HereCall, from?: string) => import('../src/host/ask.ts').GotoAnswer>(() => ({ outcome: 'declined', epic: null, why: '' }))
    const walkStepRef = React.useRef<(target: { epic: string; step: number }, from: string) => void>(() => {})
    const jumpedRef = React.useRef<((order: import('../src/host/canvasesClient.ts').JumpOrder) => void) | null>(null)
    const presses = React.useMemo(() => new Press.Presses(), [])
    /* Another project, as the person's own switch opens it: its first kehikko. */
    const onProject = (id: number) => {
      setProjectId(id)
      setOpenId(CANVASES.find((one) => one.project === id)?.id ?? null)
    }
    const here = CANVASES.filter((one) => one.project === projectId)
    const hook = Hook.useProjectSwitch({
      projectId,
      openId,
      open,
      about,
      held,
      heldFor: heldOf.project,
      spaceTree: TREE,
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
    Hook.useAgentArrival(hook.agentArrival, projectId, held)
    Object.assign(page, { projectId, openId, epic: about.epic, space: about.space?.ids ?? null, held, hook, jumpedRef, setHeld })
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

describe.if(inChild)('useProjectSwitch', () => {
  test('a jump within the project goes there, answers, and Go back restores the place exactly', async () => {
    const answered = host()
    const { page, unmount } = await mount()
    await act(async () => page.jumpedRef.current!({ id: 'j1', kehikko: 'side', epic: 'beta' }))
    await arrive()
    expect([page.openId, page.epic]).toEqual([2, 'beta'])
    expect(answered).toEqual([expect.objectContaining({ id: 'j1', ok: true })])
    const mark = page.hook.shownJumpMark!
    /* Go back is the history's step before: where the person was. */
    expect(page.hook.history.previous?.place).toMatchObject({ project: 1, kehikko: 'main', epic: null })
    expect(page.hook.history.canBack).toBe(true)
    expect(page.hook.history.canForward).toBe(false)
    expect(mark.to).toMatchObject({ project: 1, kehikko: 'side', epic: 'beta' })
    /* The same order again is not made twice. */
    await act(async () => page.jumpedRef.current!({ id: 'j1', kehikko: 'side', epic: 'beta' }))
    expect(answered).toHaveLength(1)

    await act(async () => page.hook.history.back())
    await arrive()
    expect([page.openId, page.epic]).toEqual([1, null])
    expect(page.hook.shownJumpMark).toBeNull()
    /* At the first step: Back has nowhere to go, Forward goes to the jump again. */
    expect(page.hook.history.canBack).toBe(false)
    expect(page.hook.history.canForward).toBe(true)
    await act(async () => page.hook.history.forward())
    await arrive()
    expect([page.openId, page.epic]).toEqual([2, 'beta'])
    expect(page.hook.history.canForward).toBe(false)
    await unmount()
  })

  test('two jumps in a row are two steps: Back undoes one jump per press', async () => {
    host()
    const { page, unmount } = await mount()
    await act(async () => page.jumpedRef.current!({ id: 'k1', kehikko: 'side', epic: 'beta' }))
    await arrive()
    await act(async () => page.jumpedRef.current!({ id: 'k2', kehikko: 'main', epic: 'alpha' }))
    await arrive()
    expect([page.openId, page.epic]).toEqual([1, 'alpha'])
    await act(async () => page.hook.history.back())
    await arrive()
    expect([page.openId, page.epic]).toEqual([2, 'beta'])
    await act(async () => page.hook.history.back())
    await arrive()
    expect([page.openId, page.epic]).toEqual([1, null])
    await unmount()
  })

  test('⌘[ and ⌘] (Ctrl off a Mac) press Back and Forward, and not from a field', async () => {
    host()
    const { page, unmount } = await mount()
    await act(async () => page.jumpedRef.current!({ id: 'c1', kehikko: 'side', epic: 'beta' }))
    await arrive()
    const key = (init: KeyboardEventInit, target: EventTarget = window) => act(async () => void target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })))
    const mod = /Mac/.test(navigator.platform) ? { metaKey: true } : { ctrlKey: true }
    const field = document.createElement('input')
    document.body.append(field)
    await key({ key: '[', code: 'BracketLeft', ...mod }, field)
    await arrive()
    expect(page.epic).toBe('beta')
    await key({ key: '[', code: 'BracketLeft', ...mod })
    await arrive()
    expect([page.openId, page.epic]).toEqual([1, null])
    await key({ key: ']', code: 'BracketRight', ...mod })
    await arrive()
    expect([page.openId, page.epic]).toEqual([2, 'beta'])
    field.remove()
    await unmount()
  })

  test('a jump into another project waits for that project’s epics to be read there', async () => {
    const answered = host()
    const { page, unmount } = await mount()
    await act(async () => page.jumpedRef.current!({ id: 'j2', project: 2 }))
    /* Switched, its epics cleared to be read: not arrived. */
    expect(page.projectId).toBe(2)
    expect(page.held).toBeNull()
    await act(async () => wait(150))
    expect(answered).toEqual([])
    /* Its epics land: the jump is carried on there, and answered once the screen shows it. */
    await act(async () => page.setHeld(EPICS))
    await arrive()
    expect(answered).toEqual([expect.objectContaining({ id: 'j2', ok: true })])
    expect(page.hook.shownJumpMark).not.toBeNull()
    /* One step for the whole jump, the switch's moments on the way not among them. */
    expect(page.hook.history.previous?.place).toMatchObject({ project: 1 })
    expect(page.hook.agentArrival.current).toBeNull()
    await unmount()
  })

  test('a pinned space moved up from a part, with no epic record of its own, is gone to by the tree', async () => {
    host()
    /* hippos-3d was a part of alpha, moved up to the top: it keeps alpha's part as its holding key, and no epic file names it. */
    TREE = [
      { id: 'alpha', name: 'Alpha', children: [] },
      { id: 'beta', name: 'Beta', children: [] },
      { id: 'hippos-3d', name: 'Hippos 3D', held: { epic: 'alpha', part: 'hippos-3d' }, children: [{ id: 'furniture', name: 'Furniture', children: [] }] },
    ]
    try {
      const { page, unmount } = await mount()
      /* The pin, as `placeOf` makes it: the space by its own id, no path. */
      const go = async (place: Parameters<typeof page.hook.goPlace>[0]) => {
        let came: Promise<Awaited<ReturnType<typeof page.hook.goPlace>>> | null = null
        await act(async () => void (came = page.hook.goPlace(place)))
        await arrive()
        return came!
      }
      expect(await go({ project: 1, kehikko: 'main', epic: 'hippos-3d', parts: [], step: null })).toMatchObject({ ok: true })
      expect(page.space).toEqual(['hippos-3d'])
      /* A child of it, picked by the pin: the tree's children are its parts. */
      expect(await go({ project: 1, kehikko: 'main', epic: 'hippos-3d', parts: ['furniture'], step: null })).toMatchObject({ ok: true })
      expect(page.space).toEqual(['hippos-3d', 'furniture'])
      /* One the tree does not have is still no space. */
      expect(page.hook.gotoHere({ epic: 'nowhere', parts: [] })).toMatchObject({ outcome: 'no-such-target', why: 'This project has no space nowhere.' })
      expect(page.hook.gotoHere({ epic: 'hippos-3d', parts: ['nothing'] })).toMatchObject({ outcome: 'no-such-target', why: 'hippos-3d holds no space nothing.' })
      await unmount()
    } finally {
      TREE = []
    }
  })

  test('a second jump while one into another project waits declines the first', async () => {
    const answered = host()
    const { page, unmount } = await mount()
    await act(async () => page.jumpedRef.current!({ id: 'j3', project: 2 }))
    await act(async () => page.jumpedRef.current!({ id: 'j4', project: 1 }))
    await act(async () => wait(20))
    expect(answered[0]).toEqual(expect.objectContaining({ id: 'j3', ok: false, why: 'Another jump came first.' }))
    await unmount()
  })
})
