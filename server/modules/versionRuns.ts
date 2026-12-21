import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { MODULE_ID } from 'kehikot-module-protocol'

import { GRACE_MS } from './lifecycle.ts'
import { type Step, type Source, type Tree, type Materialiser, safe } from './materialisers.ts'
export {
  type Step, type Source, type Tree, type Prepared, type Materialiser, SourceMaterialiser, type StageBundle, BundleMaterialiser, PRUNE_AFTER_MS,
} from './materialisers.ts'

/* ------------------------------------------------------------------ *
 * What each tag's manifest said, remembered
 * ------------------------------------------------------------------ */

/**
 * What a version's own manifest said about it, once it has run.
 *
 * Kept on disk so the picker can mark a tag incompatible or blocked without
 * running it again. `compatible` is the protocol verdict `discover.ts` reached;
 * `why` is its sentence when it said no.
 */
export interface Facts {
  dataVersion: number
  compatible: boolean
  why: string | null
  version: string | null
}

export class FactsStore {
  readonly #root: string
  constructor(root: string) {
    this.#root = root
  }

  #file(id: string): string {
    return join(this.#root, id, 'facts.json')
  }

  all(id: string): Record<string, Facts> {
    if (!MODULE_ID.test(id)) return {}
    try {
      const raw = JSON.parse(readFileSync(this.#file(id), 'utf8')) as Record<string, Facts>
      return raw && typeof raw === 'object' ? raw : {}
    } catch {
      return {}
    }
  }

  get(id: string, tag: string): Facts | null {
    const all = this.all(id)
    return Object.hasOwn(all, tag) ? all[tag]! : null
  }

  set(id: string, tag: string, facts: Facts): void {
    if (!safe(id, tag)) return
    const all = this.all(id)
    const was = all[tag]
    if (was && JSON.stringify(was) === JSON.stringify(facts)) return
    all[tag] = facts
    const file = this.#file(id)
    mkdirSync(join(this.#root, id), { recursive: true })
    const tmp = `${file}.${process.pid}.tmp`
    writeFileSync(tmp, `${JSON.stringify(all, null, 2)}\n`)
    renameSync(tmp, file)
  }
}

/* ------------------------------------------------------------------ *
 * Running them: one process per module and version, shared
 * ------------------------------------------------------------------ */

export type RunState = 'preparing' | 'starting' | 'running' | 'failed'

export interface Instance {
  key: string
  id: string
  tag: string
  state: RunState
  /** The slow step under way while preparing or starting. */
  step: Step | null
  port: number | null
  origin: string | null
  /** Why it failed, when it did. */
  why: string | null
  /** When it was last on a kehikko somebody had open. */
  neededAt: number
}

export interface RunDeps {
  materialiser: Materialiser
  /** The module a version is of, from its registration — or why there is none. */
  source(id: string): Promise<Source | { why: string }>
  /** A port where this exact tree is ALREADY running — left by a host that restarted — or null. */
  adoptable(id: string, tag: string, tree: Tree): Promise<number | null>
  /** A free port beside the module's own, avoiding the ones given. */
  port(id: string, taken: ReadonlySet<number>): Promise<number | null>
  /** Run the tree's script with `PORT` set. Keeps the child where it can be stopped by `key`. */
  spawn(key: string, tree: Tree, port: number, log: string): { ok: true } | { ok: false; why: string }
  /** Whether a module answers at that origin within a while. */
  answered(origin: string): Promise<boolean>
  /** Stop what runs for `key`. Only ever a process this host started or proved to be the tree. */
  stop(key: string, instance: Instance): void
  /** Something about an instance changed; the pages should look again. */
  changed(): void
  log?(line: string): void
}

export const versionKey = (id: string, tag: string): string => `${id}@${tag}`

/** How many times a version asks for a port before saying there is none: each ask after the first is one lost to another version. */
const PORT_ASKS = 8

/**
 * Every version this host is running or preparing.
 *
 * ## Shared, and counted
 *
 * Containers are what pin, and containers pinned to the same module and tag
 * share ONE process: `ensure` hands back the instance that already exists. A
 * second process exists only when a second version is wanted. `reconcile` is
 * told how many containers pin each version and which of them are on a kehikko
 * somebody has open, and from that alone decides:
 *
 *  - pinned by a container on an open kehikko, and not running → prepare and start it;
 *  - pinned by no container anywhere → stop it now;
 *  - pinned, but on no open kehikko for `grace` → stop it, as `lifecycle.ts`
 *    stops a module nobody is looking at.
 *
 * A failed instance stays failed — and says why — until `retry`, so a version
 * that will not install is not reinstalled on every sweep.
 */
export class VersionRuns {
  #runs = new Map<string, Instance>()
  readonly #deps: RunDeps
  readonly #grace: number
  readonly #now: () => number
  /** Keys a reconcile last saw pinned anywhere, so a preparation finishing late can tell it is no longer wanted. */
  #pinned = new Set<string>()

  constructor(deps: RunDeps, grace = GRACE_MS, now: () => number = Date.now) {
    this.#deps = deps
    this.#grace = grace
    this.#now = now
  }

  get(id: string, tag: string): Instance | null {
    return this.#runs.get(versionKey(id, tag)) ?? null
  }

  all(): Instance[] {
    return [...this.#runs.values()]
  }

  /**
   * Stop every version of one module, now (Uninstall). A preparation still under way is only
   * forgotten: `#bring` checks `#pinned` before it spawns, and the module is no longer pinned there.
   */
  stopModule(id: string): string[] {
    const stopped: string[] = []
    for (const instance of [...this.#runs.values()]) {
      if (instance.id !== id) continue
      this.#pinned.delete(instance.key)
      this.#runs.delete(instance.key)
      if (instance.state === 'preparing' || instance.state === 'failed') continue
      this.#deps.stop(instance.key, instance)
      stopped.push(instance.key)
    }
    if (stopped.length) this.#deps.changed()
    return stopped
  }

  /** The instance for this version, started if there is none. Never a second one. */
  ensure(id: string, tag: string): Instance {
    const key = versionKey(id, tag)
    const was = this.#runs.get(key)
    if (was) {
      was.neededAt = this.#now()
      return was
    }
    const instance: Instance = {
      key,
      id,
      tag,
      state: 'preparing',
      step: null,
      port: null,
      origin: null,
      why: null,
      neededAt: this.#now(),
    }
    this.#runs.set(key, instance)
    this.#pinned.add(key)
    void this.#bring(instance)
    return instance
  }

  /** Forget a failure and try again. */
  retry(id: string, tag: string): Instance {
    const was = this.#runs.get(versionKey(id, tag))
    if (was?.state === 'failed') this.#runs.delete(was.key)
    return this.ensure(id, tag)
  }

  /**
   * Start what open kehikot need, stop what nothing pins.
   *
   * `uses` counts the containers pinned to each version key, on every
   * kehikko; `needed` is the keys pinned by a container on a kehikko a page
   * has open. `mayStart` false is the reaper's tick, which stops and never
   * starts — the same split `govern` and the reaper have for modules. Returns
   * the keys it stopped.
   */
  reconcile(uses: ReadonlyMap<string, number>, needed: ReadonlySet<string>, mayStart = true): string[] {
    const now = this.#now()
    this.#pinned = new Set([...uses.entries()].filter(([, n]) => n > 0).map(([key]) => key))
    for (const key of needed) {
      const at = key.lastIndexOf('@')
      const was = this.#runs.get(key)
      if (was) was.neededAt = now
      else if (mayStart) this.ensure(key.slice(0, at), key.slice(at + 1))
    }
    const stopped: string[] = []
    for (const instance of [...this.#runs.values()]) {
      const pinned = (uses.get(instance.key) ?? 0) > 0
      const idle = !needed.has(instance.key) && now - instance.neededAt >= this.#grace
      if (pinned && !idle) continue
      if (instance.state === 'failed') {
        if (!pinned) this.#runs.delete(instance.key)
        continue
      }
      /* Preparing: nothing is running yet. `#bring` checks `#pinned` before it
         spawns, and an unpinned preparation ends there. */
      if (instance.state === 'preparing') continue
      this.#deps.stop(instance.key, instance)
      this.#runs.delete(instance.key)
      stopped.push(instance.key)
      this.#deps.log?.(
        `kehikko: stopped ${instance.key} — ${pinned ? 'no open kehikko has had it for the grace period' : 'no container is pinned to it any more'}`,
      )
    }
    if (stopped.length) this.#deps.changed()
    return stopped
  }

  async #bring(instance: Instance): Promise<void> {
    const deps = this.#deps
    const fail = (why: string) => {
      instance.state = 'failed'
      instance.step = null
      instance.why = why
      deps.log?.(`kehikko: ${instance.key} could not be run — ${why}`)
      deps.changed()
    }
    try {
      const source = await deps.source(instance.id)
      if ('why' in source) return fail(source.why)

      const prepared = await deps.materialiser.prepare(source, instance.tag, (step) => {
        instance.step = step
        deps.changed()
      })
      if (!prepared.ok) return fail(prepared.why)
      if (!this.#pinned.has(instance.key)) {
        this.#runs.delete(instance.key)
        deps.changed()
        return
      }

      instance.step = 'starting'
      instance.state = 'starting'
      deps.changed()

      const adopted = await deps.adoptable(instance.id, instance.tag, prepared.tree)
      let port = adopted
      if (port === null) {
        /* Finding a port is waited for, and another version being brought up
           in the same moment is waiting for one too — asked while neither held
           anything, both are told the same number. So what the others hold is
           read AGAIN once the answer is in, and the port is taken with nothing
           awaited between that read and the taking; one that went meanwhile is
           asked for again. */
        const held = () => new Set(this.all().flatMap((one) => (one === instance || one.port === null ? [] : [one.port])))
        for (let asks = 0, taken = held(); ; asks += 1) {
          port = asks < PORT_ASKS ? await deps.port(instance.id, taken) : null
          if (port === null) return fail('there is no free port to run it on')
          taken = held()
          if (!taken.has(port)) break
        }
        instance.port = port
        const spawned = deps.spawn(instance.key, prepared.tree, port, deps.materialiser.log(instance.id, instance.tag))
        if (!spawned.ok) return fail(spawned.why)
        deps.log?.(`kehikko: started ${instance.key} on port ${port}`)
      }
      instance.port = port
      instance.origin = `http://127.0.0.1:${port}`
      if (!(await deps.answered(instance.origin))) {
        return fail(`it was started on port ${port} and did not answer. Its output is in ${deps.materialiser.log(instance.id, instance.tag)}.`)
      }
      instance.state = 'running'
      instance.step = null
      deps.changed()
    } catch (error) {
      fail((error as Error).message)
    }
  }
}
