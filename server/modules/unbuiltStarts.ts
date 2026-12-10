import type { Copy } from './moduleBuilds.ts'

/**
 * An installed copy started without its build: said, and never silent.
 *
 * An installed copy that has adopted ready-built copies (`adoptedReadyBuilt`) is built at install and at every move
 * of its HEAD (`moduleBuilds.ts`), and its `run.sh` serves that build. When the build of the commit it has checked out
 * is not there — it failed, or was put off and never made — `run.sh` falls back to the module's development server
 * (Vite), which nobody asked for and which behaves differently (a module's `/mcp` hung under it). That start is not
 * prevented here (the module still answers), but it is never quiet:
 *
 *  - the host's log says it once per commit, as a warning, with the commit;
 *  - the Updates menu shows it as a build that did not finish (`said`, merged into `ModuleBuilds.said`);
 *  - a build is asked for, which is made when the module next stops (`ModuleBuilds` puts off a build under a running
 *    module), so the copy comes back to its build without anybody pressing anything.
 *
 * It goes again at the first start that finds the build there.
 */

export interface UnbuiltDeps {
  /** The commit a folder has checked out, or null. */
  head(dir: string): Promise<string | null>
  /** Whether the copy has adopted ready-built copies: only those are served from a build. */
  adopted(dir: string): boolean
  /** Whether `dist/` is a servable build of `commit` (`builtAt`). */
  builtAt(dir: string, commit: string): boolean
  /** Ask for the copy to be built (`ModuleBuilds.build`): under a running module, when it next stops. */
  build(copy: Copy): void
  /** The host's log, as a warning. */
  warn(line: string): void
}

export const UNBUILT_SAYS = {
  why: (commit: string) => `its build of ${commit.slice(0, 7)} is missing, so it runs in development mode until it is built (when it next stops)`,
  log: (name: string, commit: string, dir: string) =>
    `kehikko: ${name} started in development mode: no build of ${commit.slice(0, 7)} in ${dir}/dist — it is built when it next stops`,
} as const

export class UnbuiltStarts {
  readonly #unbuilt = new Map<string, { commit: string; why: string }>()

  constructor(private readonly deps: UnbuiltDeps) {}

  /** A copy is being started now: whether it starts without its build. Never throws. */
  async started(copy: Copy): Promise<boolean> {
    try {
      if (!this.deps.adopted(copy.dir)) return this.#clear(copy.id)
      const commit = await this.deps.head(copy.dir)
      if (!commit || this.deps.builtAt(copy.dir, commit)) return this.#clear(copy.id)
      const before = this.#unbuilt.get(copy.id)
      this.#unbuilt.set(copy.id, { commit, why: UNBUILT_SAYS.why(commit) })
      if (before?.commit !== commit) this.deps.warn(UNBUILT_SAYS.log(copy.name, commit, copy.dir))
      this.deps.build(copy)
      return true
    } catch {
      return false
    }
  }

  /** The copies running without their build, as the Updates menu reads a build that did not finish. */
  said(): Record<string, { state: 'failed'; why: string }> {
    return Object.fromEntries([...this.#unbuilt].map(([id, one]) => [id, { state: 'failed' as const, why: one.why }]))
  }

  #clear(id: string): false {
    this.#unbuilt.delete(id)
    return false
  }
}
