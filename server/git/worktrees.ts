import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'

import { run as runCommand, type Runner } from './versions.ts'

/**
 * The git checkouts of a project, as git lists them now: the repository the project's folder is in and
 * the repositories directly in it, each with its linked worktrees.
 *
 * Read only. `git worktree list` takes no lock and writes nothing; it is run by its arguments alone, in
 * the quiet environment, with the repository's hooks and file monitor off, and stopped after `GIT_MS`.
 * Nothing is kept but the last answer, in memory, for as long as the files git keeps the list in are the
 * ones it was read from (`stampOf`). A path and a branch are what a repository says, so text to show.
 */

/** One checkout: a repository's main one, or a linked worktree. */
export interface Worktree {
  folder: string
  /** The repository's own checkout, not a linked worktree. */
  main: boolean
  bare: boolean
  /** Null when no branch is checked out (`head` is then what is). */
  branch: string | null
  head: string | null
  /** Why it is locked; '' when locked with no reason said. Null: not locked. */
  locked: string | null
  /** There is no checkout at its folder now (what git calls prunable, or a disk that is not here). Looked at each time, not git's word. */
  gone: boolean
}

export interface Repository {
  /** Its name to show: the folder it is in. */
  name: string
  /** A folder of it, to ask git in: the project's own, or the one in it. */
  folder: string
  /** Where git keeps it: one repository, however many of its checkouts are in the project. */
  common: string
}

/** What git said of a repository; null when it could not say (not installed, too slow, refused). */
export type Listed = { repository: Repository; worktrees: readonly Worktree[] | null }

export const GIT_MS = 3_000
/** How long an answer git did not give is left alone, so a slow repository is not asked at every look. */
export const FAILED_MS = 30_000
export const REPOSITORIES_MAX = 64
export const WORKTREES_MAX = 1_000
const ENTRIES_MAX = 2_000
const AT_ONCE = 4

/* ---- which repositories ---- */

const isDir = async (path: string): Promise<boolean> => {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

const isThere = async (path: string): Promise<boolean> => {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

/** Where git keeps the repository a folder's `.git` names, by reading that and starting nothing; null when there is none. */
async function commonOf(folder: string): Promise<string | null> {
  const dot = join(folder, '.git')
  try {
    const at = await stat(dot)
    if (at.isDirectory()) return dot
    if (!at.isFile() || at.size > 4096) return null
    const said = /^gitdir: (.+?)\s*$/m.exec(await readFile(dot, 'utf8'))?.[1]
    if (!said) return null
    const own = isAbsolute(said) ? resolve(said) : resolve(folder, said)
    try {
      return resolve(own, (await readFile(join(own, 'commondir'), 'utf8')).trim())
    } catch {
      /* A submodule, or a repository whose folder was put elsewhere: it is its own. */
      return (await isDir(own)) ? own : null
    }
  } catch {
    return null
  }
}

/**
 * The repositories of a project: the one its folder is in (there or above), and those directly in it. A link
 * to a folder is not a folder in it, and a repository with several checkouts in the project is one.
 */
export async function repositoriesOf(project: string): Promise<Repository[]> {
  const found = new Map<string, Repository>()
  /* Called what the folder of its main checkout is, whichever of its checkouts it was met in. */
  const add = (folder: string, common: string | null): void => {
    if (common === null || found.has(common) || found.size >= REPOSITORIES_MAX) return
    found.set(common, { name: basename(common) === '.git' ? basename(dirname(common)) : basename(folder), folder, common })
  }
  for (let at = resolve(project); ; at = dirname(at)) {
    const common = await commonOf(at)
    if (common !== null) {
      add(resolve(project), common)
      break
    }
    if (dirname(at) === at) break
  }
  let names: string[] = []
  try {
    const entries = await readdir(project, { withFileTypes: true })
    names = entries.slice(0, ENTRIES_MAX).flatMap((one) => (one.isDirectory() && one.name !== '.git' ? [one.name] : []))
  } catch {
    /* The folder is gone or unreadable. */
  }
  const commons = await Promise.all(names.map((name) => commonOf(join(project, name))))
  names.forEach((name, i) => add(join(project, name), commons[i]!))
  return [...found.values()]
}

/* ---- what git says ---- */

/** `git worktree list --porcelain -z`: records ended by an empty line, lines ended by NUL, so no path or reason can look like another line. */
export function parseWorktrees(out: string): Worktree[] {
  const all: Worktree[] = []
  for (const record of out.split('\0\0')) {
    const lines = record.split('\0').filter(Boolean)
    const first = lines[0]
    if (!first?.startsWith('worktree ')) continue
    if (all.length >= WORKTREES_MAX) break
    const said = new Map(
      lines.slice(1).map((line) => {
        const at = line.indexOf(' ')
        return at < 0 ? ([line, ''] as const) : ([line.slice(0, at), line.slice(at + 1)] as const)
      }),
    )
    const word = (key: string): string | null => said.get(key) ?? null
    const ref = word('branch')
    all.push({
      folder: first.slice('worktree '.length),
      main: all.length === 0,
      bare: said.has('bare'),
      branch: ref ? ref.replace(/^refs\/heads\//, '') : null,
      head: word('HEAD'),
      locked: word('locked'),
      gone: false,
    })
  }
  return all
}

/**
 * What git keeps the list in, as it was last written: `worktrees` (one made or removed), each one's `HEAD`
 * (another branch), `gitdir` (moved) and `locked`, and the repository's own `HEAD`.
 */
async function stampOf(common: string): Promise<string> {
  const mark = async (path: string): Promise<string> => {
    try {
      const at = await stat(path)
      return `${at.mtimeMs}/${at.ino}/${at.size}`
    } catch {
      return '-'
    }
  }
  const trees = join(common, 'worktrees')
  let names: string[] = []
  try {
    names = (await readdir(trees)).sort().slice(0, WORKTREES_MAX)
  } catch {
    /* None linked. */
  }
  const files = [join(common, 'HEAD'), trees, ...names.flatMap((name) => ['HEAD', 'gitdir', 'locked'].map((file) => join(trees, name, file)))]
  return `${names.join('\0')}\n${(await Promise.all(files.map(mark))).join(' ')}`
}

const later = (ms: number): Promise<null> => new Promise((done) => void setTimeout(() => done(null), ms).unref?.())

interface Kept {
  stamp: string
  worktrees: Worktree[] | null
  at: number
}

export class Worktrees {
  readonly #kept = new Map<string, Kept>()
  readonly #asking = new Map<string, Promise<Worktree[] | null>>()

  constructor(
    private readonly run: Runner = runCommand,
    private readonly now: () => number = Date.now,
    private readonly ms: number = GIT_MS,
  ) {}

  /** Every checkout of a project's repositories, as git lists them. A folder is looked at now, whatever was kept. */
  async of(project: string): Promise<Listed[]> {
    const repositories = await repositoriesOf(project)
    const out: Listed[] = []
    for (let i = 0; i < repositories.length; i += AT_ONCE) {
      out.push(...(await Promise.all(repositories.slice(i, i + AT_ONCE).map(async (repository) => ({ repository, worktrees: await this.#list(repository) })))))
    }
    return out
  }

  async #list(repository: Repository): Promise<Worktree[] | null> {
    const stamp = await stampOf(repository.common)
    const kept = this.#kept.get(repository.common)
    const good = kept?.stamp === stamp && (kept.worktrees !== null || this.now() - kept.at < FAILED_MS)
    const listed = good ? kept.worktrees : await this.#ask(repository, stamp)
    return listed && Promise.all(listed.map(async (one) => ({ ...one, gone: !one.bare && !(await isThere(join(one.folder, '.git'))) })))
  }

  /** Two looks at once are one question. */
  #ask(repository: Repository, stamp: string): Promise<Worktree[] | null> {
    const asking = this.#asking.get(repository.common)
    if (asking) return asking
    const asked = this.#git(repository).then((worktrees) => {
      this.#kept.set(repository.common, { stamp, worktrees, at: this.now() })
      return worktrees
    })
    const done = asked.finally(() => this.#asking.delete(repository.common))
    this.#asking.set(repository.common, done)
    return done
  }

  async #git(repository: Repository): Promise<Worktree[] | null> {
    const argv = ['git', '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-C', repository.folder, 'worktree', 'list', '--porcelain', '-z']
    /* The runner stops it; one that does not stop is not waited for either. */
    const ran = await Promise.race([this.run(argv, { timeoutMs: this.ms }), later(this.ms + 500)])
    return ran?.ok ? parseWorktrees(ran.out) : null
  }
}
