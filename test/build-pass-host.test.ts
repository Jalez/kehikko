import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * Characterisation of the pass a host makes once over the installed copies (`modules/buildPass.ts`),
 * seen from outside: a host started as the app starts it, real copies, real builds, and only what is
 * on the disk, in the host's log and in a module's details. What it decides in each case, without a
 * host, is `build-pass.test.ts`.
 *
 *  - `kehikot.ready`    installed, not running, nothing stamped: built.
 *  - `kehikot.fails`    installed; its build ends with code 4.
 *  - `kehikot.wanted`   installed, on the open kehikko, so running — from source, its build missing: built beside
 *                       it at once (#782, `unbuiltStarts.ts`), never by the pass; not slimmed.
 *  - `kehikot.checkout` registered from somebody's own folder: never touched.
 */

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-build-pass-')))
const at = (...parts: string[]) => join(ROOT, ...parts)
const MODULE = join(import.meta.dir, 'fixtures', 'supervisor', 'module.ts')
const BUILDS = 'mkdir -p dist && echo page > dist/index.html && git rev-parse HEAD > dist/.kehikot-built'

let api = ''
let pageOrigin = ''
let host: ReturnType<typeof Bun.spawn> | null = null
let log = ''

/*
 * Every port this file hands out, chosen at once: each probe is held until all are chosen. One probe at a time, closed
 * before the next, can hand out the same port twice (Linux did in 25 of 20,000 rounds of five, on bee): a copy
 * registered on the port of `kehikot.wanted`, or of the host, then answers there, so the pass takes it for running
 * and puts its build off, and the log never says that `kehikot.fails` failed.
 */
const PORTS = (() => {
  const probes = Array.from({ length: 5 }, () => Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('') }))
  const ports = probes.map((probe) => probe.port ?? 0)
  for (const probe of probes) probe.stop(true)
  return ports
})()
function freePort(): number {
  const port = PORTS.shift()
  if (port === undefined) throw new Error('more ports asked for than were chosen')
  return port
}

async function until(done: () => boolean | Promise<boolean>, ms: number): Promise<boolean> {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await done()) return true
    await Bun.sleep(100)
  }
  return false
}

const viteCache = (dir: string) => join(dir, 'node_modules', '.vite', 'deps.js')
const runsFile = (id: string) => at('runs', `${id}.log`)

/** A copy that has adopted ready-built ones, committed, with Vite's cache left in it, and its registration. */
function copy(id: string, dir: string, build: string): void {
  mkdirSync(join(dir, 'node_modules', '.vite'), { recursive: true })
  writeFileSync(viteCache(dir), 'x'.repeat(4096))
  writeFileSync(join(dir, '.gitignore'), 'node_modules\ndist\n')
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: id, scripts: { build } }))
  writeFileSync(join(dir, 'run.sh'), `#!/bin/sh\n# serves dist/ when dist/.kehikot-built names the commit\nexec bun "${MODULE}" "${id}" "${runsFile(id)}"\n`)
  chmodSync(join(dir, 'run.sh'), 0o755)
  const git = (...args: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { stdio: 'ignore' })
  git('init', '-q')
  git('add', '-A')
  git('commit', '-q', '-m', 'one')
  writeFileSync(at('registry', `${id}.json`), JSON.stringify({ id, url: `http://127.0.0.1:${freePort()}`, dir }))
}

const details = async (id: string) =>
  ((await fetch(`${api}/host/module-release?id=${id}`).then((r) => r.json())) as { build?: { ready: boolean; seen: string; preparing: boolean; failed: null | { why: string; lines: string[]; log: string } } }).build

const record = () => JSON.parse(readFileSync(at('installed', '.shared.json'), 'utf8')) as { copies: Record<string, { head: string | null }> }

beforeAll(async () => {
  for (const dir of ['project', 'registry', 'versions', 'installed', 'logs', 'runs', 'checkouts']) mkdirSync(at(dir), { recursive: true })
  writeFileSync(at('claude.json'), '{}')
  copy('kehikot.ready', at('installed', 'kehikot.ready'), BUILDS)
  copy('kehikot.fails', at('installed', 'kehikot.fails'), 'echo it broke && exit 4')
  copy('kehikot.wanted', at('installed', 'kehikot.wanted'), BUILDS)
  copy('kehikot.checkout', at('checkouts', 'kehikot.checkout'), BUILDS)
  /* Prepared versions: one ready, one that never finished being prepared. */
  for (const tag of ['v1.0.0', 'v2.0.0']) {
    mkdirSync(join(at('versions', 'kehikot.ready', tag), 'node_modules', '.vite'), { recursive: true })
    writeFileSync(viteCache(at('versions', 'kehikot.ready', tag)), 'x')
  }
  writeFileSync(at('versions', 'kehikot.ready', 'v1.0.0.ready'), 'v1.0.0\n')

  const port = freePort()
  api = `http://127.0.0.1:${port}`
  pageOrigin = `http://127.0.0.1:${port + 1}`
  host = Bun.spawn(['bun', 'run', join(import.meta.dir, '..', 'server', 'server.ts')], {
    cwd: join(import.meta.dir, '..'),
    env: {
      ...process.env,
      PORT: String(port),
      CLAUDE_CONFIG: at('claude.json'),
      KEHIKOT_FRAME_DB: at('frame.sqlite'),
      KEHIKOT_MODULES_DIR: at('registry'),
      KEHIKOT_VERSIONS_DIR: at('versions'),
      KEHIKOT_INSTALLS_DIR: at('installed'),
      KEHIKOT_OFFICIAL_CACHE: at('official-modules.json'),
      KEHIKOT_MY_MODULES: at('my-modules.json'),
      KEHIKOT_LOGS_DIR: at('logs'),
      KEHIKOT_SEED_PROJECT: at('project'),
      KEHIKOT_OFFICIAL_LIST: 'off',
      KEHIKOT_MODULE_ADDRESSES: '0',
      KEHIKKO_RESTART_FILE: at('restart'),
      KEHIKOT_ORIGIN: '',
      KEHIKOT_ORIGINS: '',
    },
    stdout: 'pipe',
    stderr: 'ignore',
  })
  void (async () => {
    const decoder = new TextDecoder()
    const reader = (host!.stdout as ReadableStream<Uint8Array>).getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      log += decoder.decode(value)
    }
  })()
  if (!(await until(async () => (await fetch(`${api}/host/health`).catch(() => null))?.ok === true, 20000))) throw new Error('the host did not come up')
}, 40000)

afterAll(async () => {
  host?.kill('SIGTERM')
  await host?.exited
  const file = runsFile('kehikot.wanted')
  for (const line of existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : []) {
    try {
      process.kill(Number(line.split(' ')[0]), 'SIGKILL')
    } catch {
      /* Gone already. */
    }
  }
  rmSync(ROOT, { recursive: true, force: true })
})

describe('the pass over the installed copies, from outside', () => {
  test('before it, a copy’s details are read from the disk', async () => {
    expect(await details('kehikot.ready')).toEqual({ ready: false, seen: 'disk', preparing: false, failed: null })
    expect(await details('kehikot.checkout')).toEqual({ ready: false, seen: 'disk', preparing: false, failed: null })
  })

  test('once the open kehikko is up: what is not running is built, then every copy that is not running is slimmed', async () => {
    const headers = { origin: pageOrigin, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' }
    const kehikko = ((await fetch(`${api}/host/canvases`).then((r) => r.json())) as { canvases: { id: number }[] }).canvases[0]!.id
    const placed = await fetch(`${api}/host/canvases/${kehikko}`, { method: 'PATCH', headers, body: JSON.stringify({ placements: [{ i: 'kehikot.wanted', x: 0, y: 0, w: 4, h: 4 }] }) })
    expect(placed.ok).toBe(true)
    const open = () => fetch(`${api}/host/open`, { method: 'POST', headers, body: JSON.stringify({ page: 'the-page', kehikko }) })
    await open()
    expect(await until(async () => {
      await open()
      return existsSync(at('installed', '.shared.json')) && log.includes('that had no build of their release')
    }, 40000)).toBe(true)

    /* Built, said once each, and counted. */
    expect(log).toContain('kehikko: built kehikot.ready at ')
    expect(log).toContain('kehikko: built 1 installed module that had no build of their release')
    expect(log).toContain("kehikko: kehikot.fails runs from source; its build didn't finish: bun run build exited with code 4")
    expect(existsSync(at('installed', 'kehikot.ready', 'dist', 'index.html'))).toBe(true)
    /* Started from source, its build missing: said, and built beside it at once — not at a stop that may never come (#782). */
    expect(await until(() => existsSync(at('installed', 'kehikot.wanted', 'dist', '.kehikot-built')), 20000)).toBe(true)
    expect(existsSync(at('installed', 'kehikot.wanted', 'dist', 'index.html'))).toBe(true)
    /* Somebody's own: never built. */
    expect(existsSync(at('checkouts', 'kehikot.checkout', 'dist'))).toBe(false)

    /* Vite's cache goes from the built copy alone. */
    expect(existsSync(viteCache(at('installed', 'kehikot.ready')))).toBe(false)
    for (const dir of [at('installed', 'kehikot.fails'), at('installed', 'kehikot.wanted'), at('checkouts', 'kehikot.checkout'), at('versions', 'kehikot.ready', 'v1.0.0')]) expect(existsSync(viteCache(dir))).toBe(true)
    /* Looked at: the copies not running and the prepared version, which is at its tag. */
    const copies = record().copies
    expect(Object.keys(copies).sort()).toEqual([at('installed', 'kehikot.fails'), at('installed', 'kehikot.ready'), at('versions', 'kehikot.ready', 'v1.0.0')].sort())
    expect(copies[at('versions', 'kehikot.ready', 'v1.0.0')]!.head).toBe('v1.0.0')
    /* And the version nobody has pinned starts its two weeks. */
    expect(await until(() => existsSync(at('versions', 'kehikot.ready', 'v1.0.0.unpinned')), 5000)).toBe(true)
  }, 60000)

  test('after it, the details say what is so', async () => {
    expect(await details('kehikot.ready')).toEqual({ ready: true, seen: 'disk', preparing: false, failed: null })
    const failed = await details('kehikot.fails')
    expect(failed).toMatchObject({ ready: false, seen: 'disk', preparing: false, failed: { why: 'bun run build exited with code 4', log: at('logs', 'modules', 'kehikot.fails.log') } })
    expect(failed!.failed!.lines).toContain('it broke')
    /* One this host started says so itself. */
    expect(await details('kehikot.wanted')).toEqual({ ready: false, seen: 'running', preparing: false, failed: null })
    /* A build that was somebody's own business is never a failure of an installed copy. */
    expect(await details('kehikot.checkout')).toEqual({ ready: false, seen: 'disk', preparing: false, failed: null })
  })
})
