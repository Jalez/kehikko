import { realpathSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'

/**
 * Where this machine's own Kehikot state lives — spelled once, here.
 *
 * Six things are machine-level rather than project-level: the canvases cache
 * (`frame.sqlite`), the module registry (`modules/<id>.json`), the module
 * versions a container can be pinned to (`versions/`), the modules installed
 * from the app (`installed/`), the last official module list read from where
 * it is published (`official-modules.json`) and the person's own list of
 * modules added from a repository (`my-modules.json`). Everything else belongs
 * under `<project>/.kehikot/`.
 *
 * They live in `~/Library/Application Support/Kehikot/` on macOS (the place
 * the platform keeps an app's own data), and `$XDG_DATA_HOME/kehikot` (default
 * `~/.local/share/kehikot`) elsewhere.
 *
 * ## Environment
 *
 * `KEHIKOT_FRAME_DB` and `KEHIKOT_MODULES_DIR` point either one somewhere else
 * (tests, scratch hosts).
 */

type Env = Record<string, string | undefined>

/** The overrides that move a machine-level location: the places a test or scratch host points elsewhere. */
const OVERRIDES = [
  'KEHIKOT_FRAME_DB',
  'KEHIKOT_MODULES_DIR',
  'KEHIKOT_VERSIONS_DIR',
  'KEHIKOT_INSTALLS_DIR',
  'KEHIKOT_OFFICIAL_CACHE',
  'KEHIKOT_LOGS_DIR',
] as const

/** A path with its deepest existing folder resolved through symlinks (`/var` is `/private/var` on macOS), so a folder not made yet still compares. */
function realOrResolved(path: string): string {
  let at = resolve(path)
  const rest: string[] = []
  for (;;) {
    try {
      return join(realpathSync(at), ...rest.slice().reverse())
    } catch {
      const up = dirname(at)
      if (up === at) return resolve(path)
      rest.push(basename(at))
      at = up
    }
  }
}

/**
 * Whether this is a scratch host — one a test or an agent started to look at,
 * not the person's own: `KEHIKOT_SCRATCH=1`, or any machine-directory override
 * pointing under a temp directory. Such a host must be told its project
 * (`KEHIKOT_SEED_PROJECT`); it never falls back to a real folder (`adopt`).
 */
export function scratchHost(env: Env = process.env): boolean {
  if (env.KEHIKOT_SCRATCH === '1') return true
  const temps = [...new Set([tmpdir(), '/tmp', '/var/tmp', '/private/tmp', '/private/var/folders', '/var/folders'].map(realOrResolved))]
  return OVERRIDES.some((name) => {
    const value = env[name]
    if (!value) return false
    const at = realOrResolved(value)
    return temps.some((temp) => at === temp || at.startsWith(temp + sep))
  })
}

function home(env: Env): string {
  return env.HOME || homedir()
}

/** `~/Library/Application Support/Kehikot` (macOS) or the XDG equivalent. */
export function machineDir(env: Env = process.env, platform: string = process.platform): string {
  if (platform === 'darwin') return join(home(env), 'Library', 'Application Support', 'Kehikot')
  return join(env.XDG_DATA_HOME || join(home(env), '.local', 'share'), 'kehikot')
}

/** The canvases cache. `KEHIKOT_FRAME_DB` overrides it. */
export function frameDbFile(env: Env = process.env): string {
  return env.KEHIKOT_FRAME_DB || join(machineDir(env), 'frame.sqlite')
}

/** The module registry. `KEHIKOT_MODULES_DIR` overrides it. */
export function modulesDir(env: Env = process.env): string {
  return env.KEHIKOT_MODULES_DIR || join(machineDir(env), 'modules')
}

/**
 * Where module VERSIONS are materialised: one bare mirror per module and one
 * working tree per module and tag, `versions/<module>/repo.git` and
 * `versions/<module>/<tag>/` — see `server/modules/versionRuns.ts`. Machine-level
 * because it is program code, not anybody's project data, and because two
 * projects pinned to the same tag run the same tree. `KEHIKOT_VERSIONS_DIR`
 * overrides it (tests, scratch hosts).
 */
export function versionsDir(env: Env = process.env): string {
  return env.KEHIKOT_VERSIONS_DIR || join(machineDir(env), 'versions')
}

/**
 * Where the output of the modules this host starts is kept, one file per
 * module — see `server/base/moduleLog.ts`. `~/Library/Logs/Kehikot` on macOS, where
 * Console looks; beside the rest of the machine's Kehikot state elsewhere.
 * `KEHIKOT_LOGS_DIR` overrides it (tests, scratch hosts).
 */
export function logsDir(env: Env = process.env, platform: string = process.platform): string {
  if (env.KEHIKOT_LOGS_DIR) return env.KEHIKOT_LOGS_DIR
  if (platform === 'darwin') return join(home(env), 'Library', 'Logs', 'Kehikot')
  return join(machineDir(env, platform), 'logs')
}

/**
 * The host's own log: what this process printed (its `console`), its uncaught
 * errors and a start line — see `server/base/hostLog.ts`. Beside the modules' logs
 * in `logsDir()`, so `KEHIKOT_LOGS_DIR` moves it with them.
 */
export function hostLogFile(env: Env = process.env, platform: string = process.platform): string {
  return join(logsDir(env, platform), 'host.log')
}

/**
 * The page's log: the canvas page's console warnings and errors, its uncaught
 * errors and the decisions it made (which address a frame got, and why), told
 * to this host at `POST /host/log` — see `server/base/pageLog.ts`. Beside `hostLogFile`.
 */
export function pageLogFile(env: Env = process.env, platform: string = process.platform): string {
  return join(logsDir(env, platform), 'page.log')
}

/**
 * Where modules installed from the app are cloned — official ones and the
 * person's own (`myModulesFile`): one checkout per module id, `installed/<id>/` — see `server/modules/installs.ts`. Machine-level for
 * `versionsDir`'s reason: it is program code, and it must never land in
 * somebody's own working copy. `KEHIKOT_INSTALLS_DIR` overrides it.
 */
export function installsDir(env: Env = process.env): string {
  return env.KEHIKOT_INSTALLS_DIR || join(machineDir(env), 'installed')
}

/**
 * The last official module list this host read from where it is published —
 * see `server/modules/officialSource.ts`. One small file beside the rest: it is what
 * the app knows about which modules exist, not anything of a project's, and a
 * host started offline reads it to still offer what it saw before.
 * `KEHIKOT_OFFICIAL_CACHE` overrides it (tests, scratch hosts).
 */
export function officialListFile(env: Env = process.env): string {
  return env.KEHIKOT_OFFICIAL_CACHE || join(machineDir(env), 'official-modules.json')
}

/**
 * The last signed update feed this host read, with its ETag — see
 * `server/modules/updateFeed.ts`. Written only when the feed changed.
 * `KEHIKOT_UPDATE_FEED_CACHE` overrides it (tests, scratch hosts).
 */
export function updateFeedFile(env: Env = process.env): string {
  return env.KEHIKOT_UPDATE_FEED_CACHE || join(machineDir(env), 'update-feed.json')
}

/**
 * Which protocol package each Kehikot app release shipped, as last read from
 * the app tags of the host's repository — see `server/modules/appProtocols.ts`. One
 * small file beside the official list's cache, so a host started offline can
 * still say which Kehikot a module release works with.
 * `KEHIKOT_APP_PROTOCOLS_CACHE` overrides it (tests, scratch hosts).
 */
export function appProtocolsFile(env: Env = process.env): string {
  return env.KEHIKOT_APP_PROTOCOLS_CACHE || join(machineDir(env), 'app-protocols.json')
}

/**
 * "My modules": the modules this person added from a repository, private or
 * not, that are on no official list — see `server/modules/myModules.ts`. One small
 * file beside the official list's cache. It is this machine's alone: never
 * published, never proposed, never read by another install, and nothing in it
 * leaves the machine. `KEHIKOT_MY_MODULES` overrides it (tests, scratch hosts).
 */
export function myModulesFile(env: Env = process.env): string {
  return env.KEHIKOT_MY_MODULES || join(machineDir(env), 'my-modules.json')
}

/**
 * The person's own suggested layouts ("Save this kehikko as a layout…" → just
 * me), one `<slug>.json` each — see `src/shared/layouts.ts` and
 * `server/projects/layouts.ts`. Machine-level because they are this person's for every
 * project; a layout for one project goes in that project's
 * `.kehikot/host/layouts/` instead. `KEHIKOT_LAYOUTS_DIR` overrides it (tests,
 * scratch hosts).
 */
export function layoutsDir(env: Env = process.env, platform: string = process.platform): string {
  return env.KEHIKOT_LAYOUTS_DIR || join(machineDir(env, platform), 'layouts')
}

/**
 * Try it's machine-level store (protocol 2.169.0, a scratch location): its step timings, the build caches it shares
 * between tries and the recipes it keeps for the person. The host never writes here; it is spelled once so a scratch
 * host and the test suite point it with every other machine location. `KEHIKOT_TRY_DIR` overrides it.
 */
export function tryDir(env: Env = process.env, platform: string = process.platform): string {
  return env.KEHIKOT_TRY_DIR || join(machineDir(env, platform), 'try')
}

/**
 * The archives of CI pictures a person opened (protocol 2.191.0, `server/trackers/shots.ts`): kept per commit so that
 * looking again downloads nothing, bounded in all, the one used longest ago going first. Machine-level because it is a
 * copy of what a tracker keeps, never a project's data. `KEHIKOT_SHOTS_DIR` overrides it (tests, scratch hosts).
 */
export function shotsDir(env: Env = process.env, platform: string = process.platform): string {
  return env.KEHIKOT_SHOTS_DIR || join(machineDir(env, platform), 'ci-shots')
}

/**
 * Per-install secrets one module presents to another, one file each, readable
 * only by the user: today Review's Factory key, `keys/review-factory.key`
 * (kehikko-review, created on its first start). Machine-level because it
 * belongs to this install, not to any project, and must never be committed.
 * `KEHIKOT_KEYS_DIR` overrides it (tests, scratch hosts).
 */
export function keysDir(env: Env = process.env, platform: string = process.platform): string {
  return env.KEHIKOT_KEYS_DIR || join(machineDir(env, platform), 'keys')
}

/**
 * Factory's per-author re-review rules (`factory/author-rules.json`,
 * kehikko-factory): a person's rule for when an author's work is ready for
 * another look holds in every project, so it is the machine's, not one
 * project's. `KEHIKOT_FACTORY_DIR` overrides it (tests, scratch hosts).
 */
export function factoryDir(env: Env = process.env, platform: string = process.platform): string {
  return env.KEHIKOT_FACTORY_DIR || join(machineDir(env, platform), 'factory')
}

/**
 * Where each running host keeps its launch secret (protocol 2.148.0, `server/base/launchSecret.ts`):
 * `launch/<port>`, one file per port, readable only by the user. Per port because two hosts can run
 * on one machine at once (the app's and a development one) and each mints its own; whoever started a
 * host — the desktop shell, `claim.ts` — knows its port and reads that one file. Machine-level for
 * `keysDir`'s reason: a secret of this install, never a project's, never committed.
 * `KEHIKOT_LAUNCH_DIR` overrides it (tests, scratch hosts).
 */
export function launchDir(env: Env = process.env, platform: string = process.platform): string {
  return env.KEHIKOT_LAUNCH_DIR || join(machineDir(env, platform), 'launch')
}

/** The launch secret of the host on `port`: `launchDir()/<port>`. */
export function launchSecretFile(port: number, env: Env = process.env, platform: string = process.platform): string {
  return join(launchDir(env, platform), String(port))
}

/**
 * Where the Browser module keeps its Chromium profile, so its logins survive a
 * restart (kehikko-browser `browser/engine.ts`, `profileDir`). Not this host's
 * to write: the host only measures it for the storage overview
 * (`server/projects/storage.ts`). `KEHIKOT_BROWSER_PROFILE` points it elsewhere (tests).
 */
export function browserProfileDir(env: Env = process.env): string {
  return env.KEHIKOT_BROWSER_PROFILE || join(machineDir(env), 'browser-profile') // kehikot-storage: allow the Browser module's profile, measured read-only for the storage overview
}

/**
 * What the host last read of GitHub's API (release lists, notes), with each
 * answer's ETag and the times of the calls made anonymously this hour: so a
 * restart asks with `If-None-Match` (a 304 is free), keeps within the hourly
 * budget, and can still show the last good release list when GitHub cannot be
 * read — see `server/git/github.ts`. `KEHIKOT_GITHUB_CACHE` overrides it.
 */
export function githubCacheFile(env: Env = process.env): string {
  return env.KEHIKOT_GITHUB_CACHE || join(machineDir(env), 'github-cache.json')
}

/**
 * What Kehikot has spent of its own share of the person's signed-in GitHub
 * limit in the account's current window, and any wait GitHub asked for: so a
 * restart neither spends the share again nor asks while GitHub said to wait —
 * see `server/git/githubAccount.ts`. Never a token or an answer.
 * `KEHIKOT_GITHUB_ACCOUNT` overrides it.
 */
export function githubAccountFile(env: Env = process.env): string {
  return env.KEHIKOT_GITHUB_ACCOUNT || join(machineDir(env), 'github-account.json')
}

/**
 * Sockets this host's own helper processes listen on: today the module host's
 * control socket, `run/module-host-<port>.sock` — see `server/moduleHost/wire.ts`.
 * Only this user may enter it (0700), which the supervisor sets when it makes
 * it. Nothing is kept here: a socket is made at a start and removed at a stop.
 * `KEHIKOT_RUN_DIR` overrides it (tests, scratch hosts); keep that short — a
 * Unix socket's path may be at most 103 bytes.
 */
export function runDir(env: Env = process.env, platform: string = process.platform): string {
  return env.KEHIKOT_RUN_DIR || join(machineDir(env, platform), 'run')
}
