import { editCanvas, listCanvases, type Canvas } from '../projects/canvases.ts'
import { readDataVersions, recordDataVersion, recordedFor, refusal } from '../base/dataVersions.ts'
import type { Presence } from './discover.ts'
import { ManifestCache } from './manifests.ts'
import { projectPathById } from '../projects/projects.ts'
import { githubRepo } from '../git/feedback.ts'
import { isVersionTag, parseTag, remoteOf } from '../git/versions.ts'
import { versionKey } from './versionRuns.ts'
import { sameVersion, type VersionEntry, type VersionListing, type PinView, type Pinned, type PinsDeps, pinUses, preparingLine } from './pinSummary.ts'
export {
  type VersionEntry, type VersionListing, type PinView, type Pinned, type PinsDeps, pinUses, pinsNeeded,
  pinSummary, preparingLine,
} from './pinSummary.ts'

export class Pins {
  readonly #deps: PinsDeps
  /**
   * What each running version said, kept as the registered modules' manifests are
   * (`manifests.ts`): `views` is asked on every page look, and asking every running version on each
   * was every version's manifest fetched about every twenty seconds while anything was in flight.
   * Filed by module and origin, since several versions of one module run at once; dropped when the
   * version is no longer running, and asked afresh on a person's press.
   */
  readonly #seen: ManifestCache
  constructor(deps: PinsDeps, options: { now?: () => number } = {}) {
    this.#deps = deps
    this.#seen = new ManifestCache((registration) => deps.look(registration.id, registration.url), {
      ...(options.now ? { now: options.now } : {}),
      keyOf: (registration) => `${registration.id} ${registration.url}`,
    })
  }

  #projectPath(canvas: Canvas): string | null {
    return canvas.project === null ? null : projectPathById(this.#deps.db, canvas.project)
  }

  #name(id: string): string {
    return this.#deps.latest(id)?.name ?? id
  }

  /** The picker's rows for these tags, newest first, each marked from what is known of it. */
  #entries(module: string, name: string, tags: readonly string[], released: ReadonlySet<string> | null, recorded: number | null): VersionEntry[] {
    const deps = this.#deps
    const facts = deps.facts.all(module)
    return tags.map((tag): VersionEntry => {
      const known = Object.hasOwn(facts, tag) ? facts[tag]! : null
      const instance = deps.runs.get(module, tag)
      const dataVersion = known?.dataVersion ?? null
      return {
        tag,
        compatible: known ? known.compatible : null,
        incompatible: known && !known.compatible ? known.why : null,
        dataVersion,
        blocked: refusal(name, tag, dataVersion, recorded),
        prepared: deps.materialiser.prepared(module, tag) !== null,
        running: instance?.state === 'running',
        release: released?.has(tag) ?? false,
      }
    })
  }

  /** The tags of a module, newest first, each marked for this kehikko. */
  async list(module: string, canvasId: number, fresh = false): Promise<VersionListing | { why: string; status: number }> {
    const deps = this.#deps
    const canvas = listCanvases(deps.db).find((c) => c.id === canvasId)
    if (!canvas) return { why: `there is no kehikko with id ${canvasId}.`, status: 404 }
    const registration = await deps.registration(module)
    if (!registration) return { why: `${module} is not registered on this computer.`, status: 404 }

    const name = this.#name(module)
    const latestPresence = deps.latest(module)
    const placement = canvas.placements.find((p) => p.i === module) ?? null
    const path = this.#projectPath(canvas)
    const recorded = path ? recordedFor(readDataVersions(path), module) : null

    let commit: string | null = null
    if (registration.dir) {
      const head = await deps.runner(['git', '-C', registration.dir, 'rev-parse', '--short', 'HEAD'])
      if (head.ok) commit = head.out
    }
    const latest = {
      version: latestPresence?.module?.version ?? null,
      commit,
      dataVersion: latestPresence?.module?.dataVersion ?? null,
      release: null as string | null,
    }
    const release = deps.release ? await deps.release(module).catch(() => null) : null
    const base: VersionListing = {
      module,
      name,
      latest,
      repo: null,
      pinned: placement?.version ?? null,
      recorded,
      versions: [],
      hint: null,
      error: null,
      release,
    }

    if (!registration.dir) {
      return {
        ...base,
        hint: `${name} is registered without a directory, so this host cannot read its versions. Only the running copy is available.`,
      }
    }
    const bundled = deps.bundled ? await deps.bundled(module, fresh).catch(() => null) : null
    if (bundled) {
      const released = deps.released ? await deps.released(bundled.repo).catch(() => null) : null
      if (bundled.error && !bundled.tags.length) return { ...base, repo: bundled.repo, error: `could not read the versions from ${bundled.repo}: ${bundled.error}` }
      if (!bundled.tags.length) {
        return { ...base, repo: bundled.repo, hint: `${name} has no earlier ready-built release to pin to. Only the running copy is available.` }
      }
      const versions = this.#entries(module, name, bundled.tags, released, recorded)
      const own = latest.version ? parseTag(latest.version) : null
      const same = own ? bundled.tags.find((tag) => released?.has(tag) && sameVersion(parseTag(tag), own)) : undefined
      return { ...base, repo: bundled.repo, latest: { ...latest, release: same ?? null }, versions }
    }
    return this.#remoteVersions(base, registration.dir, fresh)
  }

  async #remoteVersions(base: VersionListing, dir: string, fresh: boolean): Promise<VersionListing> {
    const deps = this.#deps
    const { module, name, recorded, latest } = base
    const remote = await remoteOf(dir, deps.runner)
    if (!remote) {
      return { ...base, hint: `${dir} has no remote to read versions from, so only its checkout is available.` }
    }
    const repo = githubRepo(remote)
    /* Which tags have release notes, asked beside the tags and never failing
       the listing: without it the picker only offers no notes. */
    const [got, released] = await Promise.all([
      deps.tags.tags(remote, fresh),
      repo && deps.released ? deps.released(repo).catch(() => null) : Promise.resolve(null),
    ])
    if (!got.ok) return { ...base, repo, error: `could not read the versions from ${remote}: ${got.why}` }
    if (!got.tags.length) {
      return {
        ...base,
        repo,
        hint: `${name} has no releases yet. Its author can publish one by tagging, e.g. git tag v1.0.0 && git push --tags.`,
      }
    }

    const versions = this.#entries(module, name, got.tags, released, recorded)
    /* Latest has notes when what its checkout calls itself is a released tag. */
    const own = latest.version ? parseTag(latest.version) : null
    const same = own ? got.tags.find((tag) => released?.has(tag) && sameVersion(parseTag(tag), own)) : undefined
    return { ...base, repo, latest: { ...latest, release: same ?? null }, versions }
  }

  #followLatest(canvas: Canvas, placement: Canvas['placements'][number], module: string, name: string): Pinned {
    if (placement.version === null) {
      return { ok: true, text: `${name} on kehikko ${canvas.id} (${canvas.name}) already runs latest. Nothing changed.`, canvas }
    }
    const written = this.#write(canvas, module, null)
    if (!written) return { ok: false, why: `kehikko ${canvas.id} was there a moment ago and is not now.`, status: 409 }
    return {
      ok: true,
      text: `${name} on kehikko ${canvas.id} (${canvas.name}) runs latest again — its own checkout — instead of ${placement.version}.`,
      canvas: written,
    }
  }

  /**
   * Pin a container to a tag, or (`version: null`) back to latest.
   *
   * Refused, with a sentence, when the container is not on that kehikko, the
   * tag is not one of the module's versions, the version is known not to
   * speak this host's protocol, or the data guard says no. A version whose
   * manifest has never been read is allowed: it is prepared, read, and then
   * framed only if it passes — see `views`.
   *
   * ## The arrangement written is the one read in the same breath
   *
   * A pin writes the kehikko's whole list of containers, and a pin to a tag
   * waits first — on the registration, on git, on the module's tags, which is
   * the network. A list read before that wait and written after it would put
   * back whatever the person changed meanwhile: a container they dragged,
   * one they took off, one they added. So everything that is waited for is
   * waited for FIRST, and then the kehikko is read again and written with
   * nothing awaited in between. There is one database handle and the page's
   * own writes run synchronously in this process, so nothing can land between
   * that read and that write. Back to latest waits for nothing, and reads and
   * writes in one stretch already.
   */
  async pin(canvasId: number, module: string, version: string | null): Promise<Pinned> {
    const deps = this.#deps
    const asked = this.#container(canvasId, module)
    if (!asked.ok) return asked
    const name = this.#name(module)

    if (version === null) return this.#followLatest(asked.canvas, asked.placement, module, name)

    if (!isVersionTag(version)) {
      return { ok: false, why: `"${String(version).slice(0, 80)}" is not a version tag such as v1.2.0.`, status: 400 }
    }
    const listing = await this.list(module, canvasId)
    if ('why' in listing) return { ok: false, why: listing.why, status: listing.status }
    const entry = listing.versions.find((one) => one.tag === version)
    if (!entry) {
      const offline = listing.error !== null && deps.materialiser.prepared(module, version) !== null
      if (!offline) {
        const known = listing.versions.map((one) => one.tag)
        return {
          ok: false,
          why:
            `${version} is not a version of ${name}. `
            + (listing.error
              ? listing.error
              : known.length
                ? `Its versions are: ${known.join(', ')}.`
                : (listing.hint ?? 'It has no versions.')),
          status: 409,
        }
      }
    }

    /* Read again, after the last wait: what the person did while the versions
       were being read is in this arrangement, and nothing is awaited between
       here and the write. A kehikko or a container that went meanwhile is
       said to have gone, not put back. */
    const now = this.#container(canvasId, module)
    if (!now.ok) {
      return listCanvases(deps.db).some((c) => c.id === canvasId)
        ? now
        : { ok: false, why: `kehikko ${canvasId} was there a moment ago and is not now.`, status: 409 }
    }
    const { canvas, placement } = now
    /* The data guard, asked of the project as it is now and not as the listing
       found it: the same wait is long enough for a newer version to have
       written this project's data. */
    const path = this.#projectPath(canvas)
    const blocked = entry
      ? refusal(name, version, entry.dataVersion, path ? recordedFor(readDataVersions(path), module) : null)
      : null
    if (blocked) return { ok: false, why: blocked, status: 409 }
    if (entry?.compatible === false) {
      return { ok: false, why: `${name} ${version} cannot be run by this host: ${entry.incompatible ?? 'it speaks another protocol'}`, status: 409 }
    }

    if (placement.version === version) {
      deps.runs.ensure(module, version)
      return { ok: true, text: `${name} on kehikko ${canvas.id} (${canvas.name}) is already pinned to ${version}. Nothing changed.`, canvas }
    }
    const written = this.#write(canvas, module, version)
    if (!written) return { ok: false, why: `kehikko ${canvas.id} was there a moment ago and is not now.`, status: 409 }
    const instance = deps.runs.retry(module, version)
    const sharing = pinUses(listCanvases(deps.db)).get(versionKey(module, version)) ?? 1
    return {
      ok: true,
      text:
        `${name} on kehikko ${canvas.id} (${canvas.name}) is pinned to ${version}. `
        + (instance.state === 'running'
          ? `It is already running on port ${instance.port}${sharing > 1 ? `, shared with ${sharing - 1} other container${sharing === 2 ? '' : 's'}` : ''}.`
          : entry?.prepared
            ? 'It is starting.'
            : 'It is being prepared — fetched, checked out and installed — which the first time takes a minute.'),
      canvas: written,
    }
  }

  /** The kehikko and the container on it a pin is about, as they are at this moment — or the refusal. */
  #container(
    canvasId: number,
    module: string,
  ): { ok: true; canvas: Canvas; placement: Canvas['placements'][number] } | { ok: false; why: string; status: number } {
    const canvas = listCanvases(this.#deps.db).find((c) => c.id === canvasId)
    if (!canvas) return { ok: false, why: `there is no kehikko with id ${canvasId}.`, status: 404 }
    const placement = canvas.placements.find((p) => p.i === module)
    if (!placement) {
      return {
        ok: false,
        why: `${module} is not a container on kehikko ${canvas.id} (${canvas.name}); place it first.`,
        status: 409,
      }
    }
    return { ok: true, canvas, placement }
  }

  /** Written from `canvas`, so `canvas` has to have been read with nothing awaited since — see `pin`. */
  #write(canvas: Canvas, module: string, version: string | null): Canvas | null {
    const placements = canvas.placements.map((p) => (p.i === module ? { ...p, version } : p))
    const written = editCanvas(this.#deps.db, canvas.id, { placements })
    if (!written) return null
    this.#deps.keep(written.project)
    this.#deps.wake(canvas.id)
    return written
  }

  /**
   * What every pinned container is doing, and the data versions it implies.
   *
   * Asks each RUNNING version for its manifest — once per version, however
   * many containers share it — records what it said, and decides per
   * container: ready, blocked by the data guard, or incompatible. For a
   * container on an open kehikko that is ready, the version's data format is
   * recorded for its project: that is the moment it is used.
   */
  async views(open: ReadonlySet<number>, fresh = false): Promise<PinView[]> {
    const deps = this.#deps
    const canvases = listCanvases(deps.db)
    const asked = new Map<string, Promise<Presence>>()
    const running = new Set<string>()
    const out: PinView[] = []
    for (const canvas of canvases) {
      const path = this.#projectPath(canvas)
      for (const p of canvas.placements) {
        if (!p.version) continue
        const tag = p.version
        const name = this.#name(p.i)
        const base = { kehikko: canvas.id, module: p.i, version: tag }
        const instance = deps.runs.get(p.i, tag)
        if (!instance || instance.state !== 'running' || !instance.origin) {
          out.push({
            ...base,
            state: !instance ? 'waiting' : instance.state === 'failed' ? 'failed' : instance.state === 'starting' ? 'starting' : 'preparing',
            line: preparingLine(name, tag, instance),
            presence: null,
          })
          continue
        }
        const key = instance.key
        running.add(`${p.i} ${instance.origin}`)
        if (!asked.has(key)) asked.set(key, this.#seen.read({ id: p.i, url: instance.origin, file: `version of ${p.i}` }, { fresh }))
        const presence = await asked.get(key)!
        if (presence.condition === 'incompatible') {
          deps.facts.set(p.i, tag, { dataVersion: 1, compatible: false, why: presence.line, version: null })
          out.push({ ...base, state: 'incompatible', line: `${name} ${tag} cannot be run by this host: ${presence.line}`, presence: null })
          continue
        }
        if (presence.condition !== 'ready' || !presence.module) {
          out.push({ ...base, state: 'starting', line: presence.line, presence: null })
          continue
        }
        const dataVersion = presence.module.dataVersion ?? 1
        deps.facts.set(p.i, tag, { dataVersion, compatible: true, why: null, version: presence.module.version })
        const recorded = path ? recordedFor(readDataVersions(path), p.i) : null
        const blocked = refusal(name, tag, dataVersion, recorded)
        if (blocked) {
          out.push({ ...base, state: 'blocked', line: blocked, presence: null })
          continue
        }
        if (path && open.has(canvas.id)) recordDataVersion(path, p.i, dataVersion)
        out.push({ ...base, state: 'ready', line: presence.line, presence: { ...presence, name: presence.name ?? name } })
      }
    }
    /* A version that stopped is asked again when it next runs: its next process is another one. */
    this.#seen.keepOnly(running)
    return out
  }

  /**
   * Record the data format of every LATEST container on an open kehikko.
   *
   * Latest is the module's own checkout; when it is framed in a project, its
   * format is the one that project's data is now in.
   */
  recordLatest(open: ReadonlySet<number>, presences: readonly Presence[]): void {
    const byId = new Map(presences.map((p) => [p.id, p]))
    for (const canvas of listCanvases(this.#deps.db)) {
      if (!open.has(canvas.id)) continue
      const path = this.#projectPath(canvas)
      if (!path) continue
      for (const p of canvas.placements) {
        if (p.version) continue
        const module = byId.get(p.i)?.module
        if (module) recordDataVersion(path, p.i, module.dataVersion ?? 1)
      }
    }
  }
}
