import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { HOST_CALLER, SERVICE_CALLER_HEADER, type ActivityItem, type ServiceProvider, type TrackerRow } from 'kehikot-module-protocol'

import { answerCall } from '../server/answers/answers.ts'
import { QUIET_ENV } from '../server/base/quietEnv.ts'
import { forgetOriginDefaults } from '../server/git/baseBranch.ts'
import { runOwnGit, type OwnGit } from '../server/git/ownGit.ts'
import type { PullState } from '../server/projects/finishWorktrees.ts'
import type { CheckoutSession } from '../src/shared/checkouts.ts'
import { spawnRunner } from '../server/git/feedback.ts'
import { Worktrees } from '../server/git/worktrees.ts'
import { checkoutDesk } from '../server/trackers/checkouts.ts'
import { PAGE_ONLY } from '../server/guard.ts'
import { open } from '../server/projects/canvases.ts'
import { askKeeper, checkoutCareDesk, FinishedSpaces, madeOf, QUIET_MODULE, readCare, SESSIONS_UNREAD, TIDY_CHOICES, TIDY_OFFER, TIDY_RESULT, writeCare, type CareDeps } from '../server/projects/checkoutCare.ts'
import { isHostQuestion } from '../src/shared/hostIds.ts'
import { createEpic, editParts } from '../server/projects/holdings.ts'
import { addProject, listProjects, projectById } from '../server/projects/projects.ts'
import { repositoryOf, SpaceCheckouts } from '../server/projects/spaceCheckout.ts'
import { SpaceCheckoutRows } from '../server/projects/spaceCheckoutRows.ts'
import { editSpaces, spaceTree } from '../server/projects/spaces.ts'
import { setSpaceChanges } from '../server/projects/spaceChanges.ts'
import { careChange, foldFinished, toFinish, CARE_SAYS } from '../src/shared/checkoutCare.ts'

/*
 * Finishing a space and caring for the folders this host made (`server/projects/checkoutCare.ts`): real git in a
 * scratch folder, and a stand-in keeper. This host never removes a folder: every removal is a call to the keeper.
 */

const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'kehikko-checkout-care-')))
const globalConfig = join(root, 'gitconfig')
const environments = [process.env, QUIET_ENV as Record<string, string | undefined>]
const was = environments.map((env) => env.GIT_CONFIG_GLOBAL)
beforeAll(() => {
  writeFileSync(globalConfig, '')
  for (const env of environments) env.GIT_CONFIG_GLOBAL = globalConfig
})
afterAll(() => {
  environments.forEach((env, at) => {
    if (was[at] === undefined) delete env.GIT_CONFIG_GLOBAL
    else env.GIT_CONFIG_GLOBAL = was[at]
  })
  setSpaceChanges(null)
  rmSync(root, { recursive: true, force: true })
})

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-C', cwd, '-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { stdio: 'pipe', encoding: 'utf8' })

let count = 0
function world() {
  forgetOriginDefaults()
  const at = join(root, `w${count++}`)
  const dir = join(at, 'site')
  mkdirSync(dir, { recursive: true })
  execFileSync('git', ['init', '-q', '-b', 'main', dir])
  writeFileSync(join(dir, 'a.md'), 'a\n')
  writeFileSync(join(dir, '.gitignore'), '.kehikot/\n')
  git(dir, 'add', '.')
  git(dir, 'commit', '-q', '-m', 'first')
  const origin = `${dir}-origin.git`
  execFileSync('git', ['clone', '-q', '--bare', dir, origin])
  git(dir, 'remote', 'add', 'origin', origin)
  git(dir, 'fetch', '-q', 'origin')
  git(dir, 'remote', 'set-head', 'origin', 'main')
  const db = open(':memory:')
  const added = addProject(db, dir)
  if (!added.ok) throw new Error(added.why)
  createEpic(dir, { slug: 'auth', title: 'Auth' })
  createEpic(dir, { slug: 'billing', title: 'Billing' })
  editParts(dir, 'auth', { add: { name: 'Login' } })
  const rows = new SpaceCheckoutRows(db)
  const finished = new FinishedSpaces(db)
  const asked: { why: string; folder: string; branch?: string }[] = []
  const items: ActivityItem[][] = []
  let held: TrackerRow[] = []
  let keeperAnswer: { outcome: 'removed' | 'kept' | 'gone'; why: string; branchDeleted: boolean; bytes: null } = { outcome: 'removed', why: '', branchDeleted: true, bytes: null }
  const keeperFetch = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { why: string; folder: string; branch?: string }
    asked.push(body)
    expect((init.headers as Record<string, string>)[SERVICE_CALLER_HEADER]).toBe(HOST_CALLER)
    return new Response(JSON.stringify(keeperAnswer), { status: 200 })
  }) as unknown as typeof fetch
  const provider: ServiceProvider = { module: 'kehikot.keeper', name: 'Keeper', descriptor: { name: 'Keeper', remove: '/api/keeper/remove', sizes: '/api/keeper/sizes' }, placed: null }
  let checkouts!: SpaceCheckouts
  const listing = checkoutDesk({ db, worktrees: new Worktrees(), owned: (project) => checkouts.ownedIn(project), trackers: { rowsHeld: () => held, spelled: (_root, ref) => ref }, run: spawnRunner, sessionsMs: 200, sessions: () => (sessions === 'fails' ? Promise.reject(new Error('no answer')) : sessions === 'hangs' ? new Promise<never>(() => {}) : Promise.resolve(sessions)) })
  let sessions: CheckoutSession[] | 'fails' | 'hangs' = []
  let pull: PullState | null = null
  /* Every git a finish runs, by its arguments: the removals are counted from here. */
  const gits: string[][] = []
  const spied: OwnGit = (folder, args, options) => (gits.push([folder, ...args]), runOwnGit(folder, args, options))
  const deps: CareDeps = {
    db,
    finished,
    rows,
    projectById: (id) => projectById(db, id),
    projects: () => listProjects(db),
    mainOf: async (r, repository) => {
      const found = await repositoryOf(r, repository)
      return found.ok ? found.repository.main : null
    },
    trackers: { rowsHeld: () => held },
    worktreesOf: (project) => listing.factsOf(project),
    clearing: () => ({ git: spied, pull: async () => pull }),
    keeper: { providers: () => [provider], originOf: async () => 'http://127.0.0.1:1', fetch: keeperFetch },
    remake: async (project, space, repository) => {
      const made = await checkouts.spaceCheckout(project, space, { repository, by: 'person', beyond: true })
      return made.outcome === 'declined' ? { ok: false, why: made.why } : { ok: true, folder: made.checkout.folder }
    },
    inbox: {
      report: (_project, _module, _by, list) => {
        items.push(list)
        return { rev: items.length }
      },
    },
    changed: () => {},
    news: () => {},
  }
  const care = checkoutCareDesk(deps)
  checkouts = new SpaceCheckouts({ rows, projectById: (id) => projectById(db, id), home: '/nowhere', care: { limit: () => readCare(db).folders, crowd: (p) => care.crowd(p) } })
  const id = added.project.id
  return {
    at,
    dir,
    db,
    id,
    rows,
    finished,
    care,
    checkouts,
    asked,
    items,
    setHeld: (rowsNow: TrackerRow[]) => (held = rowsNow),
    setKeeper: (answer: typeof keeperAnswer) => (keeperAnswer = answer),
    make: (space: string, beyond = false) => checkouts.spaceCheckout(id, space.split('/'), { by: 'person', ...(beyond ? { beyond } : {}) }),
    uid: projectById(db, id)!.uid!,
    setSessions: (now: CheckoutSession[] | 'fails' | 'hangs') => (sessions = now),
    setPull: (now: PullState | null) => (pull = now),
    gits,
  }
}

const SHA = 'c'.repeat(40)
const change = (branch: string, state: 'open' | 'merged' | 'closed', more: Partial<TrackerRow> = {}): TrackerRow =>
  ({ host: 'github.com', repo: 'o/r', ref: 'o/r#3', kind: 'change', number: 3, state, title: 'x', headBranch: branch, baseBranch: 'main', ...more }) as unknown as TrackerRow

describe('the pure rules', () => {
  test('a finished space folds away with what is under it, and is listed once', () => {
    const tree = [
      { id: 'auth', name: 'Auth', children: [{ id: 'login', name: 'Login', children: [{ id: 'errors', name: 'Errors', children: [] }] }] },
      { id: 'billing', name: 'Billing', children: [] },
    ]
    const { open: left, finished } = foldFinished(tree, new Set(['auth/login', 'auth/login/errors']))
    expect(left).toEqual([{ id: 'auth', name: 'Auth', children: [] }, { id: 'billing', name: 'Billing', children: [] }])
    expect(finished).toEqual([{ ids: ['auth', 'login'], name: 'Auth › Login' }])
    expect(foldFinished(tree, new Set()).open).toEqual(tree)
  })

  test('suggestions: merged first, then the longest quiet', () => {
    const now = 100 * 86_400_000
    const picked = toFinish([
      { space: ['a'], name: 'A', merged: false, activeAt: now - 1 },
      { space: ['b'], name: 'B', merged: null, activeAt: now - 40 * 86_400_000 },
      { space: ['c'], name: 'C', merged: true, activeAt: now },
    ])
    expect(picked.map((one) => one.name)).toEqual(['C', 'B', 'A'])
  })

  test('a settings change is in bounds or refused whole', () => {
    expect(careChange({ folders: 20 })).toEqual({ folders: 20 })
    expect(careChange({ folders: 0 })).toBeNull()
    expect(careChange({ quietDays: 30, other: 1 })).toBeNull()
    expect(careChange({})).toBeNull()
  })
})

describe('the keeper is the one remover', () => {
  test('with no keeper nothing is removed and that is said', async () => {
    const said = await askKeeper({ providers: () => [], originOf: async () => null }, '/p', { why: 'finish', folder: '/w/a', project: '/p', branch: 'b', main: '/p' })
    expect(said).toEqual({ outcome: 'kept', why: CARE_SAYS.noKeeper, branchDeleted: false, bytes: null })
  })

  test('a keeper that does not answer leaves the folder', async () => {
    const provider: ServiceProvider = { module: 'kehikot.keeper', name: 'Keeper', descriptor: { name: 'Keeper', remove: '/api/r', sizes: '/api/s' }, placed: null }
    const said = await askKeeper({ providers: () => [provider], originOf: async () => 'http://127.0.0.1:1', fetch: (async () => new Response('no', { status: 500 })) as unknown as typeof fetch }, '/p', { why: 'unused', folder: '/w/a' })
    expect(said.outcome).toBe('kept')
  })

  test('this host deletes no folder itself: no rm, no rename, no Trash; a worktree goes only by git, in finishWorktrees.ts', () => {
    for (const file of ['server/projects/unusedFolders.ts', 'server/projects/checkoutCare.ts', 'server/projects/finishWorktrees.ts']) {
      const text = readFileSync(join(import.meta.dir, '..', file), 'utf8')
      expect(text).not.toMatch(/\brmSync\b|\brm\(|\brenameSync\b|osascript|\.Trash|unlinkSync|'--force'|'-f'|'-D'/)
    }
    expect(readFileSync(join(import.meta.dir, '../server/projects/checkoutCare.ts'), 'utf8')).not.toMatch(/worktree', 'remove'/)
  })

  test('Finish and Reopen are the page’s alone, and no agent tool reaches them', () => {
    expect(PAGE_ONLY.includes('/host/spaces/finish')).toBe(true)
    expect(PAGE_ONLY.includes('/host/spaces/reopen')).toBe(true)
    const mcp = readFileSync(join(import.meta.dir, '../server/mcp/mcp.ts'), 'utf8')
    expect(mcp).not.toMatch(/spaces\/finish|spaces\/reopen|checkoutCare|askKeeper/)
  })
})

describe('Finish and Reopen', () => {
  test('Finish removes the merged, clean worktrees of the space and every space under it, and their branches, then folds it', async () => {
    const one = world()
    editSpaces(one.dir, { create: { parent: ['auth', 'login'], name: 'Errors' } })
    const login = await one.make('auth/login')
    const errors = await one.make('auth/login/errors')
    const billing = await one.make('billing')
    if (login.outcome === 'declined' || errors.outcome === 'declined' || billing.outcome === 'declined') throw new Error('not made')
    const done = await one.care.finish(one.id, ['auth', 'login'])
    expect(done).toEqual({ ok: true, said: ['2 worktrees whose work was merged were removed.'] })
    expect(one.finished.has(one.uid, ['auth', 'login'])).toBe(true)
    expect(existsSync(login.checkout.folder)).toBe(false)
    expect(existsSync(errors.checkout.folder)).toBe(false)
    expect(existsSync(billing.checkout.folder)).toBe(true)
    const branches = git(one.dir, 'branch', '--format=%(refname:short)')
    expect(branches).not.toContain(login.checkout.branch)
    expect(branches).not.toContain(errors.checkout.branch)
    expect(branches).toContain(billing.checkout.branch)
    /* Never the keeper: the one rule is the host's own. */
    expect(one.asked).toEqual([])
    expect(one.care.finishedOf(one.id)).toEqual(['auth/login'])
  })

  test('an uncommitted change keeps its worktree and refuses the finish, saying folder, branch and why', async () => {
    const one = world()
    const made = await one.make('billing')
    if (made.outcome === 'declined') throw new Error(made.why)
    writeFileSync(join(made.checkout.folder, 'draft.md'), 'x\n')
    const done = await one.care.finish(one.id, ['billing'])
    expect(done.ok).toBe(false)
    expect(!done.ok && done.why).toContain(`${made.checkout.folder} (branch ${made.checkout.branch}): 1 uncommitted or untracked change`)
    expect(!done.ok && done.why).toContain('a space is finished only with none left')
    expect(existsSync(join(made.checkout.folder, 'draft.md'))).toBe(true)
    expect(one.finished.has(one.uid, ['billing'])).toBe(false)
    /* Dealt with, and finished again. */
    git(made.checkout.folder, 'add', '.')
    git(made.checkout.folder, 'commit', '-qm', 'draft')
    git(made.checkout.folder, 'push', '-q', 'origin', `HEAD:main`)
    git(one.dir, 'fetch', '-q', 'origin')
    expect((await one.care.finish(one.id, ['billing'])).ok).toBe(true)
    expect(existsSync(made.checkout.folder)).toBe(false)
  })

  test('Reopen makes the folder again from its branch', async () => {
    const one = world()
    const made = await one.make('billing')
    if (made.outcome === 'declined') throw new Error(made.why)
    writeFileSync(join(made.checkout.folder, 'new.md'), 'x\n')
    git(made.checkout.folder, 'add', '.')
    git(made.checkout.folder, 'commit', '-qm', 'work')
    const tip = git(made.checkout.folder, 'rev-parse', 'HEAD').trim()
    /* A stand-in for what the keeper did: git removes it, the branch stays. */
    git(one.dir, 'worktree', 'remove', made.checkout.folder)
    await one.care.finish(one.id, ['billing'])
    const back = await one.care.reopen(one.id, ['billing'])
    expect(back.ok).toBe(true)
    expect(one.finished.has(one.uid, ['billing'])).toBe(false)
    expect(git(made.checkout.folder, 'rev-parse', 'HEAD').trim()).toBe(tip)
  })

  test('a finished mark follows a move and goes with a removal', () => {
    const one = world()
    one.finished.finish(one.uid, ['auth', 'login'])
    one.finished.follow(one.uid, { moved: { from: ['auth', 'login'], to: ['billing', 'login'] } })
    expect([...one.finished.of(one.uid)]).toEqual(['billing/login'])
    one.finished.follow(one.uid, { removed: ['billing'] })
    expect([...one.finished.of(one.uid)]).toEqual([])
  })
})

describe('a space is finished only with none of its worktrees left (issue #611)', () => {
  const commit = (folder: string, file: string): string => {
    writeFileSync(join(folder, file), `${file}\n`)
    git(folder, 'add', '.')
    git(folder, 'commit', '-qm', file)
    return git(folder, 'rev-parse', 'HEAD').trim()
  }

  test('unmerged commits keep the worktree and refuse an agent’s finish; nothing is finished', async () => {
    const one = world()
    const made = await one.make('billing')
    if (made.outcome === 'declined') throw new Error(made.why)
    commit(made.checkout.folder, 'work.md')
    const done = await one.care.finishBy(one.id, ['billing'], 'An agent')
    expect(done.ok).toBe(false)
    expect(!done.ok && done.why).toContain(`${made.checkout.folder} (branch ${made.checkout.branch}): commits not on origin/main`)
    expect(existsSync(made.checkout.folder)).toBe(true)
    expect(one.finished.has(one.uid, ['billing'])).toBe(false)
  })

  test('an open pull request keeps it; one merged at exactly that commit lets it go, one merged earlier does not', async () => {
    const one = world()
    const made = await one.make('billing')
    if (made.outcome === 'declined') throw new Error(made.why)
    const head = commit(made.checkout.folder, 'work.md')
    one.setPull({ state: 'open', head })
    expect((await one.care.finish(one.id, ['billing'])) as unknown).toMatchObject({ ok: false, why: expect.stringContaining('its pull request is open') })
    one.setPull({ state: 'merged', head: SHA })
    expect((await one.care.finish(one.id, ['billing'])) as unknown).toMatchObject({ ok: false, why: expect.stringContaining('commits after its pull request was merged') })
    one.setPull({ state: 'merged', head })
    expect((await one.care.finish(one.id, ['billing'])).ok).toBe(true)
    expect(existsSync(made.checkout.folder)).toBe(false)
    expect(git(one.dir, 'branch', '--format=%(refname:short)')).not.toContain(made.checkout.branch)
  })

  test('an agent’s own worktree is the space’s when a conversation filed under it works there; another space’s conversation keeps it', async () => {
    const one = world()
    editSpaces(one.dir, { create: { parent: ['auth', 'login'], name: 'Errors' } })
    const agent = join(one.dir, '.claude', 'worktrees', 'fix')
    git(one.dir, 'worktree', 'add', '-q', '-b', 'agent-fix', agent)
    one.setSessions([
      { key: 'a', folders: [agent], space: 'auth/login/errors' },
      { key: 'b', folders: [agent], space: 'billing' },
    ])
    const kept = await one.care.finish(one.id, ['auth'])
    expect(!kept.ok && kept.why).toContain(`${agent} (branch agent-fix): a live conversation of another space works in it`)
    expect(existsSync(agent)).toBe(true)
    one.setSessions([{ key: 'a', folders: [agent], space: 'auth/login/errors' }])
    /* Counted at any depth under the space finished. */
    expect(await one.care.finish(one.id, ['auth'])).toEqual({ ok: true, said: ['1 worktree whose work was merged was removed.'] })
    expect(existsSync(agent)).toBe(false)
    expect(git(one.dir, 'worktree', 'list', '--porcelain')).not.toContain('agent-fix')
  })

  test('spaces finished before the rule: one Inbox offer, removed only on the person’s press, and the result said', async () => {
    const one = world()
    const clean = await one.make('billing')
    const busy = await one.make('auth')
    if (clean.outcome === 'declined' || busy.outcome === 'declined') throw new Error('not made')
    commit(busy.checkout.folder, 'work.md')
    one.finished.finish(one.uid, ['billing'])
    one.finished.finish(one.uid, ['auth'])
    const project = projectById(one.db, one.id)!
    await one.care.offerTidy(project)
    const offer = one.items.at(-1)!.find((item) => item.id === TIDY_OFFER)!
    expect(offer.label).toBe('2 worktrees of finished spaces are still on the disk')
    expect(offer.question!.choices).toEqual([TIDY_CHOICES.remove, TIDY_CHOICES.later])
    expect(isHostQuestion({ module: QUIET_MODULE, id: offer.id, origin: 'host' }, 'answer')).toBe(true)
    /* Offering removes nothing. */
    expect(existsSync(clean.checkout.folder)).toBe(true)
    const answered = await one.care.answer(one.id, TIDY_OFFER, TIDY_CHOICES.remove)
    expect(answered.ok).toBe(true)
    expect(existsSync(clean.checkout.folder)).toBe(false)
    expect(existsSync(busy.checkout.folder)).toBe(true)
    const result = one.items.at(-1)!.find((item) => item.id === TIDY_RESULT)!
    expect(result.label).toBe('Finished spaces’ worktrees: 1 removed, 1 kept')
    expect(result.detail).toContain(`${busy.checkout.folder} (branch ${busy.checkout.branch}): commits not on origin/main`)
    /* Once: answered, never offered again. */
    await one.care.offerTidy(project)
    expect(one.items.at(-1)!.some((item) => item.id === TIDY_OFFER)).toBe(false)
  })

  test('fails closed: when the modules do not say who works where, nothing is removed, the finish and the tidy are refused with why', async () => {
    const one = world()
    const made = await one.make('billing')
    if (made.outcome === 'declined') throw new Error(made.why)
    for (const silent of ['fails', 'hangs'] as const) {
      one.setSessions(silent)
      const done = await one.care.finish(one.id, ['billing'])
      expect(!done.ok && done.why).toContain(`${made.checkout.folder} (branch ${made.checkout.branch}): ${SESSIONS_UNREAD}`)
      expect(existsSync(made.checkout.folder)).toBe(true)
      expect(one.finished.has(one.uid, ['billing'])).toBe(false)
    }
    /* Spaces finished before: the same. */
    one.finished.finish(one.uid, ['billing'])
    const tidied = await one.care.tidy(one.id, [])
    expect(tidied.ok && tidied.said.join(' ')).toContain(SESSIONS_UNREAD)
    expect(existsSync(made.checkout.folder)).toBe(true)
    expect(one.gits.some((args) => args.includes('remove'))).toBe(false)
    /* Heard again: it goes. */
    one.setSessions([])
    expect(await one.care.tidy(one.id, [])).toEqual({ ok: true, said: ['1 worktree of finished spaces was removed.'] })
    expect(existsSync(made.checkout.folder)).toBe(false)
  })

  test('tidy_worktrees reaches only the finished spaces in the caller’s own subtree', async () => {
    const one = world()
    const billing = await one.make('billing')
    const login = await one.make('auth/login')
    if (billing.outcome === 'declined' || login.outcome === 'declined') throw new Error('not made')
    one.finished.finish(one.uid, ['billing'])
    one.finished.finish(one.uid, ['auth', 'login'])
    const done = await one.care.tidy(one.id, ['auth'])
    expect(done).toEqual({ ok: true, said: ['1 worktree of finished spaces was removed.'] })
    expect(existsSync(login.checkout.folder)).toBe(false)
    expect(existsSync(billing.checkout.folder)).toBe(true)
  })

  test('nothing is spawned synchronously, and no folder is read synchronously, on the way', () => {
    for (const file of ['server/projects/finishWorktrees.ts', 'server/mcp/tools/finishSpace.ts', 'server/trackers/checkouts.ts']) {
      const text = readFileSync(join(import.meta.dir, '..', file), 'utf8')
      expect(text).not.toMatch(/spawnSync|execSync|execFileSync|Sync\(/)
    }
    const care = readFileSync(join(import.meta.dir, '../server/projects/checkoutCare.ts'), 'utf8')
    const finishing = care.slice(care.indexOf('async #clear('), care.indexOf('async #answeredTidy('))
    expect(finishing.length).toBeGreaterThan(1000)
    expect(finishing).not.toMatch(/spawnSync|execSync|execFileSync|Sync\(|isThere\(/)
  })
})

describe('the limit of folders', () => {
  test('past it, nothing is made without the person’s press, and the dialog says what to finish', async () => {
    const one = world()
    writeCare(one.db, { folders: 1 })
    expect((await one.make('billing')).outcome).toBe('made')
    const refused = await one.make('auth')
    expect(refused.outcome).toBe('declined')
    expect(refused.outcome === 'declined' && refused.why).toContain('Billing')
    const found = await one.checkouts.find(one.id, ['auth'])
    expect(found.outcome === 'none' && found.notes[0]).toContain('Start makes one more')
    expect((await one.make('auth', true)).outcome).toBe('made')
  })

  test('a finished space’s folder does not count', async () => {
    const one = world()
    writeCare(one.db, { folders: 1 })
    await one.make('billing')
    one.finished.finish(one.uid, ['billing'])
    expect((await one.make('auth')).outcome).toBe('made')
  })
})

describe('checkouts.list', () => {
  test('lists what this host made, with the tracker’s merged and recorded head, through the server door', async () => {
    const one = world()
    const made = await one.make('billing')
    if (made.outcome === 'declined') throw new Error(made.why)
    one.setHeld([change(made.checkout.branch, 'merged', { detail: { headSha: SHA } } as Partial<TrackerRow>)])
    const answer = await answerCall('kehikot.keeper', 'checkouts.list', {}, {
      knownModule: () => true,
      root: one.dir,
      grants: { may: () => true, undeclared: () => {} },
      checkouts: { list: (r) => one.care.list(r) },
    })
    expect(answer.ok).toBe(true)
    const listed = (answer as unknown as { data: { checkouts: unknown[] } }).data.checkouts
    expect(listed).toEqual([expect.objectContaining({ space: ['billing'], spaceName: 'Billing', folder: made.checkout.folder, branch: made.checkout.branch, main: one.dir, merged: true, head: SHA, base: 'main', finished: false })])
  })

  test('a module that did not declare checkouts:read is not answered', async () => {
    const answer = await answerCall('kehikot.other', 'checkouts.list', {}, { knownModule: () => true, root: '/p', grants: { may: () => false, undeclared: () => {} }, checkouts: { list: async () => [] } })
    expect(answer.ok).toBe(false)
  })

  test('a head that is not a whole commit is not passed on', () => {
    const row = { id: 1, project: 'u', space: 'billing', repository: '.', branch: 'space/billing', folder: '/w/billing', by: 'person', at: 1 }
    expect(madeOf(row, [], '/p', [change('space/billing', 'merged', { detail: { headSha: 'abc' } } as Partial<TrackerRow>)], false).head).toBeNull()
    expect(madeOf(row, [], '/p', [], false).merged).toBeNull()
  })
})

describe('quiet work', () => {
  const quiet = (folder: string, days: number) => {
    const gitDir = readFileSync(join(folder, '.git'), 'utf8').replace(/^gitdir:\s*/, '').trim()
    const then = new Date(Date.now() - days * 86_400_000)
    for (const file of ['index', 'HEAD', 'logs/HEAD']) {
      try {
        utimesSync(join(gitDir, file), then, then)
      } catch {
        /* not there */
      }
    }
  }

  test('one line after the quiet days, none for merged or finished work, and Keep, Remove act on the person’s press', async () => {
    const one = world()
    const billing = await one.make('billing')
    const auth = await one.make('auth')
    const login = await one.make('auth/login')
    if (billing.outcome === 'declined' || auth.outcome === 'declined' || login.outcome === 'declined') throw new Error('not made')
    one.db.query('update space_checkouts set at = 0').run()
    for (const made of [billing, auth, login]) quiet(made.checkout.folder, 40)
    one.setHeld([change(auth.checkout.branch, 'merged')])
    one.finished.finish(one.uid, ['auth', 'login'])
    one.care.sweep()
    const lines = one.items.at(-1)!
    expect(lines.map((item) => item.label)).toEqual([CARE_SAYS.quiet('Billing', 40)])
    const id = lines[0]!.id
    expect(one.asked).toEqual([])

    await one.care.answer(one.id, id, CARE_SAYS.choices.keep)
    expect(one.items.at(-1)).toEqual([])

    await one.care.answer(one.id, id, CARE_SAYS.choices.remove)
    expect(one.asked).toEqual([expect.objectContaining({ why: 'remove', folder: billing.checkout.folder })])
  })

  test('younger than the quiet days: no line', async () => {
    const one = world()
    await one.make('billing')
    one.care.sweep()
    expect(one.items.at(-1)).toEqual([])
    expect(spaceTree(one.dir).length).toBe(2)
  })
})
