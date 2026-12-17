import { expect } from 'bun:test'
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { bundleArchiveName, bundleRunScript, checksumLine, sha256, writeTarGz, type BundleInfo, type TarFile } from 'kehikot-module-protocol/bundle'

import { bundleDesk } from '../server/modules/moduleBundles.ts'
import type { Place, Reading } from '../server/modules/updatePlaces.ts'
import { readCheckout, update, type Updating } from '../server/modules/updates.ts'
import { and, feature, given, then, when, type World } from './dsl.ts'

const ID = 'kehikot.sample'
const REPO = 'someone/kehikko-sample'
const LOGIN = 'gho_the-persons-own-login'
const API = 'https://api.github.com'

const bytes = (value: string) => new TextEncoder().encode(value)

/** A module's ready-built download, as its release run makes it. */
function downloadOf(version: string): Uint8Array {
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
class PrivateModule implements World {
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

feature(
  'Updating a module from a private repository',
  {
    file: import.meta.path,
    about: [
      'A module I can read on GitHub updates like any other, with the login my own GitHub CLI has.',
      'Every step also checks that the login goes to GitHub alone, and is never logged or kept.',
    ],
    world: async () => new PrivateModule(),
  },
  ({ scenario }) => {
    const installed = given<PrivateModule>('the module Sample 1.0.0 is installed from a private repository', (w) => w.install('1.0.0'))
    const published = and<PrivateModule>('Sample 1.1.0 is published there, with its download', (w) => void w.releases.set('v1.1.0', downloadOf('1.1.0')))

    scenario('A private module’s update is downloaded at once, with my own login', { covers: ['UC-MOD-4'] }, [
      installed,
      published,
      when<PrivateModule>('Kehikot looks for updates', (w) => w.look()),
      then<PrivateModule>('Sample is 1.1.0', (w) => {
        expect(w.done).toMatchObject({ ok: true, swapped: { to: 'v1.1.0' } })
        expect(w.running()).toContain('1.1.0')
      }),
    ])

    scenario('A private module’s release that needs a newer Kehikot is held back', { covers: ['UC-MOD-4'] }, [
      installed,
      published,
      and<PrivateModule>('Sample 1.1.0 needs a newer Kehikot than mine', (w) => void w.needs.set('v1.1.0', '2.900.0')),
      when<PrivateModule>('Kehikot looks for updates', (w) => w.look()),
      then<PrivateModule>('Sample is still 1.0.0', (w) => {
        expect(w.running()).toContain('1.0.0')
      }),
      and<PrivateModule>('I am told 1.1.0 needs a newer Kehikot', (w) => {
        expect(w.found).toMatchObject({ release: { target: null, needsNewer: { tag: 'v1.1.0', protocol: '2.900.0' } } })
      }),
    ])

    scenario('With no login it does not wait for a download it cannot see', { covers: ['UC-MOD-4'] }, [
      installed,
      published,
      and<PrivateModule>('my GitHub CLI is not logged in', (w) => void (w.loggedIn = false)),
      when<PrivateModule>('Kehikot looks for updates', (w) => w.look()),
      then<PrivateModule>('it goes on to install 1.1.0 from its source, with no wait', (w) => {
        expect(w.fromSource).toEqual(['v1.1.0'])
        expect(w.done && w.done.ok && w.done.waits).toBeFalsy()
      }),
    ])
  },
)
