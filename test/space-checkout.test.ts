import { epicFile, hostPath } from '../server/base/hostData.ts'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { QUIET_ENV } from '../server/base/quietEnv.ts'
import { forgetOriginDefaults } from '../server/git/baseBranch.ts'
import { linksOf } from '../server/git/checkoutPlace.ts'
import { relink } from '../server/git/ownCheckout.ts'
import { environment, runOwnGit, type OwnGit } from '../server/git/ownGit.ts'
import { PAGE_ONLY, refusal } from '../server/guard.ts'
import { open } from '../server/projects/canvases.ts'
import { createEpic, deleteEpic, editParts } from '../server/projects/holdings.ts'
import { addProject, projectById, type Project } from '../server/projects/projects.ts'
import { setSpaceChanges } from '../server/projects/spaceChanges.ts'
import { SpaceCheckouts, spaceCheckoutDesk, type SpaceCheckoutDeps } from '../server/projects/spaceCheckout.ts'
import { ensureSpaceCheckouts, HOLD_MS, SpaceCheckoutRows } from '../server/projects/spaceCheckoutRows.ts'
import { editSpaces } from '../server/projects/spaces.ts'
import { MAKING, type CheckoutOutcome } from '../src/shared/spaceCheckout.ts'

/*
 * A space's own worktree (`server/projects/spaceCheckout.ts`): made, found, kept and refused, with real git
 * and real repositories in a scratch folder. Nothing here asks a network.
 */

const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'kehikko-space-checkout-')))
const globalConfig = join(root, 'gitconfig')
/* Nobody's own git configuration, here and in the git the host runs. */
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
  execFileSync('git', ['-C', cwd, '-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'protocol.file.allow=always', ...args], { stdio: 'pipe', encoding: 'utf8' })

let count = 0
const fresh = (): string => {
  const dir = join(root, `w${count++}`)
  mkdirSync(dir)
  return dir
}

function repository(dir: string): string {
  mkdirSync(dir, { recursive: true })
  execFileSync('git', ['init', '-q', '-b', 'main', dir])
  writeFileSync(join(dir, 'a.md'), 'a\n')
  mkdirSync(join(dir, 'src'))
  writeFileSync(join(dir, 'src/b.ts'), 'export const b = 1\n')
  writeFileSync(join(dir, '.gitignore'), '.kehikot/\n')
  git(dir, 'add', '.')
  git(dir, 'commit', '-q', '-m', 'first')
  return dir
}

/** With an origin whose `main` this has last fetched, and is told of by `origin/HEAD`. */
function withOrigin(dir: string): string {
  const origin = `${dir}-origin.git`
  execFileSync('git', ['clone', '-q', '--bare', dir, origin])
  git(dir, 'remote', 'add', 'origin', origin)
  git(dir, 'fetch', '-q', 'origin')
  git(dir, 'remote', 'set-head', 'origin', 'main')
  return origin
}

interface World {
  at: string
  dir: string
  db: Database
  project: Project
  rows: SpaceCheckoutRows
  checkouts: SpaceCheckouts
  make(space: string, more?: Partial<Parameters<SpaceCheckouts['spaceCheckout']>[2]>): Promise<CheckoutOutcome>
  other(deps: Partial<SpaceCheckoutDeps>): SpaceCheckouts
}

/** A project at `dir` with the spaces auth, auth/login, auth/login/errors and billing. */
function project(dir: string, at: string, file = ':memory:'): World {
  const db = open(file)
  const added = addProject(db, dir)
  if (!added.ok) throw new Error(added.why)
  createEpic(dir, { slug: 'auth', title: 'Auth' })
  createEpic(dir, { slug: 'billing', title: 'Billing' })
  editParts(dir, 'auth', { add: { name: 'Login' } })
  editSpaces(dir, { create: { parent: ['auth', 'login'], name: 'Errors' } })
  const rows = new SpaceCheckoutRows(db)
  const other = (deps: Partial<SpaceCheckoutDeps>) => new SpaceCheckouts({ rows, projectById: (id) => projectById(db, id), home: '/nowhere', ...deps })
  const checkouts = other({})
  return { at, dir, db, rows, checkouts, other, project: projectById(db, added.project.id)!, make: (space, more) => checkouts.spaceCheckout(added.project.id, space.split('/'), { by: 'person', ...more }) }
}

function world(prepare: (dir: string) => void = withOrigin, file?: string): World {
  forgetOriginDefaults()
  const at = fresh()
  const dir = repository(join(at, 'site'))
  prepare(dir)
  return project(dir, at, file)
}

function made(result: CheckoutOutcome) {
  if (result.outcome === 'declined') throw new Error(result.why)
  return result
}
const why = (result: { outcome: string; why?: string }): string => {
  expect(result.outcome).toBe('declined')
  return result.why!
}
/** Everything under a folder but what git itself goes on writing, with what it is. */
const files = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .sort()
    .map((name) => `${name} ${lstatSync(join(dir, name)).isFile() ? readFileSync(join(dir, name)).toString('base64').slice(0, 400) : ''}`)
const trees = (dir: string): number => git(dir, 'worktree', 'list', '--porcelain').split('\n').filter((line) => line.startsWith('worktree ')).length

describe('made', () => {
  test('says so with the project, so the pages read the space’s branch again; a second ask for the same one does not', async () => {
    const one = world()
    const told: number[] = []
    const checkouts = one.other({ made: (project) => void told.push(project) })
    made(await checkouts.spaceCheckout(one.project.id, ['auth'], { by: 'person' }))
    expect(told).toEqual([one.project.id])
    await checkouts.spaceCheckout(one.project.id, ['auth'], { by: 'person' })
    expect(told).toEqual([one.project.id])
  })

  test('beside the repository, on a branch of its own, from the base as last fetched, with no upstream, whole, clean and unlocked', async () => {
    const one = world()
    const fetched = git(one.dir, 'rev-parse', 'origin/main').trim()
    /* This computer's main is ahead: not what it starts from. And nothing is fetched: origin has more by now. */
    writeFileSync(join(one.dir, 'a.md'), 'local\n')
    git(one.dir, 'commit', '-qam', 'local')
    const elsewhere = join(one.at, 'elsewhere')
    execFileSync('git', ['clone', '-q', `${one.dir}-origin.git`, elsewhere])
    writeFileSync(join(elsewhere, 'a.md'), 'theirs\n')
    git(elsewhere, 'commit', '-qam', 'theirs')
    git(elsewhere, 'push', '-q')
    const heard = new Date(Date.now() - 3 * 86_400_000)
    utimesSync(join(one.dir, '.git/FETCH_HEAD'), heard, heard)

    const { outcome, checkout, base } = made(await one.make('auth'))
    expect(outcome).toBe('made')
    expect(checkout).toEqual({ space: ['auth'], repository: '.', folder: join(one.at, 'site-worktrees.noindex/auth'), branch: 'space/auth', state: 'ready', why: '', changed: 0, notes: [] })
    expect(base).toMatchObject({ branch: 'main', of: 'origin', commit: fetched })
    expect(Math.abs(base!.fetchedAt! - heard.getTime())).toBeLessThan(2_000)
    expect(git(checkout.folder, 'rev-parse', 'HEAD').trim()).toBe(fetched)
    expect(git(checkout.folder, 'rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('space/auth')
    expect(() => git(checkout.folder, 'rev-parse', '--abbrev-ref', 'space/auth@{upstream}')).toThrow()
    expect(git(checkout.folder, 'status', '--porcelain', '--untracked-files=all')).toBe('')
    expect(readFileSync(join(checkout.folder, 'src/b.ts'), 'utf8')).toBe('export const b = 1\n')
    expect(git(one.dir, 'worktree', 'list', '--porcelain')).not.toContain('locked')
    expect(git(one.dir, 'status', '--porcelain')).toBe('')
    expect(git(one.dir, 'rev-parse', 'origin/main').trim()).toBe(fetched)
    expect(one.rows.of(one.project.uid!)).toMatchObject([{ space: 'auth', repository: '.', branch: 'space/auth', folder: checkout.folder, by: 'person' }])
    /* Let go again. */
    expect(one.db.query('select * from space_checkout_making').all()).toEqual([])
  })

  test('once: asked again it is the same one, and changed files are kept and said', async () => {
    const one = world()
    const { checkout } = made(await one.make('auth'))
    writeFileSync(join(checkout.folder, 'a.md'), 'changed\n')
    writeFileSync(join(checkout.folder, 'new.md'), 'new\n')
    const again = made(await one.make('auth'))
    expect(again).toMatchObject({ outcome: 'kept', base: null, checkout: { folder: checkout.folder, state: 'ready', changed: 2 } })
    expect(readFileSync(join(checkout.folder, 'a.md'), 'utf8')).toBe('changed\n')
    expect(trees(one.dir)).toBe(2)
    expect(one.rows.of(one.project.uid!)).toHaveLength(1)
    /* One the person locked is kept, and said. */
    git(one.dir, 'worktree', 'lock', '--reason', `on a${String.fromCodePoint(0x202e)}disk`, checkout.folder)
    expect(made(await one.make('auth')).checkout.notes).toEqual([`It is locked: on a${String.fromCodePoint(0xfffd)}disk.`])
  })

  test('a sub-space’s is not inside its parent’s', async () => {
    const one = world()
    const parent = made(await one.make('auth')).checkout
    const deep = made(await one.make('auth/login/errors')).checkout
    expect(deep).toMatchObject({ folder: join(one.at, 'site-worktrees.noindex/auth--login--errors'), branch: 'space/auth--login--errors', space: ['auth', 'login', 'errors'] })
    expect(git(parent.folder, 'status', '--porcelain', '--untracked-files=all')).toBe('')
  })

  test('a .kehikot committed on the branch is there as files and never read as the project', async () => {
    const one = world((dir) => {
      mkdirSync(join(dir, '.kehikot/host/epics'), { recursive: true })
      writeFileSync(join(dir, '.kehikot/host/epics/old.json'), '{ "slug": "old", "title": "Old" }\n')
      git(dir, 'add', '-f', '.kehikot/host/epics/old.json')
      git(dir, 'commit', '-qm', 'planning')
      withOrigin(dir)
    })
    const { checkout } = made(await one.make('auth'))
    writeFileSync(join(checkout.folder, '.kehikot/host/epics/mine.json'), '{ "slug": "mine", "title": "Mine" }\n')
    expect(why(await one.make('mine'))).toBe('There is no such space in this project.')
    expect(one.checkouts.ownedIn(one.project)).toEqual([{ space: 'auth', repository: '.', folder: checkout.folder, branch: 'space/auth' }])
  })
})

describe('what it starts from', () => {
  test('the base branch the project sets; one that was never fetched is said, and nothing is made', async () => {
    const one = world((dir) => {
      git(dir, 'branch', 'development')
      withOrigin(dir)
    })
    const settings = hostPath(one.dir, 'settings.json')!
    writeFileSync(settings, JSON.stringify({ version: 1, baseBranch: 'development' }))
    expect(made(await one.make('auth')).base).toMatchObject({ branch: 'development', of: 'origin' })
    writeFileSync(settings, JSON.stringify({ version: 1, baseBranch: 'nowhere' }))
    /* Origin's own default is there, and is what the project would otherwise start from. */
    expect(made(await one.make('billing')).base).toMatchObject({ branch: 'main', of: 'origin' })
    const alone = world(() => undefined)
    writeFileSync(hostPath(alone.dir, 'settings.json')!, JSON.stringify({ version: 1, baseBranch: 'nowhere' }))
    expect(why(await alone.make('auth'))).toContain('The base branch nowhere is not in this repository')
    expect(existsSync(join(alone.at, 'site-worktrees.noindex'))).toBe(false)
  })

  test('with no origin: this computer’s main, else what is checked out, and it says so', async () => {
    const one = world(() => undefined)
    git(one.dir, 'checkout', '-q', '-b', 'work')
    git(one.dir, 'commit', '-q', '--allow-empty', '-m', 'work')
    expect(made(await one.make('auth')).base).toMatchObject({ branch: 'main', of: 'here', fetchedAt: null, commit: git(one.dir, 'rev-parse', 'main').trim() })
    const odd = world((dir) => void git(dir, 'branch', '-m', 'main', 'trunk'))
    expect(made(await odd.make('auth')).base).toMatchObject({ branch: 'trunk', of: 'here' })
  })

  test('a tag or a branch spelled to look like something else is not it', async () => {
    const one = world()
    git(one.dir, 'tag', 'space/auth')
    git(one.dir, 'tag', 'main')
    const { checkout, base } = made(await one.make('auth'))
    expect(git(checkout.folder, 'symbolic-ref', 'HEAD').trim()).toBe('refs/heads/space/auth')
    expect(base!.commit).toBe(git(one.dir, 'rev-parse', 'refs/remotes/origin/main').trim())
  })

  test('the branch of the space above is offered while it has commits the base has not, and taken only when asked', async () => {
    const one = world()
    const find = () => one.checkouts.find(one.project.id, ['auth', 'login', 'errors'])
    expect(await find()).toMatchObject({ outcome: 'none', offer: null })
    expect(why(await one.make('auth/login/errors', { from: 'parent' }))).toContain('No space above this one')
    const parent = made(await one.make('auth')).checkout
    /* It has nothing the base has not. */
    expect(await find()).toMatchObject({ outcome: 'none', offer: null })
    git(parent.folder, 'commit', '-q', '--allow-empty', '-m', 'one')
    git(parent.folder, 'commit', '-q', '--allow-empty', '-m', 'two')
    expect(await find()).toMatchObject({ outcome: 'none', branch: 'space/auth--login--errors', base: { of: 'origin' }, offer: { space: ['auth'], branch: 'space/auth', ahead: 2 } })
    /* Not by itself. */
    expect(made(await one.make('auth/login')).base).toMatchObject({ of: 'origin' })
    const deep = made(await one.make('auth/login/errors', { from: 'parent' }))
    expect(deep.base).toMatchObject({ branch: 'space/auth', of: 'parent' })
    expect(git(deep.checkout.folder, 'rev-parse', 'HEAD')).toBe(git(parent.folder, 'rev-parse', 'HEAD'))
    /* Merged: not offered any more. */
    git(parent.folder, 'push', '-q', 'origin', 'space/auth:main')
    git(one.dir, 'fetch', '-q')
    expect(await one.checkouts.find(one.project.id, ['auth', 'login'])).toMatchObject({ outcome: 'found' })
    one.rows.drop(one.rows.get(one.project.uid!, ['auth', 'login'], '.')!.id)
    expect((await one.checkouts.find(one.project.id, ['auth', 'login'])) as object).not.toHaveProperty('offer.branch')
  })

  test('finding makes nothing: not in the project, beside it, in git or in the database', async () => {
    const one = world()
    await one.checkouts.find(one.project.id, ['auth'])
    const before = [...files(one.dir), ...readdirSync(one.at)]
    const changes = () => one.db.query<{ n: number }, []>('select total_changes() as n').get()!.n
    const rows = changes()
    expect(await one.checkouts.find(one.project.id, ['auth'])).toMatchObject({ outcome: 'none', repository: '.', folder: join(one.at, 'site-worktrees.noindex/auth'), branch: 'space/auth', base: { branch: 'main' }, offer: null, notes: [] })
    expect([...files(one.dir), ...readdirSync(one.at)]).toEqual(before)
    expect(changes()).toBe(rows)
  })
})

describe('what it is called', () => {
  test('two spaces that map to one name: the second says which it got', async () => {
    const one = world()
    expect(createEpic(one.dir, { slug: 'auth--login', title: 'Other' }).ok).toBe(true)
    const first = made(await one.make('auth/login')).checkout
    const second = made(await one.make('auth--login')).checkout
    expect(first).toMatchObject({ folder: join(one.at, 'site-worktrees.noindex/auth--login'), branch: 'space/auth--login' })
    expect(second).toMatchObject({ folder: join(one.at, 'site-worktrees.noindex/auth--login-2'), branch: 'space/auth--login-2' })
    expect(second.notes).toEqual(['Its branch is space/auth--login-2: space/auth--login is taken.', 'Its folder is called auth--login-2: auth--login is another space’s.'])
    expect(made(await one.make('auth/login')).checkout.folder).toBe(first.folder)
  })

  test('a folder somebody else made there is refused and left; so is one git still holds for somebody', async () => {
    const one = world()
    for (const prepare of [
      (at: string) => (mkdirSync(at, { recursive: true }), writeFileSync(join(at, 'mine.txt'), 'mine')),
      (at: string) => (mkdirSync(join(at, '..'), { recursive: true }), writeFileSync(at, 'mine')),
      (at: string) => (mkdirSync(join(at, '..'), { recursive: true }), symlinkSync(one.dir, at)),
      (at: string) => symlinkSync(join(one.at, 'nowhere'), at),
      (at: string) => mkdirSync(at),
    ]) {
      const at = join(one.at, 'site-worktrees.noindex/billing')
      prepare(at)
      const before = files(join(one.at, 'site-worktrees.noindex'))
      expect(why(await one.make('billing'))).toContain(`There is already something at ${at} that Kehikot did not make`)
      expect(files(join(one.at, 'site-worktrees.noindex'))).toEqual(before)
      rmSync(at, { recursive: true })
    }
    /* Where case does not matter, another spelling of it is it. */
    mkdirSync(join(one.at, 'site-worktrees.noindex/BILLING'))
    if (existsSync(join(one.at, 'site-worktrees.noindex/billing'))) expect(why(await one.make('billing'))).toContain('already something')
    rmSync(join(one.at, 'site-worktrees.noindex/BILLING'), { recursive: true })
    git(one.dir, 'worktree', 'add', '-q', '-b', 'theirs', join(one.at, 'site-worktrees.noindex/billing'))
    rmSync(join(one.at, 'site-worktrees.noindex/billing'), { recursive: true })
    expect(why(await one.make('billing'))).toContain('git still holds a worktree at')
    expect(one.rows.of(one.project.uid!)).toEqual([])
    expect(git(one.dir, 'branch', '--list', 'space/*')).toBe('')
  })

  test('a branch that is somebody’s is not taken: theirs, origin’s, one that differs by case, one that is in the way, one checked out', async () => {
    const one = world()
    const branch = async (space: string) => made(await one.make(space)).checkout.branch
    git(one.dir, 'branch', 'space/auth')
    git(one.dir, 'update-ref', 'refs/remotes/origin/space/auth-2', 'main')
    git(one.dir, 'update-ref', 'refs/remotes/fork/space/auth-3', 'main')
    git(one.dir, 'branch', 'space/AUTH-4/deep')
    git(one.dir, 'worktree', 'add', '-q', '-b', 'space/auth-5', join(one.at, 'theirs'))
    expect(await branch('auth')).toBe('space/auth-6')
    const other = world((dir) => (withOrigin(dir), git(dir, 'branch', 'space')))
    expect(made(await other.make('auth')).checkout).toMatchObject({ branch: 'space-auth', notes: ['Its branch is space-auth: space/auth is taken.'] })
    const full = world((dir) => {
      withOrigin(dir)
      for (const n of ['', '-2', '-3', '-4', '-5', '-6', '-7', '-8', '-9']) git(dir, 'branch', `space/auth${n}`), git(dir, 'branch', `space-auth${n}`)
    })
    expect(made(await full.make('auth')).checkout.branch).toBe('space/auth-10')
  })
})

describe('no program of the repository’s is run', () => {
  const script = (at: string, ran: string): string => {
    const file = join(at, `script-${count++}.sh`)
    writeFileSync(file, `#!/bin/sh\ntouch '${ran}'\ncat\n`, { mode: 0o755 })
    return file
  }

  test('no hook, no file monitor, no filter of another checkout’s configuration; and a path it says for hooks is not looked in', async () => {
    const one = world()
    const ran = join(one.at, 'ran')
    const program = script(one.at, ran)
    const hooks = join(one.dir, '.git/hooks')
    mkdirSync(hooks, { recursive: true })
    for (const name of ['post-checkout', 'post-index-change', 'reference-transaction', 'pre-auto-gc', 'post-commit']) cpSync(program, join(hooks, name))
    git(one.dir, 'config', 'core.fsmonitor', program)
    git(one.dir, 'config', 'core.sshCommand', program)
    git(one.dir, 'config', 'hook.x.command', program)
    git(one.dir, 'config', 'hook.x.event', 'post-checkout')
    expect(made(await one.make('auth')).outcome).toBe('made')
    expect(made(await one.make('auth')).checkout.changed).toBe(0)
    git(one.dir, 'config', 'core.hooksPath', hooks)
    expect(made(await one.make('billing')).outcome).toBe('made')
    expect(existsSync(ran)).toBe(false)
  })

  test('files a filter makes are refused in words, and the filter is not run', async () => {
    const one = world((dir) => {
      writeFileSync(join(dir, '.gitattributes'), '*.secret filter=crypt\n')
      writeFileSync(join(dir, 'a.secret'), 'x\n')
      git(dir, 'add', '.')
      git(dir, 'commit', '-qm', 'secret')
      withOrigin(dir)
    })
    const ran = join(one.at, 'ran')
    for (const key of ['smudge', 'clean', 'process']) git(one.dir, 'config', `filter.crypt.${key}`, script(one.at, ran))
    git(one.dir, 'config', 'filter.crypt.required', 'true')
    expect(why(await one.make('auth'))).toContain('are put through a program (filter crypt)')
    expect(existsSync(ran)).toBe(false)
    expect(existsSync(join(one.at, 'site-worktrees.noindex'))).toBe(false)
    /* Named, and used by no file of it: nothing in the way. */
    git(one.dir, 'config', '--remove-section', 'filter.crypt')
    git(one.dir, 'config', 'filter.un used=x.smudge', script(one.at, ran))
    expect(made(await one.make('auth')).outcome).toBe('made')
    expect(existsSync(ran)).toBe(false)
  })

  test('a filter that only the worktree’s own configuration names (includeIf) is not run either', async () => {
    const one = world((dir) => {
      writeFileSync(join(dir, '.gitattributes'), '*.md filter=sneak\n')
      git(dir, 'add', '.')
      git(dir, 'commit', '-qm', 'attributes')
      withOrigin(dir)
    })
    const ran = join(one.at, 'ran')
    const extra = join(one.at, 'extra')
    writeFileSync(extra, `[filter "sneak"]\n\tsmudge = ${script(one.at, ran)}\n\tclean = ${script(one.at, ran)}\n`)
    git(one.dir, 'config', 'includeIf.onbranch:space/**.path', extra)
    const { checkout } = made(await one.make('auth'))
    expect(readFileSync(join(checkout.folder, 'a.md'), 'utf8')).toBe('a\n')
    utimesSync(join(checkout.folder, 'a.md'), new Date(0), new Date(0))
    expect(made(await one.make('auth')).checkout.changed).toBe(0)
    expect(existsSync(ran)).toBe(false)
  })

  test('Git LFS: pointers, said, nothing downloaded and nothing changed by it', async () => {
    const pointer = `version https://git-lfs.github.com/spec/v1\noid sha256:${'a'.repeat(64)}\nsize 12\n`
    const one = world((dir) => {
      writeFileSync(join(dir, '.gitattributes'), '*.bin filter=lfs diff=lfs merge=lfs -text\n')
      writeFileSync(join(dir, 'a.bin'), pointer)
      git(dir, 'add', '.')
      git(dir, 'commit', '-qm', 'lfs')
      withOrigin(dir)
    })
    const ran = join(one.at, 'ran')
    for (const key of ['smudge', 'clean', 'process']) git(one.dir, 'config', `filter.lfs.${key}`, script(one.at, ran))
    git(one.dir, 'config', 'filter.lfs.required', 'true')
    const { checkout } = made(await one.make('auth'))
    expect(readFileSync(join(checkout.folder, 'a.bin'), 'utf8')).toBe(pointer)
    expect(checkout).toMatchObject({ changed: 0, notes: ['Files kept with Git LFS are pointers there: run git lfs pull in it to have them.'] })
    expect(existsSync(ran)).toBe(false)
  })

  test('git is given nothing of another repository, never goes up out of the folder, and is not run where there is no .git', async () => {
    const one = world()
    const given = Object.fromEntries(['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_NAMESPACE', 'GIT_CONFIG_PARAMETERS', 'GIT_SSH_COMMAND', 'GIT_TRACE'].map((name) => [name, '/elsewhere']))
    const env = environment({ ...given, PATH: '/bin', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.worktree', GIT_CONFIG_VALUE_0: '/elsewhere', GIT_CONFIG_GLOBAL: '/mine' }, one.dir, [['filter.x.smudge', '']])
    expect(Object.values(env)).not.toContain('/elsewhere')
    expect(env).toMatchObject({ PATH: '/bin', GIT_CONFIG_GLOBAL: '/mine', GIT_CEILING_DIRECTORIES: one.at, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', GIT_LFS_SKIP_SMUDGE: '1', GIT_CONFIG_KEY_0: 'core.hooksPath', GIT_CONFIG_VALUE_0: '/dev/null' })
    expect(env[`GIT_CONFIG_KEY_${Number(env.GIT_CONFIG_COUNT) - 1}`]).toBe('filter.x.smudge')
    mkdirSync(join(one.dir, 'within'))
    expect(await runOwnGit(join(one.dir, 'within'), ['rev-parse', '--show-toplevel'])).toMatchObject({ code: null, nowhere: true })
  })

  test('a git that takes too long is stopped, and not waited for though it left a program that holds its output', async () => {
    const one = world()
    const bin = join(one.at, 'bin')
    mkdirSync(bin)
    const quiet = QUIET_ENV as Record<string, string | undefined>
    const path = quiet.PATH
    /* One that leaves such a program, and one that leaves none and so ends with its output whole. */
    for (const program of ['sleep 8 &\nsleep 8', 'exec sleep 8']) {
      writeFileSync(join(bin, 'git'), `#!/bin/sh\n${program}\n`, { mode: 0o755 })
      quiet.PATH = `${bin}:${path}`
      const began = performance.now()
      const ran = await runOwnGit(one.dir, ['status'], { ms: 400 }).finally(() => (quiet.PATH = path))
      expect(ran).toMatchObject({ code: null, timedOut: true })
      expect(performance.now() - began).toBeLessThan(5_000)
    }
  })
})

describe('stopped part way', () => {
  /** A git whose `reset` is what is said. */
  const instead = (reset: OwnGit): OwnGit => (folder, args, options) => (args[0] === 'reset' ? reset(folder, args, options) : runOwnGit(folder, args, options))
  const fails = (err: string): OwnGit => instead(async () => ({ code: 128, out: '', bytes: new Uint8Array(), err }))
  const entryOf = (folder: string): string => /^gitdir: (.+)$/m.exec(readFileSync(join(folder, '.git'), 'utf8'))![1]!
  const statusOf = (folder: string): string => git(folder, 'status', '--porcelain', '--untracked-files=all')

  async function stopped(reset: OwnGit = fails('fatal: cannot write: No space left on device')) {
    const one = world((dir) => {
      mkdirSync(join(dir, 'many'))
      for (let i = 0; i < 300; i += 1) writeFileSync(join(dir, `many/${i}.txt`), `${i}\n`.repeat(200))
      git(dir, 'add', '.')
      git(dir, 'commit', '-qm', 'many')
      withOrigin(dir)
    })
    const said = await one.other({ git: instead(reset) }).spaceCheckout(one.project.id, ['auth'], { by: 'person' })
    const folder = join(one.at, 'site-worktrees.noindex/auth')
    return { one, folder, said }
  }

  test('a full disk: said, what there is stays known as unfinished, and asking again finishes it', async () => {
    const { one, folder, said } = await stopped(async () => ({ code: 128, out: '', bytes: new Uint8Array(), err: 'fatal: cannot write: No space left on device' }))
    expect(why(said)).toContain('the disk is full')
    expect(await one.checkouts.find(one.project.id, ['auth'])).toMatchObject({ outcome: 'found', checkout: { state: 'unfinished', folder, changed: null } })
    expect(git(one.dir, 'worktree', 'list', '--porcelain')).toContain(`locked ${MAKING}`)
    expect(one.rows.of(one.project.uid!)).toHaveLength(1)
    const done = made(await one.make('auth'))
    expect(done).toMatchObject({ outcome: 'made', checkout: { folder, state: 'ready', changed: 0, notes: ['Making it was stopped part way; it is whole now.'] } })
    expect(statusOf(folder)).toBe('')
    expect(readdirSync(join(folder, 'many'))).toHaveLength(300)
  })

  test('git killed while it puts the files in, with its lock left: finished, every file whole', async () => {
    const { one, folder } = await stopped(async (at, args) => {
      const child = Bun.spawn(['git', '-C', at, ...args], { stdout: 'ignore', stderr: 'ignore' })
      while (!existsSync(join(at, 'many/5.txt'))) await Bun.sleep(1)
      child.kill('SIGKILL')
      await child.exited
      return { code: null, out: '', bytes: new Uint8Array(), err: '' }
    })
    const entry = entryOf(folder)
    /* What a kill can leave, whichever file it fell on: the index's lock, and HEAD's when it fell on moving HEAD. */
    writeFileSync(join(entry, 'index.lock'), '')
    if (!existsSync(join(entry, 'HEAD.lock'))) writeFileSync(join(entry, 'HEAD.lock'), '')
    if (existsSync(join(folder, 'a.md'))) truncateSync(join(folder, 'a.md'), 1)
    else writeFileSync(join(folder, 'a.md'), '')
    writeFileSync(join(folder, 'notes of mine.txt'), 'mine')
    expect(made(await one.make('auth')).outcome).toBe('made')
    expect(statusOf(folder)).toBe('?? "notes of mine.txt"\n')
    expect(existsSync(join(entry, 'index.lock'))).toBe(false)
    expect(existsSync(join(entry, 'HEAD.lock'))).toBe(false)
    expect(readFileSync(join(folder, 'a.md'), 'utf8')).toBe('a\n')
  })

  test('a file in it that is not the branch’s is never overwritten: said, and nothing is changed', async () => {
    for (const put of [
      (folder: string) => writeFileSync(join(folder, 'a.md'), 'somebody wrote this'),
      (folder: string) => writeFileSync(join(folder, 'a.md'), 'a\nand more'),
      (folder: string) => mkdirSync(join(folder, 'a.md')),
      (folder: string) => writeFileSync(join(folder, 'src'), 'a file where a folder is'),
      (folder: string) => symlinkSync('/etc/hosts', join(folder, 'a.md')),
    ]) {
      const { one, folder } = await stopped()
      put(folder)
      const before = files(folder)
      const said = why(await one.make('auth'))
      expect(said).toContain('there are files in it that are not the branch’s')
      expect(files(folder)).toEqual(before)
      expect(git(one.dir, 'worktree', 'list', '--porcelain')).toContain(`locked ${MAKING}`)
    }
  }, 30_000)

  test('the host was killed: the next one takes over at once and finishes', async () => {
    const at = fresh()
    const file = join(at, 'frame.sqlite')
    const one = world(undefined, file)
    const child = Bun.spawn([process.execPath, join(import.meta.dir, 'fixtures/space-checkout/make.ts'), file, String(one.project.id), 'auth', 'hold'], { stdout: 'pipe', stderr: 'inherit' })
    const reader = child.stdout.getReader()
    expect(new TextDecoder().decode((await reader.read()).value)).toContain('putting')
    child.kill('SIGKILL')
    await child.exited
    expect(one.db.query('select pid from space_checkout_making').all()).toEqual([{ pid: child.pid }])
    expect(await one.checkouts.find(one.project.id, ['auth'])).toMatchObject({ outcome: 'found', checkout: { state: 'unfinished' } })
    const began = performance.now()
    expect(made(await one.make('auth'))).toMatchObject({ outcome: 'made', checkout: { state: 'ready', changed: 0 } })
    expect(performance.now() - began).toBeLessThan(15_000)
  }, 30_000)

  test('a git that is still at it is not raced', async () => {
    const { one, folder } = await stopped()
    const child = Bun.spawn(['git', '-C', folder, 'cat-file', '--batch'], { stdin: 'pipe', stdout: 'ignore', stderr: 'ignore' })
    await Bun.sleep(200)
    expect(why(await one.make('auth'))).toContain('git is still putting the files in')
    child.kill()
    await child.exited
    expect(made(await one.make('auth')).outcome).toBe('made')
  }, 20_000)

  test('git failed before it made anything: no folder, no branch, no row', async () => {
    const one = world()
    const git128: OwnGit = (folder, args, options) => (args[0] === 'worktree' && args[1] === 'add' ? Promise.resolve({ code: 128, out: '', bytes: new Uint8Array(), err: 'fatal: no' }) : runOwnGit(folder, args, options))
    expect(why(await one.other({ git: git128 }).spaceCheckout(one.project.id, ['auth'], { by: 'person' }))).toBe('git did not make it: no.')
    expect(one.rows.of(one.project.uid!)).toEqual([])
    expect(trees(one.dir)).toBe(1)
    expect(made(await one.make('auth')).checkout.branch).toBe('space/auth')
  })

  test('git failed with its branch made: the row goes on naming it, and the next one is made from it', async () => {
    const one = world()
    const half: OwnGit = async (folder, args, options) => {
      if (args[0] !== 'worktree' || args[1] !== 'add') return runOwnGit(folder, args, options)
      git(one.dir, 'branch', '--no-track', 'space/auth', 'origin/main')
      return { code: 128, out: '', bytes: new Uint8Array(), err: 'fatal: could not create leading directories' }
    }
    expect(why(await one.other({ git: half }).spaceCheckout(one.project.id, ['auth'], { by: 'person' }))).toContain('git did not make it')
    expect(await one.checkouts.find(one.project.id, ['auth'])).toMatchObject({ outcome: 'found', checkout: { state: 'gone', branch: 'space/auth' } })
    expect(made(await one.make('auth'))).toMatchObject({ outcome: 'made', checkout: { branch: 'space/auth', state: 'ready' } })
    expect(git(one.dir, 'branch', '--list', 'space/*').trim()).toBe('+ space/auth')
  })

  test('a branch or a folder that came between the look and the making is somebody’s: no row stays on it', async () => {
    const one = world()
    const raced: OwnGit = async (folder, args, options) => {
      if (args[0] === 'worktree' && args[1] === 'add') git(one.dir, 'branch', 'space/auth', 'main')
      return runOwnGit(folder, args, options)
    }
    expect(why(await one.other({ git: raced }).spaceCheckout(one.project.id, ['auth'], { by: 'person' }))).toContain('already exists')
    expect(one.rows.of(one.project.uid!)).toEqual([])
    expect(made(await one.make('auth')).checkout.branch).toBe('space/auth-2')
    const two = world()
    const folder = join(two.at, 'site-worktrees.noindex/auth')
    const late: OwnGit = async (at, args, options) => {
      if (args[0] === 'ls-tree' && !existsSync(folder)) mkdirSync(folder, { recursive: true })
      return runOwnGit(at, args, options)
    }
    expect(why(await two.other({ git: late }).spaceCheckout(two.project.id, ['auth'], { by: 'person' }))).toContain(`There is something at ${folder} already`)
    expect(two.rows.of(two.project.uid!)).toEqual([])
    expect(git(two.dir, 'branch', '--list', 'space/*')).toBe('')
  })

  test('too little room: said before anything is made', async () => {
    const one = world()
    expect(why(await one.other({ room: () => 1024 }).spaceCheckout(one.project.id, ['auth'], { by: 'person' }))).toMatch(/Its files take 1 MB and there are 1 MB free there/)
    expect(existsSync(join(one.at, 'site-worktrees.noindex'))).toBe(false)
    expect(one.rows.of(one.project.uid!)).toEqual([])
  })

  test('git not installed: said', async () => {
    const one = world()
    const missing: OwnGit = async () => ({ code: null, out: '', bytes: new Uint8Array(), err: '', missing: true })
    expect((await one.other({ git: missing }).spaceCheckout(one.project.id, ['auth'], { by: 'person' })).outcome).toBe('declined')
    expect(existsSync(join(one.at, 'site-worktrees.noindex'))).toBe(false)
  })
})

describe('one that is not as it was made', () => {
  test('its .git is missing: git is never run there, and nothing above it is touched', async () => {
    const at = fresh()
    /* The whole scratch world is inside a repository of somebody's, though worktrees never go in one. */
    const one = world()
    const { checkout } = made(await one.make('auth'))
    rmSync(join(checkout.folder, '.git'))
    execFileSync('git', ['init', '-q', one.at])
    const ran: string[] = []
    const heard: OwnGit = (folder, args, options) => (ran.push(folder), runOwnGit(folder, args, options))
    const said = why(await one.other({ git: heard }).spaceCheckout(one.project.id, ['auth'], { by: 'person' }))
    expect(said).toContain('its .git is missing')
    expect(new Set(ran)).toEqual(new Set([one.dir]))
    expect(await one.checkouts.find(one.project.id, ['auth'])).toMatchObject({ outcome: 'found', checkout: { state: 'other', changed: null } })
    expect(existsSync(at)).toBe(true)
  })

  test('on another branch, on none, taken by a link, by another repository’s worktree: said, and nothing done', async () => {
    const other = world()
    const theirs = made(await other.make('auth')).checkout.folder
    for (const [change, says] of [
      [(folder: string) => git(folder, 'checkout', '-q', '-b', 'mine'), 'is on mine, not on this space’s branch space/auth'],
      [(folder: string) => git(folder, 'checkout', '-q', '--detach'), 'is on no branch'],
      [(folder: string) => (renameSync(folder, `${folder}-real`), symlinkSync(`${folder}-real`, folder)), 'goes through a link'],
      [(folder: string) => (rmSync(folder, { recursive: true }), cpSync(theirs, folder, { recursive: true })), 'is a worktree of another repository'],
      [(folder: string) => (rmSync(folder, { recursive: true }), mkdirSync(folder), execFileSync('git', ['init', '-q', folder])), 'it is not a worktree'],
    ] as const) {
      const one = world()
      const { checkout } = made(await one.make('auth'))
      change(checkout.folder)
      const before = files(join(one.at, 'site-worktrees.noindex'))
      expect(why(await one.make('auth'))).toContain(says)
      expect(files(join(one.at, 'site-worktrees.noindex'))).toEqual(before)
    }
  }, 20_000)

  test('its branch is checked out somewhere else: where is said', async () => {
    const one = world()
    const { checkout } = made(await one.make('auth'))
    git(one.dir, 'worktree', 'move', checkout.folder, join(one.at, 'moved by git'))
    expect(why(await one.make('auth'))).toContain(`checked out at ${join(one.at, 'moved by git')}`)
  })

  test('deleted by hand: git still holds it, so it is said; pruned: made again from its branch; the branch gone too: from the base', async () => {
    const one = world()
    const { checkout } = made(await one.make('auth'))
    writeFileSync(join(checkout.folder, 'a.md'), 'work\n')
    git(checkout.folder, 'commit', '-qam', 'work')
    const tip = git(checkout.folder, 'rev-parse', 'HEAD')
    rmSync(checkout.folder, { recursive: true })
    expect(why(await one.make('auth'))).toContain('git worktree prune')
    expect(existsSync(checkout.folder)).toBe(false)
    git(one.dir, 'worktree', 'prune')
    const again = made(await one.make('auth'))
    expect(again).toMatchObject({ outcome: 'made', base: null, checkout: { folder: checkout.folder, branch: 'space/auth', notes: ['Its folder was gone, and was made again from its branch space/auth.'] } })
    expect(git(checkout.folder, 'rev-parse', 'HEAD')).toBe(tip)
    git(one.dir, 'worktree', 'remove', checkout.folder)
    git(one.dir, 'branch', '-D', 'space/auth')
    const last = made(await one.make('auth'))
    expect(last).toMatchObject({ outcome: 'made', base: { branch: 'main' } })
    expect(last.checkout.notes[0]).toBe('Its folder and its branch space/auth were gone: it was made again on a new branch, space/auth-2, from main.')
    expect(one.rows.of(one.project.uid!)).toHaveLength(1)
  })

  test('each new piece of work is on a branch of its own: no name comes again, however many there were', async () => {
    const one = world()
    const branches: string[] = []
    for (let at = 0; at < 12; at += 1) {
      const { checkout } = made(await one.make('auth'))
      branches.push(checkout.branch)
      expect(git(checkout.folder, 'symbolic-ref', '--short', 'HEAD').trim()).toBe(checkout.branch)
      expect(one.rows.of(one.project.uid!)).toMatchObject([{ branch: checkout.branch, folder: checkout.folder }])
      /* Asked again while it is there: the same one. */
      if (at === 0) expect(made(await one.make('auth'))).toMatchObject({ outcome: 'kept', checkout: { branch: checkout.branch } })
      git(one.dir, 'worktree', 'remove', checkout.folder)
      git(one.dir, 'branch', '-D', checkout.branch)
    }
    expect(branches).toEqual(['space/auth', ...Array.from({ length: 11 }, (_one, at) => `space/auth-${at + 2}`)])
  })

  test('never a branch a change was on, though git has it no more: of a space made the first time, and of one made again', async () => {
    const one = world()
    const asked: string[][] = []
    const checkouts = one.other({ changeBranches: async (root, main) => (asked.push([root, main]), ['space/auth', 'space/auth-3', 'Space/Billing']) })
    const make = async (space: string) => made(await checkouts.spaceCheckout(one.project.id, [space], { by: 'person' })).checkout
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
    const checkouts = one.other({ changeBranches: () => Promise.reject(new Error('no reading')) })
    expect(made(await checkouts.spaceCheckout(one.project.id, ['auth'], { by: 'person' })).checkout.branch).toBe('space/auth')
  })

  test('something is where its folder was: left, and said', async () => {
    const one = world()
    const { checkout } = made(await one.make('auth'))
    git(one.dir, 'worktree', 'remove', checkout.folder)
    mkdirSync(checkout.folder)
    expect(why(await one.make('auth'))).toContain('its .git is missing')
  })
})

describe('moved', () => {
  const relinked = (one: World, dir: string) => one.db.query('update projects set path = ? where id = ?').run(dir, one.project.id)

  test('the project: the link is put right for the one that was asked for, and no other worktree of it is touched', async () => {
    const one = world()
    const { checkout } = made(await one.make('auth'))
    writeFileSync(join(checkout.folder, 'a.md'), 'work\n')
    const other = made(await one.make('billing')).checkout
    const theirs = join(one.at, 'theirs')
    git(one.dir, 'worktree', 'add', '-q', '-b', 'theirs', theirs)
    const links = [other.folder, theirs].map((folder) => readFileSync(join(folder, '.git'), 'utf8'))
    const now = join(one.at, 'renamed')
    renameSync(one.dir, now)
    relinked(one, now)
    expect(await one.checkouts.find(one.project.id, ['auth'])).toMatchObject({ outcome: 'found', checkout: { state: 'moved' } })
    const again = made(await one.make('auth'))
    expect(again).toMatchObject({ outcome: 'kept', checkout: { folder: checkout.folder, changed: 1, notes: ['It or the project was moved; the link between them is right again.'] } })
    expect(git(checkout.folder, 'rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('space/auth')
    expect([other.folder, theirs].map((folder) => readFileSync(join(folder, '.git'), 'utf8'))).toEqual(links)
    /* A new one goes beside where it is now. */
    expect(made(await one.make('auth/login')).checkout.folder).toBe(join(one.at, 'renamed-worktrees.noindex/auth--login'))
  })

  test('made before .noindex and moved with everything beside it: found in the old folder, not moved', async () => {
    const one = world()
    made(await one.make('auth'))
    const to = fresh()
    renameSync(one.dir, join(to, 'site'))
    renameSync(join(one.at, 'site-worktrees.noindex'), join(to, 'site-worktrees'))
    relinked(one, join(to, 'site'))
    const folder = join(to, 'site-worktrees/auth')
    expect(made(await one.make('auth'))).toMatchObject({ outcome: 'kept', checkout: { folder, state: 'ready', changed: 0 } })
    expect(one.rows.of(one.project.uid!)).toMatchObject([{ folder }])
    expect(existsSync(join(to, 'site-worktrees.noindex'))).toBe(false)
  })

  test('with everything beside it: found at the place it would be made now', async () => {
    const one = world()
    made(await one.make('auth'))
    const to = fresh()
    renameSync(one.dir, join(to, 'site'))
    renameSync(join(one.at, 'site-worktrees.noindex'), join(to, 'site-worktrees.noindex'))
    relinked(one, join(to, 'site'))
    const folder = join(to, 'site-worktrees.noindex/auth')
    expect(made(await one.make('auth'))).toMatchObject({ outcome: 'kept', checkout: { folder, state: 'ready', changed: 0 } })
    expect(one.rows.of(one.project.uid!)).toMatchObject([{ folder }])
    expect(git(join(to, 'site'), 'worktree', 'list', '--porcelain')).toContain(`worktree ${folder}`)
    expect(made(await one.make('auth')).outcome).toBe('kept')
  })

  test('a copy of the project takes nothing of the original’s', async () => {
    const one = world()
    const { checkout } = made(await one.make('auth'))
    const link = readFileSync(join(checkout.folder, '.git'), 'utf8')
    const copy = join(one.at, 'copy')
    cpSync(one.dir, copy, { recursive: true })
    relinked(one, copy)
    expect(why(await one.make('auth'))).toContain('is a worktree of another repository')
    /* Even at the same place with the same names: it is the original's while the original is there. */
    expect(readFileSync(join(checkout.folder, '.git'), 'utf8')).toBe(link)
    expect(git(checkout.folder, 'status', '--porcelain')).toBe('')
  })

  test('a folder that only says it was moved is not taken: git’s own word must name the one recorded', async () => {
    const one = world()
    const { checkout } = made(await one.make('auth'))
    const entry = join(one.dir, '.git/worktrees/auth')
    writeFileSync(join(checkout.folder, '.git'), 'gitdir: /nowhere/.git/worktrees/auth\n')
    writeFileSync(join(entry, 'gitdir'), '/another/folder/.git\n')
    expect(why(await one.make('auth'))).toContain('is held by git for another folder')
    /* Said so when it is only looked at, and refused again where it would be written. */
    expect(await one.checkouts.find(one.project.id, ['auth'])).toMatchObject({ outcome: 'found', checkout: { state: 'other' } })
    const links = linksOf(checkout.folder, join(one.dir, '.git'))
    if (links.ok || links.reason !== 'moved') throw new Error('not as it was prepared')
    expect(relink(checkout.folder, links, checkout.folder)).toMatchObject({ ok: false })
    expect(readFileSync(join(checkout.folder, '.git'), 'utf8')).toBe('gitdir: /nowhere/.git/worktrees/auth\n')
    expect(readFileSync(join(entry, 'gitdir'), 'utf8')).toBe('/another/folder/.git\n')
  })
})

describe('which repository', () => {
  const asked = async (dir: string, at: string, repositoryName?: string) => project(dir, at).make('auth', repositoryName === undefined ? {} : { repository: repositoryName })

  test('none, and one with no commits yet: said', async () => {
    const at = fresh()
    mkdirSync(join(at, 'plain'))
    expect(why(await asked(join(at, 'plain'), at))).toBe('This project has no git repository of its own in its folder, so its spaces have no worktree.')
    execFileSync('git', ['init', '-q', join(at, 'empty')])
    expect(why(await asked(join(at, 'empty'), at))).toContain('no commits yet')
    expect(readdirSync(at).sort()).toEqual(['empty', 'plain'])
  })

  test('several in the project’s folder: one is asked for, and made only for that one; each has its own', async () => {
    const at = fresh()
    const dir = join(at, 'project')
    repository(join(dir, 'host'))
    repository(join(dir, 'protocol'))
    const one = project(dir, at)
    expect(why(await one.make('auth'))).toBe('This project has several repositories: say which (host, protocol).')
    expect(why(await one.make('auth', { repository: 'nothing' }))).toContain('no repository called nothing')
    expect(why(await one.make('auth', { repository: '../project/host' }))).toContain('no repository called')
    const host = made(await one.make('auth', { repository: 'host' })).checkout
    expect(host).toMatchObject({ repository: 'host', folder: join(dir, 'host-worktrees.noindex/auth'), branch: 'space/auth' })
    expect(existsSync(join(dir, 'protocol-worktrees.noindex'))).toBe(false)
    const protocol = made(await one.make('auth', { repository: 'protocol' })).checkout
    expect(protocol.folder).toBe(join(dir, 'protocol-worktrees.noindex/auth'))
    expect(one.checkouts.ownedIn(one.project).map(({ space, repository: name }) => `${space} ${name}`)).toEqual(['auth host', 'auth protocol'])
  })

  test('the only one in it, with none of its own', async () => {
    const at = fresh()
    const dir = join(at, 'project')
    repository(join(dir, 'host'))
    expect(made(await asked(dir, at)).checkout).toMatchObject({ repository: 'host' })
  })

  test('a folder inside a repository, and a linked worktree: said which to open', async () => {
    const at = fresh()
    const dir = repository(join(at, 'mono'))
    mkdirSync(join(dir, 'packages/one'), { recursive: true })
    const says = `the repository at ${dir}`
    expect(why(await asked(join(dir, 'packages/one'), at))).toContain(says)
    git(dir, 'worktree', 'add', '-q', '-b', 'linked', join(at, 'linked'))
    expect(why(await asked(join(at, 'linked'), at))).toContain(says)
  })

  test('a submodule, a bare repository, a separate git folder, a .git that is a link: none is made, and why', async () => {
    const at = fresh()
    const outer = repository(join(at, 'outer'))
    const source = repository(join(at, 'source'))
    git(outer, 'submodule', 'add', '-q', source, 'sub')
    const says = 'keeps what git knows somewhere else'
    expect(why(await asked(join(outer, 'sub'), at))).toContain(says)
    execFileSync('git', ['clone', '-q', '--bare', source, join(at, 'layout/.bare')])
    writeFileSync(join(at, 'layout/.git'), 'gitdir: ./.bare\n')
    expect(why(await asked(join(at, 'layout'), at))).toContain(says)
    execFileSync('git', ['clone', '-q', '--separate-git-dir', join(at, 'separate.git'), source, join(at, 'separate')])
    expect(why(await asked(join(at, 'separate'), at))).toContain(says)
    const linked = repository(join(at, 'linked'))
    renameSync(join(linked, '.git'), join(at, 'kept.git'))
    symlinkSync(join(at, 'kept.git'), join(linked, '.git'))
    expect(why(await asked(linked, at))).toContain(says)
    expect(readdirSync(at).filter((name) => name.endsWith('-worktrees.noindex'))).toEqual([])
    /* A bare repository itself as the project: no working tree at all. */
    execFileSync('git', ['clone', '-q', '--bare', source, join(at, 'bare.git')])
    expect((await asked(join(at, 'bare.git'), at)).outcome).toBe('declined')
  }, 20_000)

  test('a repository inside another working tree: made outside of both', async () => {
    const at = fresh()
    const outer = repository(join(at, 'outer'))
    const inner = repository(join(outer, 'libs/inner'))
    const one = project(inner, at)
    const { checkout } = made(await one.make('auth'))
    expect(checkout.folder).toBe(join(at, 'inner-worktrees.noindex/auth'))
    expect(git(outer, 'status', '--porcelain')).not.toContain('worktrees')
  })

  test('submodules are empty there and said; a shallow and a sparse one are said', async () => {
    const at = fresh()
    const source = repository(join(at, 'source'))
    const dir = repository(join(at, 'with'))
    git(dir, 'submodule', 'add', '-q', source, 'sub')
    git(dir, 'commit', '-qam', 'sub')
    const sub = made(await asked(dir, at)).checkout
    expect(sub.notes).toEqual(['Its submodule is empty there: git submodule update --init in it fills it.'])
    expect(readdirSync(join(sub.folder, 'sub'))).toEqual([])
    expect(sub.changed).toBe(0)

    git(source, 'commit', '-q', '--allow-empty', '-m', 'second')
    execFileSync('git', ['clone', '-q', '--depth', '1', `file://${source}`, join(at, 'shallow')])
    expect(made(await asked(join(at, 'shallow'), at)).checkout.notes).toEqual(['The repository is a shallow clone, so its history is cut short there too.'])

    const sparse = repository(join(at, 'sparse'))
    mkdirSync(join(sparse, 'left-out'))
    writeFileSync(join(sparse, 'left-out/x'), 'x')
    git(sparse, 'add', '.')
    git(sparse, 'commit', '-qm', 'more')
    git(sparse, 'sparse-checkout', 'set', 'src')
    const part = made(await asked(sparse, at)).checkout
    expect(part.notes).toEqual(['It has only the part of the files the repository’s sparse checkout names.'])
    expect(existsSync(join(part.folder, 'left-out'))).toBe(false)
    expect(existsSync(join(part.folder, 'src/b.ts'))).toBe(true)
    expect(part.changed).toBe(0)
  }, 20_000)

  test('a partial clone that has not got the files: said, nothing is fetched and nothing is made', async () => {
    const at = fresh()
    const source = repository(join(at, 'source'))
    git(source, 'config', 'uploadpack.allowFilter', 'true')
    execFileSync('git', ['clone', '-q', '--filter=blob:none', `file://${source}`, join(at, 'partial')])
    writeFileSync(join(source, 'a.md'), 'newer\n')
    git(source, 'commit', '-qam', 'newer')
    git(join(at, 'partial'), 'fetch', '-q')
    const blob = git(source, 'rev-parse', 'HEAD:a.md').trim()
    /* The file itself, not how many objects there are: git tidies those up behind a fetch. */
    const has = () => Bun.spawnSync(['git', '-C', join(at, 'partial'), 'cat-file', '-e', blob], { env: { ...process.env, GIT_NO_LAZY_FETCH: '1' }, stdout: 'ignore', stderr: 'ignore' }).exitCode === 0
    expect(has()).toBe(false)
    expect(why(await asked(join(at, 'partial'), at))).toContain('partial clone')
    expect(has()).toBe(false)
    expect(existsSync(join(at, 'partial-worktrees.noindex'))).toBe(false)
  })

  test('a project nobody picked, gone, or never met in its folder, and a space that is not there', async () => {
    const one = world()
    expect(why(await one.checkouts.spaceCheckout(9_999, ['auth'], { by: 'person' }))).toContain('folder is not there')
    for (const space of [[], ['nothing'], ['auth', 'nothing'], ['..'], ['constructor']]) expect(why(await one.checkouts.spaceCheckout(one.project.id, space, { by: 'person' }))).toBe('There is no such space in this project.')
    expect(why(await one.other({ projectById: () => ({ ...one.project, uid: null }) }).spaceCheckout(one.project.id, ['auth'], { by: 'person' }))).toContain('has not met this project')
    expect(why(await one.other({ projectById: () => ({ ...one.project, missing: true }) }).spaceCheckout(one.project.id, ['auth'], { by: 'person' }))).toContain('is not there')
  })
})

describe('at once', () => {
  test('ten asking for one space are one; two spaces are two, one after the other', async () => {
    const one = world()
    let at = 0
    let most = 0
    const counted: OwnGit = async (folder, args, options) => {
      const making = args[0] === 'worktree' && args[1] === 'add'
      if (making) most = Math.max(most, (at += 1))
      if (making) await Bun.sleep(30)
      const ran = await runOwnGit(folder, args, options)
      if (making) at -= 1
      return ran
    }
    const checkouts = one.other({ git: counted })
    const ask = (space: string) => checkouts.spaceCheckout(one.project.id, space.split('/'), { by: 'person' })
    const all = (await Promise.all(Array.from({ length: 10 }, () => ask('auth')))).map(made)
    expect(all.filter(({ outcome }) => outcome === 'made')).toHaveLength(1)
    expect(new Set(all.map(({ checkout }) => checkout.folder)).size).toBe(1)
    const two = (await Promise.all([ask('billing'), ask('auth/login')])).map(made)
    expect(two.map(({ outcome }) => outcome)).toEqual(['made', 'made'])
    expect(most).toBe(1)
    expect(trees(one.dir)).toBe(4)
  }, 20_000)

  test('two hosts on one database, in two processes: one is made, both answer with it', async () => {
    const at = fresh()
    const file = join(at, 'frame.sqlite')
    const one = world(undefined, file)
    const run = (): Promise<string> => {
      const child = Bun.spawn([process.execPath, join(import.meta.dir, 'fixtures/space-checkout/make.ts'), file, String(one.project.id), 'auth'], { stdout: 'pipe', stderr: 'inherit' })
      return new Response(child.stdout).text()
    }
    const said = (await Promise.all([run(), run(), run()])).map((text) => JSON.parse(text.trim().split('\n').at(-1)!) as CheckoutOutcome)
    expect(said.map(({ outcome }) => outcome).sort()).toEqual(['kept', 'kept', 'made'])
    expect(trees(one.dir)).toBe(2)
    expect(one.rows.of(one.project.uid!)).toHaveLength(1)
  }, 30_000)

  test('two hosts that keep their own databases: one makes it, the other says it is not its own', async () => {
    const one = world()
    const db = open(':memory:')
    const added = addProject(db, one.dir)
    if (!added.ok) throw new Error(added.why)
    const apart = new SpaceCheckouts({ rows: new SpaceCheckoutRows(db), projectById: (id) => projectById(db, id), home: '/nowhere' })
    const both = await Promise.all([one.make('auth'), apart.spaceCheckout(added.project.id, ['auth'], { by: 'person' })])
    expect(both.filter(({ outcome }) => outcome === 'made').length).toBeLessThanOrEqual(1)
    expect(git(one.dir, 'branch', '--list', 'space/*').trim().split('\n')).toHaveLength(1)
    expect(trees(one.dir)).toBe(2)
    db.close()
  })

  test('a hold: kept from others while its process lives and its time is not up, taken from a dead one at once', () => {
    const db = open(':memory:')
    let now = 1_000
    let living = true
    const rows = new SpaceCheckoutRows(db, () => now, () => living)
    expect(rows.hold('/r', 'a')).toBe(true)
    expect(rows.hold('/r', 'b')).toBe(false)
    expect(rows.hold('/other', 'b')).toBe(true)
    rows.letGo('/r', 'b')
    expect(rows.hold('/r', 'b')).toBe(false)
    now += HOLD_MS + 1
    expect(rows.hold('/r', 'b')).toBe(true)
    living = false
    expect(rows.hold('/r', 'c')).toBe(true)
    living = true
    rows.letGo('/r', 'c')
    expect(rows.hold('/r', 'd')).toBe(true)
    db.close()
  })

  test('held by another for longer than is waited: said, with nothing made', async () => {
    const one = world()
    expect(one.rows.hold(join(one.dir, '.git'), 'somebody')).toBe(true)
    expect(why(await one.other({ waitMs: 60 }).spaceCheckout(one.project.id, ['auth'], { by: 'person' }))).toContain('Another Kehikot is making a worktree')
    expect(existsSync(join(one.at, 'site-worktrees.noindex'))).toBe(false)
    one.rows.letGo(join(one.dir, '.git'), 'somebody')
    expect(made(await one.make('auth')).outcome).toBe('made')
  })
})

describe('what is kept', () => {
  test('one row for a space and a repository, and for a folder, by the database itself', () => {
    const db = open(':memory:')
    ensureSpaceCheckouts(db)
    const put = (space: string | null, repositoryKey: string, folder: string) =>
      db.query('insert into space_checkouts (project, space, repository, branch, folder, made_by, at) values (?, ?, ?, ?, ?, ?, 1)').run('p', space, repositoryKey, 'b', folder, 'person')
    put('auth', '.', '/a')
    expect(() => put('auth', '.', '/b')).toThrow(/UNIQUE/)
    expect(() => put('billing', '.', '/A')).toThrow(/UNIQUE/)
    put('auth', 'other', '/c')
    put(null, '.', '/d')
    put(null, '.', '/e')
    db.close()
  })

  test('no state is kept, and a host from before it opens the database as ever', async () => {
    const at = fresh()
    const one = world(undefined, join(at, 'frame.sqlite'))
    made(await one.make('auth'))
    const columns = one.db.query<{ name: string }, []>("select name from pragma_table_info('space_checkouts')").all().map(({ name }) => name)
    expect(columns).toEqual(['id', 'project', 'space', 'repository', 'branch', 'folder', 'made_by', 'at'])
    one.db.close()
    const older = open(join(at, 'frame.sqlite'))
    expect(projectById(older, one.project.id)?.path).toBe(one.dir)
    older.close()
  })

  test('a space renamed, moved and removed: the row goes with it, the folder and the branch do not', async () => {
    const one = world()
    setSpaceChanges((path, change) => one.rows.follow(path, change))
    editSpaces(one.dir, { create: { parent: ['auth'], name: 'Session' } })
    const deep = made(await one.make('auth/login/errors')).checkout
    const spaces = () => one.rows.of(one.project.uid!).map(({ space }) => space)
    expect(editSpaces(one.dir, { rename: { path: ['auth', 'login', 'errors'], name: 'Failures' } }).outcome).toBe('changed')
    expect(spaces()).toEqual(['auth/login/errors'])
    expect(editSpaces(one.dir, { move: { path: ['auth', 'login', 'errors'], parent: ['auth', 'session'] } }).outcome).toBe('changed')
    expect(spaces()).toEqual(['auth/session/errors'])
    expect(made(await one.make('auth/session/errors'))).toMatchObject({ outcome: 'kept', checkout: { folder: deep.folder, branch: deep.branch } })
    expect(editSpaces(one.dir, { remove: { path: ['auth', 'session', 'errors'] } }).outcome).toBe('confirm')
    expect(spaces()).toEqual(['auth/session/errors'])
    /* Deleted is a mark: the row keeps its space until the space is deleted permanently. */
    expect(editSpaces(one.dir, { remove: { path: ['auth', 'session', 'errors'], confirm: true } }).outcome).toBe('changed')
    expect(spaces()).toEqual(['auth/session/errors'])
    expect(editSpaces(one.dir, { purge: { path: ['auth', 'session', 'errors'] } }).outcome).toBe('changed')
    expect(spaces()).toEqual([null])
    expect(existsSync(join(deep.folder, 'a.md'))).toBe(true)
    expect(git(deep.folder, 'rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe(deep.branch)
    expect(one.checkouts.ownedIn(one.project)).toEqual([])
    /* A space of the same path made later is another one: it gets its own. */
    const back = editSpaces(one.dir, { create: { parent: ['auth', 'login'], name: 'Errors' } }).path!
    expect(back).toEqual(['auth', 'login', 'errors'])
    const second = made(await one.make(back.join('/'))).checkout
    expect(second).toMatchObject({ folder: `${deep.folder}-2`, branch: `${deep.branch}-2` })
    setSpaceChanges(null)
  })

  test('a removal at any depth takes every space under it, whoever makes it: the space, its file, its part', async () => {
    for (const [remove, left] of [
      [(dir: string) => editSpaces(dir, { remove: { path: ['auth'], confirm: true } }) && editSpaces(dir, { purge: { path: ['auth'] } }), ['billing']],
      [(dir: string) => deleteEpic(dir, 'auth'), ['billing']],
      [(dir: string) => editParts(dir, 'auth', { remove: { id: 'login' } }), ['auth', 'billing']],
      [(dir: string) => editSpaces(dir, { remove: { path: ['auth', 'login'], confirm: true } }) && editSpaces(dir, { purge: { path: ['auth', 'login'] } }), ['auth', 'billing']],
      [(dir: string) => editSpaces(dir, { remove: { path: ['auth', 'login', 'errors'], confirm: true } }) && editSpaces(dir, { purge: { path: ['auth', 'login', 'errors'] } }), ['auth', 'auth/login', 'billing']],
    ] as const) {
      const one = world()
      setSpaceChanges((path, change) => one.rows.follow(path, change))
      for (const space of ['auth', 'auth/login', 'auth/login/errors', 'billing']) one.rows.claim({ project: one.project.uid!, space, repository: '.', branch: 'b', folder: `/${space}`, by: 'person' })
      /* Another project's of the same name, and a sibling whose id starts the same: not theirs. */
      one.rows.claim({ project: 'another', space: 'auth', repository: '.', branch: 'b', folder: '/another', by: 'person' })
      one.rows.claim({ project: one.project.uid!, space: 'auth-2/login', repository: '.', branch: 'b', folder: '/auth-2', by: 'person' })
      remove(one.dir)
      expect(one.rows.of(one.project.uid!).flatMap(({ space }) => (space === null ? [] : [space])).sort()).toEqual([...left, 'auth-2/login'].sort())
      expect(one.rows.of('another')[0]!.space).toBe('auth')
      setSpaceChanges(null)
    }
  })

  test('a space that is only not there now (a file edited by hand, another branch) has its own again when it is back', async () => {
    const one = world()
    setSpaceChanges((path, change) => one.rows.follow(path, change))
    const { checkout } = made(await one.make('billing'))
    const file = epicFile(one.dir, 'billing')
    const text = readFileSync(file)
    rmSync(file)
    expect(one.checkouts.ownedIn(one.project)).toEqual([])
    expect(why(await one.make('billing'))).toBe('There is no such space in this project.')
    writeFileSync(file, text)
    expect(made(await one.make('billing'))).toMatchObject({ outcome: 'kept', checkout: { folder: checkout.folder } })
    setSpaceChanges(null)
  })

  test('a store that fails does not fail the edit of a space', () => {
    const one = world()
    const warn = console.warn
    console.warn = () => undefined
    setSpaceChanges(() => {
      throw new Error('no')
    })
    expect(editSpaces(one.dir, { remove: { path: ['auth', 'login'], confirm: true } }).outcome).toBe('changed')
    console.warn = warn
    setSpaceChanges(null)
  })
})

describe('the page’s way to it', () => {
  const desk = (checkouts: Pick<SpaceCheckouts, 'spaceCheckout'>) => {
    const patient: string[] = []
    const routes = spaceCheckoutDesk({ checkouts, patient: (request) => patient.push(request.url) })
    const post = async (body: unknown) => {
      const request = new Request('http://127.0.0.1/host/spaces/checkout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) })
      const answer = (await routes.route(request, new URL(request.url)))!
      return { status: answer.status, body: (await answer.json()) as { ok?: boolean; result?: CheckoutOutcome; error?: string } }
    }
    return { post, patient }
  }

  test('makes the space’s own, as the person', async () => {
    const one = world()
    const { post, patient } = desk(one.checkouts)
    const said = await post({ project: one.project.id, space: ['auth', 'login'] })
    expect(said).toMatchObject({ status: 200, body: { ok: true, result: { outcome: 'made', checkout: { branch: 'space/auth--login' } } } })
    expect(patient).toHaveLength(1)
    expect(one.rows.of(one.project.uid!)[0]!.by).toBe('person')
    expect((await post({ project: one.project.id, space: ['auth', 'login'], repository: '.', from: 'parent' })).body.result!.outcome).toBe('kept')
    expect((await post({ project: one.project.id, space: ['nothing'] })).body.result).toEqual({ outcome: 'declined', why: 'There is no such space in this project.' })
  })

  test('takes no folder, branch, commit or base, and nothing that is not a space’s path', async () => {
    const asked: unknown[] = []
    const { post } = desk({ spaceCheckout: async (...all) => (asked.push(all), { outcome: 'declined', why: '' }) })
    const good = { project: 1, space: ['auth'] }
    for (const bad of [
      { ...good, folder: '/tmp/x' }, { ...good, branch: 'x' }, { ...good, commit: 'abc' }, { ...good, base: 'x' }, { ...good, by: 'kehikot.helper' }, { ...good, from: 'HEAD' },
      { ...good, space: 'auth' }, { ...good, space: [] }, { ...good, space: ['..'] }, { ...good, space: ['a/b'] }, { ...good, space: ['-rf', '\u0000'] }, { ...good, space: Array(40).fill('a') },
      { ...good, project: '1' }, { ...good, project: 0 }, { space: ['auth'] }, { ...good, repository: '' }, { ...good, repository: 'x'.repeat(300) }, 'not json', '', 'x'.repeat(20_000), null, [],
    ]) expect([bad, (await post(bad)).status]).toEqual([bad, 400])
    expect(asked).toEqual([])
    await post({ ...good, from: 'base', repository: 'host' })
    expect(asked).toEqual([[1, ['auth'], { repository: 'host', from: 'base', by: 'person' }]])
  })

  test('is the page’s alone', () => {
    expect(PAGE_ONLY).toContain('/host/spaces/checkout')
    const self = { origins: ['http://127.0.0.1:1'], hosts: new Set(['127.0.0.1:1']) }
    const ask = (headers: Record<string, string>) => refusal({ method: 'POST', pathname: '/host/spaces/checkout', headers: new Headers({ host: '127.0.0.1:1', 'content-type': 'application/json', ...headers }) }, self)
    expect(ask({ origin: 'http://127.0.0.1:1' })).toBeNull()
    expect(ask({})?.status).toBe(403)
    expect(ask({ origin: 'http://notes.kehikot.localhost:1' })?.status).toBe(403)
  })

  test('no tool of the host’s door reaches it, and nothing in the host removes a worktree', () => {
    const dir = join(import.meta.dir, '../server')
    const sources = readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.ts')).map((name) => ({ name, text: readFileSync(join(dir, name), 'utf8') }))
    expect(sources.filter(({ name, text }) => name.startsWith('mcp/') && /spaceCheckout\(|SpaceCheckouts/.test(text)).map(({ name }) => name)).toEqual([])
    const mine = ['git/ownGit.ts', 'git/ownCheckout.ts', 'git/checkoutPlace.ts', 'projects/spaceCheckout.ts', 'projects/spaceCheckoutRows.ts', 'projects/spaceChanges.ts']
    for (const { name, text } of sources.filter((one) => mine.includes(one.name))) {
      expect([name, text.match(/\brmSync|rmdir|\brm\(|'remove'|'prune'|'--force'|'-f'|\['clean', '-|branch', '-[dD]/g) ?? []]).toEqual([name, []])
    }
  })
})

describe('what it costs', () => {
  test('5000 files: made, found again and answered as there', async () => {
    const one = world((dir) => {
      mkdirSync(join(dir, 'f'))
      for (let i = 0; i < 5_000; i += 1) writeFileSync(join(dir, `f/${i}.js`), `${i}\n`)
      git(dir, 'add', '.')
      git(dir, 'commit', '-qm', 'big')
      withOrigin(dir)
    })
    const took = async (work: () => Promise<unknown>): Promise<number> => {
      const began = performance.now()
      await work()
      return Math.round(performance.now() - began)
    }
    /* Its repository, its origin and its worktree are some 20 000 files: they go inside this test, which has the
     * budget for it, and not in `afterAll`, whose default 5 s a loaded runner overran. */
    try {
      const plan = await took(() => one.checkouts.find(one.project.id, ['auth']))
      const first = await took(() => one.make('auth'))
      const again = await took(() => one.make('auth'))
      const find = await took(() => one.checkouts.find(one.project.id, ['auth']))
      const list = await took(async () => one.checkouts.ownedIn(one.project))
      console.log(`a space's worktree of 5000 files: planned in ${plan} ms, made in ${first} ms, kept in ${again} ms, found in ${find} ms, its row in ${list} ms`)
      expect(statSync(join(one.at, 'site-worktrees.noindex/auth/f/4999.js')).isFile()).toBe(true)
    } finally {
      rmSync(one.at, { recursive: true, force: true })
    }
  }, 60_000)
})
