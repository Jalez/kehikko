import { afterAll, describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { open } from '../server/projects/canvases.ts'
import { createEpic } from '../server/projects/holdings.ts'
import { addProject, projectById } from '../server/projects/projects.ts'
import { SpaceCheckouts, type SpaceCheckoutDeps } from '../server/projects/spaceCheckout.ts'
import { SpaceCheckoutRows } from '../server/projects/spaceCheckoutRows.ts'
import type { CheckoutOutcome } from '../src/shared/spaceCheckout.ts'

/*
 * The branch a space's worktree is made on (`nextBranch`, `SpaceCheckouts`): a new one for each piece of work, so that
 * the pull request of the work before is never said to be this one's. The rest of making one: `space-checkout.test.ts`.
 */

const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'kehikko-space-branch-')))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-C', cwd, '-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { stdio: 'pipe', encoding: 'utf8' })

let count = 0
/** A project with the spaces auth and billing, and no remote. */
function world() {
  const dir = join(root, `w${count++}`, 'site')
  mkdirSync(dir, { recursive: true })
  execFileSync('git', ['init', '-q', '-b', 'main', dir])
  writeFileSync(join(dir, '.gitignore'), '.kehikot/\n')
  git(dir, 'add', '.')
  git(dir, 'commit', '-qm', 'first')
  const db = open(':memory:')
  const added = addProject(db, dir)
  if (!added.ok) throw new Error(added.why)
  createEpic(dir, { slug: 'auth', title: 'Auth' })
  createEpic(dir, { slug: 'billing', title: 'Billing' })
  const { id } = added.project
  const rows = new SpaceCheckoutRows(db)
  const withDeps = (deps: Partial<SpaceCheckoutDeps>) => new SpaceCheckouts({ rows, projectById: (one) => projectById(db, one), home: '/nowhere', ...deps })
  return { dir, id, rows, uid: projectById(db, id)!.uid!, with: withDeps, make: (space: string) => withDeps({}).spaceCheckout(id, [space], { by: 'person' }) }
}

function made(result: CheckoutOutcome) {
  if (result.outcome === 'declined') throw new Error(result.why)
  return result
}

describe('a space’s branch', () => {
  /* Three rounds, through git: the first name, the second, and one counted on from the second. How it counts past 9
     and past what is taken is `nextBranch`'s own, with no git in it: `checkout-place.test.ts`. */
  test('each new piece of work is on a branch of its own: no name comes again, though git has none of them any more', async () => {
    const one = world()
    const branches: string[] = []
    for (let at = 0; at < 3; at += 1) {
      const { checkout } = made(await one.make('auth'))
      branches.push(checkout.branch)
      expect(git(checkout.folder, 'symbolic-ref', '--short', 'HEAD').trim()).toBe(checkout.branch)
      expect(one.rows.of(one.uid)).toMatchObject([{ branch: checkout.branch, folder: checkout.folder }])
      /* Asked again while it is there: the same one. */
      if (at === 0) expect(made(await one.make('auth'))).toMatchObject({ outcome: 'kept', checkout: { branch: checkout.branch } })
      git(one.dir, 'worktree', 'remove', checkout.folder)
      git(one.dir, 'branch', '-D', checkout.branch)
    }
    expect(branches).toEqual(['space/auth', 'space/auth-2', 'space/auth-3'])
  })

  test('never a branch a change was on, though git has it no more: of a space made the first time, and of one made again', async () => {
    const one = world()
    const asked: string[][] = []
    const checkouts = one.with({ changeBranches: async (root, main) => (asked.push([root, main]), ['space/auth', 'space/auth-3', 'Space/Billing']) })
    const make = async (space: string) => made(await checkouts.spaceCheckout(one.id, [space], { by: 'person' })).checkout
    const first = await make('auth')
    expect(first.branch).toBe('space/auth-2')
    expect((await make('billing')).branch).toBe('space/billing-2')
    git(one.dir, 'worktree', 'remove', first.folder)
    git(one.dir, 'branch', '-D', first.branch)
    expect((await make('auth')).branch).toBe('space/auth-4')
    expect(asked[0]).toEqual([one.dir, one.dir])
  })

  test('a reading that cannot be had stops no work', async () => {
    const one = world()
    const checkouts = one.with({ changeBranches: () => Promise.reject(new Error('no reading')) })
    expect(made(await checkouts.spaceCheckout(one.id, ['auth'], { by: 'person' })).checkout.branch).toBe('space/auth')
  })
})
