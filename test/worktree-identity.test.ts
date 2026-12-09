import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PROJECT_ID, projectFile } from 'kehikot-module-protocol'

import { projectFileInGit, readProjectId, setIdentityLog } from '../server/base/projectIdentity.ts'
import { QUIET_ENV } from '../server/base/quietEnv.ts'
import { setReadOnlyRoots, setRecordedFolders } from '../server/base/projectRoot.ts'
import { open } from '../server/projects/canvases.ts'
import { syncProject } from '../server/projects/kehikot.ts'
import {
  addProject,
  followProjects,
  forgetDescribed,
  forgetProject,
  formerPaths,
  identifyAll,
  knowFolders,
  listProjects,
  locateProject,
  projectById,
} from '../server/projects/projects.ts'

/*
 * A project whose `.kehikot/` is committed, opened a second time from a git worktree, a clone or a
 * copy: each folder is a project of its own, and opening one changes nothing git tracks. The second
 * folder's id is this computer's (`projects.uid`, with `projects.carries` beside it), because the
 * file that would say it belongs to the repository. Real git, in a scratch directory.
 */

let root: string
let db: Database
let lines: string[]
const quiet = QUIET_ENV as Record<string, string | undefined>
const PATH = quiet.PATH

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-wt-identity-')))
  db = open(':memory:')
  knowFolders(db)
  lines = []
  setIdentityLog((line) => lines.push(line))
})
afterEach(() => {
  quiet.PATH = PATH
  setRecordedFolders(undefined)
  setReadOnlyRoots(undefined)
  db.close()
  rmSync(root, { recursive: true, force: true })
})

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-C', cwd, '-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], {
    stdio: 'pipe',
    encoding: 'utf8',
  })
const status = (dir: string): string => git(dir, 'status', '--porcelain', '--untracked-files=all')

/** Open a folder the way `POST /host/projects` does: the project added, its `kehikot.json` read. */
function opened(dir: string) {
  const out = addProject(db, dir)
  if (!out.ok) throw new Error(out.why)
  if (!out.already || out.relinked) syncProject(db, out.project)
  return { ...out, project: projectById(db, out.project.id)! }
}

/** A project opened here once, with everything in its `.kehikot/` committed (`project.json` forced past its rule). */
function committed(name = 'site') {
  const dir = join(root, name)
  execFileSync('git', ['init', '-q', '-b', 'main', dir])
  writeFileSync(join(dir, 'index.md'), '# Site\n')
  const { project } = opened(dir)
  git(dir, 'add', '-f', '.kehikot/project.json')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'first')
  expect(status(dir)).toBe('')
  return { dir, project }
}

function worktree(dir: string, branch: string): string {
  const at = join(root, `${branch}-tree`)
  git(dir, 'worktree', 'add', '-q', '-b', branch, at)
  return at
}

const uidOf = (id: number) => projectById(db, id)?.uid

describe('opening a worktree of a project whose .kehikot is committed', () => {
  test('it is a project of its own, and nothing git tracks is changed in it or in the main checkout', () => {
    const { dir, project } = committed()
    const tree = worktree(dir, 'feature')
    const before = readFileSync(projectFile(tree)!, 'utf8')

    const second = opened(tree)
    expect(second.relinked).toBeUndefined()
    expect(second.project.id).not.toBe(project.id)
    expect(second.project.uid).toMatch(PROJECT_ID)
    expect(second.project.uid).not.toBe(project.uid)
    expect(readFileSync(projectFile(tree)!, 'utf8')).toBe(before)
    expect(status(tree)).toBe('')
    expect(status(dir)).toBe('')
    expect(uidOf(project.id)).toBe(project.uid)
  })

  test('its id is the same at every start, and after the main checkout is forgotten', () => {
    const { dir, project } = committed()
    const tree = worktree(dir, 'feature')
    const { project: second } = opened(tree)
    for (let start = 0; start < 3; start++) {
      identifyAll(db)
      expect(uidOf(second.id)).toBe(second.uid)
      expect(uidOf(project.id)).toBe(project.uid)
    }
    forgetProject(db, project.id)
    identifyAll(db)
    expect(uidOf(second.id)).toBe(second.uid)
    expect(status(tree)).toBe('')
  })

  test('the worktree opened first keeps its id, and the main checkout gets one of its own: neither file changes', () => {
    const { dir, project } = committed()
    const tree = worktree(dir, 'feature')
    forgetProject(db, project.id)
    const first = opened(tree).project
    expect(first.uid).toBe(project.uid)
    const main = opened(dir).project
    expect(main.uid).not.toBe(first.uid)
    identifyAll(db)
    expect(uidOf(main.id)).toBe(main.uid)
    expect(uidOf(first.id)).toBe(first.uid)
    expect(status(tree) + status(dir)).toBe('')
  })

  test('a worktree whose file an older host rewrote keeps that id, as the file says it and after the file is put back', () => {
    const { dir, project } = committed()
    const tree = worktree(dir, 'feature')
    const { project: second } = opened(tree)
    /* What an older host left: the id in the file, and nothing in `carries`. */
    writeFileSync(projectFile(tree)!, JSON.stringify({ id: second.uid, createdAt: null }))
    db.query('update projects set carries = null where id = ?').run(second.id)
    identifyAll(db)
    expect(uidOf(second.id)).toBe(second.uid)
    expect(readProjectId(tree)).toBe(second.uid!)

    git(tree, 'checkout', '-q', '--', '.kehikot/project.json')
    identifyAll(db)
    expect(uidOf(second.id)).toBe(second.uid)
    expect(uidOf(project.id)).toBe(project.uid)
    expect(status(tree)).toBe('')
  })

  test('that rewritten file merged into main takes nobody’s id: each folder keeps its own', () => {
    const { dir, project } = committed()
    const tree = worktree(dir, 'feature')
    const { project: second } = opened(tree)
    writeFileSync(projectFile(tree)!, JSON.stringify({ id: second.uid, createdAt: null }))
    git(tree, 'commit', '-qam', 'rewritten')
    git(dir, 'merge', '-q', 'feature')
    identifyAll(db)
    expect(uidOf(project.id)).toBe(project.uid)
    expect(uidOf(second.id)).toBe(second.uid)
    expect(status(dir) + status(tree)).toBe('')
  })

  test('removed and made again at the same path, it is the same project', () => {
    const { dir } = committed()
    const tree = worktree(dir, 'feature')
    const { project: second } = opened(tree)
    git(dir, 'worktree', 'remove', tree)
    mkdirSync(join(root, 'in-between'))
    git(dir, 'worktree', 'add', '-q', tree, 'feature')
    identifyAll(db)
    expect(uidOf(second.id)).toBe(second.uid)
    expect(status(tree)).toBe('')
  })

  test('a tracked project.json deleted in the worktree is not written back', () => {
    const { dir } = committed()
    const tree = worktree(dir, 'feature')
    const { project: second } = opened(tree)
    unlinkSync(projectFile(tree)!)
    identifyAll(db)
    expect(existsSync(projectFile(tree)!)).toBe(false)
    expect(uidOf(second.id)).toBe(second.uid)
    git(tree, 'checkout', '-q', '--', '.')
    identifyAll(db)
    expect(uidOf(second.id)).toBe(second.uid)
  })

  test('a project in a folder of the repository is told apart the same way', () => {
    const dir = join(root, 'mono')
    execFileSync('git', ['init', '-q', '-b', 'main', dir])
    mkdirSync(join(dir, 'thesis'))
    writeFileSync(join(dir, 'thesis', 'main.tex'), 'x\n')
    const main = opened(join(dir, 'thesis')).project
    git(dir, 'add', '-f', 'thesis/.kehikot/project.json')
    git(dir, 'add', '-A')
    git(dir, 'commit', '-q', '-m', 'first')
    const tree = worktree(dir, 'chapter')
    const second = opened(join(tree, 'thesis')).project
    expect(second.uid).not.toBe(main.uid)
    expect(status(tree) + status(dir)).toBe('')
  })

  test('where project.json is not committed, a worktree’s own is written — and not when the .gitignore there would have to change for it', () => {
    const dir = join(root, 'ignoring')
    execFileSync('git', ['init', '-q', '-b', 'main', dir])
    writeFileSync(join(dir, 'a.md'), 'a\n')
    git(dir, 'add', '-A')
    git(dir, 'commit', '-q', '-m', 'before Kehikot')
    git(dir, 'branch', 'old')
    const { project } = opened(dir)
    git(dir, 'add', '-A')
    git(dir, 'commit', '-q', '-m', 'with the rule')

    const tree = worktree(dir, 'feature')
    const second = opened(tree).project
    expect(second.uid).not.toBe(project.uid)
    expect(readProjectId(tree)).toBe(second.uid!)
    expect(status(tree)).toBe('')

    const before = join(root, 'old-tree')
    git(dir, 'worktree', 'add', '-q', before, 'old')
    const third = opened(before).project
    expect(third.uid).toMatch(PROJECT_ID)
    expect(existsSync(join(before, '.gitignore'))).toBe(false)
    expect(existsSync(projectFile(before)!)).toBe(false)
    identifyAll(db)
    expect(uidOf(third.id)).toBe(third.uid)
  })
})

describe('moved and missing', () => {
  test('a worktree moved with git is the same project when it is added where it is now', () => {
    const { dir } = committed()
    const tree = worktree(dir, 'feature')
    const { project: second } = opened(tree)
    const to = join(root, 'moved-tree')
    git(dir, 'worktree', 'move', tree, to)
    const found = opened(to)
    expect(found.relinked).toBe(true)
    expect(found.project.id).toBe(second.id)
    expect(found.project.uid).toBe(second.uid)
    expect(formerPaths(db, second.id).map((one) => one.path)).toEqual([tree])
    expect(status(to)).toBe('')
  })

  test('and is followed there by its bookmark; the main checkout is not', () => {
    const { dir, project } = committed()
    const tree = worktree(dir, 'feature')
    const { project: second } = opened(tree)
    const to = join(root, 'moved-tree')
    git(dir, 'worktree', 'move', tree, to)
    /* What the folder's parent watch tells the projects a moment later (`described`), told at once. */
    forgetDescribed()
    db.query('update projects set bookmark = ? where id = ?').run(new Uint8Array([1]), second.id)
    const marks = { mint: () => null, resolve: () => ({ path: to, stale: false }) }
    expect(followProjects(db, { marks })).toEqual([{ id: second.id, from: tree, to }])
    expect(uidOf(second.id)).toBe(second.uid)
    expect(projectById(db, project.id)?.path).toBe(dir)
  })

  test('a project whose folder is gone is never taken to be in a worktree of it: not by its bookmark, not by looking beside it, not when it is added', () => {
    const { dir, project } = committed()
    const tree = worktree(dir, 'feature')
    const away = join(root, 'away')
    mkdirSync(away)
    renameSync(dir, join(away, 'site'))
    db.query('update projects set bookmark = ? where id = ?').run(new Uint8Array([1]), project.id)
    const marks = { mint: () => null, resolve: () => ({ path: tree, stale: false }) }
    expect(followProjects(db, { thorough: true, marks })).toEqual([])
    const second = opened(tree)
    expect(second.relinked).toBeUndefined()
    expect(second.project.id).not.toBe(project.id)
    expect(second.project.uid).not.toBe(project.uid)

    /* And where it really is, it is found. */
    const back = opened(join(away, 'site'))
    expect(back.relinked).toBe(true)
    expect(back.project.id).toBe(project.id)
    expect(back.project.uid).toBe(project.uid)
    identifyAll(db)
    expect(uidOf(second.project.id)).toBe(second.project.uid)
  })

  test('Locate… takes the folder itself, offers another checkout only on the person’s word, and refuses the main checkout', () => {
    const { dir } = committed()
    const tree = worktree(dir, 'feature')
    const { project: second } = opened(tree)
    const to = join(root, 'moved-tree')
    git(dir, 'worktree', 'move', tree, to)

    expect(locateProject(db, second.id, dir, true).ok).toBe(false)
    const other = worktree(dir, 'other')
    expect(locateProject(db, second.id, other)).toMatchObject({ ok: false, status: 409, anyway: true })
    expect(locateProject(db, second.id, to)).toMatchObject({ ok: true, project: { uid: second.uid, path: to } })

    git(dir, 'worktree', 'remove', to)
    expect(locateProject(db, second.id, other, true)).toMatchObject({ ok: true, project: { uid: second.uid, path: other } })
    expect(status(other)).toBe('')
  })
})

describe('copies', () => {
  test('a clone on the same computer is a project of its own; its file stays as it was cloned', () => {
    const { dir, project } = committed()
    const clone = join(root, 'clone')
    execFileSync('git', ['clone', '-q', dir, clone])
    const second = opened(clone).project
    expect(second.uid).not.toBe(project.uid)
    expect(status(clone)).toBe('')
    expect(lines.some((line) => line.includes('is in git, and was left as it is'))).toBe(true)
  })

  test('a clone on another computer is the same project there, as before', () => {
    const { dir, project } = committed()
    const clone = join(root, 'clone')
    execFileSync('git', ['clone', '-q', dir, clone])
    const there = open(':memory:')
    try {
      const added = addProject(there, clone)
      expect(added.ok && added.project.uid).toBe(project.uid)
      expect(status(clone)).toBe('')
    } finally {
      there.close()
    }
  })

  test('cp -R of a repository that does not track the file: the copy gets its own id, written in it', () => {
    const dir = join(root, 'plain')
    execFileSync('git', ['init', '-q', '-b', 'main', dir])
    writeFileSync(join(dir, 'a.md'), 'a\n')
    const first = opened(dir).project
    const copy = join(root, 'plain-copy')
    cpSync(dir, copy, { recursive: true })
    const second = opened(copy).project
    expect(second.uid).not.toBe(first.uid)
    expect(readProjectId(copy)).toBe(second.uid!)
    expect(readProjectId(dir)).toBe(first.uid!)
    identifyAll(db)
    expect(uidOf(second.id)).toBe(second.uid)
  })

  test('cp -R of one that does: its own id, kept here and the same at every start; untracked later, it is written', () => {
    const { dir, project } = committed()
    const copy = join(root, 'site-copy')
    cpSync(dir, copy, { recursive: true })
    const second = opened(copy).project
    expect(second.uid).not.toBe(project.uid)
    for (let start = 0; start < 3; start++) identifyAll(db)
    expect(uidOf(second.id)).toBe(second.uid)
    expect(status(copy)).toBe('')
    expect(readProjectId(copy)).toBe(project.uid!)

    git(copy, 'rm', '-q', '--cached', '.kehikot/project.json')
    identifyAll(db)
    expect(uidOf(second.id)).toBe(second.uid)
    expect(readProjectId(copy)).toBe(second.uid!)
    identifyAll(db)
    expect(readProjectId(copy)).toBe(second.uid!)
    expect(readProjectId(dir)).toBe(project.uid!)
  })
})

describe('without git', () => {
  test('a worktree is opened with its own id and its file left; a project with no file is still given one', () => {
    const { dir, project } = committed()
    const tree = worktree(dir, 'feature')
    const before = readFileSync(projectFile(tree)!, 'utf8')
    quiet.PATH = join(root, 'nothing-here')
    expect(projectFileInGit(tree)).toBe('unknown')
    const second = opened(tree).project
    expect(second.uid).not.toBe(project.uid)
    expect(readFileSync(projectFile(tree)!, 'utf8')).toBe(before)
    identifyAll(db)
    expect(uidOf(second.id)).toBe(second.uid)

    const fresh = join(root, 'fresh')
    mkdirSync(join(fresh, '.git'), { recursive: true })
    expect(readProjectId(fresh)).toBeNull()
    const third = opened(fresh).project
    expect(readProjectId(fresh)).toBe(third.uid!)
    quiet.PATH = PATH
    identifyAll(db)
    expect(listProjects(db).map((one) => one.uid)).toEqual([project.uid, second.uid, third.uid])
    expect(status(tree)).toBe('')
  })

  test('git is asked with no file monitor of the repository started', () => {
    const { dir } = committed()
    const ran = join(root, 'ran')
    const monitor = join(root, 'monitor.sh')
    writeFileSync(monitor, `#!/bin/sh\ntouch '${ran}'\n`, { mode: 0o755 })
    git(dir, 'config', 'core.fsmonitor', monitor)
    expect(projectFileInGit(dir)).toBe('tracked')
    expect(existsSync(ran)).toBe(false)
  })
})
