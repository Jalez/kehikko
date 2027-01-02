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

export async function worktreeCapacity(path: string) {
  using db = new Database(':memory:')
  const project = { id: 1, uid: 'fixture', path, name: 'Capacity fixture', missing: false } as Project
  const rows = new SpaceCheckoutRows(db)
  const finished = new FinishedSpaces(db)
  const git = (cwd: string, ...words: string[]) =>
    Bun.$`git -C ${cwd} -c user.name=Fixture -c user.email=fixture@example.org ${words}`.quiet()
  await git(path, 'update-ref', 'refs/remotes/origin/main', 'HEAD')
  const loose = join(path, '..', 'external')
  await git(path, 'worktree', 'add', '-b', 'external', loose, 'HEAD')

  let externalBusy = ''
  let sessionsUnread = false
  let sessions: { key: string; folders: string[]; space: string }[] = []
  const pulls = new Map<string, { state: 'OPEN' | 'MERGED'; headRefOid: string; baseRefName: string }[]>()
  let onPull = (_branch: string) => {}
  let beforeRemove = async (_folder: string) => {}
  const attempted: string[] = []
  const fixtureGit: OwnGit = async (cwd, args, options) => {
    if (args[0] === 'worktree' && args[1] === 'remove') {
      const folder = args[2]!
      attempted.push(folder)
      await beforeRemove(folder)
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
      onPull(branch)
      const rows = pulls.get(branch)
      return rows ? { ok: true, out: JSON.stringify(rows) } : { ok: false, why: 'Fixture lookup unavailable' }
    }, () => []),
    inUse: async (folder: string) => folder === externalBusy,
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
        sessions,
        ...(sessionsUnread ? { sessionsUnread: true as const } : {}),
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

  const auth = await make(['auth'])
  const login = await make(['auth', 'login'])
  const billing = await make(['billing'])
  for (const [space, folder] of [[['auth'], auth], [['auth', 'login'], login], [['billing'], billing]] as const) {
    await git(folder, 'commit', '--allow-empty', '-m', 'Work in ' + space.join('/'))
    if (space.length === 1) finished.finish(project.uid!, space)
  }
  const intoMain = async (folder: string) => {
    const head = await git(folder, 'rev-parse', 'HEAD').text()
    await git(path, 'update-ref', 'refs/remotes/origin/main', head.trim())
  }
  sessions = [{ key: 'active', folders: [auth], space: 'auth' }]
  const next = ['billing', 'invoices']
  const refused = await checkouts.spaceCheckout(1, next, { by: 'fixture' })
  expect(refused).toMatchObject({ outcome: 'declined', why: expect.stringContaining('3 worktree folders') })
  expect(refused).toMatchObject({ why: expect.stringContaining('live conversation') })
  expect(refused).toMatchObject({ why: expect.stringContaining('Billing (no merged pull request') })
  expect([auth, login, billing, loose].every(existsSync)).toBe(true)

  await intoMain(login)
  expect(await checkouts.spaceCheckout(1, next, { by: 'fixture' })).toMatchObject({ outcome: 'declined' })
  expect(attempted).toEqual([])
  await git(path, 'update-ref', 'refs/remotes/origin/main', 'HEAD')
  const merged = async (folder: string) => ({
    state: 'MERGED' as const,
    headRefOid: (await git(folder, 'rev-parse', 'HEAD').text()).trim(),
    baseRefName: 'main',
  })
  const loginBranch = rows.get(project.uid!, ['auth', 'login'], '.')!.branch
  const loginPR = await merged(login)
  pulls.set(loginBranch, [loginPR, { ...loginPR, state: 'OPEN' }])
  expect(await checkouts.spaceCheckout(1, next, { by: 'fixture' })).toMatchObject({
    outcome: 'declined', why: expect.stringContaining('pull request is open'),
  })
  expect(attempted).toEqual([])
  pulls.set(loginBranch, [loginPR])
  let lookups = 0
  onPull = (branch) => {
    if (branch === loginBranch && ++lookups === 2) pulls.delete(branch)
  }
  expect(await checkouts.spaceCheckout(1, next, { by: 'fixture' })).toMatchObject({
    outcome: 'declined', why: expect.stringContaining('no merged pull request'),
  })
  expect(attempted).toEqual([])
  onPull = () => {}
  pulls.set(loginBranch, [loginPR])
  externalBusy = login
  const busy = await checkouts.spaceCheckout(1, next, { by: 'fixture' })
  expect(busy).toMatchObject({ outcome: 'declined', why: expect.stringContaining('a program works in it') })
  externalBusy = ''
  sessionsUnread = true
  expect(await checkouts.spaceCheckout(1, next, { by: 'fixture' })).toMatchObject({ outcome: 'declined' })
  expect(existsSync(login)).toBe(true)
  sessionsUnread = false
  writeFileSync(join(login, 'unfinished.txt'), 'Fixture work')
  const dirty = await checkouts.spaceCheckout(1, next, { by: 'fixture' })
  expect(dirty).toMatchObject({ outcome: 'declined', why: expect.stringContaining('uncommitted or untracked') })
  await git(login, 'add', 'unfinished.txt')
  await git(login, 'commit', '-m', 'Finish fixture work')
  pulls.set(loginBranch, [await merged(login)])
  onPull = (branch) => {
    if (branch === loginBranch) sessions = [...sessions, { key: 'started', folders: [login], space: 'auth/login' }]
  }
  expect(await checkouts.spaceCheckout(1, next, { by: 'fixture' })).toMatchObject({
    outcome: 'declined', why: expect.stringContaining('live conversation'),
  })
  expect(attempted).toEqual([])
  sessions = sessions.filter(one => one.key !== 'started')
  onPull = () => {}

  const made = await make(next)
  expect(existsSync(made)).toBe(true)
  expect(existsSync(login)).toBe(false)
  expect([auth, billing, loose].every(existsSync)).toBe(true)

  // Reopen arriving during Git removal waits and sees the missing folder.
  pulls.set(rows.get(project.uid!, ['billing'], '.')!.branch, [await merged(billing)])
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  beforeRemove = async (folder) => {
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
