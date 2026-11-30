import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { run as realRun, type Ran, type Runner } from '../server/git/versions.ts'
import { FAILED_MS, parseWorktrees, repositoriesOf, Worktrees } from '../server/git/worktrees.ts'

/*
 * What git lists of a project's checkouts (`server/git/worktrees.ts`), with real repositories in a
 * scratch directory: read only, asked again only when the list is another, and never waited for long.
 */

const root = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-worktrees-')))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-C', cwd, '-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { stdio: 'pipe', encoding: 'utf8' })

let made = 0
function repository(at = join(root, `repo-${made++}`)): string {
  execFileSync('git', ['init', '-q', '-b', 'main', at])
  writeFileSync(join(at, 'a.md'), 'a\n')
  git(at, 'add', '.')
  git(at, 'commit', '-q', '-m', 'first')
  return at
}

/** The real runner, counting what it was asked. */
function counted(): { run: Runner; asked: string[][] } {
  const asked: string[][] = []
  return { asked, run: (argv, options) => (asked.push([...argv]), realRun(argv, options)) }
}

let dir = ''
beforeEach(() => {
  dir = repository()
})

const only = async (trees: Worktrees, project: string) => {
  const listed = await trees.of(project)
  expect(listed).toHaveLength(1)
  return listed[0]!.worktrees
}

describe('one repository', () => {
  test('its main checkout, its linked ones, what each has checked out, locked and gone', async () => {
    const inside = join(dir, '.claude/worktrees/one')
    const outside = join(root, 'out side ä')
    const detached = join(root, `detached-${made}`)
    const gone = join(root, `gone-${made}`)
    git(dir, 'worktree', 'add', '-q', '-b', 'feat/one', inside)
    git(dir, 'worktree', 'add', '-q', '-b', 'feat/two', outside)
    git(dir, 'worktree', 'add', '-q', '--detach', detached)
    git(dir, 'worktree', 'add', '-q', '-b', 'old', gone)
    git(dir, 'worktree', 'lock', '--reason', 'a disk\nthat is away', outside)
    git(dir, 'worktree', 'lock', detached)
    rmSync(gone, { recursive: true })
    const all = await only(new Worktrees(), dir)
    const head = git(dir, 'rev-parse', 'HEAD').trim()
    expect(all!.map(({ folder, main, branch, locked, gone }) => ({ folder, main, branch, locked, gone }))).toEqual([
      { folder: dir, main: true, branch: 'main', locked: null, gone: false },
      { folder: inside, main: false, branch: 'feat/one', locked: null, gone: false },
      { folder: detached, main: false, branch: null, locked: '', gone: false },
      { folder: gone, main: false, branch: 'old', locked: null, gone: true },
      { folder: outside, main: false, branch: 'feat/two', locked: 'a disk\nthat is away', gone: false },
    ].sort((a, b) => all!.findIndex((one) => one.folder === a.folder) - all!.findIndex((one) => one.folder === b.folder)))
    expect(all!.find((one) => one.folder === detached)?.head).toBe(head)
  })

  test('a folder whose name holds a newline that spells another record is one folder', async () => {
    const hostile = join(root, `x\nworktree ${root}/fake\nbranch refs/heads/fake`)
    mkdirSync(join(hostile, '..'), { recursive: true })
    git(dir, 'worktree', 'add', '-q', '-b', 'odd', hostile)
    const all = await only(new Worktrees(), dir)
    expect(all!.map((one) => one.branch)).toEqual(['main', 'odd'])
    expect(all!.some((one) => one.branch === 'fake')).toBe(false)
    expect(all![1]!.gone).toBe(false)
  })

  test('is asked again only when the list is another: a branch, a lock, one made, moved or removed', async () => {
    const { run, asked } = counted()
    const trees = new Worktrees(run)
    const one = join(root, `kept-${made}`)
    git(dir, 'worktree', 'add', '-q', '-b', 'kept', one)
    await trees.of(dir)
    for (let i = 0; i < 5; i++) await trees.of(dir)
    expect(asked).toHaveLength(1)
    /* Work in one changes nothing of the list. */
    writeFileSync(join(one, 'a.md'), 'changed\n')
    git(one, 'commit', '-qam', 'work')
    await trees.of(dir)
    expect(asked).toHaveLength(1)

    git(one, 'checkout', '-q', '-b', 'other')
    expect((await only(trees, dir))![1]!.branch).toBe('other')
    git(dir, 'worktree', 'lock', one)
    expect((await only(trees, dir))![1]!.locked).toBe('')
    git(dir, 'worktree', 'unlock', one)
    expect((await only(trees, dir))![1]!.locked).toBe(null)
    git(dir, 'worktree', 'move', one, `${one}-moved`)
    expect((await only(trees, dir))![1]!.folder).toBe(`${one}-moved`)
    git(dir, 'checkout', '-q', '-b', 'mine')
    expect((await only(trees, dir))![0]!.branch).toBe('mine')
    expect(asked).toHaveLength(6)
    /* A folder taken away by hand, and put back, with nothing asked. */
    renameSync(`${one}-moved`, `${one}-away`)
    expect((await only(trees, dir))![1]!.gone).toBe(true)
    renameSync(`${one}-away`, `${one}-moved`)
    expect((await only(trees, dir))![1]!.gone).toBe(false)
    expect(asked).toHaveLength(6)
    git(dir, 'worktree', 'remove', `${one}-moved`)
    expect(await only(trees, dir)).toHaveLength(1)
  })

  test('nothing of it is written, and no hook or file monitor of it is started', async () => {
    const ran = join(root, `ran-${made}`)
    const script = join(root, `script-${made}.sh`)
    writeFileSync(script, `#!/bin/sh\ntouch '${ran}'\n`, { mode: 0o755 })
    git(dir, 'config', 'core.fsmonitor', script)
    const hooks = join(dir, '.git/hooks')
    mkdirSync(hooks, { recursive: true })
    for (const hook of ['post-checkout', 'post-index-change', 'reference-transaction']) writeFileSync(join(hooks, hook), readFileSync(script), { mode: 0o755 })
    const files = () => readdirSync(join(dir, '.git'), { recursive: true, encoding: 'utf8' }).sort().map((name) => `${name} ${statSync(join(dir, '.git', name)).mtimeMs}`)
    const before = files()
    const { run, asked } = counted()
    await new Worktrees(run).of(dir)
    expect(files()).toEqual(before)
    expect(existsSync(ran)).toBe(false)
    expect(asked[0]!.slice(0, 5)).toEqual(['git', '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false'])
  })
})

describe('which repositories', () => {
  test('none: a folder with no git', async () => {
    const plain = join(root, 'plain')
    mkdirSync(join(plain, 'chapters'), { recursive: true })
    const { run, asked } = counted()
    expect(await new Worktrees(run).of(plain)).toEqual([])
    expect(await new Worktrees(run).of(join(root, 'not-there'))).toEqual([])
    expect(asked).toEqual([])
  })

  test('the ones directly in the project, once each whatever is checked out beside them; not a link, not one deeper', async () => {
    const project = join(root, `many-${made}`)
    mkdirSync(join(project, 'deep'), { recursive: true })
    const a = repository(join(project, 'a'))
    repository(join(project, 'b'))
    repository(join(project, 'deep', 'c'))
    const away = repository()
    symlinkSync(away, join(project, 'link'))
    git(a, 'worktree', 'add', '-q', '-b', 'beside', join(project, 'a-beside'))
    const found = await repositoriesOf(project)
    expect(found.map((one) => one.name).sort()).toEqual(['a', 'b'])
    const listed = await new Worktrees().of(project)
    expect(listed.map(({ worktrees }) => worktrees!.length).sort()).toEqual([1, 2])
  })

  test('a folder inside a repository, and a linked worktree: the repository they are of', async () => {
    const thesis = join(dir, 'drafts/thesis')
    mkdirSync(thesis, { recursive: true })
    expect(await repositoriesOf(thesis)).toEqual([{ name: dir.split('/').pop()!, folder: thesis, common: join(dir, '.git') }])
    const tree = join(root, `linked-${made}`)
    git(dir, 'worktree', 'add', '-q', '-b', 'linked', tree)
    expect((await repositoriesOf(tree))[0]!.common).toBe(join(dir, '.git'))
    expect(await only(new Worktrees(), tree)).toHaveLength(2)
  })

  test('a .git file that says nothing, or names a folder that is not there, is no repository', async () => {
    const broken = join(root, `broken-${made}`)
    mkdirSync(broken)
    writeFileSync(join(broken, '.git'), 'gitdir: /nowhere/at/all\n')
    expect(await repositoriesOf(broken)).toEqual([])
    writeFileSync(join(broken, '.git'), 'hello\n')
    expect(await repositoriesOf(broken)).toEqual([])
  })
})

describe('git that does not answer', () => {
  test('not installed: not known, which is not "none"; asked again only after a while or when the list is another', async () => {
    let now = 1_000
    let asked = 0
    const trees = new Worktrees(
      async () => {
        asked += 1
        return { ok: false, why: 'git could not be run' }
      },
      () => now,
    )
    expect(await only(trees, dir)).toBeNull()
    await trees.of(dir)
    expect(asked).toBe(1)
    now += FAILED_MS
    await trees.of(dir)
    expect(asked).toBe(2)
    git(dir, 'worktree', 'add', '-q', '-b', 'new', join(root, `new-${made}`))
    await trees.of(dir)
    expect(asked).toBe(3)
  })

  test('slow: given up on, and looks at once are one question', async () => {
    let asked = 0
    const trees = new Worktrees(
      () => {
        asked += 1
        return new Promise<Ran>(() => {})
      },
      Date.now,
      50,
    )
    const began = performance.now()
    const all = await Promise.all([trees.of(dir), trees.of(dir), trees.of(dir)])
    expect(performance.now() - began).toBeLessThan(5_000)
    expect(all.map((listed) => listed[0]!.worktrees)).toEqual([null, null, null])
    expect(asked).toBe(1)
  })

  test('what is not a list is none', () => {
    expect(parseWorktrees('')).toEqual([])
    expect(parseWorktrees('fatal: something\0\0')).toEqual([])
  })
})
