import { existsSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'

import { KEHIKOT_DIR, PROJECT_FILE, ignoresProjectFile, projectFile, readProjectFile, withProjectFileIgnored } from 'kehikot-module-protocol'
import { checkoutRootOf } from 'kehikot-module-protocol/serve'

import { makeUnderRoot, projectRootExists } from './projectRoot.ts'
import { QUIET_ENV } from './quietEnv.ts'

/**
 * A project's permanent id, and the one file this host writes at the top of a
 * project's `.kehikot/`: `.kehikot/project.json` (protocol 2.1.0).
 *
 * ## Why
 *
 * A project used to be known by its path alone, so renaming or moving its
 * folder made it a stranger. The id is kept INSIDE the folder, so it moves
 * with it, and the database keeps it beside the path (`projects.uid`). A
 * folder carrying an id this host knows is that project, wherever it is now.
 *
 * ## The rules, from the protocol
 *
 * - The host writes the file once, when it meets a project without one (or
 *   with one that does not parse), and never rewrites it — except for a COPY:
 *   two folders carrying one id, where the one met second is given a fresh id.
 * - Meeting a folder never changes what git tracks in it. Where the file is
 *   committed all the same — so every clone, worktree and copy carries one id —
 *   the folder met second keeps its id in the database only (`idFileIsOurs`).
 * - Never committed: whenever the file is written in a git project, the
 *   project's `.gitignore` gets `withProjectFileIgnored`, append-only. It is
 *   the same file and the same scope `shareKehikot` writes (the project root,
 *   never the repository's), and only in a project under git, as there.
 * - The home folder is never written into, and a folder that refuses the
 *   write (read-only) keeps its id in the database only.
 *
 * File I/O only. What the database says is `projects.ts`'s business.
 */

/** Read the id a folder carries, or null: no file, unreadable, or not a `projectFileSchema`. */
export function readProjectId(root: string): string | null {
  const file = projectFile(root)
  if (file === null) return null
  try {
    return readProjectFile(JSON.parse(readFileSync(file, 'utf8')))?.id ?? null
  } catch {
    return null
  }
}

/** Whether a folder is the person's home folder, which this host never writes an id into. */
export function isHome(root: string): boolean {
  const real = (path: string): string => {
    try {
      return realpathSync(resolve(path))
    } catch {
      return resolve(path)
    }
  }
  /* Either spelling of home: `HOME`, what the person's shell calls it (and what
     a test can point elsewhere), and the account's own, which `HOME` cannot hide. */
  const at = real(root)
  return at === real(homedir()) || (!!process.env.HOME && at === real(process.env.HOME))
}

export type Written = 'written' | 'home' | 'missing' | 'refused'

/**
 * Write `{ id, createdAt }` to `<root>/.kehikot/project.json`, atomically (a
 * temporary file beside it, renamed over). `.kehikot/` is made inside a root
 * that exists; the root never is. Never throws: a folder that will not take
 * the write answers `refused`, and the id stays in the database only.
 */
export function writeProjectId(root: string, id: string, git: boolean): Written {
  if (isHome(root)) return 'home'
  if (!projectRootExists(root)) return 'missing'
  const file = projectFile(root)
  if (file === null) return 'refused'
  const beside = `${file}.${process.pid}.tmp`
  try {
    if (!makeUnderRoot(root, dirname(file))) return 'missing'
    writeFileSync(beside, `${JSON.stringify({ id, createdAt: new Date().toISOString() }, null, 2)}\n`)
    renameSync(beside, file)
  } catch {
    try {
      unlinkSync(beside)
    } catch {
      /* Never made. */
    }
    return 'refused'
  }
  if (git) keepOutOfGit(root)
  return 'written'
}

/**
 * The project's `.gitignore`, given the rule that keeps `project.json` out of
 * git, when it lacks it. Append-only, written only when it changes; a missing
 * `.gitignore` is made, because no rule at all would let the id be committed.
 * A `.gitignore` that will not take the write is left; the id is still the id.
 */
function keepOutOfGit(root: string): void {
  const file = resolve(root, '.gitignore')
  let before = ''
  try {
    before = readFileSync(file, 'utf8')
  } catch {
    /* None yet. */
  }
  const after = withProjectFileIgnored(before)
  if (after === before) return
  try {
    writeFileSync(file, after, 'utf8')
  } catch {
    /* Read-only, or not ours to write after all. */
  }
}

/** What git says of a folder's `.kehikot/project.json`. `unknown`: git could not be asked, or would not say. */
export type InGit = 'tracked' | 'untracked' | 'unknown'

/** How long git may take to say it: this is asked while a project is being opened. */
const ASKED_MS = 5_000

/*
 * What git said of each folder, by its real path, while its index stays as it was.
 *
 * Opening a project asked git twice (whether it tracks `project.json`, and anything under `.kehikot/`), and
 * the start asked it for every project, one `spawnSync` after another, twice over — a second at start
 * with forty projects. Both answers come from the repository's index alone, so one `git ls-files` answers
 * both, and it is asked again only when the index changed (its time, size and inode: a commit, an add, a
 * `git rm --cached`). The start asks every project at once, without holding the loop (`askGit`); only a
 * folder met later, or whose index changed, is asked synchronously below.
 */
const answers = new Map<string, { stamp: string; file: InGit; kehikot: boolean }>()

/* One question answers both: what git tracks under `.kehikot/`, `project.json` among it or not. */
const ARGV = (root: string) => ['git', '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-C', root, 'ls-files', '--', KEHIKOT_DIR]

/** The index of the repository holding `at`, as a stamp that changes whenever the index does; `none` outside one. */
function indexStamp(at: string): string {
  try {
    return stampOf(at)
  } catch {
    return 'unreadable'
  }
}

function stampOf(at: string): string {
  for (let dir = at; ; ) {
    const dotGit = join(dir, '.git')
    const found = statSync(dotGit, { throwIfNoEntry: false })
    if (found) {
      let gitDir = dotGit
      if (found.isFile()) {
        /* A linked worktree or a submodule: `gitdir: <path>`, which may be relative to the file. */
        const named = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotGit, 'utf8'))?.[1]?.trim()
        if (!named) return `unreadable ${dotGit}`
        gitDir = resolve(dir, named)
      }
      const index = statSync(join(gitDir, 'index'), { throwIfNoEntry: false })
      return index ? `${gitDir} ${index.ino} ${index.size} ${index.mtimeMs}` : `${gitDir} no index`
    }
    const up = dirname(dir)
    if (up === dir) return 'none'
    dir = up
  }
}

/** What `git ls-files .kehikot` exiting so, with this output, says of the folder. `out` null: git could not be asked. */
function gitSaid(at: string, stamp: string, exitCode: number | null, out: string | null): { stamp: string; file: InGit; kehikot: boolean } {
  const listed = exitCode === 0 && out !== null ? out.split('\n').map((line) => line.trim()) : null
  return {
    stamp,
    /* `project.json` tracked or not; `unknown` where git would not say (not a repository, no git). */
    file: listed ? (listed.includes(`${KEHIKOT_DIR}/${PROJECT_FILE}`) ? 'tracked' : 'untracked') : 'unknown',
    /* Not a repository (128) tracks nothing; anything else git cannot say is treated as tracked inside a checkout. */
    kehikot: listed ? listed.some(Boolean) : exitCode === 128 ? false : checkoutRootOf(at) !== null,
  }
}

/** What git says of the folder now: kept while its index is unchanged, else asked synchronously. */
function answerOf(root: string): { file: InGit; kehikot: boolean } {
  const at = real(root)
  const stamp = indexStamp(at)
  const known = answers.get(at)
  if (known && known.stamp === stamp) return known
  let fresh: ReturnType<typeof gitSaid>
  try {
    const run = Bun.spawnSync(ARGV(at), { env: QUIET_ENV, stdout: 'pipe', stderr: 'ignore', timeout: ASKED_MS })
    fresh = gitSaid(at, stamp, run.exitCode, run.stdout?.toString() ?? null)
  } catch {
    fresh = gitSaid(at, stamp, null, null)
  }
  answers.set(at, fresh)
  return fresh
}

/**
 * Ask git about each folder at once, a few at a time, without holding the loop, so the synchronous
 * questions below are answered from what it said. Never rejects.
 */
export async function askGit(roots: readonly string[], at = 12): Promise<void> {
  const queue = [...new Set(roots.map((root) => real(root)))].filter((root) => projectRootExists(root) && answers.get(root)?.stamp !== indexStamp(root))
  const one = async (root: string): Promise<void> => {
    const stamp = indexStamp(root)
    try {
      const run = Bun.spawn(ARGV(root), { env: QUIET_ENV, stdout: 'pipe', stderr: 'ignore', timeout: ASKED_MS })
      const out = await new Response(run.stdout).text()
      answers.set(root, gitSaid(root, stamp, await run.exited, out))
    } catch {
      answers.set(root, gitSaid(root, stamp, null, null))
    }
  }
  const workers = Array.from({ length: Math.min(at, queue.length) }, async () => {
    for (let root = queue.shift(); root !== undefined; root = queue.shift()) await one(root)
  })
  await Promise.all(workers)
}

/**
 * Whether git tracks the folder's `.kehikot/project.json`. Only the index is read: no hook and no
 * file monitor of the repository is started. Asked again only when the index changed.
 */
export function projectFileInGit(root: string): InGit {
  return answerOf(root).file
}

/**
 * Whether git tracks anything under the folder's `.kehikot/` (a committed `.kehikot`), or cannot say. Only the index
 * is read. Moving such a folder to the tree would change what git tracks in every worktree and clone at once.
 * Asked again only when the index changed.
 */
export function kehikotInGit(root: string): boolean {
  return answerOf(root).kehikot
}

/** Forget what git said; for tests. */
export function forgetGitAnswers(): void {
  answers.clear()
}

/** Whether git tracks `.kehikot/project.json` in this folder — a copy made before the rule existed. */
export function projectFileTracked(root: string): boolean {
  return projectFileInGit(root) === 'tracked'
}

/**
 * Whether this host may write the folder's `project.json`: not when that would
 * change what git tracks there. So not a file git tracks, not one that is there
 * when git cannot say, and in a linked worktree not one the `.gitignore` there
 * would first have to be changed for — the branch is somebody's work in progress.
 */
export function idFileIsOurs(root: string, git: boolean): boolean {
  if (!git) return true
  const file = projectFile(root)
  const said = projectFileInGit(root)
  if (said === 'tracked') return false
  if (said === 'unknown' && file !== null && existsSync(file)) return false
  return mainFolderOf(root) === null || ignored(root)
}

/** Whether the project's own `.gitignore` already keeps `project.json` out of git. */
function ignored(root: string): boolean {
  try {
    return ignoresProjectFile(readFileSync(resolve(root, '.gitignore'), 'utf8'))
  } catch {
    return false
  }
}

const real = (path: string): string => {
  try {
    return realpathSync(path)
  } catch {
    return resolve(path)
  }
}

/**
 * For a folder in a linked git worktree, the same folder in the repository's
 * main checkout, whether or not it is there; null for any other folder.
 */
export function mainFolderOf(root: string): string | null {
  const here = real(root)
  const at = checkoutRootOf(here)
  if (at === null || at.root === at.main) return null
  return real(join(at.main, relative(at.root, here)))
}

let log: (line: string) => void = (line) => console.warn(line)

/** Where this file's lines go. Tests pass a collector; the server leaves the default. */
export function setIdentityLog(next: (line: string) => void): void {
  log = next
}

const said = new Set<string>()

/** One line, once per start for the same words. */
export function sayIdentity(line: string): void {
  if (said.has(line)) return
  said.add(line)
  log(line)
}
