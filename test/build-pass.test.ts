import { afterAll, describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { logFile, openRun } from '../server/base/moduleLog.ts'
import { readRecord } from '../server/base/sharedFiles.ts'
import { buildPass, type BuildPassDeps } from '../server/modules/buildPass.ts'
import type { Built, Copy, Failure } from '../server/modules/moduleBuilds.ts'
import type { Registration } from '../server/modules/registrations.ts'

/**
 * The one pass over the installed copies (`modules/buildPass.ts`): when it happens, which copies it
 * takes, and what keeps one out of it. From outside, on a real host: `build-pass-host.test.ts`.
 */

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-build-pass-unit-')))
afterAll(() => rmSync(ROOT, { recursive: true, force: true }))

let made = 0
/** A world of installed copies, each a git checkout with Vite's cache in it, built or not. */
function world(ids: readonly string[], over: Partial<BuildPassDeps> = {}) {
  const root = join(ROOT, String((made += 1)))
  const installs = join(root, 'installed')
  const versions = join(root, 'versions')
  mkdirSync(installs, { recursive: true })
  const registered = new Map<string, Registration>()
  const heads = new Map<string, string>()
  for (const id of ids) {
    const dir = join(installs, id)
    mkdirSync(join(dir, 'node_modules', '.vite'), { recursive: true })
    mkdirSync(join(dir, 'dist'))
    writeFileSync(join(dir, 'node_modules', '.vite', 'x.js'), 'x'.repeat(4096))
    const git = (...args: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim()
    git('init', '-q')
    git('commit', '-q', '--allow-empty', '-m', 'one')
    heads.set(id, git('rev-parse', 'HEAD'))
    writeFileSync(join(dir, 'dist', 'index.html'), 'page')
    writeFileSync(join(dir, 'dist', '.kehikot-built'), `${heads.get(id)}\n`)
    registered.set(id, { id, url: 'http://127.0.0.1:1', dir } as Registration)
  }
  const timers: { ms: number; work: () => void }[] = []
  const given: { copies: readonly Copy[]; skip: (id: string) => boolean }[] = []
  const pruned: { pinned: ReadonlySet<string>; running: ReadonlySet<string> }[] = []
  const lines: string[] = []
  const marks: string[] = []
  const built: Built[] = []
  const failures = new Map<string, Failure>()
  const state = new Map<string, 'queued' | 'building'>()
  const started = new Set<string>()
  const wanted = { needed: new Set<string>(), warm: new Map<string, number>() }
  const running: { key: string }[] = []
  const pass = buildPass({
    registered,
    knownName: (id) => (id === 'kehikot.named' ? 'Named' : null),
    isInstalled: (dir) => dir.startsWith(installs),
    builds: {
      backfill: async (copies, skip) => {
        given.push({ copies, skip: skip! })
        return built
      },
      state: (id) => state.get(id) ?? null,
      failure: (id) => failures.get(id) ?? null,
    },
    nursery: { holds: (id) => started.has(id) },
    starting: { has: () => false },
    wantedNow: () => wanted,
    versionRuns: { all: () => running },
    materialiser: {
      prune: async (pinned, active) => {
        pruned.push({ pinned, running: active })
        return 5
      },
    },
    pinned: () => new Set(['kehikot.named@v1.0.0']),
    versions,
    installs: () => installs,
    run: async () => ({ ok: false }),
    startup: { mark: (step) => void marks.push(step) },
    log: (line) => void lines.push(line),
    after: (ms, work) => void timers.push({ ms, work }),
    ...over,
  })
  const cache = (id: string) => existsSync(join(installs, id, 'node_modules', '.vite'))
  /** Fire the pass, and wait for its end: the prune, and the record of what it gave back. */
  async function fire() {
    pass.backfill()
    timers.find((one) => one.ms === 5_000)!.work()
    for (let i = 0; i < 200 && readRecord(installs).versions === 0; i += 1) await Bun.sleep(10)
  }
  return { pass, installs, versions, registered, heads, timers, given, pruned, lines, marks, built, failures, state, started, wanted, running, cache, fire }
}

describe('when the pass happens', () => {
  test('two minutes after the start at the latest, and nothing before it is asked for', () => {
    const w = world(['kehikot.a'])
    expect(w.timers.map((one) => one.ms)).toEqual([120_000])
    expect(w.pass.backfilled()).toBe(false)
    w.timers[0]!.work()
    expect(w.pass.backfilled()).toBe(true)
    expect(w.timers.map((one) => one.ms)).toEqual([120_000, 5_000])
    expect(w.given).toEqual([])
  })

  test('once: asked again, or by the two minutes too, it is not another pass', async () => {
    const w = world(['kehikot.a'])
    w.pass.backfill()
    w.pass.backfill()
    w.timers[0]!.work()
    expect(w.timers.filter((one) => one.ms === 5_000)).toHaveLength(1)
    await w.fire()
    expect(w.given).toHaveLength(1)
    expect(w.marks).toEqual(['build backfill begins'])
  })

  test('with nothing installed there is no pass: nothing built, nothing pruned', async () => {
    const w = world([])
    w.registered.set('kehikot.own', { id: 'kehikot.own', url: 'http://127.0.0.1:1', dir: join(ROOT, 'elsewhere') } as Registration)
    w.registered.set('kehikot.nowhere', { id: 'kehikot.nowhere', url: 'http://127.0.0.1:1' } as Registration)
    w.pass.backfill()
    w.timers[1]!.work()
    await Bun.sleep(30)
    expect(w.given).toEqual([])
    expect(w.pruned).toEqual([])
    expect(w.marks).toEqual(['build backfill begins'])
  })
})

describe('what is built', () => {
  test('the installed copies, by name; one needed or warm is skipped when its turn comes', async () => {
    const w = world(['kehikot.named', 'kehikot.b'])
    w.registered.set('kehikot.own', { id: 'kehikot.own', url: 'http://127.0.0.1:1', dir: join(ROOT, 'elsewhere') } as Registration)
    await w.fire()
    expect(w.given[0]!.copies).toEqual([
      { id: 'kehikot.named', name: 'Named', dir: join(w.installs, 'kehikot.named') },
      { id: 'kehikot.b', name: 'kehikot.b', dir: join(w.installs, 'kehikot.b') },
    ])
    const { skip } = w.given[0]!
    expect(skip('kehikot.b')).toBe(false)
    w.wanted.needed.add('kehikot.b')
    expect(skip('kehikot.b')).toBe(true)
    w.wanted.needed.clear()
    w.wanted.warm.set('kehikot.b', 1)
    expect(skip('kehikot.b')).toBe(true)
  })

  test('how many were built is said, when any were', async () => {
    const none = world(['kehikot.a'])
    none.built.push({ kind: 'current', commit: 'x' }, { kind: 'deferred' })
    await none.fire()
    expect(none.lines.filter((line) => line.includes('built'))).toEqual([])
    const one = world(['kehikot.a'])
    one.built.push({ kind: 'built', commit: 'x' }, { kind: 'failed', why: 'no' })
    await one.fire()
    expect(one.lines).toContain('kehikko: built 1 installed module that had no build of their release')
    const two = world(['kehikot.a'])
    two.built.push({ kind: 'built', commit: 'x' }, { kind: 'built', commit: 'y' })
    await two.fire()
    expect(two.lines).toContain('kehikko: built 2 installed modules that had no build of their release')
  })
})

describe('what is slimmed', () => {
  test('not one this host runs, one being built, or one the open kehikko needs', async () => {
    const w = world(['kehikot.free', 'kehikot.running', 'kehikot.building', 'kehikot.needed', 'kehikot.unbuilt'])
    w.started.add('kehikot.running')
    w.state.set('kehikot.building', 'queued')
    w.wanted.needed.add('kehikot.needed')
    writeFileSync(join(w.installs, 'kehikot.unbuilt', 'dist', '.kehikot-built'), `${'a'.repeat(40)}\n`)
    await w.fire()
    expect(Object.keys(readRecord(w.installs).copies).sort()).toEqual([join(w.installs, 'kehikot.free'), join(w.installs, 'kehikot.unbuilt')])
    expect(w.cache('kehikot.free')).toBe(false)
    /* Vite's cache goes only from a copy built at its commit. */
    for (const id of ['kehikot.running', 'kehikot.building', 'kehikot.needed', 'kehikot.unbuilt']) expect(w.cache(id)).toBe(true)
  })

  test('nor one kept warm for another kehikko, though it is not running; let go, it is slimmed', async () => {
    const w = world(['kehikot.free', 'kehikot.warm'])
    w.wanted.warm.set('kehikot.warm', 0)
    await w.fire()
    expect(Object.keys(readRecord(w.installs).copies)).toEqual([join(w.installs, 'kehikot.free')])
    expect(w.cache('kehikot.free')).toBe(false)
    expect(w.cache('kehikot.warm')).toBe(true)

    const letGo = world(['kehikot.free', 'kehikot.warm'])
    await letGo.fire()
    expect(Object.keys(readRecord(letGo.installs).copies)).toHaveLength(2)
    expect(letGo.cache('kehikot.warm')).toBe(false)
  })

  test('a prepared version that is not running; pinned and running are handed to the prune, and what it gave back is kept', async () => {
    const w = world(['kehikot.named'])
    for (const tag of ['v1.0.0', 'v2.0.0', 'v3.0.0']) mkdirSync(join(w.versions, 'kehikot.named', tag), { recursive: true })
    for (const tag of ['v1.0.0', 'v2.0.0']) writeFileSync(join(w.versions, 'kehikot.named', `${tag}.ready`), '')
    writeFileSync(join(w.versions, 'a-file'), '')
    w.running.push({ key: 'kehikot.named@v2.0.0' })
    await w.fire()
    const copies = readRecord(w.installs).copies
    expect(Object.keys(copies).sort()).toEqual([join(w.installs, 'kehikot.named'), join(w.versions, 'kehikot.named', 'v1.0.0')])
    expect(copies[join(w.versions, 'kehikot.named', 'v1.0.0')]!.head).toBe('v1.0.0')
    expect([...w.pruned[0]!.pinned]).toEqual(['kehikot.named@v1.0.0'])
    expect([...w.pruned[0]!.running]).toEqual(['kehikot.named@v2.0.0'])
    expect(readRecord(w.installs).versions).toBe(5)
  })
})

describe('how a copy runs, for its details', () => {
  test('one nobody started is read from the disk: built at its commit or not', async () => {
    const w = world(['kehikot.a'])
    const dir = join(w.installs, 'kehikot.a')
    expect(await w.pass.buildOf('kehikot.a', dir, true)).toEqual({ ready: true, seen: 'disk', preparing: false, failed: null })
    w.state.set('kehikot.a', 'building')
    writeFileSync(join(dir, 'dist', '.kehikot-built'), `${'a'.repeat(40)}\n`)
    expect(await w.pass.buildOf('kehikot.a', dir, true)).toEqual({ ready: false, seen: 'disk', preparing: true, failed: null })
    /* A checkout is never being prepared here. */
    expect(await w.pass.buildOf('kehikot.a', dir, false)).toEqual({ ready: false, seen: 'disk', preparing: false, failed: null })
    expect(await w.pass.buildOf('kehikot.a', join(ROOT, 'no-such-folder'), true)).toMatchObject({ ready: false, seen: 'disk' })
  })

  test('one this host started is what it said when it started, whatever is on the disk', async () => {
    let answering = true
    const w = world(['kehikot.pass-said'], { starting: { has: () => !answering } })
    const dir = join(w.installs, 'kehikot.pass-said')
    w.started.add('kehikot.pass-said')
    const file = logFile('kehikot.pass-said')
    openRun(file)
    /* Answered, and said nothing of a build: source, though the disk holds one. */
    expect(await w.pass.buildOf('kehikot.pass-said', dir, true)).toMatchObject({ ready: false, seen: 'running' })
    /* Not answered yet, and nothing said: the disk. */
    answering = false
    expect(await w.pass.buildOf('kehikot.pass-said', dir, true)).toMatchObject({ ready: true, seen: 'disk' })
    appendFileSync(file, 'kehikot.x serves its built page on http://127.0.0.1:1/app (abcdef0)\n')
    expect(await w.pass.buildOf('kehikot.pass-said', dir, true)).toMatchObject({ ready: true, seen: 'running' })
  })

  test('why its build did not finish, while that is still of the commit it is on; never of a checkout', async () => {
    const w = world(['kehikot.a'])
    const dir = join(w.installs, 'kehikot.a')
    const said = { why: 'it broke', lines: ['a line'], log: logFile('kehikot.a') }
    w.failures.set('kehikot.a', { commit: w.heads.get('kehikot.a')!, why: 'it broke', lines: ['a line'] })
    expect((await w.pass.buildOf('kehikot.a', dir, true)).failed).toEqual(said)
    expect((await w.pass.buildOf('kehikot.a', dir, false)).failed).toBeNull()
    w.failures.set('kehikot.a', { commit: 'b'.repeat(40), why: 'it broke', lines: ['a line'] })
    expect((await w.pass.buildOf('kehikot.a', dir, true)).failed).toBeNull()
    w.failures.set('kehikot.a', { commit: null, why: 'it broke', lines: ['a line'] })
    expect((await w.pass.buildOf('kehikot.a', dir, true)).failed).toEqual(said)
  })
})
