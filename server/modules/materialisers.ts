import { accessSync, constants, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { MODULE_ID } from 'kehikot-module-protocol'
import { buildBun } from './moduleBuilds.ts'
import { RUN_SCRIPT } from './launch.ts'
import { isVersionTag, run, type Runner } from '../git/versions.ts'

/**
 * Running a tagged version of a module beside its checkout.
 *
 * ## Two halves, and the seam between them is on purpose
 *
 * `Materialiser` turns "notes at v1.2.0" into a directory holding a runnable
 * `run.sh`. `VersionRuns` runs that directory on a port of its own, shares the
 * process between every container pinned to the same version, and stops it
 * when none is.
 *
 * Today the only materialiser is `SourceMaterialiser`: a bare mirror of the
 * module's repository, a git worktree at the tag, and `bun install
 * --frozen-lockfile`. The distributed app will map the same tag to a prebuilt
 * release package instead, and that is a second implementation of the same
 * interface — nothing above it changes, including the picker in the frame
 * header. That is the whole reason for the seam.
 *
 * ## The module's own checkout is never touched
 *
 * Not switched, not fetched into, not given a worktree. The mirror is cloned
 * from the checkout's REMOTE, borrowing the checkout's objects only for speed
 * (`--reference-if-able … --dissociate`, which copies what it borrows and keeps
 * no link). The checkout may be somebody's working copy with a half-written
 * change in it; "latest" keeps meaning exactly that checkout.
 *
 * ## Where
 *
 * `versionsDir()` (`machineDirs.ts`): `<module>/repo.git`, `<module>/<tag>/`,
 * `<module>/<tag>.ready` once installed, `<module>/<tag>.log` for what its
 * `run.sh` printed, `<module>/facts.json` for what each tag's manifest said.
 * Machine-level, because it is program code and not a project's data.
 */

/** What preparing a version is doing, for the page: "Preparing Notes v1.2.0… installing". */
export type Step = 'fetching' | 'checking out' | 'installing' | 'starting'

/** The module a version is OF: its id, what to call it, its checkout, and the remote the tags are on. */
export interface Source {
  id: string
  name: string
  /** The module's own checkout, from its registration. Read from, never written to. */
  dir: string
  /** The repository the tags live on, or null for a module installed as a bundle: it has no checkout to read tags from. */
  remote: string | null
  /** The module was installed as a ready-built bundle, so a version is its release's bundle (`BundleMaterialiser`). */
  bundled?: boolean
}

/** A version on disk, ready to be run. */
export interface Tree {
  dir: string
  /** Absolute, inside `dir`. */
  script: string
}

export type Prepared = { ok: true; tree: Tree } | { ok: false; why: string }

/**
 * Turns a module and a tag into something runnable.
 *
 * The one interface the rest of the host knows. A future implementation that
 * unpacks a prebuilt package answers the same three questions.
 */
export interface Materialiser {
  /** Make the version runnable, saying each slow step as it starts. Idempotent. */
  prepare(source: Source, tag: string, step: (step: Step) => void): Promise<Prepared>
  /** Whether a version is already prepared, without preparing it. */
  prepared(id: string, tag: string): Tree | null
  /** Where a version's run log is written. */
  log(id: string, tag: string): string
}

const CLONE_TIMEOUT_MS = 5 * 60_000
const FETCH_TIMEOUT_MS = 2 * 60_000
const INSTALL_TIMEOUT_MS = 10 * 60_000

/** Whether a module id and a tag are safe to make a path out of. Both are checked, never trusted. */
export function safe(id: string, tag: string): boolean {
  return MODULE_ID.test(id) && !id.includes('..') && isVersionTag(tag)
}

/**
 * A version from source: a worktree at the tag, its dependencies installed.
 */
export class SourceMaterialiser implements Materialiser {
  readonly #root: string
  readonly #run: Runner
  readonly #bun: typeof buildBun

  constructor(root: string, runner: Runner = run, bun: typeof buildBun = buildBun) {
    this.#root = root
    this.#run = runner
    this.#bun = bun
  }

  #module(id: string): string {
    return join(this.#root, id)
  }

  tree(id: string, tag: string): string {
    return join(this.#module(id), tag)
  }

  log(id: string, tag: string): string {
    return join(this.#module(id), `${tag}.log`)
  }

  prepared(id: string, tag: string): Tree | null {
    if (!safe(id, tag)) return null
    const dir = this.tree(id, tag)
    const script = join(dir, RUN_SCRIPT)
    return existsSync(join(this.#module(id), `${tag}.ready`)) && existsSync(script) ? { dir, script } : null
  }

  async prepare(source: Source, tag: string, step: (step: Step) => void): Promise<Prepared> {
    if (!safe(source.id, tag)) return { ok: false, why: `"${tag}" is not a version tag this host will run.` }
    const already = this.prepared(source.id, tag)
    if (already) return { ok: true, tree: already }

    const remote = source.remote
    if (!remote) return { ok: false, why: `${source.name} has no git remote and ${tag} has no ready-built copy, so there is nothing to run.` }
    const home = this.#module(source.id)
    const mirror = join(home, 'repo.git')
    const dir = this.tree(source.id, tag)
    const ready = join(home, `${tag}.ready`)
    mkdirSync(home, { recursive: true })

    step('fetching')
    if (!existsSync(join(mirror, 'HEAD'))) {
      rmSync(mirror, { recursive: true, force: true })
      const borrow = existsSync(source.dir) ? ['--reference-if-able', source.dir, '--dissociate'] : []
      const cloned = await this.#run(['git', 'clone', '--bare', '--quiet', ...borrow, remote, mirror], {
        timeoutMs: CLONE_TIMEOUT_MS,
      })
      if (!cloned.ok) {
        rmSync(mirror, { recursive: true, force: true })
        return { ok: false, why: `could not copy ${remote}: ${cloned.why}` }
      }
    }
    const fetched = await this.#run(
      ['git', '-C', mirror, 'fetch', '--quiet', '--force', remote, `refs/tags/${tag}:refs/tags/${tag}`],
      { timeoutMs: FETCH_TIMEOUT_MS },
    )
    if (!fetched.ok) return { ok: false, why: `could not fetch ${tag} from ${remote}: ${fetched.why}` }

    step('checking out')
    if (existsSync(dir)) {
      /* A tree from an attempt that did not finish. Taken away whole: it has no
         `.ready`, so nothing is running from it and nothing in it is anybody's. */
      await this.#run(['git', '-C', mirror, 'worktree', 'remove', '--force', dir])
      rmSync(dir, { recursive: true, force: true })
      await this.#run(['git', '-C', mirror, 'worktree', 'prune'])
    }
    const added = await this.#run(['git', '-C', mirror, 'worktree', 'add', '--detach', '--force', dir, `refs/tags/${tag}`])
    if (!added.ok) return { ok: false, why: `could not check out ${tag}: ${added.why}` }

    step('installing')
    if (existsSync(join(dir, 'package.json'))) {
      const frozen = existsSync(join(dir, 'bun.lock')) || existsSync(join(dir, 'bun.lockb'))
      /* The host's own Bun, as an installed copy's install: not the one on the PATH. */
      const own = this.#bun()
      const installed = await this.#run([own.bun, 'install', ...(frozen ? ['--frozen-lockfile'] : [])], {
        cwd: dir,
        env: own.env,
        timeoutMs: INSTALL_TIMEOUT_MS,
      })
      if (!installed.ok) return { ok: false, why: `bun install failed in ${tag}: ${installed.why}` }
      /* The stamp a module's `run.sh` looks for (see the protocol's template),
         so its first start does not install a second time. */
      if (existsSync(join(dir, 'node_modules'))) writeFileSync(join(dir, 'node_modules', '.kehikot-installed'), '')
    }

    const script = join(dir, RUN_SCRIPT)
    if (!existsSync(script)) return { ok: false, why: `${tag} has no ${RUN_SCRIPT}, so there is nothing to run.` }
    try {
      accessSync(script, constants.X_OK)
    } catch {
      return { ok: false, why: `${RUN_SCRIPT} in ${tag} is not executable.` }
    }
    writeFileSync(ready, `${tag}\n`)
    return { ok: true, tree: { dir, script } }
  }

  /**
   * Take away the prepared versions no container has pinned for `graceMs`.
   *
   * A version found unpinned is marked (`<tag>.unpinned`, holding when) and
   * left; once the mark is older than the grace period, its tree and its files
   * beside it are removed. A pin that comes back before then takes the mark
   * off, and nothing is prepared again. `running` (version keys) is never
   * touched, pinned or not. The mirror and what each tag's manifest said
   * (`facts.json`) stay: pinning the version again is a checkout and an
   * install, nothing more. `measure` says how much room a tree gave back.
   * Returns the room given back.
   */
  async prune(
    pinned: ReadonlySet<string>,
    running: ReadonlySet<string>,
    options: { now?: number; graceMs?: number; measure?: (dir: string) => Promise<number> } = {},
  ): Promise<number> {
    const now = options.now ?? Date.now()
    const grace = options.graceMs ?? PRUNE_AFTER_MS
    let freed = 0
    for (const id of readdirSafe(this.#root)) {
      if (!MODULE_ID.test(id) || id.includes('..')) continue
      const home = this.#module(id)
      const mirror = join(home, 'repo.git')
      let removed = false
      for (const tag of readdirSafe(home)) {
        if (!safe(id, tag)) continue
        const key = `${id}@${tag}`
        const mark = join(home, `${tag}.unpinned`)
        if (pinned.has(key) || running.has(key)) {
          rmSync(mark, { force: true })
          continue
        }
        let since = Number.NaN
        try {
          since = Number(readFileSync(mark, 'utf8').trim())
        } catch {
          /* Not marked yet. */
        }
        if (!Number.isFinite(since)) {
          writeFileSync(mark, `${now}\n`)
          continue
        }
        if (now - since < grace) continue
        const dir = this.tree(id, tag)
        freed += (await options.measure?.(dir).catch(() => 0)) ?? 0
        if (existsSync(join(mirror, 'HEAD'))) await this.#run(['git', '-C', mirror, 'worktree', 'remove', '--force', dir])
        rmSync(dir, { recursive: true, force: true })
        for (const suffix of ['.ready', '.log', '.port', '.registry', '.unpinned']) rmSync(join(home, `${tag}${suffix}`), { recursive: true, force: true })
        removed = true
      }
      if (removed && existsSync(join(mirror, 'HEAD'))) await this.#run(['git', '-C', mirror, 'worktree', 'prune'])
    }
    return freed
  }
}

/**
 * What fetches a release's bundle into a folder: the bundle desk's `stage` (`moduleBundles.ts`), by
 * module id, so this file knows no repository and no URL. `into` is the folder to unpack under.
 */
export type StageBundle = (id: string, tag: string, into: string) => Promise<{ ok: true; dir: string } | { ok: false; why: string; none?: boolean }>

/**
 * A version of a module installed as a bundle: the release's own ready-built bundle, downloaded,
 * checked and unpacked as `<module>/<tag>/`, beside the running copy — no git, no `bun install`, no
 * build. The module is the same one that runs as "latest"; only the folder is different, and it runs
 * on a port of its own as any version does.
 *
 * Everything else — where a prepared version is looked for, the `.ready` mark, the run log, the
 * pruning of versions nobody pins — is `SourceMaterialiser`'s, because the layout is the same: a
 * bundle's `run.sh` is what a git tree's is, and removing the folder is removing it. A module that
 * was installed from git is prepared by `SourceMaterialiser` as before. The folder is under
 * `versionsDir()`, which the machine-directory allowlist names (`dev/storage-boundary.ts`).
 */
export class BundleMaterialiser implements Materialiser {
  readonly #root: string
  readonly #source: SourceMaterialiser
  readonly #stage: StageBundle

  constructor(root: string, source: SourceMaterialiser, stage: StageBundle) {
    this.#root = root
    this.#source = source
    this.#stage = stage
  }

  log(id: string, tag: string): string {
    return this.#source.log(id, tag)
  }

  prepared(id: string, tag: string): Tree | null {
    return this.#source.prepared(id, tag)
  }

  prune(...args: Parameters<SourceMaterialiser['prune']>): Promise<number> {
    return this.#source.prune(...args)
  }

  async prepare(source: Source, tag: string, step: (step: Step) => void): Promise<Prepared> {
    if (!source.bundled) return this.#source.prepare(source, tag, step)
    if (!safe(source.id, tag)) return { ok: false, why: `"${tag}" is not a version tag this host will run.` }
    const already = this.#source.prepared(source.id, tag)
    if (already) return { ok: true, tree: already }

    const home = join(this.#root, source.id)
    const dir = this.#source.tree(source.id, tag)
    const ready = join(home, `${tag}.ready`)
    mkdirSync(home, { recursive: true })

    step('fetching')
    const staged = await this.#stage(source.id, tag, join(home, '.incoming'))
    if (!staged.ok) {
      if (staged.none && source.remote) return this.#source.prepare(source, tag, step)
      return { ok: false, why: staged.why }
    }
    /* A folder from an attempt that did not finish has no `.ready`: nothing runs from it. */
    rmSync(dir, { recursive: true, force: true })
    try {
      renameSync(staged.dir, dir)
    } catch (error) {
      rmSync(staged.dir, { recursive: true, force: true })
      return { ok: false, why: `${tag} could not be put in place: ${(error as Error).message}` }
    }
    rmSync(join(home, '.incoming'), { recursive: true, force: true })
    const script = join(dir, RUN_SCRIPT)
    if (!existsSync(script)) return { ok: false, why: `${tag} has no ${RUN_SCRIPT}, so there is nothing to run.` }
    try {
      accessSync(script, constants.X_OK)
    } catch {
      return { ok: false, why: `${RUN_SCRIPT} in ${tag} is not executable.` }
    }
    writeFileSync(ready, `${tag}\n`)
    return { ok: true, tree: { dir, script } }
  }
}

/** How long a prepared version nobody pins is kept before `prune` takes it away. */
export const PRUNE_AFTER_MS = 14 * 24 * 60 * 60_000

function readdirSafe(dir: string): string[] {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}
