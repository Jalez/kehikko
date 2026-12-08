import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'

/*
 * `useProjectActions` (`app/useProjectActions.ts`), run as the page runs it, on the page's own state
 * (`usePageState`): what each action asks the host, what it reads again and what it sets, what a
 * refusal leaves alone, and that an action keeps its identity while what it reads does not change.
 *
 * In a process of its own, for the reason `header-menus.test.tsx` gives.
 */

const inChild = process.env.PROJECT_ACTIONS_DOM === '1'
const TESTS = 18

if (!inChild) {
  test('the project actions, rendered in a process of their own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], {
      env: { ...process.env, PROJECT_ACTIONS_DOM: '1' },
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
let Page: typeof import('../src/app/usePageState.ts')
let Actions: typeof import('../src/app/useProjectActions.ts')
let Held: typeof import('../src/app/useHeld.ts')
let Subject: typeof import('../src/shared/subject.ts')
let Client: typeof import('../src/host/canvasesClient.ts')

const realFetch = globalThis.fetch

beforeAll(async () => {
  if (!inChild) return
  GlobalRegistrator.register({ settings: { disableIframePageLoading: true } })
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  React = await import('react')
  act = React.act
  ;({ createRoot } = await import('react-dom/client'))
  Page = await import('../src/app/usePageState.ts')
  Actions = await import('../src/app/useProjectActions.ts')
  Held = await import('../src/app/useHeld.ts')
  Subject = await import('../src/shared/subject.ts')
  Client = await import('../src/host/canvasesClient.ts')
})

afterAll(async () => {
  if (inChild) await GlobalRegistrator.unregister()
})

afterEach(() => {
  if (!inChild) return
  globalThis.fetch = realFetch
  window.localStorage.clear()
  document.body.innerHTML = ''
})

const project = (id: number, over: object = {}) => ({ id, name: `p${id}`, path: `/p${id}`, epics: true, git: true, shared: false, ...over })
const canvas = (id: number, of: number, name = `k${id}`) => ({ id, name, project: of, placements: [], connections: { off: [], only: [] } })
const epic = (slug: string, title = slug, parts: object[] = []) => ({ slug, title, parts })
const part = (id: string) => ({ id, heading: id, refs: [], steps: 0 })
const held = (...epics: object[]) => ({ holds: true, epics })

interface Asked {
  ask: string
  body: unknown
}
type Answer = object | { error: string } | (() => object)

/** A host that answers each `METHOD /path` as told, and 404 for anything else; what it was asked, in order. */
function host(answers: Record<string, Answer>) {
  const asked: Asked[] = []
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const ask = `${init?.method ?? 'GET'} ${String(input)}`
    asked.push({ ask, body: init?.body ? JSON.parse(String(init.body)) : null })
    const given = answers[ask]
    const said = typeof given === 'function' ? (given as () => object)() : given
    if (!said) return new Response(JSON.stringify({ error: `nothing at ${ask}` }), { status: 404 })
    return new Response(JSON.stringify(said), { status: 'error' in said ? 409 : 200 })
  }) as typeof fetch
  return { asked, asks: () => asked.map((one) => one.ask) }
}

interface Start {
  projectId?: number | null
  openId?: number | null
  canvases?: ReturnType<typeof canvas>[]
  projects?: ReturnType<typeof project>[]
  subjects?: Record<number, object>
  held?: object | null
  locating?: number | null
  trouble?: string | null
  /** The kehikko last looked at in the space a project stands in (`App.tsx`'s `kehikkoFor`). */
  kehikkoFor?: (project: number) => number | null
}

/** The hook on the page's state, as `App` calls it. */
async function mount(start: Start = {}) {
  const writerOf = () => ({ flushed: 0, flushAll() { this.flushed += 1 } })
  let writer = writerOf()
  const edits: unknown[] = []
  let left = 0
  function usePage() {
    const page = Page.usePageState()
    const { held: heldNow, setHeld, readHeld } = Held.useHeld((start.held ?? null) as never)
    const [locating, setLocating] = React.useState<number | null>(start.locating ?? null)
    const [trouble, setTrouble] = React.useState<string | null>(start.trouble === undefined ? 'said before' : start.trouble)
    const [, again] = React.useState(0)
    const about = Subject.subjectOf(page.subjects, page.projectId)
    const changeSubject = React.useCallback((edit: object) => void edits.push({ project: page.projectId, ...edit }), [page.projectId])
    const changeSubjectRef = React.useRef<any>(changeSubject)
    changeSubjectRef.current = changeSubject
    const storedPartsRef = React.useRef(about.parts)
    storedPartsRef.current = about.parts
    const actions = Actions.useProjectActions({
      projectId: page.projectId,
      openId: page.openId,
      canvases: page.canvases,
      about,
      writer: writer as any,
      changeSubject,
      changeSubjectRef,
      storedPartsRef,
      setOpenId: page.setOpenId,
      setOpenIdNow: page.setOpenIdNow,
      setProjectId: page.setProjectId,
      setProjects: page.setProjects,
      setCanvases: page.setCanvases,
      setSubjects: page.setSubjects,
      setHeld,
      readHeld,
      setLocating,
      setTrouble,
      ...(start.kehikkoFor ? { kehikkoFor: start.kehikkoFor } : {}),
    })
    return { page, actions, held: heldNow as any, setHeld: setHeld as (next: any) => void, locating, trouble, again }
  }
  const out: { current: ReturnType<typeof usePage> | null } = { current: null }
  function Probe() {
    out.current = usePage()
    return null
  }
  const box = document.createElement('div')
  document.body.append(box)
  const root = createRoot(box)
  await act(async () => root.render(<Probe />))
  await act(async () => {
    const { page } = out.current!
    page.setProjects((start.projects ?? [project(1), project(2)]) as any)
    page.setCanvases((start.canvases ?? [canvas(10, 1), canvas(11, 1), canvas(20, 2)]) as any)
    page.setSubjects((start.subjects ?? {}) as any)
    page.setProjectId(start.projectId === undefined ? 1 : start.projectId)
    page.setOpenIdNow(start.openId === undefined ? 10 : start.openId)
  })
  out.current!.page.leavingRef.current = () => {
    left += 1
  }
  const run = async <T,>(work: (actions: ReturnType<typeof Actions.useProjectActions>) => T | Promise<T>): Promise<T> => {
    let got: T
    await act(async () => {
      got = await work(out.current!.actions)
    })
    return got!
  }
  return {
    get now() {
      return out.current!
    },
    get left() {
      return left
    },
    get writer() {
      return writer
    },
    /** Another writer, from the next render on. */
    otherWriter() {
      writer = writerOf()
    },
    edits,
    run,
    /** Everything the page holds, for "left alone". */
    state: () => {
      const { page, held: h, locating } = out.current!
      return JSON.stringify([page.projects, page.canvases, page.subjects, page.projectId, page.openId, h, locating])
    },
    rerender: () => act(async () => out.current!.again((n) => n + 1)),
    change: (work: (page: ReturnType<typeof usePage>) => void) => act(async () => work(out.current!)),
    unmount: () => act(async () => root.unmount()),
  }
}

const REFUSED = { error: 'The host says no.' }
const LISTS = {
  'GET /host/canvases': { canvases: [canvas(10, 1), canvas(20, 2), canvas(30, 3), canvas(31, 3)], subjects: [{ project: 3, epic: 'three', selection: [] }] },
  'GET /host/projects': { projects: [project(1), project(3)] },
}

describe.if(inChild)('projects', () => {
  test('another project: what is pending goes first, and its kehikko is the remembered one when it is there', async () => {
    const server = host({})
    const m = await mount()
    await m.run((a) => a.onProject(1))
    expect([m.writer.flushed, m.left]).toEqual([0, 0])
    Client.writeOpen(window.localStorage, 11)
    await m.run((a) => a.onProject(2))
    expect([m.now.page.projectId, m.now.page.openId, m.writer.flushed, m.left]).toEqual([2, 20, 1, 1])
    await m.run((a) => a.onProject(1))
    expect([m.now.page.projectId, m.now.page.openId]).toEqual([1, 11])
    /* Nothing is asked, and no error line is cleared: it is a switch. */
    expect(server.asked).toEqual([])
    expect(m.now.trouble).toBe('said before')
    await m.unmount()
  })

  test('another project: the kehikko last looked at in the space it stands in comes before the browser’s', async () => {
    host({})
    const remembered: Record<number, number | null> = { 1: 11, 2: null }
    const m = await mount({ kehikkoFor: (id) => remembered[id] ?? null })
    Client.writeOpen(window.localStorage, 10)
    await m.run((a) => a.onProject(2))
    /* None remembered there: the browser's, else the first. */
    expect([m.now.page.projectId, m.now.page.openId]).toEqual([2, 20])
    await m.run((a) => a.onProject(1))
    expect([m.now.page.projectId, m.now.page.openId]).toEqual([1, 11])
    await m.unmount()
  })

  test('shared or not: the row is the host’s answer; a refusal leaves it', async () => {
    const server = host({ 'PATCH /host/projects': { project: project(1, { shared: true, name: 're-read' }) } })
    const m = await mount()
    await m.run((a) => a.onShareProject(1, true))
    expect(server.asked).toEqual([{ ask: 'PATCH /host/projects', body: { id: 1, shared: true } }])
    expect(m.now.page.projects.map((one) => [one.id, one.name, one.shared])).toEqual([[1, 're-read', true], [2, 'p2', false]])
    expect(m.now.trouble).toBeNull()

    host({ 'PATCH /host/projects': REFUSED })
    const before = m.state()
    await m.run((a) => a.onShareProject(1, false))
    expect(m.state()).toBe(before)
    expect(m.now.trouble).toBe('That .gitignore was not changed: The host says no.')
    await m.unmount()
  })

  test('a folder added: the lists are read again, and the page stands in its first kehikko', async () => {
    const server = host({ 'POST /host/projects': { project: project(3) }, ...LISTS })
    const m = await mount()
    Client.writeOpen(window.localStorage, 31)
    await m.run((a) => a.onAddProject('/somewhere'))
    expect(server.asks()).toEqual(['POST /host/projects', 'GET /host/canvases', 'GET /host/projects'])
    expect(server.asked[0]!.body).toEqual({ path: '/somewhere' })
    expect(m.now.page.projects.map((one) => one.id)).toEqual([1, 3])
    expect(m.now.page.canvases.map((one) => one.id)).toEqual([10, 20, 30, 31])
    expect(m.now.page.subjects[3]?.epic).toBe('three')
    expect([m.now.page.projectId, m.now.page.openId, m.now.trouble, m.left]).toEqual([3, 30, null, 1])

    host({ 'POST /host/projects': REFUSED })
    const before = m.state()
    await m.run((a) => a.onAddProject('/a-file'))
    expect(m.state()).toBe(before)
    expect(m.now.trouble).toBe('That folder was not added: The host says no.')
    await m.unmount()
  })

  test('forgotten: the lists are read again, and the page moves only off the one that is gone', async () => {
    const server = host({ 'DELETE /host/projects': { project: project(2), canvases: 1 }, ...LISTS, 'GET /host/canvases': { ...LISTS['GET /host/canvases'], canvases: [canvas(10, 1), canvas(11, 1), canvas(30, 3), canvas(31, 3)] } })
    const m = await mount({ openId: 11 })
    Client.writeOpen(window.localStorage, 31)
    await m.run((a) => a.onForgetProject(2))
    expect(server.asks()).toEqual(['DELETE /host/projects', 'GET /host/canvases', 'GET /host/projects'])
    expect(server.asked[0]!.body).toEqual({ id: 2 })
    expect([m.now.page.projectId, m.now.page.openId, m.now.trouble, m.left]).toEqual([1, 11, null, 0])
    expect(m.now.page.projects.map((one) => one.id)).toEqual([1, 3])
    expect(m.now.page.canvases.map((one) => one.id)).toEqual([10, 11, 30, 31])
    expect(m.now.page.subjects[3]?.epic).toBe('three')

    host({ 'DELETE /host/projects': { project: project(1), canvases: 2 }, ...LISTS, 'GET /host/projects': { projects: [project(3)] } })
    await m.run((a) => a.onForgetProject(1))
    expect([m.now.page.projectId, m.now.page.openId, m.left]).toEqual([3, 30, 1])

    host({ 'DELETE /host/projects': REFUSED })
    const before = m.state()
    await m.run((a) => a.onForgetProject(3))
    expect(m.state()).toBe(before)
    expect(m.now.trouble).toBe('That project was not forgotten: The host says no.')
    await m.unmount()
  })

  test('forgotten, and the lists could not be read: nothing of the page moves', async () => {
    host({ 'DELETE /host/projects': { project: project(1), canvases: 2 }, 'GET /host/canvases': LISTS['GET /host/canvases'], 'GET /host/projects': REFUSED })
    const m = await mount()
    const before = m.state()
    await m.run((a) => a.onForgetProject(1))
    expect(m.state()).toBe(before)
    expect(m.now.trouble).toBe('That project was not forgotten: The host says no.')
    await m.unmount()
  })

  test('found again where its folder went: read again, the dialog closed, and the kehikko kept when it is still its', async () => {
    const server = host(LISTS)
    const m = await mount({ locating: 3, openId: 31, projectId: 1, canvases: [canvas(31, 3)] })
    await m.run((a) => a.onLocated(project(3) as any))
    expect(server.asks()).toEqual(['GET /host/canvases', 'GET /host/projects'])
    expect([m.now.page.projectId, m.now.page.openId, m.now.locating, m.now.trouble]).toEqual([3, 31, null, null])
    expect(m.now.page.projects.map((one) => one.id)).toEqual([1, 3])
    expect(m.now.page.canvases.map((one) => one.id)).toEqual([10, 20, 30, 31])
    expect(m.now.page.subjects[3]?.epic).toBe('three')
    await m.unmount()

    /* The kehikko open is another project's: its first, whatever this browser remembers. */
    const other = await mount({ locating: 3 })
    Client.writeOpen(window.localStorage, 31)
    await other.run((a) => a.onLocated(project(3) as any))
    expect([other.now.page.projectId, other.now.page.openId]).toEqual([3, 30])
    await other.unmount()
  })

  test('found again, and the lists could not be read: the dialog is closed and nothing else moves', async () => {
    host({ 'GET /host/canvases': REFUSED, 'GET /host/projects': LISTS['GET /host/projects'] })
    const m = await mount({ locating: 3 })
    const before = m.state().replace(/3\]$/, 'null]')
    await m.run((a) => a.onLocated(project(3) as any))
    expect(m.state()).toBe(before)
    expect(m.now.trouble).toBe('The projects could not be read again: Kehikot answered with error 409')
    await m.unmount()
  })
})

describe.if(inChild)('epics and spaces', () => {
  const READ = { 'GET /host/epics?project=1': held(epic('a', 'New'), epic('b')) }

  test('retitled: written, the list read again, and the subject not touched', async () => {
    const server = host({ 'PATCH /host/epics': { epic: epic('a', 'New') }, ...READ })
    const m = await mount({ held: held(epic('a')) })
    expect(await m.run((a) => a.onRetitleEpic('a', 'New'))).toBe(true)
    expect(server.asked).toEqual([
      { ask: 'PATCH /host/epics', body: { project: 1, slug: 'a', title: 'New' } },
      { ask: 'GET /host/epics?project=1', body: null },
    ])
    expect(m.now.held.epics.map((one: any) => one.title)).toEqual(['New', 'b'])
    expect([m.now.trouble, m.edits]).toEqual([null, []])

    host({ 'PATCH /host/epics': REFUSED })
    const before = m.state()
    expect(await m.run((a) => a.onRetitleEpic('a', ''))).toBe(false)
    expect(m.state()).toBe(before)
    expect(m.now.trouble).toBe('a was not retitled: The host says no.')
    await m.unmount()
  })

  test('created: the list is read before the subject moves to it', async () => {
    const server = host({ 'POST /host/epics': { epic: epic('made-by-the-host'), madeDirectory: false }, ...READ })
    const m = await mount({ held: held(epic('a')) })
    expect(await m.run((a) => a.onCreateEpic('b', 'B'))).toBe(true)
    expect(server.asked).toEqual([
      { ask: 'POST /host/epics', body: { project: 1, slug: 'b', title: 'B' } },
      { ask: 'GET /host/epics?project=1', body: null },
    ])
    expect(m.edits).toEqual([{ project: 1, epic: 'made-by-the-host' }])
    expect(m.now.held.epics).toHaveLength(2)
    expect(m.now.trouble).toBeNull()

    for (const [slug, said] of [['b', 'b was not created: The host says no.'], ['', 'that epic was not created: The host says no.']] as const) {
      host({ 'POST /host/epics': REFUSED })
      const before = m.state()
      expect(await m.run((a) => a.onCreateEpic(slug, 'B'))).toBe(false)
      expect(m.state()).toBe(before)
      expect(m.now.trouble).toBe(said)
    }
    /* Made, and the list could not be read: the subject does not move to a row that is not there. */
    host({ 'POST /host/epics': { epic: epic('c'), madeDirectory: false }, 'GET /host/epics?project=1': REFUSED })
    expect(await m.run((a) => a.onCreateEpic('c', 'C'))).toBe(false)
    expect(m.edits).toHaveLength(1)
    await m.unmount()
  })

  test('deleted: the list is read again, and a project that was on it is on none', async () => {
    const server = host({ 'DELETE /host/epics': { ok: true }, ...READ })
    const m = await mount({ subjects: { 1: { epic: 'a', selection: [], parts: [] }, 2: { epic: 'a', selection: [], parts: [] } } })
    await m.run((a) => a.onDeleteEpic('gone'))
    expect(server.asked).toEqual([
      { ask: 'DELETE /host/epics', body: { project: 1, slug: 'gone' } },
      { ask: 'GET /host/epics?project=1', body: null },
    ])
    expect(m.now.held.epics).toHaveLength(2)
    expect(m.now.page.subjects[1]!.epic).toBe('a')
    await m.run((a) => a.onDeleteEpic('a'))
    expect(m.now.page.subjects[1]!.epic).toBeNull()
    expect(m.now.page.subjects[2]!.epic).toBe('a')
    expect([m.now.trouble, m.edits]).toEqual([null, []])

    host({ 'DELETE /host/epics': REFUSED })
    const before = m.state()
    await m.run((a) => a.onDeleteEpic('b'))
    expect(m.state()).toBe(before)
    expect(m.now.trouble).toBe('b was not deleted: The host says no.')
    await m.unmount()
  })

  test('a space edited: read again when it changed, gone to when it is new; a refusal is the answer and not the error line', async () => {
    const changed = { outcome: 'changed', why: '', path: ['a', 'x'] }
    const server = host({ 'POST /host/spaces': changed, ...READ })
    const m = await mount()
    expect(await m.run((a) => a.onEditSpaces({ create: { name: 'X', under: ['a'] } } as any))).toEqual(changed)
    expect(server.asked).toEqual([
      { ask: 'POST /host/spaces', body: { project: 1, create: { name: 'X', under: ['a'] } } },
      { ask: 'GET /host/epics?project=1', body: null },
    ])
    expect(m.edits).toEqual([{ project: 1, space: { ids: ['a', 'x'] } }])
    expect(m.now.held.epics).toHaveLength(2)

    /* A rename is not gone to. */
    await m.run((a) => a.onEditSpaces({ rename: { path: ['a'], name: 'Y' } } as any))
    expect(m.edits).toHaveLength(1)

    const refused = host({ 'POST /host/spaces': { outcome: 'declined', why: 'Not there.', path: null } })
    const before = m.state()
    expect(await m.run((a) => a.onEditSpaces({ create: { name: 'X' } } as any))).toEqual({ outcome: 'declined', why: 'Not there.', path: null })
    expect(refused.asks()).toEqual(['POST /host/spaces'])
    host({ 'POST /host/spaces': REFUSED })
    expect(await m.run((a) => a.onEditSpaces({ create: { name: 'X' } } as any))).toEqual({ outcome: 'declined', why: 'The host says no.', path: null })
    expect(m.state()).toBe(before)
    expect([m.now.trouble, m.edits.length]).toEqual(['said before', 1])
    await m.unmount()
  })

  test('a part edited: the row is the host’s; a picked part the person removed is unpicked; a refusal is said', async () => {
    const row = epic('a', 'a', [part('p2')])
    const server = host({ 'POST /host/parts': { result: { outcome: 'changed' }, epic: row } })
    const m = await mount({ held: held(epic('a', 'a', [part('p1'), part('p2')]), epic('b')), subjects: { 1: { epic: 'a', selection: [], parts: ['p1', 'p2'] } } })
    expect(await m.run((a) => a.onEditParts({ remove: { id: 'p1' } }))).toBe(true)
    expect(server.asked).toEqual([{ ask: 'POST /host/parts', body: { project: 1, epic: 'a', remove: { id: 'p1' } } }])
    expect(m.now.held.epics.map((one: any) => [one.slug, one.parts.map((p: any) => p.id)])).toEqual([['a', ['p2']], ['b', []]])
    expect(m.edits).toEqual([{ project: 1, parts: ['p2'] }])
    expect(m.now.trouble).toBeNull()

    /* Not one that was picked, and not a removal: nothing is unpicked. */
    await m.run((a) => a.onEditParts({ remove: { id: 'p9' } }))
    await m.run((a) => a.onEditParts({ add: { name: 'P3' } }))
    expect(m.edits).toHaveLength(1)

    for (const [result, said] of [
      [{ outcome: 'declined', why: 'No room.' }, 'The parts of a were not changed: No room.'],
      [{ outcome: 'no-such-part' }, 'The parts of a were not changed: that part is no longer one of them.'],
    ] as const) {
      host({ 'POST /host/parts': { result, epic: epic('a', 'a', [part('p7')]) } })
      expect(await m.run((a) => a.onEditParts({ remove: { id: 'p2' } }))).toBe(false)
      expect(m.now.trouble).toBe(said)
      /* The row it answered with is true either way; the pick stays. */
      expect(m.now.held.epics[0].parts.map((p: any) => p.id)).toEqual(['p7'])
      expect(m.edits).toHaveLength(1)
    }
    host({ 'POST /host/parts': REFUSED })
    const before = m.state()
    expect(await m.run((a) => a.onEditParts({ remove: { id: 'p2' } }))).toBe(false)
    expect(m.state()).toBe(before)
    expect(m.now.trouble).toBe('The parts of a were not changed: The host says no.')
    await m.unmount()
  })

  test('with no project open, or no epic, nothing is asked', async () => {
    const server = host({})
    const m = await mount({ projectId: null })
    expect(await m.run((a) => a.onRetitleEpic('a', 'A'))).toBe(false)
    expect(await m.run((a) => a.onCreateEpic('a', 'A'))).toBe(false)
    await m.run((a) => a.onDeleteEpic('a'))
    expect(await m.run((a) => a.onEditSpaces({ create: { name: 'X' } } as any))).toEqual({ outcome: 'declined', why: 'No project is open.', path: null })
    expect(await m.run((a) => a.onEditParts({ add: { name: 'P' } }))).toBe(false)
    await m.unmount()
    const none = await mount()
    expect(await none.run((a) => a.onEditParts({ add: { name: 'P' } }))).toBe(false)
    expect(server.asked).toEqual([])
    expect(none.now.trouble).toBe('said before')
    await none.unmount()
  })
})

describe.if(inChild)('kehikot', () => {
  test('renamed: the name is the host’s answer; a refusal is handed back and not said', async () => {
    const server = host({ 'PATCH /host/canvases/11': { canvas: canvas(11, 1, 'As stored') } })
    const m = await mount()
    expect(await m.run((a) => a.onRename(11, 'typed'))).toEqual({ ok: true })
    expect(server.asked).toEqual([{ ask: 'PATCH /host/canvases/11', body: { name: 'typed' } }])
    expect(m.now.page.canvases.map((one) => one.name)).toEqual(['k10', 'As stored', 'k20'])

    host({ 'PATCH /host/canvases/11': REFUSED })
    const before = m.state()
    expect(await m.run((a) => a.onRename(11, ''))).toEqual({ ok: false, why: 'The host says no.' })
    globalThis.fetch = (async () => {
      throw 'gone'
    }) as unknown as typeof fetch
    expect(await m.run((a) => a.onRename(11, ''))).toEqual({ ok: false, why: 'the host did not answer' })
    expect(m.state()).toBe(before)
    expect(m.now.trouble).toBe('said before')
    await m.unmount()
  })

  test('deleted: what is pending goes first, and only the open one is moved off — without looking at what is left', async () => {
    const m = await mount()
    const seen: number[] = []
    const server = host({ 'DELETE /host/canvases/11': () => (seen.push(m.writer.flushed), { ok: true }), 'DELETE /host/canvases/10': { ok: true } })
    await m.run((a) => a.onDelete(11))
    expect(server.asks()).toEqual(['DELETE /host/canvases/11'])
    expect(seen).toEqual([1])
    expect([m.now.page.canvases.map((one) => one.id), m.now.page.openId]).toEqual([[10, 20], 10])
    await m.run((a) => a.onDelete(10))
    expect([m.now.page.canvases.map((one) => one.id), m.now.page.openId, m.left]).toEqual([[20], 20, 0])
    expect(m.now.trouble).toBe('said before')

    host({ 'DELETE /host/canvases/20': REFUSED })
    const before = m.state()
    await m.run((a) => a.onDelete(20))
    expect(m.state()).toBe(before)
    expect(m.now.trouble).toBe('The host says no.')
    await m.unmount()
  })

  test('its connections: on screen at once, tidied, and stored; a failure says so and leaves the screen', async () => {
    const off = (from: string) => ({ kind: 'passage', from, to: 'z' }) as const
    const given = { off: [off('b'), off('a'), off('b')], only: [] } as any
    const server = host({ 'POST /host/connections': { canvas: canvas(10, 1) } })
    const m = await mount()
    await m.run((a) => a.onConnections(given))
    const sent = (server.asked[0]!.body as any).connections
    expect(server.asked).toEqual([{ ask: 'POST /host/connections', body: { kehikko: 10, connections: sent } }])
    expect(m.now.page.canvases.map((one) => one.connections)).toEqual([sent, { off: [], only: [] }, { off: [], only: [] }])
    expect(sent).toEqual({ off: [off('a'), off('b')], only: [] })
    expect(m.now.trouble).toBe('said before')

    host({ 'POST /host/connections': REFUSED })
    await m.run(async (a) => {
      a.onConnections({ off: [], only: [] })
      await new Promise((later) => setTimeout(later, 5))
    })
    expect(m.now.page.canvases[0]!.connections).toEqual({ off: [], only: [] })
    expect(m.now.trouble).toBe('The connections on this kehikko could not be saved: The host says no.. What is on screen is unchanged; it is what is stored that is behind.')
    await m.unmount()

    const none = await mount({ openId: null })
    const asked = host({})
    await none.run((a) => a.onConnections(given))
    expect(asked.asked).toEqual([])
    await none.unmount()
  })
})

describe.if(inChild)('identity', () => {
  test('an action is the same one until what it reads changes', async () => {
    host({})
    const m = await mount({ subjects: { 1: { epic: 'a', selection: [], parts: [] } } })
    const names = Object.keys(m.now.actions).sort() as (keyof typeof m.now.actions)[]
    expect(names).toEqual(['onAddProject', 'onConnections', 'onCreateEpic', 'onDelete', 'onDeleteEpic', 'onEditParts', 'onEditSpaces', 'onForgetProject', 'onLocated', 'onProject', 'onRename', 'onRetitleEpic', 'onShareProject'])
    let was = { ...m.now.actions }
    /** Which actions are new since the last look. */
    const fresh = () => {
      const now = m.now.actions
      const changed = names.filter((name) => now[name] !== was[name])
      was = { ...now }
      return changed
    }
    await m.rerender()
    expect(fresh()).toEqual([])
    m.otherWriter()
    await m.rerender()
    expect(fresh()).toEqual(['onDelete', 'onProject'])
    await m.change((one) => one.setHeld(held(epic('a'))))
    expect(fresh()).toEqual([])
    await m.change((one) => one.page.setProjects([project(1)] as any))
    expect(fresh()).toEqual([])
    /* Parts picked: the epic is the same. */
    await m.change((one) => one.page.setSubjects({ 1: { epic: 'a', selection: [], parts: ['p'] } } as any))
    expect(fresh()).toEqual([])
    await m.change((one) => one.page.setSubjects({ 1: { epic: 'b', selection: [], parts: ['p'] } } as any))
    expect(fresh()).toEqual(['onDeleteEpic', 'onEditParts'])
    await m.change((one) => one.page.setOpenIdNow(11))
    expect(fresh()).toEqual(['onConnections'])
    await m.change((one) => one.page.setCanvases((was) => [...was]))
    expect(fresh()).toEqual(['onProject'])
    await m.change((one) => one.page.setProjectId(2))
    expect(fresh()).toEqual(['onCreateEpic', 'onDeleteEpic', 'onEditParts', 'onEditSpaces', 'onForgetProject', 'onProject', 'onRetitleEpic'])
    await m.unmount()
  })
})
