import { describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import type { TrafficCall } from 'kehikot-module-protocol'

import { readProfile, tidyUrl, type CpuProfile } from '../server/base/cpuProfile.ts'
import { tapping } from '../server/base/kehikotEvents.ts'
import type { Stall } from '../server/base/loopStalls.ts'
import { cpuOver, parsePsTimes, PerfRecorder, psSeconds, stamp, underModuleHost, workerRows, type PerfDeps } from '../server/base/perfRecorder.ts'
import type { WorkerStat } from '../server/moduleHost/wire.ts' // the module host's type: what server.ts hands the recorder
import { compactStack, summaryText, timing, trafficTables, watchedFolder, type PerfSummary } from '../server/base/perfSummary.ts'
import { projectSize } from '../server/base/projectSize.ts'
import { startSelfProfile } from '../server/base/selfProfiler.ts'
import { perfDesk } from '../server/page/perfRoutes.ts'

/**
 * "Record performance" (Jalez/kehikko#611): the profile is real under this Bun, the summary names the functions
 * that burned the time and what ran during a stall, nothing a person wrote reaches the folder, and nothing is
 * listened to once the window ends.
 */

const APP = resolve(import.meta.dir, '..')

/* Named, so the profile can be asked for it. */
function burnTheLoopForTheTest(ms: number): number {
  const until = performance.now() + ms
  let x = 0
  while (performance.now() < until) for (let i = 0; i < 10_000; i++) x += Math.sqrt(i)
  return x
}

function walkSyncForTheTest(dir: string, ms: number): number {
  const until = performance.now() + ms
  let n = 0
  while (performance.now() < until) n += readdirSync(dir).length
  return n
}

describe('the host profiles itself in process', () => {
  test('Profiler.start/stop under this Bun gives a profile naming the function that burned the time, and native disk calls with their caller', async () => {
    const started = await startSelfProfile()
    expect(started.ok).toBe(true)
    if (!started.ok) return
    /* Each held for a stretch of wall time, not a count of work: the sampler's rate differs by machine (about 1 ms here,
       about 6 ms on a CI runner), so what is asserted is what the profile names, never how many samples it took. */
    burnTheLoopForTheTest(300)
    walkSyncForTheTest(APP, 300)
    const profile = await started.profiler.stop()
    const reading = readProfile(profile, APP)
    expect(reading.samples).toBeGreaterThan(0)
    const burner = reading.bySelf.find((one) => one.fn === 'burnTheLoopForTheTest')
    expect(burner).toBeDefined()
    expect(burner!.where).toMatch(/^test\/perf-recorder\.test\.ts:\d+$/)
    /* The function that burned the time is the code that used the most of it itself. */
    expect(reading.bySelf.find((one) => one.where !== '(native)')!.fn).toBe('burnTheLoopForTheTest')
    expect(reading.byTotal.find((one) => one.fn === 'walkSyncForTheTest')).toBeDefined()
    expect(reading.syncFs.find((one) => one.op === 'readdirSync' && one.caller.startsWith('walkSyncForTheTest ('))).toBeDefined()
    /* Stopping twice is one profile, not an error. */
    expect(await started.profiler.stop()).toBe(profile)
  })
})

describe('reading a profile', () => {
  const frame = (functionName: string, url = '', lineNumber = -1) => ({ functionName, url, lineNumber, columnNumber: 0 })
  /* root → work (app) → walk (app) → readdirSync (native); root → (idle). */
  const profile: CpuProfile = {
    nodes: [
      { id: 1, callFrame: frame('(root)'), children: [2, 5] },
      { id: 2, callFrame: frame('work', `file://${APP}/server/a.ts`, 9), children: [3] },
      { id: 3, callFrame: frame('walk', `file://${APP}/server/b.ts`, 19), children: [4] },
      { id: 4, callFrame: frame('readdirSync') },
      { id: 5, callFrame: frame('other', 'file:///Users/somebody/private/thing.ts', 0) },
    ],
    startTime: 1_000_000,
    endTime: 3_100_000,
    /* Ten samples 1 ms apart in readdirSync, then one after a second of idle in `other`, then five in `work`. */
    samples: [4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 5, 2, 2, 2, 2, 2],
    timeDeltas: [1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1_000_000, 1000, 1000, 1000, 1000, 1000],
  }

  test('a sample after idle is not given the idle time', () => {
    const reading = readProfile(profile, APP)
    const other = reading.bySelf.find((one) => one.fn === 'other')!
    expect(other.selfMs).toBeLessThanOrEqual(10)
    expect(reading.busyMs).toBeLessThan(40)
  })

  test('self and total time per function, with where its code is', () => {
    const reading = readProfile(profile, APP)
    expect(reading.bySelf[0]).toMatchObject({ fn: 'readdirSync', where: '(native)', selfMs: 10 })
    const work = reading.byTotal.find((one) => one.fn === 'work')!
    expect(work).toMatchObject({ where: 'server/a.ts:10', selfMs: 5, totalMs: 15 })
    expect(reading.byTotal.find((one) => one.fn === 'walk')).toMatchObject({ where: 'server/b.ts:20', totalMs: 10, selfMs: 0 })
    expect(reading.syncFs).toEqual([{ op: 'readdirSync', caller: 'walk (server/b.ts:20)', ms: 10 }])
  })

  test('what ran most in a moment, as a stack', () => {
    const reading = readProfile(profile, APP)
    expect(reading.stackBetween(1_000_000, 1_010_000)).toEqual({ stack: ['work (server/a.ts:10)', 'walk (server/b.ts:20)', 'readdirSync'], share: 1, samples: 10 })
    expect(reading.stackBetween(5_000_000, 6_000_000)).toBeNull()
  })

  test('a path outside the app keeps two segments; a package is named under node_modules; a bundle by its module path', () => {
    expect(tidyUrl('file:///Users/somebody/private/thing.ts', APP)).toBe('private/thing.ts')
    expect(tidyUrl(`file://${APP}/server/base/x.ts`, APP)).toBe('server/base/x.ts')
    expect(tidyUrl('file:///Users/somebody/app/node_modules/zod/lib/index.js', APP)).toBe('node_modules/zod/lib/index.js')
    expect(tidyUrl('file:///$bunfs/root/kehikko-host', null)).toBe('kehikko-host')
    expect(tidyUrl('server/base/spaceStore.ts', null)).toBe('server/base/spaceStore.ts')
    expect(tidyUrl('', APP)).toBe('')
  })
})

describe('the summary names no space, file or text', () => {
  test('watcher paths are folders and depths, never a space’s or a file’s name', () => {
    expect(watchedFolder('spaces/secret-plan/modules/notes/notes.json')).toBe('spaces/<depth 1>/modules/notes')
    expect(watchedFolder('spaces/a/spaces/b/modules/host/space.json')).toBe('spaces/<depth 2>/modules/host')
    expect(watchedFolder('spaces/a/spaces/b')).toBe('spaces/<depth 2> (a space\'s folder)')
    expect(watchedFolder('claude/sessions/x.json')).toBe('claude')
    expect(watchedFolder('modules/host/space.json')).toBe('modules/host')
    expect(watchedFolder('project.json')).toBe('(a file at the top of .kehikot)')
    expect(watchedFolder(null)).toBe('(an event that named no path)')
  })

  test('traffic is counted by who and why, never by path', () => {
    const row = (over: Partial<TrafficCall>): TrafficCall =>
      ({ seq: 1, at: 0, ms: 10, reason: 'the page reads the epics', kind: 'GET', host: '127.0.0.1:4170', path: '/host/epics?project=secret', status: 200, ok: true, by: 'kehikko', via: 'page', side: 'in', reported: 'host', ...over }) as TrafficCall
    const tables = trafficTables(
      [
        row({ ms: 10 }),
        row({ ms: 30 }),
        row({ by: 'kehikot.claude', reason: 'a module asks', ms: 5 }),
        row({ side: 'out', host: '127.0.0.1:9030', reason: 'the host asks a module its manifest', ms: 2 }),
        row({ side: 'out', host: 'api.github.com', kind: 'GET', reason: 'the tracker reads', bytesIn: 500, ms: 300 }),
      ],
      'kehikko',
      (host) => (host === '127.0.0.1:9030' ? 'kehikot.codex' : null),
    )
    expect(tables.routes['GET the page reads the epics']).toMatchObject({ count: 2, max: 30, total: 40 })
    expect(tables.moduleToHost['kehikot.claude: a module asks']?.count).toBe(1)
    expect(tables.hostToModule['kehikot.codex: the host asks a module its manifest']?.count).toBe(1)
    expect(tables.outside['GET api.github.com']).toMatchObject({ count: 1, bytesIn: 500 })
    expect(JSON.stringify(tables)).not.toContain('secret')
  })

  test('a project is counts and bytes by top-level folder', async () => {
    const root = mkdtempSync(join(tmpdir(), 'perf-size-'))
    const space = join(root, '.kehikot', 'spaces', 'a-very-private-space', 'modules', 'host')
    mkdirSync(space, { recursive: true })
    writeFileSync(join(space, 'space.json'), '{"name":"A very private space"}')
    writeFileSync(join(space, 'epic.json'), '{}')
    mkdirSync(join(root, '.kehikot', 'modules', 'host'), { recursive: true })
    writeFileSync(join(root, '.kehikot', 'modules', 'host', 'space.json'), '{}')
    writeFileSync(join(root, '.kehikot', 'modules', 'host', 'tracker-reading.json'), 'x'.repeat(1000))
    const size = (await projectSize(root))!
    expect(size).toMatchObject({ spaces: 2, epics: 1, files: 4, trackerBytes: 1000, trackerFiles: 1, cut: false })
    expect(Object.keys(size.byFolder).sort()).toEqual(['modules', 'spaces'])
    expect(JSON.stringify(size)).not.toContain('private')
    expect(await projectSize(join(root, 'nowhere'))).toBeNull()
  })
})

describe('ps times', () => {
  test('macOS and Linux spellings', () => {
    expect(psSeconds('0:01.50')).toBe(1.5)
    expect(psSeconds('1:02:03.00')).toBe(3723)
    expect(psSeconds('00:00:07')).toBe(7)
    expect(psSeconds('n/a')).toBeNull()
  })

  test('a process alone and with its children', () => {
    const start = parsePsTimes(' 10 1 0:01.00\n 11 10 0:00.00\n')
    const end = parsePsTimes(' 10 1 0:03.00\n 11 10 0:02.00\n 12 11 0:01.00\n')
    expect(cpuOver(start, end, 10, false)).toBe(2)
    expect(cpuOver(start, end, 10, true)).toBe(5)
    expect(cpuOver(start, end, 99, true)).toBeNull()
  })
})

function fakeDeps(dir: string, roots: string[]) {
  const stallListeners = new Set<(stall: Stall) => void>()
  const trafficListeners = new Set<(row: TrafficCall) => void>()
  let wakes = 0
  const deps: PerfDeps = {
    dir: () => dir,
    appRoot: APP,
    stalls: {
      listen: (heard) => {
        stallListeners.add(heard)
        return () => void stallListeners.delete(heard)
      },
      wake: () => void wakes++,
    },
    traffic: {
      listen: (heard) => {
        trafficListeners.add(heard)
        return () => void trafficListeners.delete(heard)
      },
    },
    roots: () => roots,
    modules: () => [{ id: 'kehikot.standin', pid: process.pid }],
    moduleOf: () => null,
    facts: () => ({ host: 'test' }),
    hostBy: 'kehikko',
  }
  return { deps, stallListeners, trafficListeners, wakes: () => wakes }
}

describe('modules run as Workers (H5)', () => {
  const beat = (id: string, cpuMs: number | null, uptimeS: number, more: Partial<WorkerStat> = {}): WorkerStat =>
    ({ id, pid: 900, heapBytes: 42 * 1024 * 1024, cpuMs, elu: 0.25, eluFrom: 'cpu', uptimeS, at: 'then', ...more })

  test('each is a row under the module host, told by its own thread’s CPU over the window', () => {
    const rows = workerRows(
      [beat('kehikot.through', 1_000, 100), beat('kehikot.again', 5_000, 100), beat('kehikot.unsaid', null, 100)],
      [beat('kehikot.through', 3_500, 160), beat('kehikot.again', 200, 20), beat('kehikot.new', 800, 30), beat('kehikot.unsaid', null, 160), beat('kehikot.old', 9_000, 500)],
      60_000,
      'kehikot.module-host',
    )
    const cpu = Object.fromEntries(rows.map((one) => [one.name, one.cpuS]))
    /* Ran through: the difference. Started again in between: unknown. Started inside the window: all of it. */
    expect(cpu).toEqual({ 'kehikot.through': 2.5, 'kehikot.again': null, 'kehikot.new': 0.8, 'kehikot.unsaid': null, 'kehikot.old': null })
    expect(rows[0]).toMatchObject({ pid: 900, treeCpuS: null, profile: null, under: 'kehikot.module-host', heapMb: 42, elu: 0.25, uptimeS: 160 })
    expect(rows[0]!.why).toBe('a Worker in kehikot.module-host: heap 42 MB, loop 25% busy (by its thread’s CPU), up 160 s')

    const processes = [
      { name: 'host', pid: 1, cpuS: 1, treeCpuS: null, profile: null },
      { name: 'kehikot.module-host', pid: 900, cpuS: 4, treeCpuS: 4, profile: null },
      { name: 'kehikot.spawned', pid: 2, cpuS: 0, treeCpuS: 0, profile: null },
    ]
    underModuleHost(processes, rows.slice(0, 1))
    expect(processes.map((one) => one.name)).toEqual(['host', 'kehikot.module-host', 'kehikot.through', 'kehikot.spawned'])
  })

  test('a recording reads them at both ends of its window', async () => {
    const fake = fakeDeps(mkdtempSync(join(tmpdir(), 'perf-logs-')), [])
    let reads = 0
    fake.deps.workers = async () => [beat('kehikot.inbox', reads++ === 0 ? 100 : 400, 50 + reads)]
    fake.deps.workersUnder = 'kehikot.standin'
    const recorder = new PerfRecorder().configure(fake.deps)
    expect((await recorder.start(60_000, 'a test')).ok).toBe(true)
    recorder.stop()
    const done = await recorder.finished()
    if (done.state !== 'saved') throw new Error(done.state)
    const summary = JSON.parse(readFileSync(join(done.dir, 'summary.json'), 'utf8')) as PerfSummary
    expect(reads).toBe(2)
    expect(summary.processes.map((one) => one.name)).toEqual(['host', 'kehikot.standin', 'kehikot.inbox'])
    expect(summary.processes[2]).toMatchObject({ pid: 900, cpuS: 0.3, under: 'kehikot.standin' })
    expect(readFileSync(join(done.dir, 'summary.md'), 'utf8')).toContain('| ↳ kehikot.inbox | 900 | 0.3 | ? | a Worker in kehikot.standin: heap 42 MB, loop 25% busy')
  })
})

describe('a recording', () => {
  test('saves the profile and a summary naming the hot function and what ran during a stall, with nothing a person wrote, and leaves nothing listening', async () => {
    const logs = mkdtempSync(join(tmpdir(), 'perf-logs-'))
    const root = mkdtempSync(join(tmpdir(), 'perf-project-'))
    const space = join(root, '.kehikot', 'spaces', 'the-secret-launch', 'modules', 'notes')
    mkdirSync(space, { recursive: true })
    writeFileSync(join(space, 'notes.json'), JSON.stringify({ text: 'Confidential words nobody may read' }))
    const fake = fakeDeps(logs, [root])
    const recorder = new PerfRecorder().configure(fake.deps)
    const started = await recorder.start(60_000, 'a test')
    expect(started.ok).toBe(true)
    expect(recorder.state().state).toBe('recording')
    expect(tapping()).toBe(true)
    expect(fake.stallListeners.size).toBe(1)
    /* A second press while one runs is refused, and says so. */
    const again = await recorder.start(60_000)
    expect(again.ok).toBe(false)

    const t0 = performance.now()
    burnTheLoopForTheTest(400)
    const t1 = performance.now()
    for (const heard of fake.stallListeners) heard({ at: t1, ms: Math.round(t1 - t0), doing: '“the page reads the epics”' })
    for (const heard of fake.trafficListeners) heard({ seq: 1, at: Date.now(), ms: 12, reason: 'the page reads the epics', kind: 'GET', host: '127.0.0.1:1', path: '/host/epics?the-secret-launch', status: 200, ok: true, by: 'kehikko', via: 'page', side: 'in', reported: 'host' } as TrafficCall)

    recorder.stop()
    const done = await recorder.finished()
    expect(done.state).toBe('saved')
    if (done.state !== 'saved') return
    expect(done.stoppedEarly).toBe(true)
    expect(done.dir.startsWith(logs)).toBe(true)
    expect(readdirSync(done.dir).sort()).toEqual(['host.cpuprofile', 'summary.json', 'summary.md'])

    const summary = JSON.parse(readFileSync(join(done.dir, 'summary.json'), 'utf8'))
    expect(summary.host.profile.bySelf.slice(0, 5).map((one: { fn: string }) => one.fn)).toContain('burnTheLoopForTheTest')
    expect(summary.stalls).toHaveLength(1)
    expect(summary.stalls[0].stack.join(' ')).toContain('burnTheLoopForTheTest')
    expect(summary.routes['GET the page reads the epics'].count).toBe(1)
    expect(summary.projects[0]).toMatchObject({ name: 'project 1', files: 1 })
    expect(summary.processes[1]).toMatchObject({ name: 'kehikot.standin', profile: null })
    expect(done.summary).toContain('burnTheLoopForTheTest')
    expect(done.summary).toContain('## Stalls over 100 ms (1)')

    /* Nothing a person wrote, and no home folder: not the space's name, not the file's words, not the project's path. */
    for (const file of readdirSync(done.dir)) {
      const text = readFileSync(join(done.dir, file), 'utf8')
      expect(text).not.toContain('the-secret-launch')
      expect(text).not.toContain('Confidential')
      expect(text).not.toContain(root)
      expect(text).not.toContain(APP)
    }

    /* The window is over: nothing is told anything any more. */
    expect(tapping()).toBe(false)
    expect(fake.stallListeners.size).toBe(0)
    expect(fake.trafficListeners.size).toBe(0)
    expect(fake.wakes()).toBeGreaterThan(0)
    expect(recorder.state().state).toBe('saved')
  }, 30_000)

  test('a stall’s stack is said once a frame, from where it came to what ran', () => {
    expect(compactStack(['a', 'b', 'a', 'b', 'c'])).toEqual(['a', 'b', 'c'])
    const long = Array.from({ length: 20 }, (_, n) => `f${n}`)
    expect(compactStack(long)).toEqual(['f0', 'f1', 'f2', 'f3', '…', 'f13', 'f14', 'f15', 'f16', 'f17', 'f18', 'f19'])
  })

  test('the folder is named with the date, local time', () => {
    expect(stamp(new Date(2026, 11, 9, 15, 4, 5))).toBe('2026-12-09-1504-05')
  })

  test('the summary text says it holds nothing a person wrote', () => {
    const text = summaryText({
      version: 1,
      startedAt: '2026-12-09T10:00:00.000Z',
      windowMs: 120_000,
      stoppedEarly: false,
      facts: {},
      host: { cpuMs: 0, core: 0, profile: null, profileWhy: 'none' },
      processes: [],
      routes: { 'GET x': timing([1, 2, 3]) },
      stalls: [],
      watcher: { events: 0, byFolder: {}, storeReads: {} },
      calls: { hostToModule: {}, moduleToHost: {}, outside: {} },
      memory: { rssMb: { start: 1, max: 1, end: 1 }, heapUsedMb: { start: 1, max: 1, end: 1 }, heapTypes: [] },
      projects: [],
    })
    expect(text).toContain('No file contents, issue titles, message text or names of spaces are in this recording.')
  })
})

describe('the routes', () => {
  const PAGE = 'http://127.0.0.1:4170'
  const desk = (recorder: PerfRecorder) => perfDesk({ recorder, origins: [PAGE], patient: () => {}, reveal: () => true })

  test('the state is read by this host’s page only', async () => {
    const answer = await desk(new PerfRecorder()).route(new Request(`${PAGE}/host/perf`), new URL(`${PAGE}/host/perf`))
    expect(answer!.status).toBe(403)
    const page = await desk(new PerfRecorder()).route(new Request(`${PAGE}/host/perf`, { headers: { origin: PAGE } }), new URL(`${PAGE}/host/perf`))
    expect(await page!.json()).toEqual({ ok: true, state: 'idle' })
  })

  test('reveal names only the folder the recorder saved, never one from the request', async () => {
    const shown: string[] = []
    const recorder = new PerfRecorder()
    const d = perfDesk({ recorder, origins: [PAGE], patient: () => {}, reveal: (dir) => (shown.push(dir), true) })
    const asked = await d.route(new Request(`${PAGE}/host/perf/reveal`, { method: 'POST', body: JSON.stringify({ dir: '/etc' }) }), new URL(`${PAGE}/host/perf/reveal`))
    expect(asked!.status).toBe(404)
    expect(shown).toEqual([])
  })
})

describe('the heap across a stall, and heap growth by route (#611: stalls a route does not explain)', () => {
  test('the host never wraps the global timers: the CPU profile already names a timer callback by its stack', () => {
    const wraps = /globalThis\.(setInterval|clearInterval|setTimeout|clearTimeout)\s*=[^=]/
    const offenders = readdirSync(join(APP, 'server'), { recursive: true, encoding: 'utf8' })
      .filter((one) => one.endsWith('.ts') && wraps.test(readFileSync(join(APP, 'server', one), 'utf8')))
    expect(offenders).toEqual([])
  })

  test('the summary says the heap across each stall, how many look like collection, and growth by route', () => {
    const summary = {
      version: 1, startedAt: '2026-12-09T15:00:00.000Z', windowMs: 60_000, stoppedEarly: false, facts: {},
      host: { cpuMs: 1000, core: 0.02, profile: { busyMs: 10, samples: 10, intervalUs: 1000, bySelf: [], byTotal: [], syncFs: [] } },
      processes: [], routes: {},
      stalls: [
        { atMs: 1000, ms: 1800, doing: 'traffic.read', stack: null, heapMb: { before: 400, after: 250 }, objects: 900000 },
        { atMs: 2000, ms: 300, doing: 'header report', stack: ['tick (server/a.ts:1)'], samples: 280, share: 0.9, heapMb: { before: 250, after: 260 } },
      ],
      watcher: { events: 0, byFolder: {}, storeReads: {} },
      calls: { hostToModule: {}, moduleToHost: {}, outside: {} },
      memory: { rssMb: { start: 1, max: 1, end: 1 }, heapUsedMb: { start: 1, max: 1, end: 1 }, heapTypes: [] },
      allocation: { 'GET the page reads the Inbox': { mb: 120.5, count: 30 } },
      projects: [],
    } satisfies PerfSummary
    const text = summaryText(summary)
    expect(text).toContain('1 of 2 with the heap shrinking across them (likely garbage collection).')
    expect(text).toContain('**1800 ms** at +1.0 s — traffic.read — heap 400 → 250 MB, shrank: likely garbage collection, 900000 objects after')
    expect(text).toContain('no profile sample fell in it')
    expect(text).toContain('most sampled (280 samples, 90% in this stack): tick (server/a.ts:1)')
    expect(text).not.toContain('## Timers')
    expect(text).toContain('| GET the page reads the Inbox | 30 | 120.5 |')
  })
})

describe('the desktop’s host keeps its names', () => {
  test('the sidecar is minified for syntax only, with its source map inside', () => {
    const script = readFileSync(join(APP, 'dev', 'build-sidecar.ts'), 'utf8')
    expect(script).toContain("['--minify-syntax', '--sourcemap']")
    expect(script).not.toMatch(/'--minify',|'--minify-identifiers'|'--minify-whitespace'/)
    expect(existsSync(join(APP, 'dev', 'build-sidecar.ts'))).toBe(true)
  })
})
