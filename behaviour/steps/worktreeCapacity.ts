import { Database } from 'bun:sqlite'
import { expect } from 'bun:test'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { worktreesNow } from '../../server/git/ownCheckout.ts'
import { runOwnGit, type OwnGit } from '../../server/git/ownGit.ts'
import { checkoutCareDesk, FinishedSpaces, type CheckoutCareDesk } from '../../server/projects/checkoutCare.ts'
import { pullOf } from '../../server/projects/finishWorktrees.ts'
import type { Project } from '../../server/projects/projects.ts'
import { SpaceCheckouts } from '../../server/projects/spaceCheckout.ts'
import { SpaceCheckoutRows } from '../../server/projects/spaceCheckoutRows.ts'

const git = (cwd: string, ...words: string[]) =>
  Bun.$`git -C ${cwd} -c user.name=Fixture -c user.email=fixture@example.org ${words}`.quiet()

const merged = async (folder: string) => ({
  state: 'MERGED' as const,
  headRefOid: (await git(folder, 'rev-parse', 'HEAD').text()).trim(),
  baseRefName: 'main',
})

function capacityFixture(path: string, db: Database) {
  const project = { id: 1, uid: 'fixture', path, name: 'Capacity fixture', missing: false } as Project
  const rows = new SpaceCheckoutRows(db)
  const finished = new FinishedSpaces(db)
  const state = {
    externalBusy: '', sessionsUnread: false,
    sessions: [] as { key: string; folders: string[]; space: string }[],
    onPull: (_branch: string) => {},
    beforeRemove: async (_folder: string) => {},
  }
  const pulls = new Map<string, { state: 'OPEN' | 'MERGED'; headRefOid: string; baseRefName: string }[]>()
  const attempted: string[] = []
  const fixtureGit: OwnGit = async (cwd, args, options) => {
    if (args[0] === 'worktree' && args[1] === 'remove') {
      const folder = args[2]!
      attempted.push(folder)
      await state.beforeRemove(folder)
      // Simulate removal from the owned path by moving the fixture. Keep its files and branch.
      return runOwnGit(cwd, ['worktree', 'move', folder, folder + '-saved'], options)
    }
    if (args[0] === 'update-ref' && args[1] === '-d') return { code: 0, out: '', bytes: new Uint8Array(), err: '' }
    return runOwnGit(cwd, args, options)
  }
  const clearing = () => ({
    git: fixtureGit,
    pull: pullOf(async (argv) => {
      expect(argv.slice(0, 4)).toEqual(['gh', 'pr', 'list', '--head'])
      const branch = argv[4]!
      state.onPull(branch)
      const rows = pulls.get(branch)
      return rows ? { ok: true, out: JSON.stringify(rows) } : { ok: false, why: 'Fixture lookup unavailable' }
    }, () => []),
    inUse: async (folder: string) => folder === state.externalBusy,
  })
  const care: CheckoutCareDesk = checkoutCareDesk({
    db, rows, finished, projectById: () => project, projects: () => [project],
    trackers: { rowsHeld: () => [] },
    mainOf: async () => path,
    worktreesOf: async () => {
      const trees = await worktreesNow(runOwnGit, path)
      if (!trees.ok) return null
      return {
        project: path, own: path, changes: [],
        repositories: [{ name: 'repo', key: '.', remotes: [], worktrees: trees.listed }],
        owned: rows.of(project.uid!).flatMap(row => row.space === null ? [] : [{ ...row, space: row.space }]),
        sessions: state.sessions,
        ...(state.sessionsUnread ? { sessionsUnread: true as const } : {}),
      }
    },
    clearing,
    keeper: { providers: () => [], originOf: async () => null },
    remake: async (_project, space, repository) => {
      expect(await care.reclaim(1)).toBeNull()
      const folder = rows.get(project.uid!, space, repository)!.folder
      mkdirSync(folder)
      return { ok: true, folder }
    },
    inbox: { report: () => ({ rev: 0 }) },
    changed: () => {},
    news: () => {},
  })
  const checkouts = new SpaceCheckouts({
    rows, projectById: () => project, home: path, room: () => null,
    care: { limit: () => 3, crowd: (one) => care.crowd(one), reclaim: (id) => care.reclaimForCapacity(id) },
  })
  const make = async (space: string[]) => {
    const result = await checkouts.spaceCheckout(1, space, { by: 'fixture' })
    if (result.outcome !== 'made') throw Error(JSON.stringify(result))
    return result.checkout.folder
  }
  return { project, rows, finished, state, pulls, attempted, care, checkouts, make }
}

async function checkReclaimGuards(
  path: string, fixture: ReturnType<typeof capacityFixture>,
  folders: { auth: string; login: string; billing: string; loose: string }, next: string[],
) {
  const { project, rows, state, pulls, attempted, checkouts } = fixture
  const { auth, login, billing, loose } = folders
  const intoMain = async (folder: string) => {
    const head = await git(folder, 'rev-parse', 'HEAD').text()
    await git(path, 'update-ref', 'refs/remotes/origin/main', head.trim())
  }
  state.sessions = [{ key: 'active', folders: [auth], space: 'auth' }]
  const refused = await checkouts.spaceCheckout(1, next, { by: 'fixture' })
  expect(refused).toMatchObject({ outcome: 'declined', why: expect.stringContaining('3 worktree folders') })
  expect(refused).toMatchObject({ why: expect.stringContaining('live conversation') })
  expect(refused).toMatchObject({ why: expect.stringContaining('Billing (no merged pull request') })
  expect([auth, login, billing, loose].every(existsSync)).toBe(true)

  await intoMain(login)
  expect(await checkouts.spaceCheckout(1, next, { by: 'fixture' })).toMatchObject({ outcome: 'declined' })
  expect(attempted).toEqual([])
  await git(path, 'update-ref', 'refs/remotes/origin/main', 'HEAD')
  const loginBranch = rows.get(project.uid!, ['auth', 'login'], '.')!.branch
  const loginPR = await merged(login)
  pulls.set(loginBranch, [loginPR, { ...loginPR, state: 'OPEN' }])
  expect(await checkouts.spaceCheckout(1, next, { by: 'fixture' })).toMatchObject({
    outcome: 'declined', why: expect.stringContaining('pull request is open'),
  })
  expect(attempted).toEqual([])
  pulls.set(loginBranch, [loginPR])
  let lookups = 0
  state.onPull = (branch) => {
    if (branch === loginBranch && ++lookups === 2) pulls.delete(branch)
  }
  expect(await checkouts.spaceCheckout(1, next, { by: 'fixture' })).toMatchObject({
    outcome: 'declined', why: expect.stringContaining('no merged pull request'),
  })
  expect(attempted).toEqual([])
  state.onPull = () => {}
  pulls.set(loginBranch, [loginPR])
  state.externalBusy = login
  const busy = await checkouts.spaceCheckout(1, next, { by: 'fixture' })
  expect(busy).toMatchObject({ outcome: 'declined', why: expect.stringContaining('a program works in it') })
  state.externalBusy = ''
  state.sessionsUnread = true
  expect(await checkouts.spaceCheckout(1, next, { by: 'fixture' })).toMatchObject({ outcome: 'declined' })
  expect(existsSync(login)).toBe(true)
  state.sessionsUnread = false
  writeFileSync(join(login, 'unfinished.txt'), 'Fixture work')
  const dirty = await checkouts.spaceCheckout(1, next, { by: 'fixture' })
  expect(dirty).toMatchObject({ outcome: 'declined', why: expect.stringContaining('uncommitted or untracked') })
  await git(login, 'add', 'unfinished.txt')
  await git(login, 'commit', '-m', 'Finish fixture work')
  pulls.set(loginBranch, [await merged(login)])
  state.onPull = (branch) => {
    if (branch === loginBranch) state.sessions = [...state.sessions, { key: 'started', folders: [login], space: 'auth/login' }]
  }
  expect(await checkouts.spaceCheckout(1, next, { by: 'fixture' })).toMatchObject({
    outcome: 'declined', why: expect.stringContaining('live conversation'),
  })
  expect(attempted).toEqual([])
  state.sessions = state.sessions.filter(one => one.key !== 'started')
  state.onPull = () => {}
}

export async function worktreeCapacity(path: string) {
  using db = new Database(':memory:')
  await git(path, 'update-ref', 'refs/remotes/origin/main', 'HEAD')
  const loose = join(path, '..', 'external')
  await git(path, 'worktree', 'add', '-b', 'external', loose, 'HEAD')
  const fixture = capacityFixture(path, db)
  const { project, rows, finished, state, pulls, attempted, care, make } = fixture
  const auth = await make(['auth'])
  const login = await make(['auth', 'login'])
  const billing = await make(['billing'])
  for (const [space, folder] of [[['auth'], auth], [['auth', 'login'], login], [['billing'], billing]] as const) {
    await git(folder, 'commit', '--allow-empty', '-m', 'Work in ' + space.join('/'))
    if (space.length === 1) finished.finish(project.uid!, space)
  }
  const next = ['billing', 'invoices']
  await checkReclaimGuards(path, fixture, { auth, login, billing, loose }, next)

  const made = await make(next)
  expect(existsSync(made)).toBe(true)
  expect(existsSync(login)).toBe(false)
  expect([auth, billing, loose].every(existsSync)).toBe(true)

  // Reopen arriving during Git removal waits and sees the missing folder.
  pulls.set(rows.get(project.uid!, ['billing'], '.')!.branch, [await merged(billing)])
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  state.beforeRemove = async (folder) => {
    if (folder === billing) {
      entered.resolve()
      await release.promise
    }
  }
  const sweeping = care.reclaim(1)
  await Promise.race([entered.promise, sweeping.then(() => { throw Error('Billing removal was never attempted') })])
  const reopened = care.reopen(1, ['billing'])
  try {
    expect(finished.has(project.uid!, ['billing'])).toBe(true)
  } finally {
    release.resolve()
  }
  expect(await sweeping).toContainEqual({ folder: billing, branch: rows.get(project.uid!, ['billing'], '.')!.branch, outcome: 'removed' })
  expect(await reopened).toEqual({ ok: true, said: [`${billing} was made again.`] })
  expect(attempted).toEqual([login, billing])
  expect([auth, billing, made, loose].every(existsSync)).toBe(true)
}
