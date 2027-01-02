/**
 * A real host for one scenario: `server/server.ts` as the app runs it, in a data folder of its own.
 *
 * Every machine-level location (`KEHIKOT_FRAME_DB`, `KEHIKOT_MODULES_DIR`, the versions, installs, logs,
 * the official list's cache), `HOME` and Claude's configuration are inside a fresh temporary directory, and
 * the project is a folder in it: nothing of the person's machine is read or written, and nothing one
 * scenario did is seen by the next. The port is the one the system hands out (listen on 0), never one in
 * the app's module band.
 *
 * The scenario fails on what went wrong behind it, too (`problems`): an `ERROR` line in the host's own log,
 * an answer of 500 or more to anything the scenario asked, or the host ending on its own.
 *
 * Specs never use this directly: they speak through the screen objects in `behaviour/harness/screens.ts`.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Subprocess } from 'bun'

import { sha256, type BundleInfo } from 'kehikot-module-protocol/bundle'

import { launchAddress } from '../../server/base/launchSecret.ts'
import type { Filed } from './gh.ts'

const HARNESS_DIR = import.meta.dir
const HOST_DIR = join(HARNESS_DIR, '..', '..')
const KEEP = process.env.KEEP === '1'

/** A port the system says is free now. */
function freePort(): number {
  const probe = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('') })
  const port = probe.port as number
  probe.stop(true)
  return port
}

/** A free port whose next one is free too: the page is the API's port plus one (`server.ts`). */
function freePair(): number {
  for (let tries = 0; tries < 50; tries += 1) {
    const port = freePort()
    try {
      Bun.serve({ hostname: '127.0.0.1', port: port + 1, fetch: () => new Response('') }).stop(true)
      return port
    } catch {}
  }
  throw new Error('no two free ports in a row')
}

/** A skill as the host hands it for a conversation. */
export interface HandedSkill {
  name: string
  description: string
  text: string
}

export class Host {
  readonly root: string
  readonly project: string
  port = 0
  private child: Subprocess | null = null
  private page: Subprocess | null = null
  private readonly modules = new Map<string, Subprocess>()
  /** Each stand-in module's origin, by its id. */
  private readonly origins_ = new Map<string, string>()
  private readonly failures: string[] = []
  /**
   * Whether this host holds every caller to its launch: `KEHIKOT_LAUNCH_REQUIRE` `1` or `0`, or unset — the release's
   * default (`REQUIRED_BY_DEFAULT`, on), as the app runs. Read at the next start.
   */
  holdsTheLaunch: boolean | undefined = undefined
  /** Where the official list is read from: none but the built-in one, until a scenario publishes one (`publish`). */
  private officialList = 'off'
  private listServer: ReturnType<typeof Bun.serve> | null = null
  /** Lines of the host's log already judged: a restart keeps appending to the same file. */
  private judged = 0

  /** `page`: the page is served too (Vite, as `run.sh` serves it), for the screens tier. */
  constructor(
    name: string,
    private readonly options: { page?: boolean } = {},
  ) {
    this.root = realpathSync(mkdtempSync(join(tmpdir(), `kehikko-behaviour-${name.replace(/[^a-z0-9]+/gi, '-').slice(0, 40)}-`)))
    for (const dir of ['home', 'modules', 'versions', 'installed', 'logs', 'claude', 'project', 'bin']) mkdirSync(join(this.root, dir), { recursive: true })
    this.project = join(this.root, 'project')
    writeFileSync(join(this.project, 'README.md'), 'A project for one scenario.\n')
  }

  get api(): string {
    return `http://127.0.0.1:${this.port}`
  }

  /** The page's own origin: what the host takes the person's acts from (`PAGE_ONLY`). */
  get pageOrigin(): string {
    return `http://127.0.0.1:${this.port + 1}`
  }

  /** The page's origins and this host's own, as `KEHIKOT_ORIGINS` says them. */
  private origins(): string {
    return [this.pageOrigin, `http://localhost:${this.port + 1}`, this.api, `http://localhost:${this.port}`].join(' ')
  }

  private env(): Record<string, string> {
    const inherited: Record<string, string> = {}
    for (const [key, value] of Object.entries(process.env)) {
      if (value === undefined) continue
      /* Nothing this shell says about another host or app goes through. */
      if (/^(KEHIKOT_|KEHIKKO_)/.test(key) || ['PORT', 'HOST_PORT', 'CLAUDE_CONFIG', 'CLAUDE_CONFIG_DIR'].includes(key)) continue
      inherited[key] = value
    }
    const at = (path: string) => join(this.root, path)
    return {
      ...inherited,
      HOME: at('home'),
      /* Where the host finds the person's own programs first: empty, until a scenario puts GitHub's `gh` there (`github`). */
      PATH: `${at('bin')}:${process.env.PATH ?? ''}`,
      BEHAVIOUR_GITHUB: at('github.json'),
      PORT: String(this.port),
      /* Where the page's server sends /host (`vite.config.ts`), and the only host the modules beside it ask:
         this one. Unset, the page talks to whatever answers on the default port. */
      HOST_PORT: String(this.port),
      KEHIKOT_ORIGIN: this.origins(),
      KEHIKOT_ORIGINS: this.origins(),
      KEHIKOT_HOST: this.api,
      CLAUDE_CONFIG: at('home/.claude.json'),
      CLAUDE_CONFIG_DIR: at('claude'),
      KEHIKOT_FRAME_DB: at('frame.sqlite'),
      KEHIKOT_MODULES_DIR: at('modules'),
      KEHIKOT_VERSIONS_DIR: at('versions'),
      KEHIKOT_INSTALLS_DIR: at('installed'),
      KEHIKOT_OFFICIAL_CACHE: at('official-modules.json'),
      KEHIKOT_APP_PROTOCOLS_CACHE: at('app-protocols.json'),
      KEHIKOT_GITHUB_CACHE: at('github-cache.json'),
      KEHIKOT_GITHUB_ACCOUNT: at('github-account.json'),
      KEHIKOT_MY_MODULES: at('my-modules.json'),
      KEHIKOT_BROWSER_PROFILE: at('browser-profile'),
      KEHIKOT_LOGS_DIR: at('logs'),
      /* The host's launch secret (`launch/<port>`): in the suite's scratch folder, where the suite reads it to
         carry the launch as Kehikot's own programs and window do (`test/launched.ts`); one file per port. */
      KEHIKOT_LAUNCH_DIR: process.env.KEHIKOT_LAUNCH_DIR || at('launch'),
      KEHIKOT_OFFICIAL_LIST: this.officialList,
      /* The inherited opt-out is stripped above. Keep the startup app-tag refresh off in scenario hosts. */
      KEHIKOT_APP_PROTOCOLS: 'off',
      KEHIKOT_ONBOARDING: 'off',
      KEHIKOT_SEED_PROJECT: this.project,
      KEHIKKO_RESTART_FILE: at('restart'),
      ...(this.holdsTheLaunch === undefined ? {} : { KEHIKOT_LAUNCH_REQUIRE: this.holdsTheLaunch ? '1' : '0' }),
    }
  }

  /**
   * GitHub, as the person's own `gh` reaches it (`gh.ts`): from now on the host's `gh` is that one, logged in. What it
   * was given is `filed`.
   */
  github(): void {
    const github = join(HARNESS_DIR, 'gh.ts')
    writeFileSync(join(this.root, 'bin', 'gh'), `#!/bin/sh\nexec '${process.execPath}' '${github}' "$@"\n`, { mode: 0o755 })
  }

  /** The issues filed on that GitHub, oldest first. */
  filed(): Filed[] {
    const file = join(this.root, 'github.json')
    return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Filed[]) : []
  }

  /** Restart with the last published catalogue, as on the first launch after an update. */
  async replaceMailbox(id: string, replacedBy: string): Promise<void> {
    await this.halt()
    const catalogue = {
      modules: [{ id: replacedBy, role: 'inbox', name: 'Letters', repo: 'example/letters', port: 7811, summary: 'Inbox', tags: [] }],
      retired: [{ id, replacedBy, name: 'Old mailbox', says: 'Questions moved to Letters.' }],
    }
    this.listServer = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => Response.json(catalogue) })
    this.officialList = `http://127.0.0.1:${this.listServer.port}/modules.json`
    writeFileSync(join(this.root, 'official-modules.json'), JSON.stringify({ ...catalogue, from: this.officialList, fetched: new Date().toISOString() }))
    await this.start()
  }

  /**
   * A module published on GitHub and on the official list, as the host reads both: its repository is a folder here that
   * the host's git is sent to for `https://github.com/<repo>` (the person's own git config, `url.insteadOf`), and the
   * list is served here and read through `KEHIKOT_OFFICIAL_LIST`. The module is the stand-in, on `port`. The app restarts
   * to read the list.
   */
  async publish(entry: { id: string; name: string; repo: string; summary: string }): Promise<number> {
    const port = freePort()
    await this.repository(entry, port)
    this.listServer ??= Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => Response.json({ modules: this.listed }) })
    this.listed.push({ ...entry, port, tags: [] })
    this.officialList = `http://127.0.0.1:${this.listServer.port}/modules.json`
    await this.restart()
    return port
  }

  /**
   * A module's repository on GitHub, as the host's git clones it and `gh` reads it (`gh.ts`): a folder here, committed
   * on `main`, that `https://github.com/<repo>.git` is sent to (the person's own git config, `url.insteadOf`). Its
   * `run.sh` starts the stand-in on `port`; `files` are written beside it, and its lockfile is made for them.
   */
  async repository(entry: { id: string; name: string; repo: string }, port: number, files: Record<string, string> = {}): Promise<string> {
    const repository = join(this.root, 'github', entry.repo)
    this.startable(repository, entry.id, entry.name, port)
    rmSync(join(repository, 'pid'), { force: true })
    writeFileSync(join(repository, 'package.json'), JSON.stringify({ name: entry.repo.split('/')[1], version: '1.0.0', private: true }))
    writeFileSync(join(repository, '.gitignore'), 'pid\nnode_modules\n')
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(join(repository, path, '..'), { recursive: true })
      writeFileSync(join(repository, path), text)
    }
    await Bun.$`bun install`.cwd(repository).quiet()
    const git = (...words: string[]) => Bun.$`git -C ${repository} -c user.name=Someone -c user.email=someone@example.org ${words}`.quiet()
    await git('init', '-q', '-b', 'main')
    await git('add', '.')
    await git('commit', '-q', '-m', entry.name)
    writeFileSync(join(this.root, 'home', '.gitconfig'), `[url "${repository}"]\n\tinsteadOf = https://github.com/${entry.repo}.git\n`, { flag: 'a' })
    return repository
  }

  /** Where a stand-in module answers, by its id: its own server, as an agent or a program could reach it. */
  originOf(id: string): string {
    const origin = this.origins_.get(id)
    if (!origin) throw new Error(`no stand-in ${id}`)
    return origin
  }

  private readonly listed: Record<string, unknown>[] = []

  /** The page's address, when it is served. */
  get pageUrl(): string {
    return `${this.pageOrigin}/`
  }

  /**
   * Where a browser opens the page with its session, as the desktop shell does: the host's own
   * `/?kehikot-launch=<code>`, which sets the cookie and sends it on to `pageUrl` (protocol 2.148.0).
   */
  get launchUrl(): string {
    const dir = process.env.KEHIKOT_LAUNCH_DIR || join(this.root, 'launch')
    return launchAddress(this.api, readFileSync(join(dir, String(this.port)), 'utf8'))
  }

  /** The launch secret this host kept for its port (`launch/<port>`): what every program it started carries. '' before it started. */
  get launchKey(): string {
    const dir = process.env.KEHIKOT_LAUNCH_DIR || join(this.root, 'launch')
    try {
      return readFileSync(join(dir, String(this.port)), 'utf8').trim()
    } catch {
      return ''
    }
  }

  async start(): Promise<void> {
    if (!this.port) this.port = this.options.page ? freePair() : freePort()
    const out = Bun.file(join(this.root, 'api.log'))
    this.child = Bun.spawn(['bun', 'run', join(HOST_DIR, 'server', 'server.ts')], { cwd: HOST_DIR, env: this.env(), stdout: out, stderr: out })
    const until = Date.now() + 30_000
    while (Date.now() < until) {
      if (this.child.exitCode !== null) throw new Error(`the host ended (${this.child.exitCode}) before it answered:\n${this.said(20)}`)
      // A page-origin probe files its traffic before the response, even when caller lookup is slow.
      if (await fetch(`${this.api}/host/health`, { headers: { origin: this.pageOrigin } }).then((one) => one.ok, () => false)) return this.servePage()
      await Bun.sleep(25)
    }
    throw new Error(`the host did not answer in 30 s:\n${this.said(20)}`)
  }

  private async servePage(): Promise<void> {
    if (!this.options.page || this.page) return
    const out = Bun.file(join(this.root, 'vite.log'))
    this.page = Bun.spawn([join(HOST_DIR, 'node_modules/.bin/vite'), '--port', String(this.port + 1), '--strictPort', '--host', '127.0.0.1'], { cwd: HOST_DIR, env: this.env(), stdout: out, stderr: out })
    const until = Date.now() + 90_000
    while (Date.now() < until) {
      if (this.page.exitCode !== null) throw new Error(`the page server ended (${this.page.exitCode})`)
      if (await fetch(this.pageUrl).then((one) => one.ok, () => false)) return
      await Bun.sleep(100)
    }
    throw new Error('the page was not served in 90 s')
  }

  /** The app quits and starts again on the same data. */
  async restart(): Promise<void> {
    await this.halt()
    await this.start()
  }

  /** The app quits, and stays closed. */
  quit(): Promise<void> {
    return this.halt()
  }

  private async halt(): Promise<void> {
    const child = this.child
    this.child = null
    if (!child) return
    child.kill('SIGTERM')
    await child.exited
  }

  /**
   * A module beside the host: the stand-in every browser drive uses (`test/fixtures/standin/server.ts`), a real
   * module server that greets the host as any module does, registered as the person's install writes one.
   * `env`: what else the stand-in is to do; with `STANDIN_TRAFFIC` (`this.api`) it reads who called whom, as the Monitor does (`calls`).
   * It carries the host's launch key, as a module started under Kehikot does; `KEHIKOT_LAUNCH_SECRET: ''` in `env`
   * starts one that does not, as a module built before the key or started by hand calls.
   */
  async addModule(id: string, name: string, env: Record<string, string> = {}, registered: { dir?: string } = {}): Promise<void> {
    const port = freePort()
    const origins = this.origins()
    const out = Bun.file(join(this.root, `${name}.log`))
    const carried = { KEHIKOT_LAUNCH_SECRET: this.launchKey }
    const child = Bun.spawn(['bun', join(HOST_DIR, 'test/fixtures/standin/server.ts'), id, name, String(port), origins], { cwd: HOST_DIR, env: { ...this.env(), ...carried, ...env }, stdout: out, stderr: out })
    this.modules.set(id, child)
    const until = Date.now() + 30_000
    while (Date.now() < until && !(await fetch(`http://127.0.0.1:${port}/healthz`).then((one) => one.ok, () => false))) await Bun.sleep(25)
    writeFileSync(join(this.root, 'modules', `${id}.json`), JSON.stringify({ url: `http://127.0.0.1:${port}`, keep: true, ...registered }))
    this.origins_.set(id, `http://127.0.0.1:${port}`)
    if (!env.STANDIN_TRAFFIC) return
    /* A host that knows other modules refuses one registered since its last sweep, until the next (`moduleServerRoute`). */
    const answered = () => fetch(`http://127.0.0.1:${port}/traffic`).then(async (one) => ((await one.json()) as { ok?: boolean }).ok === true, () => false)
    while (Date.now() < until && !(await answered())) await Bun.sleep(25)
  }

  /**
   * A module this host starts itself, when a program first uses its tools, as it starts an installed one after the app
   * restarts. `startMs`: how long it takes to come up.
   */
  addStartedModule(id: string, name: string, startMs: number, folder = name, interruptManifest = false): void {
    const port = freePort()
    const dir = join(this.root, 'installed', folder)
    this.startable(dir, id, name, port, startMs, interruptManifest)
    writeFileSync(join(this.root, 'modules', `${id}.json`), JSON.stringify({ url: `http://127.0.0.1:${port}`, dir }))
  }

  /** A folder this host can start a module from: its `run.sh` starts the stand-in, as `name`, on `port`. */
  startable(dir: string, id: string, name: string, port: number, startMs = 0, interruptManifest = false): void {
    mkdirSync(dir, { recursive: true })
    const words = ['bun', join(HOST_DIR, 'test/fixtures/standin/server.ts'), id, name, String(port), this.origins()].map((word) => `'${word}'`)
    if (interruptManifest) words.push('--interrupt-manifest', `'${join(this.root, 'modules', id + '.json')}'`)
    /* Its pid is kept beside it (`exec` keeps the shell's), so a scenario can have it die as a crash would (`crash`). */
    writeFileSync(join(dir, 'run.sh'), `#!/bin/sh\necho $$ > '${join(dir, 'pid')}'\nsleep ${startMs / 1000}\nexec ${words.join(' ')}\n`, { mode: 0o755 })
  }

  /** The copy in `dir` is a release, as Kehikot installs one: unpacked from its ready-built bundle, `bundle.json` beside it. */
  released(dir: string, id: string, version: string): void {
    /* Its `run.sh` starts the stand-in; the entry a bundle names is there, and not what runs. Built with a protocol
       from before a module took any port it is given (`ANY_PORT_SINCE`), as the stand-in binds the one it is told. */
    writeFileSync(join(dir, 'serve.ts'), '// The stand-in is started by run.sh.\n')
    const run = readFileSync(join(dir, 'run.sh'))
    const serve = readFileSync(join(dir, 'serve.ts'))
    const info: BundleInfo = {
      format: 'kehikot.bundle', formatVersion: 1, id, version, commit: 'a'.repeat(40), entry: 'serve.ts', protocol: '2.64.0',
      builtAt: '2026-12-01T00:00:00.000Z', bun: Bun.version, platforms: null, native: [],
      files: { 'run.sh': { sha256: sha256(run), size: run.length, executable: true }, 'serve.ts': { sha256: sha256(serve), size: serve.length } },
    }
    writeFileSync(join(dir, 'bundle.json'), JSON.stringify(info))
  }

  /** The port a registered module answers on. */
  portOf(id: string): number {
    return Number(new URL((JSON.parse(readFileSync(join(this.root, 'modules', `${id}.json`), 'utf8')) as { url: string }).url).port)
  }

  /** A module this host started dies, as a crash ends it: killed, with no warning. */
  crash(name: string): void {
    process.kill(Number(readFileSync(join(this.root, 'installed', name, 'pid'), 'utf8').trim()), 'SIGKILL')
  }

  /**
   * A conversation a stand-in module placed, as an agent module places the conversations it starts: the module keeps
   * its record (the place) and issues the token to the host (`POST /host/place`). The token is what the conversation's
   * door is handed (`Agent` with a token). Answers the skills the host handed for it, which the module loads. `kehikko`: the
   * key of the one it is on.
   */
  async placeConversation(module: string, token: string, conversation: string, space: readonly string[], kehikko: string | null = null): Promise<HandedSkill[]> {
    const origin = this.origins_.get(module)
    if (!origin) throw new Error(`no stand-in ${module}`)
    const place = { conversation, epic: space[0] ?? null, parts: space.slice(1, 2), kehikko, space: space.length ? [...space] : null }
    const kept = await fetch(`${origin}/standin/record`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token, place }) })
    if (!kept.ok) throw new Error(`${module} kept no record`)
    const issued = await this.fetch('/host/place', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ module, token, project: this.project, kehikko }) })
    const said = (await issued.json()) as { ok?: boolean; error?: string; kehikkoSkills?: HandedSkill[] }
    if (!said.ok) throw new Error(`the host did not take the token: ${said.error}`)
    return said.kehikkoSkills ?? []
  }

  /** The calls at a module's door in the host's record, each with who made it, as a module that reads the record gets them. */
  async calls(reader: string, door: string): Promise<{ path: string; caller?: { kind: string; name: string } }[]> {
    const read = (await (await fetch(`${this.origins_.get(reader)}/traffic`)).json()) as { ok?: boolean; data?: { calls?: { path: string; caller?: { kind: string; name: string } }[] }; error?: string }
    if (!read.data?.calls) throw new Error(`${reader} could not read the record: ${JSON.stringify(read).slice(0, 300)}`)
    return read.data.calls.filter((one) => one.path.startsWith(`/m/${door}/mcp`))
  }

  /** The host's knocks on a stand-in that hands messages to its conversations (`STANDIN_DELIVERS`), in order. */
  async knocks(module: string): Promise<{ sessions?: string[] }[]> {
    return (await (await fetch(`${this.origins_.get(module)}/standin/knocks`)).json()) as { sessions?: string[] }[]
  }

  /** What a stand-in module's own server asks the host (`STANDIN_NOTICES`): its answer's data, or an error with why not. */
  async moduleAsks<T>(module: string, method: string, params: unknown): Promise<T> {
    const response = await fetch(`${this.origins_.get(module)}/standin/ask`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ method, params }) })
    const said = (await response.json()) as { ok: boolean; data?: T }
    if (!said.ok) throw new Error(`${method} was not answered: ${JSON.stringify(said)}`)
    return said.data as T
  }

  /** A module's own server stops, where it runs (its registration stays). */
  async stopModule(id: string): Promise<void> {
    const child = this.modules.get(id)
    this.modules.delete(id)
    if (!child) return
    child.kill('SIGTERM')
    await child.exited
  }

  async stop(): Promise<void> {
    await this.halt()
    if (this.page) {
      this.page.kill('SIGTERM')
      await this.page.exited
      this.page = null
    }
    for (const id of [...this.modules.keys()]) await this.stopModule(id)
    this.listServer?.stop(true)
    if (KEEP) console.log(`scenario data kept at ${this.root}`)
    else rmSync(this.root, { recursive: true, force: true })
  }

  private said(lines: number): string {
    try {
      return readFileSync(join(this.root, 'api.log'), 'utf8').trim().split('\n').slice(-lines).join('\n')
    } catch {
      return '(no output)'
    }
  }

  /** A request, as anyone may make it; an answer of 500 or more is a problem behind the scenario. */
  async fetch(path: string, init: RequestInit = {}): Promise<Response> {
    const response = await fetch(`${this.api}${path}`, init)
    if (response.status >= 500) this.failures.push(`${init.method ?? 'GET'} ${path} answered ${response.status}: ${(await response.clone().text()).slice(0, 300)}`)
    return response
  }

  /** What went wrong behind the scenario since the last look. */
  problems(): string[] {
    const found = this.failures.splice(0)
    if (this.child && this.child.exitCode !== null) found.push(`the host ended on its own (${this.child.exitCode}):\n${this.said(10)}`)
    let log: string[] = []
    try {
      log = readFileSync(join(this.root, 'logs', 'host.log'), 'utf8').split('\n')
    } catch {}
    for (const line of log.slice(this.judged)) if (/^\S+ ERROR /.test(line)) found.push(`host.log: ${line}`)
    this.judged = log.length
    return found
  }
}
