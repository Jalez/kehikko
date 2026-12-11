import type { Built, Copy } from './moduleBuilds.ts'

/**
 * An installed copy started without its build: said, and built at once.
 *
 * An installed copy that has adopted ready-built copies (`adoptedReadyBuilt`) is built at install and at every move
 * of its HEAD (`moduleBuilds.ts`), and its `run.sh` serves that build. When the build of the commit it has checked out
 * is not there, `run.sh` falls back to the module's development server (Vite), which is slow to start (an agent's
 * first call to its door gives up meanwhile). Such a start is:
 *
 *  - said in the host's log once per commit, as a warning, with the commit;
 *  - shown in the Updates menu as running from source with its build not made yet (`said`) — and, once the build ran
 *    and failed, as a build that did not finish, whose error is in the module's log (`ModuleBuilds.said` wins);
 *  - BUILT NOW, in the background, in place. The process that runs it decided at its start, from the disk, to serve
 *    the source, and never reads `dist/`; emptying and filling that folder (all a build does to the copy) is what a
 *    running BUILT server cannot bear, and this one is not that. So `fromSource` tells `ModuleBuilds` not to put the
 *    build off for it, and its next start serves the build — whatever that next start is. Waiting for a stop instead
 *    never came: a module on the open kehikko is stopped only by the app quitting, and nothing builds after that
 *    (#782).
 *
 * A build that failed for this commit in this host run is not asked again at every start: the next host run tries
 * once more. It all goes at the first start that finds the build there.
 */

export interface UnbuiltDeps {
  /** The commit a folder has checked out, or null. */
  head(dir: string): Promise<string | null>
  /** Whether the copy has adopted ready-built copies: only those are served from a build. */
  adopted(dir: string): boolean
  /** Whether `dist/` is a servable build of `commit` (`builtAt`). */
  builtAt(dir: string, commit: string): boolean
  /** Whether this host run already tried to build this commit of the module, and it did not finish (`ModuleBuilds.failure`). */
  failedAt(id: string, commit: string): boolean
  /** Build the copy (`ModuleBuilds.build`). */
  build(copy: Copy): Promise<Built>
  /** The host's log, as a warning. */
  warn(line: string): void
}

export const UNBUILT_SAYS = {
  log: (name: string, commit: string, dir: string) =>
    `kehikko: ${name} started in development mode: no build of ${commit.slice(0, 7)} in ${dir}/dist — building it now, in the background; its next start serves it`,
  built: (name: string, commit: string) => `kehikko: built ${name} at ${commit.slice(0, 7)} while it ran from source — its next start serves the build`,
} as const

/** What the Updates menu is told of a copy running from source because its build was not there. */
export interface UnbuiltTold {
  state: 'unbuilt'
  /** Its build has been made since: its next start serves it. */
  built: boolean
}

export class UnbuiltStarts {
  readonly #unbuilt = new Map<string, { commit: string; built: boolean }>()

  constructor(private readonly deps: UnbuiltDeps) {}

  /** A copy is being started now: whether it starts without its build. Never throws. */
  async started(copy: Copy): Promise<boolean> {
    try {
      if (!this.deps.adopted(copy.dir)) return this.#clear(copy.id)
      const commit = await this.deps.head(copy.dir)
      if (!commit || this.deps.builtAt(copy.dir, commit)) return this.#clear(copy.id)
      const before = this.#unbuilt.get(copy.id)
      const one = { commit, built: false }
      this.#unbuilt.set(copy.id, one)
      if (before?.commit !== commit) this.deps.warn(UNBUILT_SAYS.log(copy.name, commit, copy.dir))
      if (!this.deps.failedAt(copy.id, commit)) this.#build(copy, one)
      return true
    } catch {
      return false
    }
  }

  /** Whether the module's process runs its source because its build was missing at its start: a build may run beside it. */
  fromSource(id: string): boolean {
    return this.#unbuilt.has(id)
  }

  /** The copies running without their build, for the Updates menu. */
  said(): Record<string, UnbuiltTold> {
    return Object.fromEntries([...this.#unbuilt].map(([id, one]) => [id, { state: 'unbuilt' as const, built: one.built }]))
  }

  #build(copy: Copy, one: { commit: string; built: boolean }): void {
    void this.deps
      .build(copy)
      .then((built) => {
        if (built.kind !== 'built' || this.#unbuilt.get(copy.id) !== one) return
        one.built = true
        this.deps.warn(UNBUILT_SAYS.built(copy.name, one.commit))
      })
      .catch(() => null)
  }

  #clear(id: string): false {
    this.#unbuilt.delete(id)
    return false
  }
}
