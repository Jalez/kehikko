/**
 * The worlds of the update features: a module on my screen (`@world:on-screen`), an agent module answering over
 * HTTP (`@world:agent-module`), and a module installed from a private repository (`@world:private-module`). Each
 * plays the host's own updater against what it stands in for, with no host running.
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { bundleArchiveName, bundleRunScript, checksumLine, sha256, writeTarGz, type BundleInfo, type TarFile } from 'kehikot-module-protocol/bundle'
import type { GherkinWorld as World } from 'kehikot-module-protocol/testing/gherkin'

import { AutoUpdates } from '../../server/modules/autoUpdates.ts'
import { HELD_PATH, liveSessions } from '../../server/modules/liveSessions.ts'
import { bundleDesk } from '../../server/modules/moduleBundles.ts'
import type { Checkout, Place, Reading } from '../../server/modules/updatePlaces.ts'
import { readCheckout, update, type Updating } from '../../server/modules/updates.ts'
import { FrameUses } from '../../src/host/frameUse.ts'
import { spareSays } from '../../src/host/unsaved.ts'

export const ID = 'kehikot.sample'

/** A module without sessions, on the kehikko I have open, and its update found by a check. */
export class OnScreen implements World {
  readonly progress: Array<{ start: number | null; waiting: number | null; measured: number | null }> = []
  now = Date.parse('2026-12-17T12:00:00Z')
  /** What its page says a reload would lose; null when it does not say. */
  unsaved: boolean | null = null
  updated = false
  readonly uses = new FrameUses(() => this.now)
  readonly auto = new AutoUpdates({
    on: () => true,
    facts: () => ({ name: 'Sample', installed: true, pinned: [], running: true, onScreen: true, holdsShells: false, kept: false, busy: false }),
    page: () =>
      spareSays(
        () => ({ ...this.uses.of(ID), focused: false, large: false, running: false, sinceMs: this.uses.sinceMs(ID), away: false }),
        async () => this.unsaved,
      ),
    apply: async () => {
      this.updated = true
      return { ok: true, checkout: null }
    },
    changed: () => {},
    log: () => {},
    now: () => this.now,
  })

  constructor() {
    this.uses.fresh(ID, false)
    this.uses.greeted(ID)
  }

  use(): void {
    this.uses.entered(ID)
    this.uses.left()
  }

  async found(): Promise<void> {
    const release = { follows: 'release', installed: 'v1.0.0', newest: 'v1.1.0', target: 'v1.1.0', notes: [], needsNewer: null, repo: 'someone/kehikko-sample', error: null } as const
    const copy: Checkout = {
      id: ID, name: 'Sample', dir: '/scratch', branch: null, commit: 'abc1234', dirty: false, upstream: 'v1.1.0',
      behind: 1, ahead: 0, incoming: [], fetchFailed: null, blocked: null, release: { ...release, notes: [] },
    }
    await this.auto.found([copy])
  }

  problems(): string[] {
    return []
  }

  async end(): Promise<void> {
    await this.auto.turned(false)
  }
}

/** An agent module on the kehikko I have open, answering over HTTP, and its update found by a check. */
export class AgentModule implements World {
  held: { sessions: number; busy: number } | null = { sessions: 0, busy: 0 }
  updated = false
  readonly #server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: (request) => (this.held && new URL(request.url).pathname === HELD_PATH ? Response.json(this.held) : new Response('no', { status: 404 })),
  })
  readonly auto = new AutoUpdates({
    on: () => true,
    facts: () => ({ name: 'Sample', installed: true, pinned: [], running: true, onScreen: true, holdsShells: true, kept: false, busy: false }),
    live: () => liveSessions({ url: this.#server.url.href, pid: null }),
    apply: async () => {
      this.updated = true
      return { ok: true, checkout: null }
    },
    changed: () => {},
    log: () => {},
  })

  async found(): Promise<void> {
    const release = { follows: 'release', installed: 'v1.0.0', newest: 'v1.1.0', target: 'v1.1.0', notes: [], needsNewer: null, repo: 'someone/kehikko-sample', error: null } as const
    const copy: Checkout = {
      id: ID, name: 'Sample', dir: '/scratch', branch: null, commit: 'abc1234', dirty: false, upstream: 'v1.1.0',
      behind: 1, ahead: 0, incoming: [], fetchFailed: null, blocked: null, release: { ...release, notes: [] },
    }
    await this.auto.found([copy])
  }

  problems(): string[] {
    return []
  }

  async end(): Promise<void> {
    await this.auto.turned(false)
    await this.#server.stop(true)
  }
}

const REPO = 'someone/kehikko-sample'
const LOGIN = 'gho_the-persons-own-login'
const API = 'https://api.github.com'

const bytes = (value: string) => new TextEncoder().encode(value)

/** A module's ready-built download, as its release run makes it. */
export function downloadOf(version: string): Uint8Array {
  const base = { id: ID, version, commit: 'a'.repeat(40), entry: 'serve.ts' }
  const files: TarFile[] = [
    { path: 'serve.ts', data: bytes(`console.log(${JSON.stringify(version)})`) },
    { path: 'run.sh', data: bytes(bundleRunScript(base)), executable: true },
  ]
  const info: BundleInfo = {
    format: 'kehikot.bundle', formatVersion: 1, ...base, protocol: '2.102.0', builtAt: '2026-11-18T00:00:00.000Z', bun: '1.4.0', platforms: null, native: [],
    files: Object.fromEntries(files.map((file) => [file.path, { sha256: sha256(file.data), size: file.data.length, ...(file.executable ? { executable: true } : {}) }])),
  }
  return writeTarGz([...files, { path: 'bundle.json', data: bytes(JSON.stringify(info)) }])
}

/** One private repository on GitHub, as GitHub answers for it, and a module installed here from it. */
export class PrivateModule implements World {
  readonly root = realpathSync(mkdtempSync(join(tmpdir(), 'kehikot-private-')))
  readonly releases = new Map<string, Uint8Array>()
  /** The protocol a release asks of Kehikot, by tag; 2.102.0, which this one has, where nothing is said. */
  readonly needs = new Map<string, string>()
  loggedIn = true
  readonly fromSource: string[] = []
  found: Reading | null = null
  done: Updating | null = null
  #leaked: string[] = []
  #log = console.log

  constructor() {
    console.log = (...said: unknown[]) => {
      if (said.join(' ').includes(LOGIN)) this.#leaked.push('the login was logged')
    }
  }

  #github = async (url: string, init?: RequestInit): Promise<Response> => {
    const sent = new Headers(init?.headers).get('authorization')
    if (sent && !url.startsWith(`${API}/`)) this.#leaked.push(`the login was sent to ${new URL(url).host}`)
    const file = /^https:\/\/files\.example\.test\/(v[\d.]+)\/(.+)$/.exec(url)
    if (file) {
      const archive = this.releases.get(file[1]!)!
      const name = bundleArchiveName(ID, file[1]!.slice(1))
      return new Response(file[2] === name ? (archive as Uint8Array<ArrayBuffer>) : checksumLine(archive, name))
    }
    const none = new Response('Not Found', { status: 404 })
    if (sent !== `Bearer ${LOGIN}` || !url.startsWith(`${API}/repos/${REPO}`)) return none
    const path = url.slice(`${API}/repos/${REPO}`.length)
    if (path === '') return Response.json({ private: true })
    const asset = /^\/releases\/assets\/(v[\d.]+)-(.+)$/.exec(path)
    if (asset) return new Response(null, { status: 302, headers: { location: `https://files.example.test/${asset[1]}/${asset[2]}` } })
    const pkg = path.replace('/contents/package.json?ref=', '')
    if (this.releases.has(pkg)) return Response.json({ dependencies: { 'kehikot-module-protocol': `git+https://example.test/protocol#v${this.needs.get(pkg) ?? '2.102.0'}` } })
    const tag = path.replace('/releases/tags/', '')
    if (!this.releases.has(tag)) return none
    const name = bundleArchiveName(ID, tag.slice(1))
    return Response.json({ assets: [name, `${name}.sha256`].map((one) => ({ name: one, state: 'uploaded', url: `${API}/repos/${REPO}/releases/assets/${tag}-${one}` })) })
  }

  place(): Place {
    return {
      id: ID,
      name: 'Sample',
      dir: join(this.root, ID),
      bundles: bundleDesk({
        root: this.root,
        repoOf: () => REPO,
        tags: { tags: async () => ({ ok: true, tags: [...this.releases.keys()], at: 0 }) },
        have: '2.102.0',
        fetch: this.#github,
        login: async () => (this.loggedIn ? LOGIN : null),
      }),
      gitCopy: async (_place, tag) => {
        this.fromSource.push(tag)
        return { ok: false, why: 'no copy is made in this scenario' }
      },
    }
  }

  async install(version: string): Promise<void> {
    this.releases.set(`v${version}`, downloadOf(version))
    const desk = bundleDesk({ root: this.root, repoOf: () => REPO, fetch: this.#github, login: async () => LOGIN })
    const staged = await desk.stage({ id: ID, repo: REPO }, `v${version}`)
    if (!staged.ok) throw new Error(staged.why)
    desk.swap(ID, staged.dir)
  }

  async look(): Promise<void> {
    const place = this.place()
    this.found = await readCheckout(place, true)
    this.done = await update(place)
  }

  running(): string {
    return readFileSync(join(this.root, ID, 'serve.ts'), 'utf8')
  }

  problems(): string[] {
    const files = existsSync(this.root) ? readdirSync(this.root, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()) : []
    const kept = files.filter((one) => readFileSync(join(one.parentPath, one.name)).includes(LOGIN)).map((one) => `the login was written to ${one.name}`)
    return [...this.#leaked, ...kept]
  }

  async end(): Promise<void> {
    console.log = this.#log
    rmSync(this.root, { recursive: true, force: true })
  }
}

export const onScreen = async () => new OnScreen()
export const agentModule = async () => new AgentModule()
export const privateModule = async () => new PrivateModule()
