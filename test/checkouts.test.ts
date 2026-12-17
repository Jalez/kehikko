import { afterAll, describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TrackerRow } from 'kehikot-module-protocol'
import type { Checkouts } from '../src/shared/checkouts.ts'

import { spawnRunner } from '../server/git/feedback.ts'
import { Worktrees } from '../server/git/worktrees.ts'
import { call, type Door } from '../server/mcp/mcp.ts'
import { ensureDoorPlaces, issue } from '../server/messages/doorPlaces.ts'
import { workOf } from '../server/notices/workFacts.ts'
import { Openness } from '../server/page/open.ts'
import { Wakes } from '../server/page/wake.ts'
import { createCanvas, ensureCanvases, open } from '../server/projects/canvases.ts'
import { createEpic, editEpicRef, editParts } from '../server/projects/holdings.ts'
import { addProject, projectById } from '../server/projects/projects.ts'
import { branchesOfChanges, checkoutDesk, spacesByRef, type CheckoutDeps } from '../server/trackers/checkouts.ts'
import {
  checkoutsSaid,
  checkoutsSchema,
  checkoutsUnder,
  checkoutWords,
  joinCheckouts,
  mergedWorktrees,
  plain,
  rowLine,
  spaceDetails,
  spaceLine,
  stateWords,
  type CheckoutFacts,
  type CheckoutGit,
} from '../src/shared/checkouts.ts'

/*
 * The checkouts of a project, joined with its spaces (`src/shared/checkouts.ts`) and answered
 * (`server/trackers/checkouts.ts`): derived at each ask from git, the trackers' last reading and what the
 * modules say of their conversations.
 */

const tree = (folder: string, branch: string | null, more: Partial<CheckoutGit> = {}): CheckoutGit => ({ folder, branch, main: false, bare: false, head: 'abcdef0123456789', locked: null, gone: false, ...more })
const change = (ref: string, branch: string, spaces: string[], more: Partial<CheckoutFacts['changes'][number]> = {}) => ({ host: 'github.com', repo: 'a/b', ref, number: Number(/\d+/.exec(ref)?.[0] ?? 0), state: 'open', branch, spaces, ...more })
const facts = (more: Partial<CheckoutFacts> = {}, worktrees: CheckoutGit[] = []): CheckoutFacts => ({
  project: '/p',
  own: '/p',
  repositories: [{ name: 'p', key: '.', remotes: [{ host: 'github.com', repo: 'a/b' }], worktrees: [tree('/p', 'main', { main: true }), ...worktrees] }],
  owned: [],
  changes: [],
  sessions: [],
  ...more,
})
const own = (space: string, folder: string, branch: string, repository = '.'): CheckoutFacts['owned'][number] => ({ space, repository, folder, branch })
const asIs = (key: string): string => key

describe('merged worktrees, removed when the reading lands', () => {
  const session = (folder: string, space: string | null = 'auth') => ({ key: `s-${folder}`, folders: [folder], space })
  test('one whose every change is merged or closed, one merged, with no conversation in it, whatever space it is filed in', () => {
    const merged = facts(
      {
        owned: [own('auth', '/p-worktrees.noindex/auth', 'space/auth')],
        changes: [change('gh#1', 'space/auth', ['auth'], { state: 'merged' }), change('gh#2', 'space/auth', [], { state: 'closed' }), change('gh#3', 'fix/x', [], { state: 'merged' })],
      },
      [tree('/p-worktrees.noindex/auth', 'space/auth'), tree('/elsewhere/x', 'fix/x')],
    )
    expect(mergedWorktrees(merged).map((one) => [one.folder, one.branch, one.othersInside, one.branchShared])).toEqual([
      ['/p-worktrees.noindex/auth', 'space/auth', false, false],
      ['/elsewhere/x', 'fix/x', false, false],
    ])
  })

  test('never one with a conversation in it, an open change, no change, only closed ones, the main checkout, or while who works where is not known', () => {
    const one = (more: Partial<CheckoutFacts>, branch = 'b') => mergedWorktrees(facts(more, [tree('/w', branch)]))
    expect(one({ changes: [change('gh#1', 'b', [], { state: 'merged' })], sessions: [session('/w')] })).toEqual([])
    expect(one({ changes: [change('gh#1', 'b', [], { state: 'merged' }), change('gh#2', 'b', [])] })).toEqual([])
    expect(one({ changes: [] })).toEqual([])
    expect(one({ changes: [change('gh#1', 'b', [], { state: 'closed' })] })).toEqual([])
    expect(one({ changes: [change('gh#1', 'b', [], { state: 'merged' })], sessionsUnread: true })).toEqual([])
    expect(mergedWorktrees(facts({ changes: [change('gh#1', 'main', [], { state: 'merged' })] }))).toEqual([])
  })

  test('its branch is kept when another checkout is on it', () => {
    const shared = facts({ changes: [change('gh#1', 'b', [], { state: 'merged' })] }, [tree('/w', 'b'), tree('/v', 'b')])
    expect(mergedWorktrees(shared).map((one) => one.branchShared)).toEqual([true, true])
  })
})

describe('joined', () => {
  test('a space has the one this host made for it; every other one is among the rest, about the spaces its change is in', () => {
    const all = joinCheckouts(
      facts({ owned: [own('auth', '/p-worktrees/auth', 'space/auth')], changes: [change('gh#11', 'space/auth', ['auth']), change('gh#12', 'feat/auth', ['auth'])] }, [tree('/p-worktrees/auth', 'space/auth'), tree('/p/.claude/worktrees/a', 'feat/auth'), tree('/elsewhere/b', 'fix/port')]),
    )
    expect(all.spaces).toEqual({ auth: { at: [0], agents: 0 } })
    expect(all.loose).toEqual([1, 2])
    expect(all.checkouts[0]).toEqual({ repository: null, folder: '/p-worktrees/auth', inside: false, branch: 'space/auth', head: null, locked: null, gone: false, changes: [{ ref: 'gh#11', state: 'open' }], agents: 0, space: 'auth', madeOn: null, about: [] })
    expect(all.checkouts[1]).toMatchObject({ folder: '.claude/worktrees/a', inside: true, space: null, about: ['auth'] })
    expect(all.checkouts[2]).toMatchObject({ folder: '/elsewhere/b', inside: false, space: null, about: [] })
    expect(checkoutsSchema.parse(JSON.parse(JSON.stringify(all)))).toEqual(all)
  })

  test('the project’s own folder is no checkout of a space, and is not among the rest, whatever it is on', () => {
    expect(joinCheckouts(facts({ changes: [change('gh#1', 'main', ['auth'])] })).checkouts).toEqual([])
    const all = joinCheckouts({ ...facts(), repositories: [{ name: 'p', key: '.', remotes: [{ host: 'github.com', repo: 'a/b' }], worktrees: [tree('/p', 'feat/auth', { main: true })] }], changes: [change('gh#12', 'feat/auth', ['auth'])] })
    expect(all).toMatchObject({ checkouts: [], spaces: {}, loose: [] })
  })

  test('a space’s agents: those in its checkout and those filed in it; a checkout is about the space of a conversation in it', () => {
    const sessions = [
      { key: 'a', folders: ['/p/w/'], space: 'auth/login' },
      { key: 'b', folders: ['/p'], space: 'auth' },
      { key: 'c', folders: ['/p/w'], space: null },
      { key: 'd', folders: ['/p'], space: 'auth/login' },
      { key: 'e', folders: ['/p/other'], space: 'auth/login' },
    ]
    const all = joinCheckouts(facts({ sessions, owned: [own('auth/login', '/p/w', 'agent-1')] }, [tree('/p/w', 'agent-1'), tree('/p/other', 'o')]))
    expect(all.spaces).toEqual({ 'auth/login': { at: [0], agents: 4 } })
    expect(all.checkouts[0]).toMatchObject({ agents: 2, about: [] })
    expect(all.checkouts[1]).toMatchObject({ agents: 1, about: ['auth/login'] })
  })

  test('one of the rest is about every space that holds its branch; a space’s own says only the others', () => {
    const changes = [change('gh#12', 'feat/x', ['billing', 'auth'])]
    const rest = joinCheckouts(facts({ changes }, [tree('/p/x', 'feat/x')]))
    expect(rest.spaces).toEqual({})
    expect(stateWords(rest.checkouts[0]!, (key) => key.toUpperCase())).toEqual(['gh#12 open', 'about AUTH, BILLING'])
    const mine = joinCheckouts(facts({ changes, owned: [own('auth', '/p/x', 'feat/x')] }, [tree('/p/x', 'feat/x')]))
    expect(stateWords(mine.checkouts[0]!, (key) => key.toUpperCase())).toEqual(['gh#12 open', 'also about BILLING'])
  })

  test('one to a repository: the same space in two repositories has two, and the repository is said', () => {
    const repositories = [
      { name: 'host', key: 'host', remotes: [{ host: 'github.com', repo: 'A/Host' }], worktrees: [tree('/p/host', 'main', { main: true }), tree('/p/host-worktrees/one', 'space/one')] },
      { name: 'protocol', key: 'protocol', remotes: [{ host: 'github.com', repo: 'a/protocol' }], worktrees: [tree('/p/protocol', 'main', { main: true }), tree('/p/protocol-worktrees/one', 'space/one')] },
      { name: 'notes', key: null, remotes: [], worktrees: [tree('/p/w3', 'feat/x')] },
    ]
    const changes = [change('gh:a/protocol#2', 'space/one', ['two'], { repo: 'a/protocol', state: 'merged' })]
    const owned = [own('one', '/p/host-worktrees/one', 'space/one', 'host'), own('one', '/p/protocol-worktrees/one', 'space/one', 'protocol')]
    const all = joinCheckouts({ ...facts(), own: null, repositories, changes, owned })
    expect(all.spaces.one!.at.map((at) => [all.checkouts[at]!.repository, all.checkouts[at]!.changes.length])).toEqual([['host', 0], ['protocol', 1]])
    expect(all.loose.map((at) => all.checkouts[at]!.repository)).toEqual(['notes'])
    /* A row names its repository: the same folder of another one is not it. */
    expect(joinCheckouts({ ...facts(), own: null, repositories, changes, owned: [own('one', '/p/host-worktrees/one', 'space/one', 'protocol')] }).spaces.one!.at).toHaveLength(1)
  })

  test('its folder is not listed any more: it is said as gone; on another branch: that it is not on its own', () => {
    const all = joinCheckouts(facts({ owned: [own('auth', '/p-worktrees/auth', 'space/auth'), own('billing', '/p-worktrees/billing', 'space/billing')] }, [tree('/p-worktrees/billing', 'other')]))
    expect(all.checkouts.map(({ space, gone, madeOn }) => ({ space, gone, madeOn }))).toEqual([{ space: 'billing', gone: false, madeOn: 'space/billing' }, { space: 'auth', gone: true, madeOn: null }])
    expect(spaceLine(all, 'auth')).toBe('space/auth · folder gone')
    expect(spaceLine(all, 'billing')).toBe('other · not its branch')
    expect(spaceDetails(all, 'billing', asIs)).toEqual(['other · /p-worktrees/billing · not on its branch space/billing'])
    /* A repository git said nothing of: not known, which is not gone. */
    expect(joinCheckouts({ ...facts({ owned: [own('auth', '/x', 'b')] }), repositories: [{ name: 'p', key: '.', remotes: [], worktrees: null }] })).toMatchObject({ checkouts: [], unread: 1 })
  })

  test('several changes made from one branch: the open one first, then the newest', () => {
    const all = joinCheckouts(facts({ changes: [change('gh#1', 'x', ['a'], { state: 'merged' }), change('gh#3', 'x', [], { state: 'closed' }), change('gh#2', 'x', ['a'])] }, [tree('/p/x', 'x')]))
    expect(all.checkouts[0]!.changes.map(({ ref }) => ref)).toEqual(['gh#2', 'gh#3', 'gh#1'])
    expect(all.checkouts[0]!.about).toEqual(['a'])
  })

  test('a bare repository is no checkout; one git did not say is counted, not taken for none', () => {
    const all = joinCheckouts({ ...facts(), repositories: [{ name: 'x', key: null, remotes: [], worktrees: [tree('/x.git', null, { bare: true, main: true })] }, { name: 'y', key: null, remotes: [], worktrees: null }] })
    expect(all).toMatchObject({ checkouts: [], loose: [], unread: 1 })
  })

  test('a project that is itself a linked worktree: its own folder is not one of its checkouts', () => {
    const all = joinCheckouts({ ...facts({}, [tree('/p-feature', 'feature')]), project: '/p-feature', own: '/p-feature' })
    expect(all.checkouts).toEqual([])
  })
})

describe('in words', () => {
  const all = joinCheckouts(
    facts(
      {
        owned: [own('auth', '/p/a', 'feat/auth'), own('auth/login', '/p/l1', 'l1'), own('auth/copy', '/p/l2', 'l2')],
        changes: [change('gh#12', 'feat/auth', ['auth']), change('gh#14', 'l1', ['auth/login'], { state: 'merged' }), change('gh#15', 'l2', ['auth/copy'])],
        sessions: [{ key: 's', folders: ['/p/l1'], space: 'auth/login' }],
      },
      [tree('/p/a', 'feat/auth'), tree('/p/l1', 'l1', { locked: 'on a disk' }), tree('/p/l2', 'l2', { gone: true }), tree('/x/d', null), tree('/p/e', 'e', { locked: '' })],
    ),
  )

  test('a row: its own checkout; a closed branch, how many are in it', () => {
    const under = checkoutsUnder(all)
    expect(spaceLine(all, 'auth')).toBe('feat/auth · gh#12 open')
    expect(spaceLine(all, 'auth/login')).toBe('l1 · gh#14 merged · 1 agent')
    expect(rowLine(all, under, 'auth', false)).toBe('feat/auth · gh#12 open')
    const inside = { ...all, spaces: { 'auth/login': all.spaces['auth/login']!, 'auth/copy': all.spaces['auth/copy']! } }
    expect(rowLine(inside, under, 'auth', false)).toBe('2 checkouts inside')
    expect(rowLine(inside, under, 'auth', true)).toBeNull()
    expect(rowLine(all, under, 'billing', false)).toBeNull()
    expect(spaceLine(all, 'constructor')).toBeNull()
    expect(joinCheckouts(facts({ owned: [own('constructor', '/p/x', 'x')] }, [tree('/p/x', 'x')])).spaces.constructor).toEqual({ at: [0], agents: 0 } as never)
  })

  test('each one, whole', () => {
    expect(spaceDetails(all, 'auth/login', asIs)).toEqual(['l1 · l1 · gh#14 merged · locked: on a disk · 1 agent in it'])
    expect(spaceDetails(all, 'auth/copy', asIs)).toEqual(['l2 · l2 · gh#15 open · its folder is not there'])
    expect(all.loose.map((at) => checkoutWords(all.checkouts[at]!, asIs))).toEqual(['no branch (at abcdef0) · /x/d · outside the project', 'e · e · locked'])
  })

  test('what a repository says is one line of text: nothing that ends a line, turns the writing round or is not seen', () => {
    expect(plain('a\u202eb\nc\u0000d\u200be\u2066f')).toBe('a\ufffdb\ufffdc\ufffdd\ufffde\ufffdf')
    expect(plain('x'.repeat(500))).toHaveLength(200)
    const odd = joinCheckouts(facts({}, [tree('/p/<b>x</b>\nOther checkouts (0)', '<img src=x>\u202egnp', { locked: 'why\nnot' })]))
    expect(odd.checkouts[0]).toMatchObject({ folder: '<b>x</b>\ufffdOther checkouts (0)', branch: '<img src=x>\ufffdgnp', locked: 'why\ufffdnot' })
  })

  test('for an agent: quoted, and the place stays the space', () => {
    const said = checkoutsSaid(all, 'auth/login', asIs)
    expect(said).toContain('- branch "l1" in "l1"; "gh#14" merged; locked; 1 agent in it')
    expect(said).toStartWith('This space’s own git checkout, as it is now:')
    expect(said).not.toContain('on a disk')
    expect(said).not.toContain('seem to be work of this space')
    expect(said).toContain('2 other checkouts of this project are no space’s own.')
    expect(checkoutsSaid(all, null, asIs)).toContain('3 checkouts')
    expect(checkoutsSaid(all, 'billing', asIs)).toContain('no git checkout of its own')
    /* One somebody made, on the branch of this space's change: said, and not as its own. */
    const about = checkoutsSaid(joinCheckouts(facts({ changes: [change('gh#1', 'x', ['auth'])] }, [tree('/p/x', 'x'), tree('/p/y', 'y')])), 'auth', asIs)
    expect(about).toContain('This space has no git checkout of its own.\nOther checkouts that seem to be work of this space')
    expect(about).toContain('- branch "x" in "x"; "gh#1" open; about auth')
    expect(about).toContain('1 other checkout of this project is no space’s own.')
    expect(checkoutsSaid({ checkouts: [], spaces: {}, loose: [], unread: 0 }, 'auth', asIs)).toBe('')
    expect(checkoutsSaid({ checkouts: [], spaces: {}, loose: [], unread: 1 }, 'auth', asIs)).toContain('did not say in time')
  })
})

/* ---- answered, with real git and real epic files ---- */

const root = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-checkouts-')))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-C', cwd, '-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { stdio: 'pipe', encoding: 'utf8' })

let made = 0
/** A project with two spaces (one with a sub-space), holding a change each, and two linked worktrees beside its own folder. */
function project() {
  const dir = join(root, `project-${made++}`)
  execFileSync('git', ['init', '-q', '-b', 'main', dir])
  writeFileSync(join(dir, 'a.md'), 'a\n')
  git(dir, 'add', '.')
  git(dir, 'commit', '-q', '-m', 'first')
  git(dir, 'remote', 'add', 'origin', 'git@github.com:a/b.git')
  git(dir, 'worktree', 'add', '-q', '-b', 'feat/login', join(dir, '.claude/worktrees/one'))
  git(dir, 'worktree', 'add', '-q', '-b', 'agent-9', join(root, `beside-${made}`))
  const db = open(':memory:')
  ensureCanvases(db)
  const added = addProject(db, dir)
  if (!added.ok) throw new Error(added.why)
  createEpic(dir, { slug: 'auth', title: 'Auth' })
  createEpic(dir, { slug: 'billing', title: 'Billing' })
  const part = editParts(dir, 'auth', { add: { name: 'Login' } }).result.id!
  editEpicRef(dir, 'auth', 'gh#12', [part], true)
  editEpicRef(dir, 'billing', 'gh#13', [], true)
  return { dir, db, part, project: projectById(db, added.project.id)! }
}
const row = (number: number, headBranch?: string, more: Record<string, unknown> = {}) =>
  ({ ref: `gh#${number}`, tracker: 'github', host: 'github.com', repo: 'a/b', kind: 'change', number, state: 'open', headBranch, ...more }) as unknown as TrackerRow

function desk(at: ReturnType<typeof project>, more: Partial<CheckoutDeps> = {}) {
  const read: string[] = []
  const deps: CheckoutDeps = {
    db: at.db,
    worktrees: new Worktrees(),
    owned: () => [{ space: `auth/${at.part}`, repository: '.', folder: join(at.dir, '.claude/worktrees/one'), branch: 'feat/login' }],
    trackers: { rowsHeld: () => [row(12, 'feat/login'), row(13, 'nowhere'), row(14, 'feat/login', { kind: 'issue' })], spelled: (_root, ref) => (read.push(ref), ref) },
    run: spawnRunner,
    sessions: async () => [],
    ...more,
  }
  return { desk: checkoutDesk(deps), read }
}

describe('answered', () => {
  test('the sub-space it was made for has it; the others are no space’s own', async () => {
    const at = project()
    const all = await desk(at).desk.of(at.project)
    const mine = all!.checkouts.findIndex((one) => one.branch === 'feat/login')
    expect(all?.spaces).toEqual({ [`auth/${at.part}`]: { at: [mine], agents: 0 } })
    expect(all?.checkouts[mine]).toMatchObject({ folder: '.claude/worktrees/one', changes: [{ ref: 'gh#12', state: 'open' }] })
    expect(all?.loose).toEqual([1 - mine])
    expect(all?.checkouts[1 - mine]).toMatchObject({ branch: 'agent-9', inside: false })
  })

  test('nothing is written: not in the project, not in the database, not in git', async () => {
    const at = project()
    const files = () => readdirSync(at.dir, { recursive: true, encoding: 'utf8' }).sort().map((name) => {
      const said = statSync(join(at.dir, name))
      return `${name} ${said.isFile() ? said.mtimeMs : ''}`
    })
    const { desk: ask } = desk(at)
    await ask.of(at.project)
    const before = files()
    const rows = at.db.query<{ n: number }, []>('select total_changes() as n').get()!.n
    await ask.of(at.project)
    expect(files()).toEqual(before)
    expect(at.db.query<{ n: number }, []>('select total_changes() as n').get()!.n).toBe(rows)
  })

  test('no file of a space is read when nothing checked out is a change’s', async () => {
    const at = project()
    const { desk: ask, read } = desk(at, {})
    const none = desk(at, { trackers: { rowsHeld: () => [row(12, 'another')], spelled: () => { throw new Error('read') } } })
    expect((await none.desk.of(at.project))?.checkouts).toHaveLength(2)
    await ask.of(at.project)
    expect(read.length).toBeGreaterThan(0)
  })

  test('a project with no repository, and one whose folder is gone, say nothing', async () => {
    const at = project()
    const plainDir = join(root, 'plain')
    mkdirSync(plainDir, { recursive: true })
    const added = addProject(at.db, plainDir)
    if (!added.ok) throw new Error(added.why)
    const { desk: ask } = desk(at)
    expect(await ask.of(added.project)).toBeNull()
    expect(await ask.of({ ...at.project, missing: true })).toBeNull()
  })

  test('modules that do not answer in time are not waited for', async () => {
    const at = project()
    const { desk: ask } = desk(at, { sessions: () => new Promise(() => {}), sessionsMs: 30 })
    const began = performance.now()
    expect((await ask.of(at.project))?.spaces).toBeDefined()
    expect(performance.now() - began).toBeLessThan(5_000)
    const failing = desk(at, { sessions: async () => { throw new Error('no') } })
    expect((await failing.desk.of(at.project))?.checkouts).toHaveLength(2)
  })

  test('the route answers one project by its id, and no other', async () => {
    const at = project()
    const { desk: ask } = desk(at)
    const get = async (query: string) => {
      const url = new URL(`http://127.0.0.1/host/checkouts${query}`)
      return (await ask.route(new Request(url), url))!
    }
    expect((await (await get(`?project=${at.project.id}`)).json()).checkouts.checkouts).toHaveLength(2)
    expect((await get('?project=999')).status).toBe(404)
    expect((await get('')).status).toBe(404)
  })

  test('a ref is found in the space whatever it is spelled', () => {
    const at = project()
    expect(spacesByRef(at.dir, (ref) => ref.replace('gh#', 'gh:a/b#'))).toEqual(new Map([['gh:a/b#12', [`auth/${at.part}`]], ['gh:a/b#13', ['billing']]]))
  })
})

describe('what the modules say of their conversations', () => {
  const TOKEN = 'k'.repeat(32)
  const answer = (more: Record<string, unknown> = {}) => ({
    ok: true,
    place: { epic: 'auth', parts: [], kehikko: null, conversation: 'c1', facts: { running: true, work: [{ folder: '/p/w', checkout: 'linked', branch: 'x' }], ...more } },
  })
  function asking(body: () => unknown) {
    const at = project()
    ensureDoorPlaces(at.db)
    issue(at.db, TOKEN, 'kehikot.helper', at.project.uid!)
    const asked: string[] = []
    let now = 1_000_000
    const work = workOf({
      db: at.db,
      projectOf: () => ({ uid: at.project.uid!, path: at.dir }),
      asksOf: (module) => module === 'kehikot.helper',
      originOf: async () => 'http://127.0.0.1:1',
      now: () => now,
      fetch: (async (url: string) => (asked.push(String(url)), Response.json(body()))) as unknown as typeof fetch,
    })
    return { work: () => work(at.project.id), asked, pass: (ms: number) => (now += ms) }
  }

  test('any module’s, the same way: its folders and the space it is filed in, asked once a minute', async () => {
    const { work, asked, pass } = asking(() => answer())
    expect(await work()).toEqual([{ key: 'kehikot.helper\nc1', folders: ['/p/w'], space: ['auth'] }])
    await work()
    expect(asked).toHaveLength(1)
    expect(asked[0]).toContain('facts=1')
    pass(61_000)
    await work()
    expect(asked).toHaveLength(2)
  })

  test('one that does not run, and one that says no facts, work nowhere', async () => {
    expect(await asking(() => answer({ running: false })).work()).toEqual([])
    expect(await asking(() => ({ place: null })).work()).toEqual([])
    expect(await asking(() => 'nonsense').work()).toEqual([])
  })
})

describe('my_place', () => {
  const doorOf = (at: ReturnType<typeof project>, checkouts: Door['checkouts'], space: string[] | null): Door => {
    const canvas = createCanvas(at.db, 'k', at.project.id)
    const openness = new Openness()
    const wakes = new Wakes()
    return {
      db: at.db,
      which: () => openness.open(),
      wake: (kehikko) => wakes.woke(kehikko),
      epicsChanged: () => undefined,
      dispositionsChanged: () => undefined,
      seen: async () => [],
      ...(checkouts ? { checkouts } : {}),
      here: { via: 'session', project: at.project, epic: space?.[0] ?? null, parts: space?.slice(1) ?? [], space, kehikko: canvas.key, canvas, key: canvas.key } as unknown as NonNullable<Door['here']>,
    } as Door
  }

  test('says the own checkout of the conversation’s space, and how many others there are', async () => {
    const at = project()
    const { desk: ask } = desk(at)
    const said = await call('my_place', {}, doorOf(at, (project) => ask.of(project), ['auth', at.part]))
    expect(said.failed).toBe(false)
    expect(said.text).toContain('- branch "feat/login" in ".claude/worktrees/one"; "gh#12" open')
    expect(said.text).toContain('1 other checkout of this project is no space’s own.')
  })

  test('and answers as before where there is nothing to say, or it could not be worked out', async () => {
    const at = project()
    const without = await call('my_place', {}, doorOf(at, undefined, ['auth']))
    const none = await call('my_place', {}, doorOf(at, async () => null, ['auth']))
    const broken = await call('my_place', {}, doorOf(at, async () => { throw new Error('no') }, ['auth']))
    expect(none.text).toBe(without.text)
    expect(broken.text).toBe(without.text)
    expect(without.text).not.toContain('git checkout')
  })
})

describe('the branch a space works on (protocol 2.166.0)', () => {
  const one = (over: Partial<Checkouts['checkouts'][number]>) => ({
    repository: null, folder: 'x', inside: false, branch: null, head: null, locked: null, gone: false, changes: [], agents: 0, space: null, madeOn: null, about: [], ...over,
  })
  test('its own checkout’s branch, else what it was made on; none for a gone folder or no checkout', async () => {
    const { spaceBranchOf } = await import('../src/shared/checkouts.ts')
    const checkouts: Checkouts = {
      checkouts: [one({ branch: 'space/auth', space: 'auth' }), one({ madeOn: 'space/ui', space: 'ui' }), one({ branch: 'space/old', space: 'old', gone: true })],
      spaces: { auth: { at: [0], agents: 0 }, ui: { at: [1], agents: 0 }, old: { at: [2], agents: 0 } },
      loose: [],
      unread: 0,
    }
    expect(spaceBranchOf(checkouts, 'auth')).toBe('space/auth')
    expect(spaceBranchOf(checkouts, 'ui')).toBe('space/ui')
    expect(spaceBranchOf(checkouts, 'old')).toBeNull()
    expect(spaceBranchOf(checkouts, 'nope')).toBeNull()
    expect(spaceBranchOf(null, 'auth')).toBeNull()
  })
})

test('the branches changes of a repository are on, whatever their state: of the repository its remotes name, not another one’s', async () => {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'kehikko-change-branches-')))
  try {
    execFileSync('git', ['init', '-q', dir])
    execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', 'git@github.com:A/B.git'])
    const row = (more: Partial<TrackerRow>) => ({ host: 'github.com', repo: 'a/b', kind: 'change', state: 'merged', ...more }) as TrackerRow
    const rows = [row({ headBranch: 'space/one' }), row({ headBranch: 'space/two', state: 'open' }), row({ headBranch: 'space/three', repo: 'a/other' }), row({ kind: 'issue' }), row({})]
    expect(await branchesOfChanges(rows, dir, spawnRunner)).toEqual(['space/one', 'space/two'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
