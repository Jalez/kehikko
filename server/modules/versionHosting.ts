import type { Database } from 'bun:sqlite'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { WELL_KNOWN } from 'kehikot-module-protocol'
import { free, modulePort } from 'kehikot-module-protocol/serve'

import { remoteOf } from '../git/versions.ts'
import { known } from '../projects/known.ts'
import { answered, start, type Nursery } from './launch.ts'
import { isBundle } from './moduleBundles.ts'
import { portOfUrl, type ModuleBook } from './moduleBook.ts'
import { systemProcesses, takeOver, within } from './takeover.ts'
import { VersionRuns, type BundleMaterialiser, type Instance, type Tree } from './versionRuns.ts'

/** How long a freshly installed version gets to answer: a first Vite start optimises its dependencies. */
const VERSION_ANSWERS_WITHIN_MS = 90_000

export interface VersionHostingDeps {
  db: Database
  /** The versions directory (`versionsDir`). */
  versions: string
  materialiser: BundleMaterialiser
  book: Pick<ModuleBook, 'registrationOf' | 'namedPorts'>
  /** The version processes this host started, keyed `<module>@<tag>`. Separate from the modules' nursery. */
  nursery: Nursery
  changed: () => void
  log: (line: string) => void
}

/**
 * Running a tagged version of a module beside its checkout, as this host runs one: where its process
 * is found again after a restart, which port it gets, how it is started and stopped. See `versionRuns.ts`.
 */
export function versionRunsFor(deps: VersionHostingDeps): VersionRuns {
  const { db, materialiser, book, nursery } = deps
  const VERSIONS = deps.versions

  /** Where a version last ran, so a host that restarted can find the process it left. */
  function portFile(id: string, tag: string): string {
    return join(VERSIONS, id, `${tag}.port`)
  }

  return new VersionRuns({
    materialiser,
    async source(id) {
      const registration = await book.registrationOf(id)
      if (!registration) return { why: `${id} is not registered on this computer` }
      if (!registration.dir) return { why: `${id} is registered without a directory, so there is no repository to read its versions from` }
      /* Installed as a bundle: no checkout, so its versions are its releases' bundles. */
      if (isBundle(registration.dir)) return { id, name: known(db).get(id)?.name ?? id, dir: registration.dir, remote: null, bundled: true }
      const remote = await remoteOf(registration.dir)
      if (!remote) return { why: `${registration.dir} has no remote to fetch versions from` }
      return { id, name: known(db).get(id)?.name ?? id, dir: registration.dir, remote }
    },
    ...versionPorts(deps, portFile),
    spawn(key, tree, port, log) {
      const at = key.lastIndexOf('@')
      const id = key.slice(0, at)
      const tag = key.slice(at + 1)
      /* Its own registry: a module's dev server registers wherever it answers,
         and a version answering on its own port must not rewrite the
         registration that points at the module's checkout. */
      const registry = join(VERSIONS, id, `${tag}.registry`)
      mkdirSync(registry, { recursive: true })
      const url = `http://127.0.0.1:${port}`
      const ran = start({
        dir: tree.dir,
        script: tree.script,
        port,
        url,
        command: `PORT=${port} ${tree.script}`,
        env: { KEHIKOT_MODULES_DIR: registry },
        log,
      })
      if (!ran.ok || !ran.child) return { ok: false, why: ran.why ?? 'it could not be started' }
      nursery.keep(key, { child: ran.child, at: Date.now(), url, ...(ran.token ? { token: ran.token } : {}) })
      writeFileSync(portFile(id, tag), `${port}\n`)
      return { ok: true }
    },
    async answered(origin) {
      const until = Date.now() + VERSION_ANSWERS_WITHIN_MS
      while (Date.now() < until) {
        if (await answered(origin, [WELL_KNOWN])) return true
      }
      return false
    },
    stop(key, instance: Instance) {
      if (nursery.holds(key)) {
        nursery.stop(key)
        return
      }
      /* Adopted after a restart: stopped only through the same proof it was
         adopted by — see `takeOver`, which signals nothing unless the listener
         runs from the tree. */
      const tree = materialiser.prepared(instance.id, instance.tag)
      if (!tree || instance.port === null) return
      void takeOver(key, { dir: tree.dir, script: tree.script, port: instance.port, url: instance.origin ?? '', command: '' }, systemProcesses)
    },
    changed: deps.changed,
    log: deps.log,
  })
}

function versionPorts(deps: VersionHostingDeps, portFile: (id: string, tag: string) => string): Pick<ConstructorParameters<typeof VersionRuns>[0], 'adoptable' | 'port'> {
  const { book } = deps
  return {
    /* A version's process outlives a host restart, as a module's does. It is
       taken back only when the process on its remembered port is proven, by its
       working directory, to be running from THIS version's tree — a tree this
       host made, under its own directory, which nothing else runs from. */
    async adoptable(id, tag, tree: Tree) {
      let port: number
      try {
        port = Number(readFileSync(portFile(id, tag), 'utf8').trim())
      } catch {
        return null
      }
      if (!Number.isInteger(port) || port <= 0) return null
      try {
        const pid = await systemProcesses.listenerOf(port)
        if (pid === null) return null
        const cwd = await systemProcesses.cwdOf(pid)
        return cwd && within(cwd, tree.dir) ? port : null
      } catch {
        return null
      }
    },
    /* Beside the module's own port: modules on this machine sit ten apart, so
       the five above a module's port are its own to use. Then any free port of the band. */
    async port(id, taken) {
      const registration = await book.registrationOf(id)
      const base = registration ? portOfUrl(registration.url) : null
      const candidates = base === null ? [] : [5, 6, 7, 8, 9].map((n) => base + n)
      /* `free` asks every address a port can be held on, not `127.0.0.1` alone; and the fallback is
         the protocol's band, never port 0 (`modulePorts.ts` says why). */
      for (const port of candidates) {
        if (!taken.has(port) && (await free(port))) return port
      }
      const named = book.namedPorts()
      return modulePort({ taken: (port) => taken.has(port) || named.has(port) })
    },
  }
}
