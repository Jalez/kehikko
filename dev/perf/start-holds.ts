/*
 * The longest time a start of the host holds its event loop, with many modules installed, some with a release to
 * update to, and agent sessions coming back: what a person restarting for an update has, and what the cold start of
 * `dev/perf/bench.mjs` (eleven modules, nothing new, nobody waiting) does not show.
 *
 *     bun dev/perf/start-holds.ts                        # five starts of this checkout
 *     RUNS=5 COMPARE=<other checkout> bun dev/perf/start-holds.ts    # that one and this one, in turns
 *     PROFILE=1 RUNS=1 bun dev/perf/start-holds.ts       # and what ran during the longest holds
 *
 * Nothing is asked of GitHub: the modules are bundles made here (`dev/fixtures/bundle-serve.mjs`, padded to the size a
 * real one has), and a stand-in answers for github.com, `gh` and `git ls-remote`, each after `ANSWER_MS` as a network
 * would. Everything is in a temporary folder, `HOME` too, and what was started is stopped by its pid. Run it on CI
 * (the `start-holds` job of `.github/workflows/perf.yml`) or through the queue: it starts a process per module.
 *
 * What is measured is in `start-holds-preload.ts`: every hold over 40 ms from the moment the host listens until
 * `WATCH_MS` after, and how much of it the main thread ran. `results.json` has them all, `summary.md` the table.
 */
import { chmodSync, cpSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { Database } from 'bun:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { BUNDLE_FORMAT, BUNDLE_FORMAT_VERSION, bundleArchiveName, bundleRunScript, checksumLine, sha256, unpackBundle, writeTarGz, type BundleInfo, type TarFile } from 'kehikot-module-protocol/bundle'

import type { CpuProfile } from '../../server/base/cpuProfile.ts'
import { writeAutoUpdates } from '../../server/modules/autoUpdates.ts'
import { bundleServe } from '../fixtures/bundle-serve.mjs'
import { freePort, owns, stopInside } from '../scratch-host.mjs'
import { said, summary } from './stats.mjs'

const HERE = join(import.meta.dir, '..', '..')
const RUNS = Number(process.env.RUNS ?? 5)
/** Agent sessions, each with a connection to the host's own door and to every module's; spread over `PROGRAMS` processes. */
const SESSIONS = Number(process.env.SESSIONS ?? 60)
const PROGRAMS = Math.min(SESSIONS, Number(process.env.PROGRAMS ?? 10))
/** How long a module takes to answer once started: a real one reads a megabyte of code and its data first. */
const START_MS = Number(process.env.START_MS ?? 1_500)
const UPDATES = Number(process.env.UPDATES ?? 6)
const ON_SCREEN = Number(process.env.ON_SCREEN ?? 5)
const ANSWER_MS = Number(process.env.ANSWER_MS ?? 250)
const WATCH_MS = Number(process.env.WATCH_MS ?? 30_000)
const PROFILE = process.env.PROFILE === '1'
const checkouts = { ...(process.env.COMPARE ? { before: process.env.COMPARE } : {}), after: HERE }

interface Hold {
  from: number
  to: number
  ms: number
  ranMs: number
}
interface Heard {
  holds: Hold[]
  spawns: { at: number; ms: number; argv: string }[]
  profileFrom: number
}

const ROOT = owns(realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-start-holds-')))) as string
const OUT = process.env.OUT ?? join(ROOT, 'out')
const at = (path: string) => join(ROOT, path)
for (const dir of ['bin', 'github', 'fresh']) mkdirSync(at(dir), { recursive: true })
mkdirSync(OUT, { recursive: true })
const log = (line: string) => console.log(`start-holds: ${line}`)

/* ---------- the modules, and the GitHub they come from ---------- */

const official = (JSON.parse(readFileSync(join(HERE, 'modules.json'), 'utf8')) as { modules: { id: string; name: string; repo: string }[] }).modules.slice(0, Number(process.env.MODULES ?? 26))
const bytes = (text: string) => new TextEncoder().encode(text)
/** What a bundle carries beside its server: many files, about 3 MB, not the same byte over and over. */
const filler = Array.from({ length: 120 }, (_, n): TarFile => ({ path: `page/${n}.js`, data: bytes(Array.from({ length: 600 }, (_, k) => sha256(`${n}:${k}`).slice(0, 40)).join('\n')) }))

function bundleOf(one: { id: string; name: string }, version: string): Uint8Array {
  const manifest = {
    kind: 'kehikot.module', protocol: 2, id: one.id, name: one.name, version, dataVersion: 1, summary: `${one.name}, made for a bench.`, tags: [], guidance: `${one.name} does nothing.`,
    entry: '/app', modes: [{ id: one.id.split('.').pop(), label: one.name, scope: 'epic' }], extensions: { emits: [], consumes: [] }, reacts: [], partless: 'It is made for a bench.',
    declares: { protocol: '>=2 <3', uses: [], storage: true, prompt: false }, health: '/healthz',
  }
  const base = { id: one.id, version, commit: sha256(`${one.id}${version}`).slice(0, 40), entry: 'serve.ts' }
  const files: TarFile[] = [{ path: 'serve.ts', data: bytes(`await Bun.sleep(${START_MS})\n${bundleServe(manifest, one.name)}`) }, { path: 'run.sh', data: bytes(bundleRunScript(base)), executable: true }, ...filler]
  const info: BundleInfo = {
    format: BUNDLE_FORMAT, formatVersion: BUNDLE_FORMAT_VERSION, ...base, protocol: '2.102.0', builtAt: '2026-12-01T00:00:00.000Z', bun: Bun.version, platforms: null, native: [],
    files: Object.fromEntries(files.map((file) => [file.path, { sha256: sha256(file.data), size: file.data.length, ...(file.executable ? { executable: true } : {}) }])),
  }
  return writeTarGz([...files, { path: 'bundle.json', data: bytes(JSON.stringify(info)) }])
}

const archives = new Map<string, Uint8Array>()
const tagsOf = new Map<string, string[]>()
official.forEach((one, n) => {
  const first = bundleOf(one, '1.0.0')
  const unpacked = unpackBundle(first, at(`fresh/${one.id}`), { sha256: sha256(first), id: one.id, version: '1.0.0' })
  if (!unpacked.ok) throw new Error(unpacked.why)
  tagsOf.set(one.repo, n < UPDATES ? ['v1.1.0', 'v1.0.0'] : ['v1.0.0'])
  if (n < UPDATES) archives.set(`/${one.repo}/releases/download/v1.1.0/${bundleArchiveName(one.id, '1.1.0')}`, bundleOf(one, '1.1.0'))
})

/** Thirty releases with notes, as a repository has them: the list is about 130 KB. */
const notes = `### What's new\n${Array.from({ length: 20 }, (_, n) => `- **A thing that changed, number ${n}.** ${'What it does now, in a sentence or two. '.repeat(4)}`).join('\n')}`
const releasesOf = (repo: string) =>
  [...(tagsOf.get(repo) ?? []), ...Array.from({ length: 28 }, (_, n) => `v0.${28 - n}.0`)].map((tag_name) => ({ tag_name, name: tag_name, draft: false, prerelease: false, body: notes, html_url: `https://github.com/${repo}/releases/tag/${tag_name}`, published_at: '2026-12-01T00:00:00Z' }))

const github = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(request) {
    const path = new URL(request.url).pathname
    await Bun.sleep(ANSWER_MS)
    const [, host, ...rest] = path.split('/')
    const asked = `/${rest.join('/')}`
    if (host === 'github.com') {
      const archive = archives.get(asked.replace(/\.sha256$/, ''))
      if (archive) return new Response(asked.endsWith('.sha256') ? checksumLine(archive, asked.split('/').pop()!.replace(/\.sha256$/, '')) : (archive as Uint8Array<ArrayBuffer>))
    }
    if (host === 'raw.githubusercontent.com' && asked.endsWith('/package.json')) return Response.json({ dependencies: { 'kehikot-module-protocol': 'git+ssh://git@github.com/Jalez/kehikko-protocol.git#v2.102.0' } })
    const listed = /^\/repos\/([^/]+\/[^/]+)\/releases(?:\/tags\/(.+))?$/.exec(asked)
    if (host === 'api.github.com' && listed) {
      const all = releasesOf(listed[1]!)
      const one = listed[2] ? all.find((each) => each.tag_name === listed[2]) : all
      if (one) return Response.json(one)
    }
    return new Response('Not Found', { status: 404 })
  },
})
const GITHUB = `http://127.0.0.1:${github.port}`

/* `gh` and `git` as the host finds them: what would go over the network is answered from here; every other git is git. */
const git = Bun.which('git')!
for (const [repo, tags] of tagsOf) writeFileSync(at(`github/${repo.replace('/', '__')}`), tags.map((tag) => `${sha256(tag).slice(0, 40)}\trefs/tags/${tag}\n`).join(''))
const wait = `sleep ${ANSWER_MS / 1000}`
writeFileSync(at('bin/git'), `#!/bin/sh
case " $* " in
  *" ls-remote "*) ${wait}; for last; do :; done; f=$(printf %s "$last" | sed -e 's#https://github.com/##' -e 's#\\.git$##' -e 's#/#__#'); cat "${at('github')}/$f" 2>/dev/null; exit 0 ;;
  *" fetch "*) ${wait}; exit 0 ;;
esac
exec ${git} "$@"
`)
writeFileSync(at('bin/gh'), `#!/bin/sh
for path; do case "$path" in
  user) ${wait}; echo '{"login":"bench"}'; exit 0 ;;
  /repos/*|repos/*) exec curl -sf "${GITHUB}/api.github.com/\${path#/}" ;;
esac; done
${wait}; exit 1
`)
for (const name of ['git', 'gh']) chmodSync(at(`bin/${name}`), 0o755)

/* ---------- one start ---------- */

const sleep = (ms: number) => Bun.sleep(ms)

/** A host of one checkout in folders of its own, every module on its first release: how to start it, ask it and stop it. */
async function hostOf(which: keyof typeof checkouts, n: number) {
  const checkout = checkouts[which]!
  const run = at(`${which}-${n}`)
  const inRun = (path: string) => join(run, path)
  for (const dir of ['home', 'project', 'modules', 'versions', 'logs', 'claude', 'launch']) mkdirSync(inRun(dir), { recursive: true })
  cpSync(at('fresh'), inRun('installed'), { recursive: true })
  for (const one of official) writeFileSync(inRun(`modules/${one.id}.json`), JSON.stringify({ url: `http://127.0.0.1:${await freePort()}`, dir: inRun(`installed/${one.id}`) }))
  const port = await freePort()
  const origin = `http://127.0.0.1:${port}`
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(KEHIKOT_|KEHIKKO_|CLAUDE|PORT$|HOST_PORT$)/.test(key)))
  const env = {
    ...inherited,
    PATH: `${at('bin')}:${process.env.PATH}`,
    HOME: inRun('home'), PORT: String(port), HOST_PORT: String(port),
    KEHIKOT_ORIGIN: `${origin} http://localhost:${port}`, KEHIKOT_ORIGINS: `${origin} http://localhost:${port}`, KEHIKOT_HOST: origin,
    CLAUDE_CONFIG: inRun('home/.claude.json'), CLAUDE_CONFIG_DIR: inRun('claude'),
    KEHIKOT_FRAME_DB: inRun('frame.sqlite'), KEHIKOT_MODULES_DIR: inRun('modules'), KEHIKOT_VERSIONS_DIR: inRun('versions'), KEHIKOT_INSTALLS_DIR: inRun('installed'),
    KEHIKOT_OFFICIAL_CACHE: inRun('official-modules.json'), KEHIKOT_APP_PROTOCOLS_CACHE: inRun('app-protocols.json'), KEHIKOT_GITHUB_CACHE: inRun('github-cache.json'),
    KEHIKOT_GITHUB_ACCOUNT: inRun('github-account.json'), KEHIKOT_MY_MODULES: inRun('my-modules.json'), KEHIKOT_BROWSER_PROFILE: inRun('browser-profile'),
    KEHIKOT_LOGS_DIR: inRun('logs'), KEHIKOT_LAUNCH_DIR: inRun('launch'), KEHIKOT_OFFICIAL_LIST: 'off', KEHIKOT_LAUNCH_REQUIRE: '0' /* its requests carry no launch: the carry phase, as before it was required */, KEHIKOT_ONBOARDING: 'off', KEHIKOT_SEED_PROJECT: inRun('project'), KEHIKKO_RESTART_FILE: inRun('restart'),
    START_HOLDS_OUT: inRun('heard.json'), START_HOLDS_GITHUB: GITHUB, ...(PROFILE ? { START_HOLDS_PROFILE: '1' } : {}),
  }
  const headers = { 'content-type': 'application/json', origin, 'sec-fetch-site': 'same-origin' }
  const ask = async (method: string, path: string, body?: unknown) => {
    const answer = await fetch(`${origin}${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    const text = await answer.text()
    if (!answer.ok) throw new Error(`${method} ${path}: ${answer.status} ${text.slice(0, 300)}`)
    return text ? JSON.parse(text) : null
  }
  const boot = () => {
    const out = openSync(inRun('host.log'), 'a')
    return Bun.spawn(['bun', '--preload', join(HERE, 'dev/perf/start-holds-preload.ts'), join(checkout, 'server/server.ts')], { cwd: checkout, env, stdout: out, stderr: out, stdin: 'ignore' })
  }
  const healthy = async (child: ReturnType<typeof boot>) => {
    for (let tries = 0; tries < 1200; tries += 1) {
      if (child.exitCode !== null) throw new Error(`the host ended (${child.exitCode}); see ${run}`)
      if (await fetch(`${origin}/host/health`).then((one) => one.ok, () => false)) return
      await sleep(25)
    }
    throw new Error(`the host did not answer; see ${run}`)
  }
  const stop = async (child: ReturnType<typeof boot>) => {
    child.kill('SIGTERM')
    await Promise.race([child.exited, sleep(15_000)])
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    stopInside([inRun('installed')])
  }

  return { run, inRun, env, origin, headers, ask, boot, healthy, stop }
}
type Host = Awaited<ReturnType<typeof hostOf>>

/**
 * A first life, to arrange a kehikko, with the automatic updates off so that every module is still on its first release;
 * and to read what has come out since, as a host has by the time it is restarted: the next start then puts those
 * releases in place while the agents wait for the modules.
 */
async function firstLife({ run, inRun, ask, boot, healthy, stop }: Host): Promise<void> {
  const first = boot()
  try {
    await healthy(first)
    await ask('POST', '/host/settings', { updates: { auto: false } })
    const { canvases } = await ask('GET', '/host/canvases')
    await ask('PATCH', `/host/canvases/${canvases[0].id}`, { placements: official.slice(0, ON_SCREEN).map((one, k) => ({ i: one.id, x: (k % 3) * 8, y: Math.floor(k / 3) * 20, w: 8, h: 20 })) })
    /* Asked until what the next start reads (`.releases.json`) has every one: a host that has just begun has no modules yet. */
    const known = () => {
      const kept = Bun.file(inRun('installed/.releases.json'))
      return kept.json().then((one: { needs?: object }) => official.slice(0, UPDATES).every((each) => `${each.repo}\u0000v1.1.0` in (one.needs ?? {})), () => false)
    }
    for (let tries = 0; !(await known()); tries += 1) {
      if (tries > 40) throw new Error(`the host did not learn of the releases; see ${run}`)
      await ask('GET', '/host/updates?fetch=1')
      await sleep(500)
    }
  } finally {
    await stop(first)
  }
  /* Turned on again while nothing runs: turned on in a running host, the updates begin there and not in the start measured. */
  const db = new Database(inRun('frame.sqlite'))
  writeAutoUpdates(db, true)
  db.close()
  rmSync(inRun('host.log'))
  rmSync(inRun('heard.json'), { force: true })
}

/** The agent sessions: there before the host is, trying again, as they are when it restarts. */
function startAgents({ origin, env }: Host) {
  const doors = ['/mcp', ...official.map((one) => `/m/${one.id}/mcp`)].join(',')
  return Array.from({ length: PROGRAMS }, (_, k) => {
    const its = Math.floor(SESSIONS / PROGRAMS) + (k < SESSIONS % PROGRAMS ? 1 : 0)
    return Bun.spawn(['bun', join(HERE, 'dev/perf/start-holds-agents.ts'), origin, String(its), doors], { stdout: 'ignore', stderr: 'ignore', env: { ...env, BUN_CONFIG_MAX_HTTP_REQUESTS: '2048' } })
  })
}

/** The page, over HTTP: what it has open, then its own check for updates and what it reads for it. */
async function openPage({ origin, headers, ask }: Host, signal: AbortSignal): Promise<{ checked: Promise<void> }> {
  const { canvases, projects } = await ask('GET', '/host/canvases')
  const kehikko = canvases[0].id
  const project = projects[0].id
  void fetch(`${origin}/host/watch?page=bench&kehikko=${kehikko}`, { headers, signal }).then((answer) => answer.body?.getReader().read()).catch(() => null)
  await ask('GET', '/host/modules')
  await ask('POST', '/host/open', { page: 'bench', kehikko })
  const check = async () => {
    await sleep(5_000)
    await ask('GET', '/host/updates?fetch=1&quiet=1')
    await Promise.all(official.slice(0, UPDATES).map((one) => ask('GET', `/host/release-notes?repo=${one.repo}&tag=v1.1.0&summary=1`).catch(() => null)))
    await ask('GET', '/host/whats-new')
    await ask('POST', '/host/whats-new/mentions', { project, releases: official.slice(0, UPDATES).map((one) => ({ item: one.id, tag: 'v1.1.0' })) })
  }
  return { checked: check().catch((error) => log(`the page: ${error.message}`)) }
}

async function start(which: keyof typeof checkouts, n: number): Promise<Heard & { listening: number; upAt: number | null; checksAt: number | null; agentsMs: number | null }> {
  const host = await hostOf(which, n)
  const { run, inRun, env, ask } = host
  await firstLife(host)
  const child = host.boot()
  const began = performance.now()
  const agents = startAgents(host)
  let agentsMs: number | null = null
  void Promise.all(agents.map((one) => one.exited)).then(() => (agentsMs = performance.now() - began))
  const stream = new AbortController()
  try {
    await host.healthy(child)
    const page = await openPage(host, stream.signal)
    await sleep(WATCH_MS)
    await page.checked
    const { steps } = (await ask('GET', '/host/startup')) as { steps: { step: string; at: number }[] }
    const mark = (step: string) => steps.find((one) => one.step === step)?.at ?? null
    child.kill('SIGUSR2')
    for (let tries = 0; tries < 400 && !(await Bun.file(env.START_HOLDS_OUT).exists()); tries += 1) await sleep(50)
    await sleep(200)
    const heard = JSON.parse(readFileSync(env.START_HOLDS_OUT, 'utf8')) as Heard
    if (PROFILE) cpSync(`${env.START_HOLDS_OUT}.cpuprofile`, join(OUT, `${which}-${n}.cpuprofile`))
    const printed = readFileSync(inRun('host.log'), 'utf8')
    writeFileSync(join(OUT, `${which}-${n}-host.log`), printed)
    /* A start in which nothing was updated is not the start this measures. */
    const versions = official.slice(0, UPDATES).map((one) => (JSON.parse(readFileSync(inRun(`installed/${one.id}/bundle.json`), 'utf8')) as BundleInfo).version)
    log(`${which} ${n}: ${versions.filter((version) => version === '1.1.0').length} of ${UPDATES} modules updated in this start`)
    const listening = mark('listening') ?? 0
    return { ...heard, holds: heard.holds.filter((one) => one.from >= listening), listening, upAt: mark('open kehikko up'), checksAt: mark('held release checks run'), agentsMs }
  } finally {
    stream.abort()
    for (const one of agents) one.kill()
    await host.stop(child)
    if (process.env.KEEP !== '1') rmSync(run, { recursive: true, force: true })
  }
}

/** What ran during one hold: the profile's samples in it, by the function that ran and the host's own code that called it. */
function during(file: string, profileFrom: number, hold: Hold): string[] {
  const profile = JSON.parse(readFileSync(file, 'utf8')) as CpuProfile
  const nodes = new Map(profile.nodes.map((node) => [node.id, node]))
  const parent = new Map(profile.nodes.flatMap((node) => (node.children ?? []).map((child) => [child, node.id] as const)))
  const own = (id: number): string => {
    for (let one: number | undefined = id; one !== undefined; one = parent.get(one)) {
      const frame = nodes.get(one)!.callFrame
      if (frame.url && /\/server\//.test(frame.url)) return `${frame.functionName || '(anonymous)'} ${frame.url.replace(/^.*\/server\//, 'server/')}:${frame.lineNumber + 1}`
    }
    return '(no code of the host)'
  }
  const count = new Map<string, number>()
  let clock = 0
  let samples = 0
  profile.samples?.forEach((id, n) => {
    clock += (profile.timeDeltas?.[n] ?? 0) / 1000
    const when = profileFrom + clock
    if (when < hold.from || when > hold.to) return
    const name = nodes.get(id)!.callFrame.functionName || '(anonymous)'
    samples += 1
    const key = `${name} ← ${own(id)}`
    count.set(key, (count.get(key) ?? 0) + 1)
  })
  return [...count].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([key, hits]) => `${Math.round((100 * hits) / samples)}% ${key}`)
}

/* ---------- the runs, one of each in turn ---------- */

const results: Record<string, Awaited<ReturnType<typeof start>>[]> = {}
for (let n = 1; n <= RUNS; n += 1)
  for (const which of Object.keys(checkouts) as (keyof typeof checkouts)[]) {
    const one = await start(which, n)
    ;(results[which] ??= []).push(one)
    const worst = [...one.holds].sort((a, b) => b.ms - a.ms).slice(0, 4)
    log(`${which} ${n}: up at ${one.upAt} ms, checks at ${one.checksAt} ms, agents back ${one.agentsMs === null ? 'not yet' : `at ${Math.round(one.agentsMs)} ms`}, ${one.spawns.length} programs started; longest holds ${worst.map((hold) => `${Math.round(hold.ms)} ms (ran ${Math.round(hold.ranMs)}) at ${Math.round(hold.to)}`).join(', ') || 'none'}`)
    for (const hold of worst) {
      const started = one.spawns.filter((each) => each.at >= hold.from && each.at <= hold.to)
      log(`    ${Math.round(hold.ms)} ms: ${started.length} programs started in it, ${Math.round(started.reduce((sum, each) => sum + each.ms, 0))} ms spent starting them`)
      if (PROFILE) for (const line of during(join(OUT, `${which}-${n}.cpuprofile`), one.profileFrom, hold)) log(`        ${line}`)
    }
  }

const rows = Object.entries(results).map(([which, runs]) => {
  const longest = summary(runs.map((run) => Math.max(0, ...run.holds.map((hold) => hold.ms))))
  const ran = summary(runs.map((run) => Math.max(0, ...run.holds.map((hold) => hold.ranMs))))
  const over = summary(runs.map((run) => run.holds.filter((hold) => hold.ms > 100).length))
  const within = (run: Heard) => run.holds.map((hold) => run.spawns.filter((one) => one.at >= hold.from && one.at <= hold.to))
  const started = summary(runs.map((run) => Math.max(0, ...within(run).map((all) => all.length))))
  const starting = summary(runs.map((run) => Math.max(0, ...within(run).map((all) => all.reduce((sum, one) => sum + one.ms, 0)))))
  return `| ${which} | ${said(longest)} | ${said(ran)} | ${said(over, '')} | ${said(started, '')} | ${said(starting)} |`
})
const table = [`Longest event-loop hold of a start: ${official.length} modules, ${UPDATES} with a newer release, ${SESSIONS} agent sessions, ${RUNS} starts each, median (least–most).`, '', '| checkout | longest hold | longest run by the main thread | holds over 100 ms | most programs started in one hold | most time starting programs in one hold |', '|---|---:|---:|---:|---:|---:|', ...rows, ''].join('\n')
writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 1))
writeFileSync(join(OUT, 'summary.md'), table)
console.log(table)
github.stop(true)
if (process.env.KEEP !== '1' && process.env.OUT) rmSync(ROOT, { recursive: true, force: true })
process.exit(0)
