import { existsSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readiness, STAMP_FILE } from 'kehikot-module-protocol/build'

/**
 * The oldest Bun a ready-built module runs on: `Bun.spawn({ terminal })`, which
 * modules that hold a terminal serve their shells with. Also the oldest Bun the desktop
 * app's host may be compiled with (`dev/build-sidecar.ts`).
 */
export const READY_BUILT_BUN = '1.4.0'

/**
 * The marker a module's `run.sh` writes after an install that succeeded, and
 * reads before it starts: it installs again when the marker is missing or when
 * `bun.lock` or `package.json` is newer than it (`-nt`). The same file in
 * the protocol template's `run.sh`, and every module's built from it, made with
 * `touch` — so empty, and its age is all that is read.
 */
export const INSTALLED_MARKER = join('node_modules', '.kehikot-installed')

/**
 * Write that marker after the host's own `bun install --frozen-lockfile`
 * succeeded in a copy (an install, an update), as `run.sh` would have: so the
 * module's first start does not install again. Nothing when there is no
 * `node_modules` (nothing was installed); never a reason anything failed.
 */
export function markInstalled(dir: string, now?: Date): boolean {
  if (!existsSync(join(dir, 'node_modules'))) return false
  const file = join(dir, INSTALLED_MARKER)
  try {
    /* Written by the file system's own clock, which stamps the lockfile and
       package.json too: a JavaScript Date is whole milliseconds, so a marker
       stamped with `new Date()` can land BEFORE a lockfile written in the same
       millisecond (a Linux file system keeps nanoseconds) and `-nt` would then
       call the install stale. A given `now` is used as given. */
    rmSync(file, { force: true })
    writeFileSync(file, '')
    if (now) utimesSync(file, now, now)
    else {
      /* An input stamped later than this clock (a copied checkout, a skewed clock): the marker goes just past it. */
      const latest = Math.max(...INSTALL_INPUTS.map((name) => newest(join(dir, name))))
      if (statSync(file).mtimeMs <= latest) utimesSync(file, (latest + 1) / 1000, (latest + 1) / 1000)
    }
    return true
  } catch {
    return false
  }
}

/** What run.sh compares the marker against. */
const INSTALL_INPUTS = ['bun.lock', 'package.json']

/** A file's modification time in ms, 0 when it is not there. */
function newest(path: string): number {
  try {
    return statSync(path).mtimeMs
  } catch {
    return 0
  }
}

/**
 * What the process the host started is serving, from what it printed: the
 * protocol's `run` (`kehikot-module-protocol/run`, 2.17.0) says
 * `<id> serves its built page on <origin>/app (<sha7>)` once it is listening,
 * and `… — refused, see above` when the build was not this commit's. Anything
 * else — Vite, an older module — is the module's source. Null while nothing
 * of this run says either way and it has not answered yet.
 */
export function servedAs(lines: readonly string[], answered: boolean): 'built' | 'source' | null {
  for (const line of lines) {
    if (/ serves its built page on \S+\/app \([0-9a-f]{7,}\)\s*$/.test(line)) return 'built'
    if (/ serves its built page on \S+ — refused/.test(line) || /: NOT serving the built page\./.test(line)) return 'source'
  }
  return answered ? 'source' : null
}

/** Whether a checkout's `package.json` names a `build` script. Read as data; nothing is run. */
export function hasBuildScript(dir: string): boolean {
  try {
    const json = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { scripts?: Record<string, unknown> } | null
    return typeof json?.scripts?.build === 'string' && json.scripts.build.trim().length > 0
  } catch {
    return false
  }
}

/**
 * Whether a copy has ADOPTED ready-built copies, which is the only kind this
 * host builds. Two things, both read as data from the disk:
 *
 *  - a `build` script, and
 *  - a `run.sh` that checks the stamp (`dist/.kehikot-built`, `STAMP_FILE`) and
 *    serves the build when it names the commit: the protocol template's
 *    `run.sh`, which modules built from it have.
 *
 * A module with only a `build` script has an older, unrelated one (a plain
 * `vite build`, its own production path); nothing would ever serve what it
 * made, and running it only reports a failure that is not one. Such a module
 * is not built, has no status line, and runs from source.
 */
export function adoptedReadyBuilt(dir: string): boolean {
  if (!hasBuildScript(dir)) return false
  try {
    return readFileSync(join(dir, 'run.sh'), 'utf8').includes(STAMP_FILE)
  } catch {
    return false
  }
}

/** Whether `dist/` is a build of `commit` that the module's `run.sh` would serve: the protocol's own rule (`readiness`). */
export function builtAt(dir: string, commit: string): boolean {
  return readiness(dir, join(dir, 'dist'), commit).ok
}

/** Whether Bun `version` is older than `least`. Anything that does not read as a version is older. */
export function olderBun(version: string, least: string = READY_BUILT_BUN): boolean {
  /* Here rather than `versions.ts`, which imports `updates.ts`, which imports this. */
  const parts = (text: string) => /^v?(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?$/.exec(text.trim())
  const have = parts(version)
  const need = parts(least)
  if (!have || !need) return true
  for (let i = 1; i <= 3; i++) {
    const d = Number(have[i]) - Number(need[i])
    if (d !== 0) return d < 0
  }
  /* A pre-release of the version needed is older than it. */
  return have[4] !== undefined && need[4] === undefined
}

/**
 * Why nothing can be built on this machine, or null. Two Buns: the one the
 * build runs on (this process's), and the one the built module is served by
 * (`bun` on the `PATH` a module's `run.sh` is given).
 */
export async function whyNoBuilds(onPath: () => Promise<string | null>, own: string = Bun.version): Promise<string | null> {
  if (olderBun(own)) return `this Kehikot runs on Bun ${own}, and a ready-built module needs Bun ${READY_BUILT_BUN} or later, so modules run from source`
  const theirs = await onPath()
  /* No bun at all: no module starts, built or not, and the start says so. */
  if (theirs === null) return null
  if (olderBun(theirs)) {
    return `the bun on this computer is ${theirs}, and a ready-built module needs Bun ${READY_BUILT_BUN} or later to run, so modules run from source until it is updated`
  }
  return null
}

/**
 * The command and environment a build runs with: this process's own Bun.
 *
 * A host run from a checkout is `bun` already. Inside the desktop app it is a
 * compiled binary, which is Bun when `BUN_BE_BUN=1` is set; a `bun` that is
 * that binary goes first on the build's `PATH`, so a script that says `bun
 * run build.ts` runs on it too, and not on whatever the person has.
 *
 * The folder put first is named in `KEHIKOT_HOST_PATH` (`HOST_PATH_ENV`), so
 * a module can take it off again for what it starts on the person's behalf
 * (`personEnv` in the protocol's `/serve`): a session or a shell that
 * inherits it without `BUN_BE_BUN` would boot this host on every `bun`.
 */
export const shims = new Map<string, string>()
