import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { logFile, startOfRun } from '../base/moduleLog.ts'
import { ownBytes, packageCache, privateBytes, recordVersions, slimPass, type PassCopy } from '../base/sharedFiles.ts'
import { because } from '../base/traffic.ts'
import { buildBun, builtAt, servedAs, type Copy, type ModuleBuilds } from './moduleBuilds.ts'
import type { Wanted } from './lifecycle.ts'
import type { Registration } from './registrations.ts'
import { headOf } from './updates.ts'
import type { SourceMaterialiser } from './versionRuns.ts'

/**
 * The one pass a host makes over the copies it installed, once per start (the backfill of builds,
 * then giving disk back), and how a copy runs, for its details. What builds a copy is
 * `moduleBuilds.ts`; what one slimming does is `sharedFiles.ts`.
 */

/** What the pass reads of the rest of the host, read when it is used. */
export interface BuildPassDeps {
  registered: ReadonlyMap<string, Registration>
  knownName(id: string): string | null
  /** Whether a folder is an installed copy: the only kind built or slimmed here. */
  isInstalled(dir: string): boolean
  builds: Pick<ModuleBuilds, 'backfill' | 'state' | 'failure'>
  /** The processes this host started. */
  nursery: { holds(id: string): boolean }
  /** The modules started and not answering yet. */
  starting: { has(id: string): boolean }
  wantedNow(): Pick<Wanted, 'needed' | 'warm'>
  /** The versions running now, as `<module>@<tag>`. */
  versionRuns: { all(): readonly { key: string }[] }
  materialiser: Pick<SourceMaterialiser, 'prune'>
  /** The versions some container has pinned, as `<module>@<tag>`. */
  pinned(): ReadonlySet<string>
  /** The versions directory, and the installed copies'. */
  versions: string
  installs(): string
  run: Parameters<typeof packageCache>[0]
  startup: { mark(step: string): void }
  log?(line: string): void
  /** A timer that holds nothing up: the host may end before it. */
  after?(ms: number, work: () => void): void
}

const BACKFILL_AFTER_MS = 5_000
const BACKFILL_AT_THE_LATEST_MS = 2 * 60_000

export function buildPass(deps: BuildPassDeps) {
  const { registered, knownName, isInstalled, builds, nursery, starting, wantedNow, startup } = deps
  const log = deps.log ?? ((line: string) => console.log(line))
  const after = deps.after ?? ((ms: number, work: () => void) => void setTimeout(work, ms).unref?.())
  const { slim } = buildSlimmer(deps, log)

  /**
   * How a module runs, for its details: ready-built or from source; whether it
   * is being built; and why its build did not finish, with the last of what it
   * printed and where the rest is.
   *
   * Ready-built describes what is RUNNING. For a process this host started, it
   * is what that process said when it started (`servedAs`, from this run's part
   * of the module's log): the protocol's `run` names the build it serves, and
   * anything else is source. Only for a module the host did not start — nothing
   * of its output is here — is it read from the disk instead: whether `dist/` is
   * a build of the commit checked out, which is what its `run.sh` would serve.
   */
  async function buildOf(id: string, dir: string, installed: boolean) {
    const started = nursery.holds(id)
    const head = await headOf(dir)
    const served = started ? servedAs(startOfRun(logFile(id)), !starting.has(id)) : null
    const failure = installed ? builds.failure(id) : null
    return {
      ready: served !== null ? served === 'built' : head !== null && builtAt(dir, head),
      seen: served !== null ? ('running' as const) : ('disk' as const),
      preparing: installed && builds.state(id) !== null,
      failed: failure && (failure.commit === null || failure.commit === head) ? { why: failure.why, lines: failure.lines, log: logFile(id) } : null,
    }
  }

  /**
   * The copies installed before modules were built, built once per host start:
   * in the background, at low priority, once the open kehikko's modules are up,
   * and never one that is running or wanted (`skip`) — that one is built when it
   * next stops. Never holds up a start.
   */
  let backfilled = false
  function backfill(): void {
    if (backfilled) return
    backfilled = true
    after(BACKFILL_AFTER_MS, () => because('the host builds installed copies', () => {
      startup.mark('build backfill begins')
      const copies: Copy[] = []
      for (const registration of registered.values()) {
        if (registration.dir && isInstalled(registration.dir)) copies.push({ id: registration.id, name: knownName(registration.id) ?? registration.id, dir: registration.dir })
      }
      if (!copies.length) return
      void builds
        .backfill(copies, (id) => {
          const { needed, warm } = wantedNow()
          return needed.has(id) || warm.has(id)
        })
        .then((done) => {
          const built = done.filter((one) => one.kind === 'built').length
          if (built) log(`kehikko: built ${built} installed module${built === 1 ? '' : 's'} that had no build of their release`)
        })
        .finally(() => void because('the host slims installed copies', () => slim(copies)))
    }))
  }

  /* With no page open nothing is ever "up", so it happens anyway, later. */
  after(BACKFILL_AT_THE_LATEST_MS, backfill)

  return { buildOf, backfill, backfilled: () => backfilled }
}

function buildSlimmer(deps: BuildPassDeps, log: (line: string) => void) {
  const { run, wantedNow, versions, installs, versionRuns, nursery, builds, pinned, materialiser } = deps
  /**
   * After the background builds: installed copies and prepared versions that
   * are not running share identical package files again, a built copy loses the
   * Vite cache it does not use, and versions no container has pinned for two
   * weeks are taken away. See `sharedFiles.ts` and `prune` in `versionRuns.ts`.
   * Never a checkout somebody registered, never a module running or wanted.
   */
  async function slim(copies: readonly Copy[]): Promise<void> {
    const own = privateBytes()
    const cache = copies[0] ? await packageCache(run, buildBun(), copies[0].dir) : null
    const wanted = () => {
      const { needed, warm } = wantedNow()
      return new Set([...needed, ...warm.keys()])
    }
    const byDir = new Map(copies.map((copy) => [copy.dir, copy.id]))
    const versionTrees: PassCopy[] = []
    for (const id of (existsSync(versions) ? readdirSync(versions, { withFileTypes: true }) : []).filter((one) => one.isDirectory()).map((one) => one.name)) {
      for (const tag of readdirSync(join(versions, id)).filter((name) => existsSync(join(versions, id, `${name}.ready`)))) {
        const dir = join(versions, id, tag)
        byDir.set(dir, `${id}@${tag}`)
        versionTrees.push({ dir, head: tag, built: false })
      }
    }
    const pass: PassCopy[] = [
      ...(await Promise.all(copies.map(async (copy) => {
        const head = await headOf(copy.dir)
        return { dir: copy.dir, head, built: head !== null && builtAt(copy.dir, head) }
      }))),
      ...versionTrees,
    ]
    await slimPass(pass, {
      root: installs(),
      cache,
      privateBytes: own,
      busy(dir) {
        const key = byDir.get(dir)
        if (!key) return true
        if (key.includes('@')) return versionRuns.all().some((one) => one.key === key)
        return nursery.holds(key) || builds.state(key) !== null || wanted().has(key)
      },
      log,
    })
    const pins = pinned()
    const freed = await materialiser.prune(pins, new Set(versionRuns.all().map((one) => one.key)), { measure: (dir) => ownBytes(dir, own) })
    recordVersions(installs(), freed)
  }
  return { slim }
}
