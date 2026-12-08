import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HOST_CALLER, SERVICE_CALLER_HEADER, SERVICE_PASS_HEADER, type ServiceProvider, type TrackerRow } from 'kehikot-module-protocol'
import { mintServerPass } from 'kehikot-module-protocol/serve'

import { Adoption, type AdoptionDeps } from '../server/agents/adoption.ts'
import { adoptAt, unadoptedText } from '../server/mcp/tools/adoptItem.ts'
import type { Door } from '../server/mcp/door.ts'
import { adoptRoutes, ADOPT_ROUTES } from '../server/agents/adoptRoutes.ts'
import { open } from '../server/projects/canvases.ts'
import { PAGE_ONLY } from '../server/guard.ts'
import { editEpicRef, readParts } from '../server/projects/holdings.ts'
import { Inbox } from '../server/inbox/inbox.ts'
import { TOOL_NAMES } from '../server/mcp/mcp.ts'
import { addProject } from '../server/projects/projects.ts'
import { TrackerNotices, writeNotices } from '../server/inbox/trackerNotices.ts'
import { epicsByRef } from '../server/trackers/reading.ts'
import { ADOPT_BY_SKILL, adoptedSaid, suggestEpic, taskAgentFor, toBring } from '../src/shared/adoption.ts'
import type { Entry } from '../src/shared/inbox.ts'
import { answerInbox, readOf, type InboxDoor } from '../src/host/inboxDoor.ts'
import { DEFAULT_NOTICES, TRACKER_NOTICES_MODULE, noticeItem, type Seen } from '../src/shared/trackerNotices.ts'

/**
 * Adopting a tracker item no space names (protocol 2.88.0): the suggestion, the one writer of an
 * epic's adopted refs, the automatic bring of a confident conversation, Undo, "Don't track this", the
 * list an agent with the `/kehikko-adopt` skill reads and the door's `adopt_item` it places each with, and
 * that the host starts nothing to adopt. Scratch folders and
 * databases; fake agent modules — nothing reaches a forge or a real module.
 */

const T0 = 1_800_000_000_000

describe('the suggestion comes from the repository or the branch, never adopts', () => {
  const item = { ref: '!4721', host: 'gitlab.example.org', repo: 'group/app', branch: 'feat/login' }
  const rows = [
    { ref: '!10', host: 'gitlab.example.org', repo: 'group/app', headBranch: 'feat/login-ui', baseBranch: 'feat/login' },
    { ref: '!11', host: 'gitlab.example.org', repo: 'group/app', headBranch: 'other' },
    { ref: '!12', host: 'gitlab.example.org', repo: 'group/other' },
  ]
  test('a branch that meets a change an epic names: that epic, sure', () => {
    const got = suggestEpic(item, [{ epic: 'auth', title: 'Auth', refs: ['!10'] }, { epic: 'misc', title: 'Misc', refs: ['!11'] }], rows)
    expect(got).toMatchObject({ epic: 'auth', sure: true })
    expect(got!.why).toContain('feat/login')
  })
  test('the same repository: suggested; sure only when one epic matches', () => {
    expect(suggestEpic({ ...item, branch: undefined }, [{ epic: 'misc', title: 'Misc', refs: ['!11'] }, { epic: 'other', title: 'Other', refs: ['!12'] }], rows)).toMatchObject({ epic: 'misc', sure: true })
    expect(suggestEpic({ ...item, branch: undefined }, [{ epic: 'a', title: 'A', refs: ['!10'] }, { epic: 'b', title: 'B', refs: ['!11'] }], rows)!.sure).toBe(false)
    expect(suggestEpic({ ...item, branch: undefined }, [{ epic: 'src', title: 'Src', refs: [], repo: 'group/app' }], rows)).toMatchObject({ epic: 'src', sure: true })
  })
  test('nothing to go by: no suggestion', () => {
    expect(suggestEpic(item, [{ epic: 'other', title: 'Other', refs: ['!12'] }], rows)).toBeNull()
  })
})

describe('the one writer of an epic\'s adopted refs', () => {
  let root: string
  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-adopt-')))
    const dir = join(root, '.kehikot', 'kehikko', 'epics')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'auth.json'), JSON.stringify({ title: 'Auth', parts: [{ id: 'login', name: 'Login' }] }, null, 2))
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  test('adds the ref to the epic and its part, every other byte kept; Undo takes it out; no change, no write', () => {
    const file = join(root, '.kehikot', 'kehikko', 'epics', 'auth.json')
    expect(editEpicRef(root, 'auth', '!4721', ['login'], true).outcome).toBe('changed')
    const written = JSON.parse(readFileSync(file, 'utf8'))
    expect(written).toMatchObject({ title: 'Auth', refs: ['!4721'], partRefs: { login: ['!4721'] } })
    expect(epicsByRef(root).get('!4721')).toBe('auth')
    expect(readParts(root, 'auth')![0]!.refs).toContain('!4721')
    expect(editEpicRef(root, 'auth', '!4721', ['login'], true).outcome).toBe('unchanged')
    expect(editEpicRef(root, 'auth', '!4721', ['nope'], true).outcome).toBe('declined')
    expect(editEpicRef(root, 'auth', '!4721', [], false).outcome).toBe('changed')
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ refs: [], partRefs: {} })
    expect(epicsByRef(root).has('!4721')).toBe(false)
  })
})

/* ---- the Adoption, with fake agent modules ---- */

type Call = { module: string; path: string; body: any; headers: Record<string, string> }

/** Waits `ms` (forever for Infinity), or fails when the caller gives up — a module reading its whole history. */
const slow = (ms: number, signal?: AbortSignal | null) =>
  new Promise<void>((done, fail) => {
    const timer = Number.isFinite(ms) ? setTimeout(done, ms) : undefined
    signal?.addEventListener('abort', () => {
      clearTimeout(timer)
      fail(new DOMException('aborted', 'AbortError'))
    })
  })

function fakes(
  candidates: unknown[],
  options: {
    agent?: boolean
    /** More finders, as the five agent modules of a person who has them all. */
    finders?: number
    /** How long each finder takes to answer. */
    findMs?: number
    /** How the agent module answers a start. */
    start?: 'hang' | { status: number; body: unknown }
  } = {},
) {
  const calls: Call[] = []
  const finder = { name: 'Agent', program: 'Agent CLI', find: '/api/find', bring: '/api/bring' }
  const tasks = { name: 'Agent', program: 'Agent CLI', start: '/api/tasks', view: '/app?session={session}' }
  const others = Array.from({ length: Math.max(0, (options.finders ?? 1) - 1) }, (_, i) => ({ module: `kehikot.other${i}`, name: `Other ${i}`, descriptor: finder, placed: null }))
  const providers = (service: string): ServiceProvider[] =>
    service === 'conversations.finder'
      ? [{ module: 'kehikot.agent', name: 'Agent', descriptor: finder, placed: null }, ...others]
      : service === 'agent.tasks' && options.agent
        ? [{ module: 'kehikot.agent', name: 'Agent', descriptor: tasks, placed: null }]
        : []
  const places = new Map<string, unknown>()
  const fetch = (async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname
    const body = JSON.parse(String(init.body))
    calls.push({ module: 'kehikot.agent', path, body, headers: init.headers as Record<string, string> })
    if (path === '/api/find') {
      if (options.findMs) await slow(options.findMs, init.signal)
      return Response.json({ conversations: candidates })
    }
    if (path === '/api/tasks') {
      if (options.start === 'hang') await slow(Infinity, init.signal)
      else if (options.start) return Response.json(options.start.body, { status: options.start.status })
      return Response.json({ outcome: 'started', session: 'task-1' })
    }
    if (path === '/api/bring') {
      const now = places.get(body.session) ?? (candidates as any[]).find((one) => one.session === body.session)?.place ?? null
      if (JSON.stringify(now) !== JSON.stringify(body.from)) return Response.json({ outcome: 'elsewhere', place: now })
      places.set(body.session, body.to)
      return Response.json({ outcome: 'brought', place: body.to })
    }
    return new Response('{}', { status: 404 })
  }) as unknown as typeof globalThis.fetch
  return { calls, providers, fetch, places }
}

const row = (over: Partial<TrackerRow> = {}): TrackerRow => ({
  ref: '!4721',
  tracker: 'gitlab',
  host: 'gitlab.example.org',
  repo: 'group/app',
  number: 4721,
  kind: 'change',
  state: 'open',
  title: 'Fix login',
  url: 'https://gitlab.example.org/group/app/-/merge_requests/4721',
  labels: [],
  assignees: [],
  links: [],
  authorLogin: 'me',
  myRoles: ['author'],
  reviewers: [{ login: 'mona', state: 'requested' }],
  headBranch: 'feat/login',
  updatedAt: new Date(T0 - 60_000).toISOString(),
  readAt: new Date(T0).toISOString(),
  ...over,
})

describe('adopting, bringing along, Undo and untrack', () => {
  let db: Database
  let root: string
  let project: number
  let clock: number
  let inbox: Inbox
  let notices: TrackerNotices
  let id: string
  const edits: string[] = []
  const me = new Map([['gitlab|gitlab.example.org', 'me']])

  beforeEach(() => {
    db = open(':memory:')
    root = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-adopt-')))
    const dir = join(root, '.kehikot', 'kehikko', 'epics')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'auth.json'), JSON.stringify({ title: 'Auth', parts: [{ id: 'login', name: 'Login' }] }, null, 2))
    const added = addProject(db, root, 'a project')
    if (!added.ok) throw new Error(added.why)
    project = added.project.id
    clock = T0
    inbox = new Inbox(db, () => clock)
    notices = new TrackerNotices(db, inbox, () => clock)
    notices.landed(project, { rows: [row()], me, epics: new Map() })
    clock += 60_000
    notices.landed(project, { rows: [row({ reviewers: [{ login: 'mona', state: 'changes' }] })], me, epics: new Map() })
    id = inbox.all(project).find((one) => one.module === TRACKER_NOTICES_MODULE)!.id
    edits.length = 0
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  const make = (f: ReturnType<typeof fakes>, more: Partial<AdoptionDeps> = {}) =>
    new Adoption({
      db,
      notices,
      entry: (p, module, item) => inbox.entry(p, module, item),
      open: (p) => inbox.open(p),
      pathOf: () => root,
      epics: () => [{ epic: 'auth', title: 'Auth', parts: [{ id: 'login', name: 'Login' }], refs: epicsByRef(root).has('!4721') ? ['!4721'] : [] }],
      rows: () => [],
      editRef: (r, epic, ref, parts, add) => {
        edits.push(`${add ? '+' : '-'}${epic}:${ref}:${parts.join(',')}`)
        return editEpicRef(r, epic, ref, parts, add)
      },
      providers: f.providers,
      originOf: async () => 'http://127.0.0.1:9999',
      agentsOn: () => ({ agents: ['kehikot.agent'], primary: null }),
      changed: (p) => notices.restateOne(p, epicsByRef(root)),
      fetch: f.fetch,
      clock: () => clock,
      ...more,
    })

  test('an item the host did not write is not adopted, untracked or undone, by its record alone or over a route', async () => {
    const f = fakes([], { agent: true })
    const adoption = make(f)
    await adoption.adopt(project, TRACKER_NOTICES_MODULE, id, 'auth', [], null)
    const did = edits.length
    const route = adoptRoutes({ adoption, hasProject: () => true, untracked: () => [], propose: () => ({ ok: true, why: '' }) } as never)
    const post = async (path: string, more: object = {}) => {
      const url = new URL(`http://127.0.0.1${path}`)
      return ((await (await route(new Request(url, { method: 'POST', body: JSON.stringify({ project, module: TRACKER_NOTICES_MODULE, id, origin: 'host', epic: 'auth', parts: [], pressed: true, ...more }) }), url))!.json()) as { result: { outcome?: string; phase?: string } }).result
    }
    for (const module of [TRACKER_NOTICES_MODULE, 'kehikot.m', 'kehikko.evil']) {
      /* As an older host stored it; another module's with the same id; and no entry for one that has none. */
      db.query("update inbox_items set origin = 'activity' where module = ? and id = ?").run(TRACKER_NOTICES_MODULE, id)
      inbox.report(project, 'kehikot.m', 'M', [{ id, state: 'attention', label: 'x' }])
      expect((await adoption.adoption(project, module, id)).outcome).toBe('no-such-item')
      expect((await adoption.adopt(project, module, id, 'auth', [], null)).outcome).toBe('no-such-item')
      expect(adoption.untrack(project, module, id).outcome).toBe('declined')
      expect((await adoption.undo(project, module, id)).outcome).toBe('declined')
      expect((await post('/host/inbox/adopt', { module, kehikko: null })).outcome).toBe('no-such-item')
      expect((await post('/host/inbox/untrack', { module })).outcome).toBe('declined')
      expect((await post('/host/inbox/undo', { module })).outcome).toBe('declined')
    }
    expect(edits.length).toBe(did)
    expect(notices.untracked(project)).toEqual([])
    expect(adoption.unadopted(project)).toEqual([])
    /* The host writes it again: its own, in this project. */
    notices.restateOne(project)
    expect((await adoption.undo(project, TRACKER_NOTICES_MODULE, id)).outcome).toBe('done')
    expect(adoption.untrack(project, TRACKER_NOTICES_MODULE, id).outcome).toBe('done')
    /* Forgotten from the log: what the host itself did can still be undone. */
    db.query('delete from inbox_items where id = ?').run(id)
    expect((await adoption.undo(project, TRACKER_NOTICES_MODULE, id)).outcome).toBe('done')
  })

  test('a confident, unplaced conversation of a provider comes along by itself; the ref is written by the one writer', async () => {
    const f = fakes([{ session: 's1', title: 'Fix login', match: 'created', reason: 'created !4721', lastActive: 5 }])
    const got = await make(f).adopt(project, TRACKER_NOTICES_MODULE, id, 'auth', ['login'], 'k1')
    expect(got.outcome).toBe('adopted')
    expect(edits).toEqual(['+auth:!4721:login'])
    expect(got.said).toBe('Added to Auth › Login · its Agent CLI conversation came along')
    const bring = f.calls.find((one) => one.path === '/api/bring')!
    expect(bring.body).toMatchObject({ project: root, session: 's1', to: { epic: 'auth', parts: ['login'], kehikko: 'k1' }, from: null })
    expect(bring.headers[SERVICE_CALLER_HEADER]).toBe(HOST_CALLER)
    expect(bring.headers[SERVICE_PASS_HEADER]).toMatch(/^[A-Za-z0-9_-]{32,64}$/)
    /* It is an ordinary item of the epic now. */
    expect(inbox.all(project).find((one) => one.id === id)!.place).toEqual({ epic: 'auth' })
  })

  test('adopting into a space deeper than a part: the ref goes where refs are kept, the conversation under the space itself', async () => {
    const f = fakes([{ session: 's1', title: 'Fix login', match: 'created', reason: 'created !4721', lastActive: 5 }])
    const got = await make(f).adopt(project, TRACKER_NOTICES_MODULE, id, 'auth', [], 'k1', [], ['auth', 'login', 'errors'])
    expect(got.outcome).toBe('adopted')
    /* Refs are kept at the top two levels: the depth-2 space that holds the chosen one. */
    expect(edits).toEqual(['+auth:!4721:login'])
    const bring = f.calls.find((one) => one.path === '/api/bring')!
    expect(bring.body).toMatchObject({ to: { epic: 'auth', parts: ['login'], kehikko: 'k1', space: ['auth', 'login', 'errors'] } })
  })

  test('a weak match is not brought; one filed under another place is not moved, and said', async () => {
    const f = fakes([
      { session: 'weak', title: 'Some work', match: 'folder', reason: 'worked in this repository', lastActive: 9 },
      { session: 'there', title: 'Fix login too', match: 'pushed', reason: 'pushed branch feat/login', lastActive: 4, place: { epic: 'other', parts: [], kehikko: null } },
    ])
    const got = await make(f).adopt(project, TRACKER_NOTICES_MODULE, id, 'auth', [], null)
    expect(f.calls.filter((one) => one.path === '/api/bring')).toEqual([])
    expect(got.brought).toEqual([{ session: 'there', title: 'Fix login too', program: 'Agent CLI', outcome: 'elsewhere', why: '' }])
    expect(got.said).toBe('Added to Auth · one of its conversations is filed elsewhere and stayed there')
  })

  test('Undo takes back the ref and the conversation\'s place, only where it is still as left', async () => {
    const f = fakes([{ session: 's1', title: 'Fix login', match: 'branch', reason: 'worked on branch feat/login', lastActive: 5 }])
    const adoption = make(f)
    await adoption.adopt(project, TRACKER_NOTICES_MODULE, id, 'auth', [], null)
    expect(adoption.afters(project)).toEqual([{ module: TRACKER_NOTICES_MODULE, id, said: 'Added to Auth · its Agent CLI conversation came along', undo: true }])
    const undone = await adoption.undo(project, TRACKER_NOTICES_MODULE, id)
    expect(undone).toMatchObject({ outcome: 'done', changed: 2 })
    expect(edits).toEqual(['+auth:!4721:', '-auth:!4721:'])
    const back = f.calls.filter((one) => one.path === '/api/bring').at(-1)!
    expect(back.body).toMatchObject({ session: 's1', to: null, from: { epic: 'auth', parts: [], kehikko: null } })
    expect(f.places.get('s1')).toBeNull()
    expect(epicsByRef(root).has('!4721')).toBe(false)
    expect((await adoption.undo(project, TRACKER_NOTICES_MODULE, id)).outcome).toBe('declined')
  })

  test('"Don\'t track this": the notice goes and stays gone; Track again brings it back', () => {
    const f = fakes([])
    const adoption = make(f)
    const live = () => inbox.open(project).filter((one) => one.module === TRACKER_NOTICES_MODULE && one.closed === null)
    expect(live()).toHaveLength(1)
    expect(adoption.untrack(project, TRACKER_NOTICES_MODULE, id).outcome).toBe('done')
    expect(live()).toHaveLength(0)
    clock += 60_000
    notices.landed(project, { rows: [row({ reviewers: [{ login: 'mona', state: 'approved' }] })], me, epics: new Map() })
    expect(live()).toHaveLength(0)
    expect(notices.untracked(project).map((one) => one.ref)).toEqual(['!4721'])
    expect(adoption.retrack(project, id)).toBe(true)
    expect(live()).toHaveLength(1)
  })

  test('the setting: no items an epic does not name, when the person turns them off', () => {
    const seen: Seen = { id: 'x', ref: '!1', title: 't', facts: { kind: 'change', state: 'open' }, events: [{ kind: 'approved', at: T0 }], since: T0, at: T0 }
    expect(noticeItem(seen, DEFAULT_NOTICES)).not.toBeNull()
    expect(noticeItem(seen, { ...DEFAULT_NOTICES, outside: false })).toBeNull()
    expect(noticeItem({ ...seen, epic: 'auth' }, { ...DEFAULT_NOTICES, outside: false })).not.toBeNull()
    writeNotices(db, { ...DEFAULT_NOTICES, outside: false })
  })

  test('the list: every item the host wrote that no space holds, with the suggestion; an adopted one leaves it', async () => {
    const f = fakes([])
    const adoption = make(f)
    const listed = adoption.unadopted(project)
    expect(listed).toEqual([
      { id, ref: '!4721', title: 'Fix login', url: 'https://gitlab.example.org/group/app/-/merge_requests/4721', repo: 'group/app', host: 'gitlab.example.org', branch: 'feat/login', suggested: null },
    ])
    const text = unadoptedText({ name: 'P', path: root }, listed)
    expect(text).toContain('1 tracker item of P')
    expect(text).toContain('- !4721 in gitlab.example.org/group/app: “Fix login”')
    expect(text).toContain('adopt_item { ref, space')
    await adoption.adopt(project, TRACKER_NOTICES_MODULE, id, 'auth', [], null)
    expect(adoption.unadopted(project)).toEqual([])
    expect(unadoptedText({ name: 'P', path: root }, [])).toContain('No tracker item of P')
  })

  /** The door's adoption, as the server wires it, over this test's record. */
  const doorOf = (adoption: Adoption): Door =>
    ({
      db,
      adoption: {
        unadopted: (p: number) => adoption.unadopted(p),
        idOf: (p: number, ref: string) => notices.idOfRef(p, ref),
        adopt: (p: number, item: string, epic: string, parts: readonly string[], kehikko: string | null, also: readonly string[], space: readonly string[] | null) =>
          adoption.adopt(p, TRACKER_NOTICES_MODULE, item, epic, parts, kehikko, also, space),
        untrack: (p: number, item: string) => adoption.untrack(p, TRACKER_NOTICES_MODULE, item),
      },
    }) as unknown as Door
  const canvasOf = () => ({ id: 1, key: 'k1', name: 'K', project }) as never

  test('adopt_item files the item in a space by its path, says so, and the person undoes it from its line', async () => {
    const f = fakes([])
    const adoption = make(f)
    const got = await adoptAt(doorOf(adoption), canvasOf(), { ref: '!4721', space: ['auth', 'login'] })
    expect(got.failed).toBe(false)
    expect(got.text).toContain('!4721 is in Auth › Login now')
    expect(got.text).toContain('undo it on its line in the Inbox')
    expect(edits).toEqual(['+auth:!4721:login'])
    expect(adoption.afters(project)).toEqual([{ module: TRACKER_NOTICES_MODULE, id, said: 'Added to Auth › Login', undo: true }])
    expect((await adoption.undo(project, TRACKER_NOTICES_MODULE, id)).outcome).toBe('done')
    expect(epicsByRef(root).has('!4721')).toBe(false)
  })

  test('adopt_item refuses, in words and writing nothing: no ref, an item not waiting, a space not there, no space, both', async () => {
    const f = fakes([])
    const door = doorOf(make(f))
    const refused = async (args: Record<string, unknown>, says: string) => {
      const got = await adoptAt(door, canvasOf(), args)
      expect(got.failed).toBe(true)
      expect(got.text).toContain(says)
    }
    await refused({}, 'needs ref')
    await refused({ ref: '!1', space: ['auth'] }, 'not waiting to be adopted')
    await refused({ ref: '!4721', space: ['nowhere'] }, 'has no space nowhere')
    await refused({ ref: '!4721' }, 'needs space')
    await refused({ ref: '!4721', space: [] }, 'needs space')
    await refused({ ref: '!4721', space: ['auth'], track: false }, 'not both')
    await refused({ ref: '!4721', space: ['auth'], track: true }, 'track takes false')
    await refused({ ref: '!4721', space: ['auth'], conversations: 'x' }, 'conversations is a list')
    expect(edits).toEqual([])
    expect((await adoptAt({ db } as unknown as Door, canvasOf(), { ref: '!4721', space: ['auth'] })).text).toContain('does not adopt')
  })

  test('adopt_item with track: false: not tracked, said, and undone by the person', async () => {
    const f = fakes([])
    const adoption = make(f)
    const got = await adoptAt(doorOf(adoption), canvasOf(), { ref: '!4721', track: false })
    expect(got).toEqual({ text: 'Not tracked: !4721. Kehikot tells nothing more about it here; the person can undo it on its line in the Inbox.', failed: false })
    expect(notices.untracked(project).map((one) => one.ref)).toEqual(['!4721'])
    expect((await adoption.undo(project, TRACKER_NOTICES_MODULE, id)).outcome).toBe('done')
    expect(notices.untracked(project)).toEqual([])
  })
})

describe('the words', () => {
  test('what an adoption says', () => {
    expect(adoptedSaid('Auth', [], [{ program: 'P', outcome: 'brought' }])).toBe('Added to Auth · its P conversation came along')
    expect(adoptedSaid('Auth', [], [])).toBe('Added to Auth')
    expect(toBring([{ match: 'created', place: null }, { match: 'folder', place: null }, { match: 'pushed', place: { epic: 'x', parts: [], kehikko: null } }])).toEqual([{ match: 'created', place: null }])
  })
})

describe('only the person\'s fresh press in a page adopts', () => {
  const entry = (more: Partial<Entry> = {}): Entry => ({
    module: TRACKER_NOTICES_MODULE,
    name: '',
    id: 'gitlab:gitlab.example.org/group/app!4721',
    state: 'attention',
    label: '!4721 · changes requested by mona',
    priority: 'normal',
    refs: ['!4721'],
    entered: 1,
    opened: 1,
    closed: null,
    how: null,
    seen: null,
    dismissed: null,
    origin: 'host',
    ...more,
  })
  const door = (entries: Entry[], ran: string[]): InboxDoor => ({
    entries: () => entries,
    elsewhere: () => [],
    muted: () => [],
    earlier: () => 0,
    rev: () => 1,
    next: () => null,
    at: () => ({ epic: null, kehikko: null }),
    names: () => ({ epic: () => null, part: () => null, kehikko: () => null }),
    projectName: () => 'P',
    log: async () => null,
    act: () => {},
    answer: async () => ({ ok: true }),
    open: () => {},
    use: () => {},
    hasProject: () => true,
    adopting: {
      afters: () => new Map([[`${TRACKER_NOTICES_MODULE}\u0000x`, { said: 'Added to Auth', undo: true }]]),
      adoption: async () => (ran.push('adoption'), { outcome: 'ok', why: '', item: null, epics: [], suggested: null, conversations: [], agent: null, proposal: null }),
      adopt: async (_key, epic) => (ran.push(`adopt ${epic}`), { outcome: 'adopted', said: 'Added to Auth', brought: [], why: '' }),
      adoptWith: async () => (ran.push('with'), { why: ADOPT_BY_SKILL }),
      untrack: async () => (ran.push('untrack'), { outcome: 'done', changed: 1, why: '' }),
      undo: async () => (ran.push('undo'), { outcome: 'done', changed: 1, why: '' }),
    },
  })
  const key = { module: TRACKER_NOTICES_MODULE, id: 'gitlab:gitlab.example.org/group/app!4721' }

  test('no press: every act is declined and nothing runs; the read needs none', async () => {
    const ran: string[] = []
    const d = door([entry()], ran)
    for (const [method, params] of [
      ['inbox.adopt', { ...key, epic: 'auth' }],
      ['inbox.adoptWith', key],
      ['inbox.untrack', key],
      ['inbox.undo', key],
    ] as const) {
      const got = await answerInbox(method, params, false, d)
      expect(got.ok && (got.data as { outcome: string }).outcome).toBe('declined')
    }
    expect(ran).toEqual([])
    expect((await answerInbox('inbox.adoption', key, false, d)).ok).toBe(true)
    expect(ran).toEqual(['adoption'])
  })

  test('a fresh press: each act runs; an item an epic names is not adoptable', async () => {
    const ran: string[] = []
    const d = door([entry()], ran)
    expect(((await answerInbox('inbox.adopt', { ...key, epic: 'auth' }, true, d)) as any).data.outcome).toBe('adopted')
    /* Adopt with… opens nothing and starts nothing: it says to use the skill. */
    expect(((await answerInbox('inbox.adoptWith', key, true, d)) as any).data).toEqual({ outcome: 'declined', why: ADOPT_BY_SKILL })
    expect(((await answerInbox('inbox.untrack', key, true, d)) as any).data.outcome).toBe('done')
    expect(((await answerInbox('inbox.undo', key, true, d)) as any).data.outcome).toBe('done')
    expect(ran).toEqual(['adopt auth', 'with', 'untrack', 'undo'])
    const inEpic = door([entry({ place: { epic: 'auth' } })], [])
    expect(((await answerInbox('inbox.adopt', { ...key, epic: 'auth' }, true, inEpic)) as any).data.outcome).toBe('no-such-item')
  })

  test('items say whether they are adoptable, and what the last act did', () => {
    const d = door([entry(), entry({ id: 'x', place: { epic: 'auth' } })], [])
    const [a, b] = readOf(d).items
    expect(a).toMatchObject({ adoptable: true })
    expect(b).toMatchObject({ adoptable: false, after: { said: 'Added to Auth', undo: true } })
  })

  test('an agent adopts only with read_unadopted and adopt_item, and undoes nothing; the routes are the page\'s alone', () => {
    expect(TOOL_NAMES.filter((name) => /adopt/.test(name))).toEqual(['read_unadopted', 'adopt_item'])
    for (const name of TOOL_NAMES) expect(name).not.toMatch(/untrack|undo/)
    for (const path of ADOPT_ROUTES) expect(PAGE_ONLY).toContain(path)
    expect(PAGE_ONLY).not.toContain('/host/tasks-agent')
    expect(PAGE_ONLY).not.toContain('/host/server-pass')
  })

  test('the host vouches for its own pass once, at /host/server-pass', async () => {
    const route = adoptRoutes({ adoption: {} as Adoption, untracked: () => [], hasProject: () => true })
    const pass = mintServerPass()
    const ask = async (p: string) => (await (await route(new Request(`http://127.0.0.1/host/server-pass?pass=${p}`), new URL(`http://127.0.0.1/host/server-pass?pass=${p}`)))!.json()) as { minted: boolean }
    expect((await ask(pass)).minted).toBe(true)
    expect((await ask(pass)).minted).toBe(false)
  })
})

describe('which agent does the task: the kehikko’s primary (2.91.0)', () => {
  test('the primary, the only agent module, the only one that can, a choice, or none', () => {
    /* The only agent module there is implicitly primary. */
    expect(taskAgentFor(['a'], ['a'], null)).toEqual({ agent: 'a', choose: [] })
    /* The chosen primary, among several. */
    expect(taskAgentFor(['a', 'b'], ['a', 'b'], 'b')).toEqual({ agent: 'b', choose: [] })
    /* Several and none primary: the person is asked, among those that can. */
    expect(taskAgentFor(['a', 'b', 'c'], ['a', 'c'], null)).toEqual({ agent: null, choose: ['a', 'c'] })
    /* A primary no longer on the kehikko counts as none. */
    expect(taskAgentFor(['a', 'b'], ['a', 'b'], 'gone')).toEqual({ agent: null, choose: ['a', 'b'] })
    /* Only one can: that one, primary or not. */
    expect(taskAgentFor(['a', 'b'], ['b'], 'a')).toEqual({ agent: 'b', choose: [] })
    /* No agent module there, or none that can. */
    expect(taskAgentFor([], ['a'], null)).toEqual({ agent: null, choose: [] })
    expect(taskAgentFor(['a'], [], null)).toEqual({ agent: null, choose: [] })
  })
})

describe('Adopt with… is the skill’s', () => {
  test('the sentence names the skill as an agent module offers it, and the host’s own skills include it', async () => {
    expect(ADOPT_BY_SKILL).toContain('/kehikko-adopt')
    const { OWN_SKILLS } = await import('../src/shared/skills.ts')
    expect(OWN_SKILLS.map((one) => one.name)).toContain('kehikko-adopt')
  })

  test('the read an older Inbox asks for names no agent, and nothing is started for it', async () => {
    const db = open(':memory:')
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'kehikot-adopt-read-')))
    try {
      const calls: string[] = []
      const adoption = new Adoption({
        db,
        notices: { seen: () => ({ id: 'x', ref: '!1', title: 'T' }) } as never,
        entry: (_project, module, item) => ({ module, id: item, origin: 'host' }),
        pathOf: () => root,
        epics: () => [],
        rows: () => [],
        editRef: () => ({ outcome: 'unchanged', why: '' }),
        providers: () => [{ module: 'kehikot.a', name: 'A', descriptor: { name: 'A', program: 'P', start: '/api/tasks', view: '/app' }, placed: null }],
        originOf: async () => 'http://127.0.0.1:9999',
        agentsOn: () => ({ agents: ['kehikot.a'], primary: null }),
        changed: () => {},
        fetch: (async (url: string) => (calls.push(url), Response.json({ conversations: [] }))) as unknown as typeof fetch,
      })
      const got = await adoption.adoption(1, TRACKER_NOTICES_MODULE, 'x')
      expect(got).toMatchObject({ outcome: 'ok', agent: null, proposal: null })
      expect(calls).toEqual([])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
