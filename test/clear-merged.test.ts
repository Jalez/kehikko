import { afterAll, describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { runOwnGit } from '../server/git/ownGit.ts'
import { MergedWorktrees } from '../server/projects/clearMerged.ts'
import { pullOf, type PullState } from '../server/projects/finishWorktrees.ts'
import type { Project } from '../server/projects/projects.ts'
import type { CheckoutFacts } from '../src/shared/checkouts.ts'
import { pullOnce } from '../server/projects/pullOnce.ts'

/*
 * What goes by itself when a reading says a pull request merged (`server/projects/clearMerged.ts`), with real git:
 * the worktree that holds that pull request's work, never one that only has its branch's name. A space's branch is
 * called the same each time (`space/<name>`), so a space that merged once makes its next worktree on a name a merged
 * pull request already has.
 */

const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'kehikko-clear-merged-')))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-C', cwd, '-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { stdio: 'pipe', encoding: 'utf8' }).trim()

const BRANCH = 'space/auth'
let count = 0

function world(base = 'main') {
  const at = join(root, `w${count++}`)
  const dir = join(at, 'site')
  const folder = join(at, 'site-worktrees', 'auth')
  mkdirSync(dir, { recursive: true })
  execFileSync('git', ['init', '-q', '-b', 'main', dir])
  const commit = (where: string, file: string): string => {
    writeFileSync(join(where, file), `${file}\n`)
    git(where, 'add', '.')
    git(where, 'commit', '-qm', file)
    return git(where, 'rev-parse', 'HEAD')
  }
  commit(dir, 'a.md')
  if (base !== 'main') {
    git(dir, 'checkout', '-qb', base)
    commit(dir, `${base}.md`)
  }
  const origin = join(at, 'origin.git')
  execFileSync('git', ['clone', '-q', '--bare', dir, origin])
  git(dir, 'remote', 'add', 'origin', origin)
  git(dir, 'fetch', '-q', 'origin')
  git(dir, 'remote', 'set-head', 'origin', 'main')

  const make = () => git(dir, 'worktree', 'add', '-q', '-b', BRANCH, folder, `origin/${base}`)
  /** The branch's work, merged on origin as a tracker does it; this computer hears of it at the next fetch. */
  const merge = (how: 'squash' | 'merge', head: string): void => {
    git(dir, 'checkout', '-q', base)
    if (how === 'squash') {
      git(dir, 'merge', '-q', '--squash', head)
      git(dir, 'commit', '-qm', 'the work (#1)')
    } else git(dir, 'merge', '-q', '--no-ff', '-m', 'Merge pull request #1', head)
    execFileSync('git', ['-C', origin, 'fetch', '-q', dir, `+${base}:${base}`], { stdio: 'pipe' })
  }
  const fetch = () => git(dir, 'fetch', '-q', 'origin')
  const drop = () => {
    git(dir, 'worktree', 'remove', folder)
    git(dir, 'branch', '-D', BRANCH)
  }

  const logged: string[] = []
  const clear = async (pull: PullState | null): Promise<boolean> => {
    const facts: CheckoutFacts = {
      project: dir,
      own: dir,
      repositories: [{
        name: 'site',
        key: '.',
        remotes: [{ host: 'github.com', repo: 'o/r' }],
        worktrees: [
          { folder: dir, branch: base, main: true, bare: false, head: null, locked: null, gone: false },
          { folder, branch: BRANCH, main: false, bare: false, head: null, locked: null, gone: false },
        ],
      }],
      owned: [{ space: 'auth', repository: '.', folder, branch: BRANCH }],
      changes: [{ host: 'github.com', repo: 'o/r', ref: 'gh#1', number: 1, state: 'merged', branch: BRANCH, spaces: ['auth'] }],
      sessions: [],
    }
    await new MergedWorktrees({
      projectById: () => ({ id: 1, uid: 'u', path: dir, missing: false }) as unknown as Project,
      worktreesOf: async () => facts,
      clearing: () => ({ git: runOwnGit, pull: async () => pull }),
      removed: () => {},
      log: (line) => logged.push(line),
    }).clear(1)
    return !existsSync(folder)
  }
  return { dir, folder, commit, make, merge, fetch, drop, clear, logged }
}

/** A space whose first pull request merged and whose worktree went. */
function mergedOnce(how: 'squash' | 'merge' = 'squash', base = 'main') {
  const one = world(base)
  one.make()
  const head = one.commit(one.folder, 'work.md')
  one.merge(how, head)
  return { ...one, head, pull: { state: 'merged', head, base } satisfies PullState }
}

describe('a fresh worktree on a branch name that merged before is kept', () => {
  for (const how of ['squash', 'merge'] as const) {
    test(`made from the merged main (${how}): its files are the pull request’s own, and it is not its work`, async () => {
      const one = mergedOnce(how)
      one.fetch()
      one.drop()
      one.make()
      expect(await one.clear(one.pull)).toBe(false)
      expect(git(one.dir, 'branch', '--list', BRANCH)).toContain(BRANCH)
      expect(one.logged.join()).toContain('kept: ')
    })
  }

  test('made from a main fetched before the merge: the commit the pull request started from', async () => {
    const one = mergedOnce()
    one.drop()
    one.make()
    expect(await one.clear(one.pull)).toBe(false)
  })

  test('after main went on', async () => {
    const one = mergedOnce()
    one.fetch()
    one.drop()
    one.make()
    one.commit(one.dir, 'later.md')
    git(one.dir, 'push', '-q', 'origin', 'main')
    expect(await one.clear(one.pull)).toBe(false)
  })

  test('made from a base branch that is not the remote’s default', async () => {
    const one = mergedOnce('squash', 'dev')
    one.drop()
    one.make()
    expect(await one.clear(one.pull)).toBe(false)
  })

  test('with a new commit, or with a file not committed', async () => {
    const one = mergedOnce()
    one.fetch()
    one.drop()
    one.make()
    writeFileSync(join(one.folder, 'draft.md'), 'x\n')
    expect(await one.clear(one.pull)).toBe(false)
    one.commit(one.folder, 'next.md')
    expect(await one.clear(one.pull)).toBe(false)
  })
})

describe('a worktree whose work merged is removed, with its branch', () => {
  for (const how of ['squash', 'merge'] as const) {
    test(`at the pull request’s last commit (${how})`, async () => {
      const one = mergedOnce(how)
      one.fetch()
      expect(await one.clear(one.pull)).toBe(true)
      expect(git(one.dir, 'branch', '--list', BRANCH)).toBe('')
    })
  }

  test('behind it: the last commits were made elsewhere', async () => {
    const one = world()
    one.make()
    one.commit(one.folder, 'work.md')
    git(one.dir, 'checkout', '-q', '--detach', BRANCH)
    const head = one.commit(one.dir, 'elsewhere.md')
    one.merge('squash', head)
    one.fetch()
    expect(await one.clear({ state: 'merged', head, base: 'main' })).toBe(true)
  })

  test('not with a file not committed, a commit after the merge, or a pull request that cannot be read', async () => {
    const one = mergedOnce()
    one.fetch()
    writeFileSync(join(one.folder, 'draft.md'), 'x\n')
    expect(await one.clear(one.pull)).toBe(false)
    rmSync(join(one.folder, 'draft.md'))
    expect(await one.clear(null)).toBe(false)
    expect(await one.clear({ ...one.pull, head: null })).toBe(false)
    one.commit(one.folder, 'after.md')
    expect(await one.clear(one.pull)).toBe(false)
  })
})

test('a pull request says the branch it merged into, from gh and from the reading', async () => {
  const sha = 'c'.repeat(40)
  const said = pullOf(async () => ({ ok: true, out: JSON.stringify({ state: 'MERGED', headRefOid: sha, baseRefName: 'dev' }) }) as never, () => [])
  expect(await said('/w', BRANCH)).toEqual({ state: 'merged', head: sha, base: 'dev' })
  const row = { kind: 'change', number: 1, state: 'merged', headBranch: BRANCH, baseBranch: 'dev', detail: { headSha: sha } }
  const read = pullOf(async () => ({ ok: false, out: '' }) as never, () => [row] as never)
  expect(await read('/w', BRANCH)).toEqual({ state: 'merged', head: sha, base: 'dev' })
})

test('a merged branch’s pull request is asked once per version of it, not per reading', async () => {
  let asked = 0
  let row = { kind: 'change', state: 'merged', ref: 'gh#5', number: 5, headBranch: 'feat/x', updatedAt: '1' }
  let head: string | null = null
  const pull = pullOnce(async () => ((asked += 1), { state: 'merged' as const, head, base: 'main' }), () => [row] as never, new Map())
  await pull('/w', 'feat/x')
  await pull('/w', 'feat/x')
  /* No commit in the answer: it was not GitHub's, and is asked again. */
  expect(asked).toBe(2)
  head = 'a'.repeat(40)
  for (let n = 0; n < 5; n += 1) await pull('/w', 'feat/x')
  expect(asked).toBe(3)
  row = { ...row, updatedAt: '2' }
  await pull('/w', 'feat/x')
  expect(asked).toBe(4)
})
