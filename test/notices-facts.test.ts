import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NOTICE_LIMITS, isModuleMessage, metMessage, noticeBoardSchema, typedFrame, type NoticeBoard, type SessionFacts } from 'kehikot-module-protocol'

import { placeDesk } from '../server/agents/placeRoutes.ts'
import { Inbox } from '../server/inbox/inbox.ts'
import { AgentMessages } from '../server/messages/agentMessages.ts'
import { PLACE_PARAM } from '../server/messages/doorPlaces.ts'
import { forgetModule } from '../server/modules/uninstall.ts'
import { answerDoorNotice } from '../server/notices/doorNotices.ts'
import { NOTICE_ROUTE_SAYS, NOTICE_ROUTES, noticeDesk, type NoticeDesk } from '../server/notices/noticeRoutes.ts'
import { Notices } from '../server/notices/notices.ts'
import { FRESH_MS, MATCH_MS, RESTING_MS } from '../server/notices/sessions.ts'
import { open } from '../server/projects/canvases.ts'
import { createEpic } from '../server/projects/holdings.ts'
import { addProject, projectById, type Project } from '../server/projects/projects.ts'
import { NOTICES_FROM } from '../src/shared/noticeBoard.ts'

/**
 * What the modules say of the sessions they run (protocol 2.114.0): asked seldom and only of those that say
 * the board; a notice a session's work meets, said once to it; what sessions share; a session closed for
 * good; a notice possibly out of date. One mechanism for every agent module.
 */

const HOST = 'http://127.0.0.1:4180'
/** The five, which differ in nothing here but their name, and one from before the board. */
const FIVE = ['stand.one', 'stand.two', 'stand.three', 'stand.four', 'stand.five'] as const
const [ONE, TWO, THREE] = FIVE
const OLD = 'stand.old'
const ALL = [...FIVE, OLD]
const originOf = (module: string): string => `http://127.0.0.1:${4700 + ALL.indexOf(module)}`
const key = (module: string, n = 0): string => `${module.replace('.', '')}${n}`.padEnd(32, 'x')

interface Answer {
  conversation?: string
  epic?: string | null
  parts?: string[]
  facts?: SessionFacts | Record<string, unknown>
  closed?: boolean
  /** The module holds no record, or does not answer. */
  gone?: boolean
  down?: boolean
}

let dir: string
let file: string
let db: Database
let thesis: Project
let other: Project
let now: number
let said: Record<string, Answer>
let asked: { token: string; facts: boolean; port: string }[]
let changed: number[]
let looked: number[]
let woken: number[]
let muted: boolean
let spent: (() => number) | null
let notices: Notices
let store: AgentMessages
let places: ReturnType<typeof placeDesk>
let desk: NoticeDesk

const net = (async (input: string | URL | Request, init?: RequestInit) => {
  const request = input instanceof Request ? input : new Request(String(input), init)
  const url = new URL(request.url)
  if (url.origin === HOST) return (await places.route(request, url)) ?? (await desk.route(request, url)) ?? new Response('{}', { status: 404 })
  const token = url.searchParams.get(PLACE_PARAM) ?? ''
  const answer = said[token]
  if (!answer || answer.down) throw new Error('refused')
  const { conversation = `conv-${token}`, epic = 'methods', parts = [], facts, closed, gone } = answer
  if (gone || closed) return Response.json({ ok: true, place: null, ...(closed ? { closed: true } : {}) })
  return Response.json({ ok: true, place: { conversation, epic, parts, kehikko: null, ...(facts && url.searchParams.get('facts') === '1' ? { facts } : {}) } })
}) as unknown as typeof fetch
/** The desk's own asks, counted; the place desk's are not. */
const counted = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(String(input))
  asked.push({ token: url.searchParams.get(PLACE_PARAM) ?? '', facts: url.searchParams.get('facts') === '1', port: url.port })
  return net(input as string, init)
}) as unknown as typeof fetch

function start(): void {
  notices = new Notices(db, () => now)
  store = new AgentMessages(db, () => now)
  places = placeDesk({
    db,
    inbox: new Inbox(db),
    hostUrl: () => `${HOST}/mcp`,
    doors: async () => [],
    known: () => new Map(),
    open: () => null,
    changed: () => {},
    originOf: async (id) => (ALL.includes(id) ? originOf(id) : null),
    noticesFor: (here, at, module) => {
      notices.says(module)
      return desk.boardFor(here, at)
    },
    fetch: net,
  })
  desk = noticeDesk({
    db,
    notices,
    resolve: (at) => places.resolve(at, null),
    nameOf: (id) => id.replace('stand.', 'Module '),
    known: (id) => ALL.includes(id),
    quiet: () => false,
    hasProject: (id) => projectById(db, id) !== null,
    projects: () => [thesis.id, other.id],
    projectIdAt: (root) => [thesis, other].find((one) => one.path === root)?.id ?? null,
    closedRefs: () => [],
    branches: async () => null,
    changed: (project) => void changed.push(project),
    rev: () => 1,
    messages: store,
    messagesChanged: (project) => void woken.push(project),
    projectOf: (id) => (id === thesis.id ? { uid: thesis.uid!, path: thesis.path } : id === other.id ? { uid: other.uid!, path: other.path } : null),
    muted: () => muted,
    looked: (project) => void looked.push(project),
    originOf: async (id) => originOf(id),
    baseBranch: () => 'trunk',
    spelled: (_project, ref) => ref.replace(/^gh#/, 'gh:o/r#'),
    now: () => now,
    ...(spent ? { spent } : {}),
    fetch: counted,
  })
}

function folder(name: string): Project {
  const path = join(dir, name)
  mkdirSync(path)
  const added = addProject(db, realpathSync(path), name)
  if (!added.ok) throw new Error(added.why)
  createEpic(path, { title: 'Methods', slug: 'methods' })
  return projectById(db, added.project.id)!
}

beforeEach(async () => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'notices-facts-')))
  file = join(dir, 'frame.sqlite')
  db = open(file)
  now = Date.parse('2026-11-30T08:00:00Z')
  thesis = folder('thesis')
  other = folder('other')
  said = {}
  asked = []
  changed = []
  looked = []
  woken = []
  muted = false
  spent = null
  start()
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

/** A session of a module, with the notes asked for: what its module does at a start and at every prompt. */
async function session(module: string, answer: Answer = {}, options: { n?: number; project?: Project; notices?: boolean } = {}): Promise<string> {
  const token = key(module, options.n)
  said[token] = answer
  await board(module, token, options)
  return token
}
async function board(module: string, token: string, options: { project?: Project; notices?: boolean } = {}): Promise<NoticeBoard> {
  const response = await net(`${HOST}/host/place`, {
    method: 'POST',
    body: JSON.stringify({ module, token, project: (options.project ?? thesis).path, kehikko: null, ...(options.notices === false ? {} : { notices: true }) }),
  })
  return noticeBoardSchema.parse(((await response.json()) as { notices?: unknown }).notices ?? {})
}
async function door(name: 'post_notice' | 'read_notices' | 'end_notice', args: Record<string, unknown>, token: string): Promise<string> {
  const { here } = await places.resolve(token, null)
  return answerDoorNotice(name, args, here, { desk: desk.door, deliverers: () => [] }).text
}
async function posted(token: string, about: Record<string, unknown> | undefined, text = 'I am on it', more: Record<string, unknown> = {}): Promise<number> {
  now += 10 * 60_000
  return Number(/notice (\d+)/.exec(await door('post_notice', { text, ...(about ? { about } : {}), ...more }, token))![1])
}
/** One look at the clock, a minute later. */
async function minute(ms = 61_000): Promise<void> {
  now += ms
  asked = []
  await desk.tick()
}
const messages = (project = thesis) => store.all(project.id).reverse()
const working = (more: Partial<SessionFacts> = {}): SessionFacts => ({ running: true, working: true, ...more })
const work = (folder: string, changed: string[] = [], branch?: string, checkout: 'main' | 'linked' = 'linked') => ({ folder, checkout, changed, ...(branch ? { branch } : {}) })
const listed = async (project = thesis) => (await (await net(`${HOST}/host/notices?project=${project.id}`)).json()) as { notices: any[]; overlaps: any[] }
const person = async (act: 'act' | 'reply' | 'use', params: unknown) =>
  ((await (await net(`${HOST}${NOTICE_ROUTES[act].path}`, { method: 'POST', body: JSON.stringify({ project: thesis.id, pressed: true, params }) })).json()) as { data: any }).data

describe('who is asked, and how often', () => {
  test('nobody while the board is empty; only those that posted while no notice names anything, and for no facts', async () => {
    const one = await session(ONE, { facts: working() })
    await session(TWO, { facts: working() })
    await minute()
    expect(asked).toEqual([])
    await posted(one, undefined)
    await minute()
    expect(asked.map(({ token, facts }) => ({ token, facts }))).toEqual([{ token: one, facts: false }])
    await minute()
    expect(asked).toHaveLength(1)
    /* One the person kept ends by nobody: its session is not asked about. */
    await person('act', { do: 'keep', id: 1, rev: 1 })
    await minute()
    expect(asked).toEqual([])
    await posted(one, { paths: ['server/**'] })
    await minute()
    expect(asked).toHaveLength(2)
    expect(asked.every((each) => each.facts)).toBe(true)
  })

  test('a notice that only the person’s switch hides asks for nothing', async () => {
    const one = await session(ONE, { facts: working() })
    const two = await session(TWO, { facts: working() })
    await posted(one, { paths: ['server/**'] })
    await person('use', { module: ONE, use: false })
    await minute()
    expect(asked.some((each) => each.facts || each.token === two)).toBe(false)
  })

  test('each session at most once a minute', async () => {
    const one = await session(ONE, { facts: working() })
    await session(TWO, { facts: working() })
    await posted(one, { branch: 'fix/one' })
    await minute()
    expect(asked).toHaveLength(2)
    await minute(NOTICE_LIMITS.FACTS_EVERY_MS - 1)
    expect(asked).toEqual([])
    await minute(1)
    expect(asked).toHaveLength(2)
  })

  test('a module that never asked for a board is asked nothing, whatever its sessions post', async () => {
    const old = await session(OLD, { facts: working({ work: [work('/w/old', ['server/a.ts'])] }) }, { notices: false })
    const one = await session(ONE, { facts: working() })
    const id = await posted(old, { paths: ['server/**'] })
    await posted(one, { paths: ['server/**'] })
    await minute()
    expect(asked.map((each) => each.token)).toEqual([one])
    /* And loses nothing: its notice stands, is told, and it is sent no message. */
    expect((await board(ONE, one)).notices.map((each) => [each.id, each.stale])).toEqual([[id, undefined]])
    expect(messages()).toEqual([])
  })

  test('which modules say the board is known after a restart, and forgotten with the module', async () => {
    const one = await session(ONE, { facts: working() })
    await posted(one, { paths: ['server/**'] })
    db.close()
    db = open(file)
    start()
    await minute()
    expect(asked).toHaveLength(1)
    forgetModule(db, ONE)
    expect(notices.saysBoard(ONE)).toBe(false)
  })

  test('one that does not run, or says no facts, rests; it is asked again once heard from, or after a while', async () => {
    const one = await session(ONE, { facts: working() })
    const two = await session(TWO, { facts: { running: false } })
    const three = await session(THREE, {})
    await posted(one, { paths: ['server/**'] })
    await minute()
    expect(asked.map((each) => each.token).sort()).toEqual([one, three, two].sort())
    await minute()
    expect(asked.map((each) => each.token)).toEqual([one])
    await board(TWO, two)
    await minute()
    expect(asked.map((each) => each.token).sort()).toEqual([one, two].sort())
    await minute(RESTING_MS)
    expect(asked.map((each) => each.token).sort()).toEqual([one, three, two].sort())
  })

  test('asked of its module only, at its registered address; one that does not answer is asked again, and posting a path wakes the look', async () => {
    const one = await session(ONE, { facts: working() })
    const two = await session(TWO, { facts: working() })
    await posted(one, undefined)
    await minute()
    await posted(one, { paths: ['a/**'] })
    said[two] = { down: true }
    await minute()
    expect(asked.map(({ token, port }) => [token, port]).sort()).toEqual([[one, '4700'], [two, '4701']].sort())
    said[two] = { facts: working({ work: [work('/w/two', ['a/x.ts'])] }) }
    await minute()
    expect(messages().map((each) => each.to.session?.module)).toEqual([TWO])
  })
})

describe('meeting a notice', () => {
  test('every agent module alike: one message of the host’s own to each session that works, once ever', async () => {
    const author = await session(ONE, { facts: working({ work: [work('/w/author', ['server/auth/a.ts'])] }) }, { n: 9 })
    for (const [i, module] of FIVE.entries()) await session(module, { facts: working({ work: [work(`/w/${i}`, ['docs/x.md', 'server/auth/login.ts'])] }) })
    const id = await posted(author, { paths: ['server/auth/**'] }, 'rewriting auth')
    await minute()
    expect(messages().map((each) => each.to.session?.module).sort()).toEqual([...FIVE].sort())
    const [first] = messages()
    expect(first).toMatchObject({ from: { ...NOTICES_FROM, session: null, person: false }, kind: 'report', thread: null })
    expect(isModuleMessage(first!)).toBe(true)
    expect(typedFrame(first!)).toStartWith('⟦Notices · report #')
    const notice = notices.one(thesis.id, id)!.notice
    expect(first!.body).toBe(metMessage(notice, { id, by: 'path', at: 'server/auth/login.ts' }, { module: first!.to.session!.module, session: first!.to.session!.session }))
    expect(first!.body).toContain('nothing is blocked')
    expect(woken.length).toBeGreaterThan(0)
    /* Never again: not at the next look, not when the notice changes, not under another id, not after a restart. */
    await minute()
    now += 600_000
    await door('post_notice', { id, text: 'still rewriting', about: { paths: ['server/auth/**'] } }, author)
    said[key(TWO)]!.conversation = 'conv-again'
    db.close()
    db = open(file)
    start()
    await minute()
    await minute()
    expect(messages()).toHaveLength(FIVE.length)
    /* Nor in its notes. */
    said[key(TWO)]!.facts = { ...said[key(TWO)]!.facts, working: false }
    await minute()
    expect((await board(TWO, key(TWO))).met).toEqual([])
  })

  test('a branch and a ref, however the module spells it; said as the notice spells it', async () => {
    const author = await session(ONE, { facts: working() })
    const two = await session(TWO, { facts: working({ work: [work('/w/two', [], 'fix/one')] }) })
    const three = await session(THREE, { facts: working({ refs: ['gh:o/r#12'] }) })
    await posted(author, { branch: 'fix/one' })
    await posted(author, { refs: ['gh#12'] })
    await minute()
    const to = (token: string) => messages().filter((each) => each.to.session?.session === `conv-${token}`).map((each) => each.body)
    expect(to(two)).toHaveLength(1)
    expect(to(two)[0]).toContain('works on the branch "fix/one"')
    expect(to(three)).toHaveLength(1)
    expect(to(three)[0]).toStartWith('"gh#12" is a change of this conversation')
    expect(to(author)).toEqual([])
  })

  test('not its own, not one for another place, not what an extra said, not by a folder its author works in', async () => {
    const author = await session(ONE, { facts: working({ work: [work('/w/shared', ['a/x.ts'])] }) })
    const shares = await session(TWO, { facts: working({ work: [work('/w/shared', ['a/x.ts'])] }) })
    const warned = await session(THREE, { facts: working({ work: [work('/w/three', ['a/x.ts'])], warned: [1] }) })
    const apart = await session(FIVE[3], { epic: null, facts: working({ work: [work('/w/four', ['a/x.ts', 'b/x.ts'])] }) })
    await posted(author, { paths: ['a/**'] })
    await posted(author, { paths: ['b/**'] }, 'for methods', { to: { place: { space: ['methods'] } } })
    await minute()
    expect(messages().map((each) => [each.to.session!.session, /notice (\d+)/.exec(each.body)![1]])).toEqual([[`conv-${apart}`, '1']])
    expect([shares, warned]).toHaveLength(2)
  })

  test('one that was not running hears it in the notes it comes back with', async () => {
    const author = await session(ONE, { facts: working() })
    const two = await session(TWO, { facts: { running: false, work: [work('/w/two', ['a/x.ts'])] } })
    const id = await posted(author, { paths: ['a/**'] })
    await minute()
    expect((await board(TWO, two)).met.map((each) => each.id)).toEqual([id])
  })

  test('one that does not work now hears it in its notes, and no message follows when it does', async () => {
    const author = await session(ONE, { facts: working() })
    const idle = await session(TWO, { facts: { running: true, working: false, work: [work('/w/two', ['a/x.ts'])] } })
    const id = await posted(author, { paths: ['a/**'] })
    await minute()
    expect(messages()).toEqual([])
    expect((await board(TWO, idle)).met).toEqual([{ id, by: 'path', at: 'a/x.ts' }])
    /* Handed as long as it is so: its module keeps what it said. */
    expect((await board(TWO, idle)).met).toHaveLength(1)
    said[idle]!.facts = working({ work: [work('/w/two', ['a/x.ts'])] })
    await minute()
    expect(messages()).toEqual([])
    expect((await board(TWO, idle)).met).toEqual([])
  })

  test('not from a module the person turned off, not to one, and in the notes while the person mutes these', async () => {
    const author = await session(ONE, { facts: working() })
    const two = await session(TWO, { facts: working({ work: [work('/w/two', ['a/x.ts'])] }) })
    const id = await posted(author, { paths: ['a/**'] })
    await posted(await session(THREE, { facts: working() }), { paths: ['zzz/**'] })
    await person('use', { module: ONE, use: false })
    await minute()
    expect(asked.some((each) => each.token === two && each.facts)).toBe(true)
    expect(messages()).toEqual([])
    await person('use', { module: ONE, use: true })
    await person('use', { module: TWO, use: false })
    await minute()
    expect(messages()).toEqual([])
    await person('use', { module: TWO, use: true })
    muted = true
    await minute()
    expect(messages()).toEqual([])
    said[two]!.facts = { ...said[two]!.facts, working: false }
    await minute()
    expect((await board(TWO, two)).met.map((each) => each.id)).toEqual([id])
  })

  test('one too many in a minute is not lost: it is said at a later look', async () => {
    const two = await session(TWO, { facts: working({ work: [work('/w/two', ['a/x.ts'])] }) })
    for (let i = 0; i < 8; i++) {
      const author = await session(ONE, { facts: working() }, { n: i })
      await posted(author, { paths: ['a/**'] }, `notice by ${i}`)
    }
    await minute()
    expect(messages()).toHaveLength(6)
    await minute()
    expect(messages()).toHaveLength(8)
    expect(new Set(messages().map((each) => /notice by \d/.exec(each.body)![0])).size).toBe(8)
    expect(messages().every((each) => each.to.session!.session === `conv-${two}`)).toBe(true)
  })

  test('what one session is told uses up nobody else’s', async () => {
    for (const module of [TWO, THREE, FIVE[3]]) await session(module, { facts: working({ work: [work(`/w/${module}`, ['a/x.ts'])] }) })
    const author = await session(ONE, { facts: working() })
    for (let i = 0; i < 5; i++) await posted(author, { paths: ['a/**'] }, `by ${i}`)
    await minute()
    expect(messages()).toHaveLength(15)
  })

  test('matching is bounded: what one look does not get to, the next does, and nothing is said twice or lost', async () => {
    let clock = 0
    spent = () => (clock += MATCH_MS + 1)
    start()
    const two = await session(TWO, { facts: working({ work: [work('/w/two', ['a/x.ts'])] }) })
    for (let i = 0; i < 4; i++) await posted(await session(ONE, { facts: working() }, { n: i }), { paths: [i % 2 ? 'a/**' : 'b/**'] }, `by ${i}`)
    const counts: number[] = []
    for (let i = 0; i < 8; i++) {
      await minute()
      counts.push(messages().length)
    }
    expect(counts.at(-1)).toBe(2)
    expect(counts[0]).toBeLessThan(2)
    expect(new Set(messages().map((each) => /by \d/.exec(each.body)![0]))).toEqual(new Set(['by 1', 'by 3']))
    expect(messages().every((each) => each.to.session!.session === `conv-${two}`)).toBe(true)
  })

  test('on what was said a moment ago: an old answer, or none, meets nothing', async () => {
    const author = await session(ONE, { facts: working() })
    const two = await session(TWO, { facts: { running: true, working: false, work: [work('/w/two', ['a/x.ts'])] } })
    await posted(author, { paths: ['a/**'] })
    await minute()
    now += FRESH_MS + 1
    expect((await board(TWO, two)).met).toEqual([])
    said[two] = { down: true }
    await minute()
    expect((await board(TWO, two)).met).toEqual([])
  })

  test('what a module answers is held to the schema: the rest of it is dropped, and no notice is touched', async () => {
    const author = await session(ONE, { facts: working() })
    const two = await session(TWO, { facts: { running: true, working: true, work: 'everything', refs: [1], warned: ['x'], notices: [{ id: 1 }], stale: true } })
    await posted(author, { paths: ['a/**'] })
    await minute()
    expect(messages()).toEqual([])
    expect((await board(TWO, two)).notices).toMatchObject([{ id: 1, rev: 1, permanent: false }])
  })
})

describe('overlaps', () => {
  test('the same space, linked worktree, branch and ref of sessions that run; never the main checkout or the base branch', async () => {
    /* Not running, whether asked about first or last. */
    await session(FIVE[4], { epic: 'methods', facts: { running: false, work: [work('/w/linked')] } })
    Bun.sleepSync(3)
    const one = await session(ONE, { facts: working({ work: [work('/w/linked', [], 'fix/one'), work('/w/main', [], 'trunk', 'main')], refs: ['gh#7'] }) })
    const two = await session(TWO, { facts: { running: true, work: [work('/w/linked', [], 'fix/one'), work('/w/main', [], 'trunk', 'main')], refs: ['gh:o/r#7'] } })
    Bun.sleepSync(3)
    const three = await session(THREE, { epic: null, facts: { running: false, work: [work('/w/linked')] } })
    await posted(one, { paths: ['x/**'] })
    await minute()
    const mine = (await board(ONE, one)).overlaps
    expect(mine.map((each) => [each.kind, each.at, each.with.session])).toEqual([
      ['folder', '/w/linked', `conv-${two}`],
      ['branch', 'fix/one', `conv-${two}`],
      ['ref', 'gh:o/r#7', `conv-${two}`],
      ['space', 'methods', `conv-${two}`],
    ])
    expect(mine[0]!.with).toMatchObject({ module: TWO, name: 'Module two', place: { epic: 'methods' } })
    expect((await door('read_notices', {}, one))).toContain('the same worktree, "/w/linked": Module two')
    expect((await board(THREE, three)).overlaps.map((each) => each.with.session).sort()).toEqual([`conv-${one}`, `conv-${two}`])
    /* The person sees each pair once. */
    expect((await listed()).overlaps.map((each) => [each.kind, each.one.module, each.with.module])).toEqual(['folder', 'branch', 'ref', 'space'].map((kind) => [kind, expect.any(String), expect.any(String)]))
    /* Not stored, and gone when it is no longer so. */
    expect(JSON.stringify(db.query('select * from notices').all())).not.toContain('/w/linked')
    said[two]!.facts = { running: false }
    await minute()
    expect((await board(ONE, one)).overlaps).toEqual([])
    expect((await listed()).overlaps).toEqual([])
  })

  test('not while nobody is known to run, and not after a restart until asked again', async () => {
    const one = await session(ONE, { facts: working() })
    await session(TWO, { facts: { working: true } })
    await posted(one, { paths: ['x/**'] })
    await minute()
    expect((await board(ONE, one)).overlaps).toEqual([])
    said[key(TWO)]!.facts = working()
    await board(TWO, key(TWO))
    await minute()
    expect((await board(ONE, one)).overlaps).toHaveLength(1)
    start()
    expect((await board(ONE, one)).overlaps).toEqual([])
  })

  test('one project’s sessions are never another’s: no overlap, no message, no ask', async () => {
    const one = await session(ONE, { facts: working({ work: [work('/w/linked', ['a/x.ts'], 'fix/one')] }) })
    const far = await session(TWO, { facts: working({ work: [work('/w/linked', ['a/x.ts'], 'fix/one'), work('/w/far', ['a/x.ts'])] }) }, { project: other })
    await posted(one, { paths: ['a/**'], branch: 'fix/one' })
    await minute()
    expect(asked.map((each) => each.token)).toEqual([one])
    expect((await board(ONE, one)).overlaps).toEqual([])
    expect((await listed(other)).overlaps).toEqual([])
    expect([...messages(), ...messages(other)]).toEqual([])
    await posted(far, { paths: ['b/**'] })
    await minute()
    await minute()
    expect((await board(TWO, far, { project: other })).overlaps).toEqual([])
    expect([...messages(), ...messages(other)]).toEqual([])
  })

  test('a token filed under another project since is asked about there, not here', async () => {
    const one = await session(ONE, { facts: working() })
    await posted(one, { paths: ['a/**'] })
    await board(ONE, one, { project: other })
    await minute()
    expect(asked).toEqual([])
  })
})

describe('closed for good, and possibly out of date', () => {
  test('closed ends what its session posted, but not what the person kept; a null place alone ends nothing', async () => {
    const one = await session(ONE, { facts: working() })
    const two = await session(TWO, { facts: working() })
    const kept = await posted(one, undefined, 'kept')
    const id = await posted(one, undefined, 'goes')
    const theirs = await posted(two, undefined, 'stays')
    await person('act', { do: 'keep', id: kept, rev: 1 })
    said[one] = { gone: true }
    await minute()
    expect((await board(TWO, two)).notices.map((each) => [each.id, each.stale])).toEqual([[kept, true], [id, true]])
    await minute()
    said[one] = { closed: true }
    changed = []
    await minute(RESTING_MS)
    expect(changed).toEqual([thesis.id])
    const after = await board(TWO, two)
    expect(after.notices.map((each) => each.id)).toEqual([kept])
    expect(after.ended).toMatchObject([{ id, why: 'session' }])
    expect((await listed()).notices.map((each) => [each.id, each.replies]).sort()).toEqual([[kept, false], [theirs, true]])
    /* It is asked about no more. */
    await posted(two, { paths: ['x/**'] })
    await minute(RESTING_MS)
    expect(asked.map((each) => each.token)).toEqual([two])
    expect(asked.some((each) => each.token === one)).toBe(false)
  })

  test('closed beside a place is not closed, and an old module’s or a silent one’s session ends nothing', async () => {
    const one = await session(ONE, { facts: working() })
    const id = await posted(one, undefined)
    said[one] = { down: true }
    await minute()
    start()
    said[one] = { gone: true }
    await minute()
    expect(notices.open(thesis.id).map((held) => held.notice.id)).toEqual([id])
  })

  test('a reply to a session that was closed since is declined: its module is asked at the press', async () => {
    const one = await session(ONE, { facts: working() })
    const id = await posted(one, undefined)
    expect((await person('reply', { id, body: 'thanks' })).outcome).toBe('sent')
    said[one] = { closed: true }
    expect(await person('reply', { id, body: 'still?' })).toEqual({ outcome: 'declined', why: NOTICE_ROUTE_SAYS.sessionClosed })
    expect(messages()).toHaveLength(1)
    expect(notices.open(thesis.id)).toEqual([])
  })

  test('idle, not running or not answering is out of date, said and not ended; working, or not known, is not', async () => {
    const one = await session(ONE, { facts: working() })
    const two = await session(TWO, { facts: working() })
    const id = await posted(one, { paths: ['a/**'] })
    const stale = async () => (await board(TWO, two)).notices.find((each) => each.id === id)!.stale
    expect(await stale()).toBeUndefined()
    await minute()
    expect(await stale()).toBeUndefined()
    changed = []
    looked = []
    said[one]!.facts = { running: true, working: false }
    await minute()
    expect(await stale()).toBe(true)
    /* Not once the host hears from it. */
    await board(ONE, one)
    expect(await stale()).toBeUndefined()
    /* Pages read it again, and nobody is knocked on: no notice changed. */
    expect([changed, looked]).toEqual([[], [thesis.id]])
    expect(notices.one(thesis.id, id)!.notice.rev).toBe(1)
    await minute()
    expect(looked).toEqual([thesis.id])
    said[one]!.facts = working()
    await minute()
    expect(await stale()).toBeUndefined()
    said[one] = { down: true }
    await minute()
    expect(await stale()).toBe(true)
    for (const facts of [{ running: true }, {}]) {
      said[one] = { facts }
      await minute()
      expect(await stale()).toBeUndefined()
    }
  })
})
