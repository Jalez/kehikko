import { afterAll, describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { checkoutName, checkoutNames, containerOf, isSynced, linksOf, NAME_MAX, onAnotherDisk, placeProblem, roomAt, wayTo } from '../server/git/checkoutPlace.ts'
import { branchNameProblem } from '../server/git/baseBranch.ts'
import { freeBranch, nextBranch } from '../server/git/ownCheckout.ts'
import { ago, baseSaid } from '../src/shared/spaceCheckout.ts'

/*
 * What a space's worktree is called and where it goes (`server/git/checkoutPlace.ts`), and whether a folder
 * and its repository point at each other: read, with nothing written.
 */

const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'kehikko-place-')))
afterAll(() => rmSync(root, { recursive: true, force: true }))

/** Text by its code points: what is not seen, or is seen as another, stands here as numbers. */
const chars = (...points: number[]): string => String.fromCodePoint(...points)

let made = 0
const fresh = (): string => {
  const dir = join(root, `at-${made++}`)
  mkdirSync(dir)
  return dir
}
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-C', cwd, '-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { stdio: 'pipe', encoding: 'utf8' })
function repository(dir: string): string {
  mkdirSync(dir, { recursive: true })
  execFileSync('git', ['init', '-q', '-b', 'main', dir])
  writeFileSync(join(dir, 'a.md'), 'a\n')
  git(dir, 'add', '.')
  git(dir, 'commit', '-q', '-m', 'first')
  return dir
}

describe('what it is called', () => {
  test('the ids of the space’s path, one folder however deep', () => {
    expect(checkoutName(['auth'])).toBe('auth')
    expect(checkoutName(['auth', 'login', 'errors'])).toBe('auth--login--errors')
    expect(checkoutNames(['auth'])).toEqual(['auth', 'auth-2', 'auth-3', 'auth-4', 'auth-5', 'auth-6', 'auth-7', 'auth-8', 'auth-9'])
  })

  test('whatever a path holds, the name is one part of a path in a-z0-9-, within its length, that no system takes for a device, and a branch git takes', () => {
    const deep = Array.from({ length: 32 }, (_one, i) => `${'x'.repeat(79)}${i % 10}`)
    const hostile = [
      ['..'], ['.'], ['.git'], ['-rf'], ['--force'], ['-'], ['a/../../b'], ['a', '..', 'b'], ['con'], ['nul'], ['com1'], ['lpt9'], ['AUX'], ['HEAD'], ['@'], ['a.lock'], ['trailing.'], ['~'], ['a b'], ['a\nb'], ['a\u0000b'],
      [chars(0x202e, 0x65)], [chars(0x65, 0x301)], ['İ'], ['é'], ['é'], ['🐝'], ['имя'], ['$(touch x)'], ['`x`'], ['a;b'], ['a:b'], ['a\\b'], ['%2e%2e'], ['refs', 'heads'], [''], ['', ''], deep, ['x'.repeat(500)],
    ]
    for (const path of hostile) {
      for (const name of checkoutNames(path)) {
        expect([path, name]).toEqual([path, expect.stringMatching(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/)])
        expect(name.length).toBeLessThanOrEqual(NAME_MAX + 2)
        expect(name).not.toMatch(/^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/)
        expect(branchNameProblem(`space/${name}`)).toBeNull()
      }
    }
  })

  test('two paths that are not one are two names, where one of them was respelled or cut; and one name where case does not matter is one path', () => {
    const paths = [['a b'], ['a-b'], ['a_b'], ['A-b'], ['é'], ['é'], ['è'], [`${'x'.repeat(100)}1`], [`${'x'.repeat(100)}2`], ['..'], ['.'], ['con'], ['space-con']]
    const names = paths.map(checkoutName)
    expect(new Set(names.map((name) => name.toLowerCase())).size).toBe(paths.length)
    /* Two that join to the same: told apart by the rows (`spaceCheckout.ts`), since neither is respelled. */
    expect(checkoutName(['a', 'b'])).toBe(checkoutName(['a--b']))
  })
})

describe('where it goes', () => {
  test('beside the repository', () => {
    const dir = repository(join(fresh(), 'site'))
    expect(containerOf(dir)).toEqual({ container: `${dir}-worktrees.noindex`, above: join(dir, '..'), legacy: `${dir}-worktrees` })
    expect(placeProblem(dir)).toBeNull()
    expect(existsSync(`${dir}-worktrees.noindex`)).toBe(false)
  })

  test('outside every working tree it is in: a repository in a repository in a repository, and one held by a .git file', () => {
    const at = fresh()
    const outer = repository(join(at, 'outer'))
    const middle = repository(join(outer, 'packages/middle'))
    const inner = repository(join(middle, 'vendor/deep/inner'))
    expect(containerOf(inner).container).toBe(join(at, 'inner-worktrees.noindex'))
    expect(containerOf(middle).container).toBe(join(at, 'middle-worktrees.noindex'))
    const linked = join(fresh(), 'linked')
    git(outer, 'worktree', 'add', '-q', '-b', 'linked', linked)
    const within = repository(join(linked, 'sub'))
    expect(containerOf(within).container).toBe(join(linked, '..', 'sub-worktrees.noindex'))
  })

  test('refused in words, with nothing made: a link on the way, a file, a folder that is a checkout itself, one that may not be written', () => {
    const said = (prepare: (container: string, at: string) => void): string | null => {
      const at = fresh()
      const dir = repository(join(at, 'site'))
      prepare(`${dir}-worktrees.noindex`, at)
      return placeProblem(dir)
    }
    expect(said((container, at) => (mkdirSync(join(at, 'away')), symlinkSync(join(at, 'away'), container)))).toContain('goes through a link')
    expect(said((container) => writeFileSync(container, ''))).toContain('is not a folder')
    expect(said((container) => repository(container))).toContain('is a git checkout itself')
    expect(said((container) => mkdirSync(container))).toBeNull()
    const locked: string[] = []
    expect(said((container) => (mkdirSync(container), chmodSync(container, 0o500), locked.push(container)))).toContain(`Kehikot may not write in ${locked[0]}`)
    expect(said((_container, at) => (chmodSync(at, 0o500), locked.push(at)))).toContain(`Kehikot may not write in ${locked[1]}`)
    for (const path of locked) chmodSync(path, 0o700)
    expect(placeProblem('/')).toContain('whole disk')
  })

  test('every step of the way is looked at itself', () => {
    const at = fresh()
    mkdirSync(join(at, 'real/inside'), { recursive: true })
    symlinkSync(join(at, 'real'), join(at, 'link'))
    writeFileSync(join(at, 'file'), '')
    expect(wayTo(join(at, 'real/inside'))).toEqual({ ok: true })
    expect(wayTo(join(at, 'link/inside'))).toEqual({ ok: false, reason: 'link', at: join(at, 'link') })
    expect(wayTo(join(at, 'real/none/more'))).toEqual({ ok: false, reason: 'missing', at: join(at, 'real/none') })
    expect(wayTo(join(at, 'file/more'))).toEqual({ ok: false, reason: 'not-a-folder', at: join(at, 'file') })
  })

  test('a folder a cloud service copies, another disk, and the room there', () => {
    const home = fresh()
    expect(isSynced(join(home, 'Library/Mobile Documents/com~apple~CloudDocs/p'), home)).toBe(true)
    expect(isSynced(join(home, 'Library/CloudStorage/Some/p'), home)).toBe(true)
    expect(isSynced(join(home, 'Documents/p'), home)).toBe(false)
    mkdirSync(join(home, 'Library/Mobile Documents/com~apple~CloudDocs/Documents'), { recursive: true })
    expect(isSynced(join(home, 'Documents/p'), home)).toBe(true)
    expect(isSynced(join(home, 'Desktop/p'), home)).toBe(false)
    expect(isSynced(join(home, 'Projects/p'), home)).toBe(false)
    expect(onAnotherDisk(home, root)).toBe(false)
    expect(onAnotherDisk(home, '/dev')).toBe(true)
    expect(onAnotherDisk(home, join(home, 'none'))).toBe(false)
    expect(roomAt(home)!).toBeGreaterThan(0)
    expect(roomAt(join(home, 'none'))).toBeNull()
  })
})

describe('a folder and its repository, pointing at each other', () => {
  function linked() {
    const at = fresh()
    const dir = repository(join(at, 'site'))
    const tree = join(at, 'tree')
    git(dir, 'worktree', 'add', '-q', '-b', 'b', tree)
    return { at, dir, tree, common: join(dir, '.git') }
  }

  test('both ways', () => {
    const { tree, common } = linked()
    expect(linksOf(tree, common)).toEqual({ ok: true, entry: join(common, 'worktrees/tree') })
  })

  test('with relative paths, as git writes them when it is told to', () => {
    const { tree, common, dir } = linked()
    writeFileSync(join(tree, '.git'), 'gitdir: ../site/.git/worktrees/tree\n')
    writeFileSync(join(common, 'worktrees/tree/gitdir'), '../../../../tree/.git\n')
    expect(linksOf(tree, join(dir, '.git')).ok).toBe(true)
  })

  test('anything else is said for what it is', () => {
    const reason = (change: (one: ReturnType<typeof linked>) => string | void): unknown => {
      const one = linked()
      const folder = change(one) ?? one.tree
      const said = linksOf(folder, one.common)
      return said.ok ? 'ok' : said.reason
    }
    expect(reason(({ tree }) => rmSync(tree, { recursive: true }))).toBe('gone')
    expect(reason(({ tree }) => rmSync(join(tree, '.git')))).toBe('no-git')
    expect(reason(({ tree }) => writeFileSync(join(tree, '.git'), 'hello\n'))).toBe('not-a-worktree')
    expect(reason(({ tree }) => (rmSync(join(tree, '.git')), repository(tree), undefined))).toBe('not-a-worktree')
    expect(reason(({ at, tree }) => (symlinkSync(tree, join(at, 'link')), join(at, 'link')))).toBe('link')
    expect(reason(({ dir }) => dir)).toBe('not-a-worktree')
    const other = linked()
    expect(reason(() => other.tree)).toBe('elsewhere')
    /* The entry says another folder that is there: somebody's copy of this one's .git file. */
    expect(reason(({ at, tree }) => (mkdirSync(join(at, 'copy')), writeFileSync(join(at, 'copy/.git'), `gitdir: ${join(at, 'site/.git/worktrees/tree')}\n`), tree && join(at, 'copy')))).toBe('broken')
    expect(reason(({ common }) => rmSync(join(common, 'worktrees/tree/commondir')))).toBe('broken')
    expect(reason(({ common }) => rmSync(join(common, 'worktrees/tree/HEAD')))).toBe('broken')
    expect(reason(({ common }) => rmSync(join(common, 'worktrees/tree/gitdir')))).toBe('broken')
    expect(reason(({ tree }) => writeFileSync(join(tree, '.git'), 'gitdir: /nowhere/at/all\n'))).toBe('broken')
    expect(reason(({ tree }) => writeFileSync(join(tree, '.git'), 'gitdir: /nowhere/.git/worktrees/other\n'))).toBe('broken')
  })

  test('the repository was moved, or the folder was: which entry, and where it says the folder is', () => {
    const one = linked()
    execFileSync('mv', [one.dir, join(one.at, 'moved')])
    const entry = join(one.at, 'moved/.git/worktrees/tree')
    expect(linksOf(one.tree, join(one.at, 'moved/.git'))).toEqual({ ok: false, reason: 'moved', entry, said: join(one.tree, '.git') })
    const two = linked()
    execFileSync('mv', [two.tree, join(two.at, 'elsewhere')])
    expect(linksOf(join(two.at, 'elsewhere'), two.common)).toEqual({ ok: false, reason: 'moved', entry: join(two.common, 'worktrees/tree'), said: join(two.tree, '.git') })
  })
})

describe('its branch', () => {
  const names = ['auth', 'auth-2', 'auth-3']
  test('the first that is nobody’s, whatever its case, and that git can hold beside what is there', () => {
    expect(freeBranch(names, new Set())).toBe('space/auth')
    expect(freeBranch(names, new Set(['space/auth']))).toBe('space/auth-2')
    expect(freeBranch(names, new Set(['space/auth', 'space/auth-2/x']))).toBe('space/auth-3')
    /* A branch called `space` takes the whole of `space/`. */
    expect(freeBranch(names, new Set(['space']))).toBe('space-auth')
    expect(freeBranch(names, new Set([...names.flatMap((name) => [`space/${name}`, `space-${name}`])]))).toBeNull()
  })
})

describe('in words', () => {
  test('how old what it starts from is', () => {
    expect([30_000, 60_000, 3_600_000, 3 * 86_400_000, -5].map((ms) => ago(1e12 - ms, 1e12))).toEqual(['less than a minute ago', '1 minute ago', '1 hour ago', '3 days ago', 'less than a minute ago'])
    const base = { branch: 'main', of: 'origin' as const, commit: 'abcdef0123', fetchedAt: 1e12 - 7_200_000 }
    expect(baseSaid(base, 1e12)).toBe('It starts from main (abcdef0) as last fetched, 2 hours ago. Nothing was fetched for it.')
    expect(baseSaid({ ...base, fetchedAt: null }, 1e12)).toContain('when that was is not known')
    expect(baseSaid({ ...base, of: 'here' }, 1e12)).toContain('as it is on this computer')
    expect(baseSaid({ ...base, of: 'parent', branch: 'space/auth' }, 1e12)).toBe('It starts from space/auth (abcdef0), the branch of the space above.')
  })
})

test('a space’s next branch counts on from its last, past what is taken; a last one of another name is no number of its', () => {
  const none = new Set<string>()
  expect(nextBranch('auth', null, none)).toBe('space/auth')
  expect(nextBranch('auth', 'space/auth', none)).toBe('space/auth-2')
  expect(nextBranch('auth', 'space/auth-9', none)).toBe('space/auth-10')
  expect(nextBranch('auth', 'space/auth-2', new Set(['space/auth-3', 'space/auth-4/x']))).toBe('space/auth-5')
  expect(nextBranch('auth', 'space-auth', new Set(['space']))).toBe('space-auth-2')
  /* The space was moved or renamed since: the first of its name now. */
  expect(nextBranch('auth', 'space/billing-3', none)).toBe('space/auth')
  expect(nextBranch('auth', 'space/auth--login', none)).toBe('space/auth')
  expect(nextBranch('auth', 'space/auth', new Set(Array.from({ length: 1200 }, (_one, at) => [`space/auth-${at}`, `space-auth-${at}`]).flat()))).toBeNull()
})
