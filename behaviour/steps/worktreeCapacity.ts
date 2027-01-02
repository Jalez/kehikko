import { Database } from 'bun:sqlite'
import { expect } from 'bun:test'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { worktreesNow } from '../../server/git/ownCheckout.ts'
import { runOwnGit } from '../../server/git/ownGit.ts'
import { checkoutCareDesk, FinishedSpaces } from '../../server/projects/checkoutCare.ts'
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
  const clearing = () => ({
    git: runOwnGit,
    pull: async () => null,
    inUse: async (folder: string) => folder === externalBusy,
  })
  const care = checkoutCareDesk({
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
    remake: async () => ({ ok: false, why: 'Fixture does not reopen spaces' }),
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
  await intoMain(auth)
  sessions = [{ key: 'active', folders: [auth], space: 'auth' }]
  const next = ['billing', 'invoices']
  const refused = await checkouts.spaceCheckout(1, next, { by: 'fixture' })
  expect(refused).toMatchObject({ outcome: 'declined', why: expect.stringContaining('3 worktree folders') })
  expect(refused).toMatchObject({ why: expect.stringContaining('live conversation') })
  expect(refused).toMatchObject({ why: expect.stringContaining('Billing (commits not on origin/main') })
  expect([auth, login, billing, loose].every(existsSync)).toBe(true)

  await intoMain(login)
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
  await intoMain(login)

  const made = await make(next)
  expect(existsSync(made)).toBe(true)
  expect(existsSync(login)).toBe(false)
  expect([auth, billing, loose].every(existsSync)).toBe(true)

  // A later tracker read can reclaim a finished checkout once its commit lands.
  await intoMain(billing)
  expect(await care.reclaim(1)).toMatchObject([
    { folder: auth, outcome: 'kept', why: 'busy' },
    { folder: billing, outcome: 'removed' },
    { folder: made, outcome: 'kept', why: 'unmerged' },
  ])
  expect([auth, made, loose].every(existsSync)).toBe(true)
}
