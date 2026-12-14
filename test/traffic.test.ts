import { describe, expect, test } from 'bun:test'

import { LIMITS, SERVER_ASK_PATH, TRAFFIC_REDACTED, trafficReadResult } from 'kehikot-module-protocol'

import { answer, type Grants } from '../server/answers/answers.ts'
import { githubGateway } from '../server/git/github.ts'
import { serverAskDesk } from '../server/answers/serverAsk.ts'
import {
  because,
  noteFree,
  reasonNow,
  receivedRow,
  recordingFetch,
  recordingSpawn,
  tag,
  takeNotes,
  trafficDoor,
  TrafficRecord,
  untraced,
  type Unnumbered,
} from '../server/base/traffic.ts'
import { EVERY_MS, parseLsof, ProcessSampler, QUIET_MS, TREE_MS } from '../server/base/trafficProcesses.ts'
import { parseListeners, parsePs, runQuiet } from '../server/base/processTable.ts'
import { owners } from '../server/base/callers.ts'
import { trafficWorkers } from '../server/supervisor/shared.ts'
import { trackerReason } from '../server/trackers/reading.ts'

const TOKEN = 'ghp_abcdefghijklmnopqrstuvwxyz0123456789'

const row = (more: Partial<Unnumbered> = {}): Unnumbered => ({
  at: 1,
  ms: 1,
  reason: null,
  kind: 'GET',
  host: 'api.example.com',
  path: '/',
  status: 200,
  ok: true,
  by: 'kehikko',
  via: 'server',
  side: 'out',
  reported: 'host',
  ...more,
})

describe('the record', () => {
  test('numbers from 1, keeps the newest, and reads after a cursor', () => {
    const record = new TrafficRecord(3, () => 100)
    for (let i = 0; i < 5; i++) record.add(row({ at: i }))
    expect(record.newest).toBe(5)
    expect(record.oldest).toBe(3)
    const all = record.read(0, 10)
    expect(all.calls.map((one) => one.seq)).toEqual([3, 4, 5])
    expect(all.gap).toBe(false)
    expect(record.read(4, 10).calls.map((one) => one.seq)).toEqual([5])
    expect(record.read(1, 10).gap).toBe(true)
    expect(record.read(0, 2).calls.map((one) => one.seq)).toEqual([3, 4])
    /* A cursor past the newest is a reader of an earlier run: it starts over. */
    expect(record.read(99, 10).calls).toHaveLength(3)
    expect(all.started).toBe(100)
    expect(trafficReadResult.safeParse({ ...all, budgets: [], processes: null }).success).toBe(true)
  })

  test('a row that does not fit the shape is dropped, not clipped', () => {
    const record = new TrafficRecord()
    expect(record.add(row({ reason: 'x'.repeat(LIMITS.TRAFFIC_REASON + 1) }))).toBeNull()
    expect(record.newest).toBe(0)
  })

  test('keeps LIMITS.TRAFFIC_KEPT by default', () => expect(new TrafficRecord().kept).toBe(LIMITS.TRAFFIC_KEPT))
})

describe('the reason', () => {
  test('travels across awaits, innermost first', async () => {
    expect(reasonNow()).toBeNull()
    await because('update check', async () => {
      await new Promise((done) => setTimeout(done, 1))
      expect(reasonNow()).toBe('update check')
      await because('release tags', async () => {
        await Promise.resolve()
        expect(reasonNow()).toBe('release tags')
      })
      expect(reasonNow()).toBe('update check')
    })
  })

  test('a tracker read says whose project and how much', () => {
    expect(trackerReason('/work/portal', { space: [] })).toBe('tracker read: portal (whole project)')
    expect(trackerReason('/work/portal', { refs: ['gh#1'] })).toBe('tracker read: portal (1 ref)')
    expect(trackerReason('/work/portal', { space: ['launch', 'beta'] })).toBe('tracker read: portal (space launch/beta)')
  })
})

describe('the host’s own calls', () => {
  const answering = (status: number, headers: Record<string, string> = {}) =>
    (async () => new Response('the body is never read', { status, headers })) as unknown as typeof fetch

  test('fetch is recorded with its reason, sanitized, and the body left alone', async () => {
    const record = new TrafficRecord()
    let clock = 0
    const traced = recordingFetch(record, answering(200, { 'content-length': '22' }), () => (clock += 10))
    const response = await because('the official module list', () => traced(`https://user:${TOKEN}@raw.githubusercontent.com/Jalez/kehikko/main/modules.json?token=${TOKEN}`))
    expect(await response.text()).toBe('the body is never read')
    const [one] = record.read(0, 10).calls
    expect(one).toMatchObject({
      by: 'kehikko',
      via: 'server',
      side: 'out',
      reported: 'host',
      reason: 'the official module list',
      kind: 'GET',
      host: 'raw.githubusercontent.com',
      path: `/Jalez/kehikko/main/modules.json?token=${TRAFFIC_REDACTED}`,
      status: 200,
      ok: true,
      ms: 10,
      bytesIn: 22,
    })
    expect(JSON.stringify(record.read(0, 10))).not.toContain('ghp_')
  })

  test('a 304 is not-modified; a failure is recorded and still thrown; untraced is not recorded', async () => {
    const record = new TrafficRecord()
    await recordingFetch(record, answering(304))('https://api.github.com/repos/a/b/releases')
    const failing = recordingFetch(record, (async () => {
      throw new Error('offline')
    }) as unknown as typeof fetch)
    await expect(failing('https://api.github.com/x', { method: 'POST', body: 'abc' })).rejects.toThrow('offline')
    await untraced(() => recordingFetch(record, answering(200))('http://127.0.0.1:8070/api/kehikot/server-pass?pass=x'))
    const calls = record.read(0, 10).calls
    expect(calls).toHaveLength(2)
    expect(calls[0]).toMatchObject({ status: 304, ok: true, cache: 'not-modified' })
    expect(calls[1]).toMatchObject({ kind: 'POST', ok: false, status: null, bytesOut: 3 })
  })

  test('a program run is recorded when it went over the network, with its exit code', async () => {
    const record = new TrafficRecord()
    const spawned = recordingSpawn(record, { spawn: Bun.spawn, spawnSync: Bun.spawnSync })
    const fake = (code: number) => ({ exited: Promise.resolve(code), exitCode: code }) as unknown as ReturnType<typeof Bun.spawn>
    const inner = { spawn: ((argv: string[]) => fake(argv.includes('broken') ? 128 : 0)) as unknown as typeof Bun.spawn, spawnSync: Bun.spawnSync }
    const traced = recordingSpawn(record, inner)
    await because('release tags', async () => {
      await traced.spawn(['git', 'ls-remote', '--tags', `https://x:${TOKEN}@github.com/a/b.git`]).exited
      await traced.spawn(['git', '-C', '/p', 'rev-parse', 'HEAD']).exited
      await traced.spawn(['gh', 'api', 'repos/a/b/releases', 'broken']).exited
    })
    await new Promise((done) => setTimeout(done, 1))
    const calls = record.read(0, 10).calls
    expect(calls.map((one) => [one.kind, one.host, one.path, one.status, one.reason])).toEqual([
      ['git ls-remote', 'github.com', '/a/b.git', 0, 'release tags'],
      ['gh api', 'api.github.com', '/repos/a/b/releases', 128, 'release tags'],
    ])
    expect(typeof spawned.spawn).toBe('function')
  })

  test('the GitHub gateway’s held-back call is recorded as refused, and nothing is sent', async () => {
    const record = new TrafficRecord()
    let sent = 0
    const gateway = githubGateway({
      budget: 0,
      fetch: (async () => {
        sent++
        return Response.json([])
      }) as unknown as typeof fetch,
      held: (url) => noteFree(record, url, 'refused'),
    })
    const got = await gateway.api('/repos/a/b/releases', 3)
    expect(got.ok).toBe(false)
    expect(sent).toBe(0)
    expect(record.read(0, 10).calls[0]).toMatchObject({ cache: 'refused', host: 'api.github.com', path: '/repos/a/b/releases', ms: 0 })
    expect(gateway.stats().frees).toBeNull()
  })
})

describe('what modules note', () => {
  test('sanitized again, and filed under the module as its own report', () => {
    const record = new TrafficRecord()
    const said = takeNotes(record, 'kehikot.paper', 'server', [
      { at: 1, ms: 3, reason: 'compile', kind: 'POST', host: 'Latex.Example.com', path: `/run/${TOKEN}?key=abc`, status: 200, ok: true },
      { at: 2, ms: null, reason: null, kind: 'GET', host: 'not a host/at all', path: '/', status: null, ok: null },
    ])
    expect(said).toEqual({ outcome: 'taken', taken: 2, why: '' })
    const [first, second] = record.read(0, 10).calls
    expect(first).toMatchObject({ by: 'kehikot.paper', via: 'server', side: 'out', reported: 'module', host: 'latex.example.com', path: `/run/${TRAFFIC_REDACTED}?key=${TRAFFIC_REDACTED}` })
    expect(second!.host).toBe('')
  })
})

describe('what this host receives', () => {
  const from = { pageOrigins: ['http://127.0.0.1:4181'], nameOf: (id: string) => (id === 'kehikot.kanban' ? 'Kanban' : id) }
  const ok = new Response('{}', { status: 200, headers: { 'content-length': '2' } })

  test('the page by its origin, with the route’s reason and no query values', () => {
    const request = new Request('http://127.0.0.1:4180/host/quiet?project=12&kehikko=3', { headers: { origin: 'http://127.0.0.1:4181' } })
    expect(receivedRow(request, ok, 5, 2.4, from, null)).toMatchObject({
      by: 'kehikko',
      via: 'page',
      side: 'in',
      reported: 'host',
      reason: 'the page asks whether modules are quiet',
      kind: 'GET',
      host: '127.0.0.1:4180',
      path: `/host/quiet?project=${TRAFFIC_REDACTED}&kehikko=${TRAFFIC_REDACTED}`,
      ms: 2,
      bytesOut: 2,
    })
  })

  test('a module’s call relayed by the page is the module’s, with its method', () => {
    const request = new Request('http://127.0.0.1:4180/host/call', { method: 'POST', headers: { origin: 'http://127.0.0.1:4181' } })
    tag(request, { by: 'kehikot.kanban', via: 'page', reason: 'tracker.get' })
    expect(receivedRow(request, ok, 5, 1, from, null)).toMatchObject({ by: 'kehikot.kanban', via: 'page', reason: 'tracker.get', path: '/host/call' })
    const reading = new Request('http://127.0.0.1:4180/host/call', { method: 'POST' })
    tag(reading, { by: 'kehikot.monitor', skip: true })
    expect(receivedRow(reading, ok, 5, 1, from, null)).toBeNull()
  })

  test('a program: by the process at the other end, else named in the query, else closed before it could be named', () => {
    const named = new Request('http://127.0.0.1:4180/host/settings-pass?module=kehikot.kanban&pass=secret')
    expect(receivedRow(named, ok, 5, 1, from, null)).toMatchObject({ by: 'kehikot.kanban', via: 'server', path: `/host/settings-pass?module=${TRAFFIC_REDACTED}&pass=${TRAFFIC_REDACTED}` })
    const byPort = new Request('http://127.0.0.1:4180/host/is-project?path=/Users/me/secret-project')
    const found = { pid: 7, exe: 'bun', parent: 'sh', owner: 'kehikot.kanban' }
    expect(receivedRow(byPort, ok, 5, 1, from, { port: 51000 }, found)).toMatchObject({ by: 'kehikot.kanban', via: 'server', reason: 'a module asks whether a folder is a project', caller: { kind: 'module', name: 'Kanban', how: 'process' } })
    expect(JSON.stringify(receivedRow(byPort, ok, 5, 1, from, { port: 51000 }, found))).not.toContain('secret-project')
    expect(receivedRow(byPort, ok, 5, 1, from, { port: 1 }, null)).toMatchObject({ by: '', caller: { kind: 'gone', name: 'A program that closed before it could be named', how: 'closed' } })
  })
})

describe('traffic.read and traffic.note, held to the manifest', () => {
  const ME = 'kehikot.monitor'
  const known = (id: string) => id === ME || id === 'kehikot.kanban'
  const grants = (uses: string[]): Grants => ({ may: (_module, capability) => uses.includes(capability) })
  const record = new TrafficRecord()
  record.add(row())
  let wanted = 0
  const door = trafficDoor({
    record,
    budgets: () => [{ name: 'GitHub API without an account', used: 2, limit: 30, left: 28, resets: null, note: '' }],
    processes: (want) => {
      if (want) wanted++
      return { on: want, bytes: true, at: 1, why: '', connections: [] }
    },
  })
  const ask = (module: string, method: string, params: unknown, uses: string[]) =>
    answer(module, method, params, { knownModule: known, grants: grants(uses), traffic: { door, via: 'page' } })

  test('a module that did not ask for traffic:read is refused, and nothing is read', () => {
    const said = ask('kehikot.kanban', 'traffic.read', {}, ['trackers:read'])
    expect(said.ok).toBe(false)
    if (!said.ok) expect(said.error).toContain('traffic:read')
  })

  test('the Monitor reads the rows, the budgets, and the processes only when it samples', () => {
    const plain = ask(ME, 'traffic.read', {}, ['traffic:read'])
    expect(plain.ok && (plain.data as { calls: unknown[]; processes: unknown }).calls).toHaveLength(1)
    expect(plain.ok && (plain.data as { processes: unknown }).processes).toBeNull()
    expect(wanted).toBe(0)
    const sampled = ask(ME, 'traffic.read', { sample: true, since: 0 }, ['traffic:read'])
    expect(sampled.ok && (sampled.data as { processes: { on: boolean } }).processes.on).toBe(true)
    expect(wanted).toBe(1)
  })

  test('noting needs traffic:report, and is filed as the module’s', () => {
    const calls = [{ at: 1, kind: 'GET', host: 'api.example.com', path: '/x' }]
    expect(ask('kehikot.kanban', 'traffic.note', { calls }, []).ok).toBe(false)
    const said = ask('kehikot.kanban', 'traffic.note', { calls }, ['traffic:report'])
    expect(said.ok && said.data).toEqual({ outcome: 'taken', taken: 1, why: '' })
    expect(record.read(1, 10).calls[0]).toMatchObject({ by: 'kehikot.kanban', via: 'page', reported: 'module' })
  })
})

describe('traffic.read’s workers (protocol 2.180.0)', () => {
  const stat = (id: string) => ({ id, pid: 501, heapBytes: 30e6, cpuMs: 1200, elu: 0.1, eluFrom: 'cpu' as const, uptimeS: 60, at: '2026-12-14T12:00:00.000Z' })

  test('each module run as a Worker, under the module host’s pid, as the protocol reads it; none while none runs', () => {
    const record = new TrafficRecord()
    let running = [stat('kehikot.inbox'), stat('kehikot.map')]
    const door = trafficDoor({ record, budgets: () => [], processes: () => null, workers: () => trafficWorkers(running) })
    const read = trafficReadResult.parse(door.read({ since: 0, limit: 10, sample: false }))
    expect(read.workers).toEqual([
      { id: 'kehikot.inbox', pid: 501, heapBytes: 30e6, cpuMs: 1200, elu: 0.1, eluFrom: 'cpu', uptimeS: 60, at: Date.parse('2026-12-14T12:00:00.000Z') },
      { id: 'kehikot.map', pid: 501, heapBytes: 30e6, cpuMs: 1200, elu: 0.1, eluFrom: 'cpu', uptimeS: 60, at: Date.parse('2026-12-14T12:00:00.000Z') },
    ])
    running = []
    expect('workers' in door.read({ since: 0, limit: 10, sample: false })).toBe(false)
    expect('workers' in trafficDoor({ record, budgets: () => [], processes: () => null }).read({ since: 0, limit: 10, sample: false })).toBe(false)
  })
})

describe('the process sampler', () => {
  const PS = [
    '  1     0     1 launchd',
    '  500   1   500 bun',
    '  600 500   600 bash',
    '  601 600   600 bun',
    '  700 601   700 Google Chrome',
    '  800   1   800 zen',
    '  900 500   500 git',
  ].join('\n')

  test('a module’s group and everything under it is the module’s; the rest under the host is the host’s', () => {
    const owner = owners(parsePs(PS), [{ module: 'kehikot.browser', pid: 600, group: true }], 500)
    expect(owner.get(600)).toBe('kehikot.browser')
    expect(owner.get(601)).toBe('kehikot.browser')
    expect(owner.get(700)).toBe('kehikot.browser')
    expect(owner.get(500)).toBe('kehikko')
    expect(owner.get(900)).toBe('kehikko')
    expect(owner.has(800)).toBe(false)
  })

  const LSOF = [
    'p601',
    'cbun',
    'PTCP',
    'n127.0.0.1:8020',
    'n127.0.0.1:8020->127.0.0.1:55001',
    'n127.0.0.1:51000->127.0.0.1:4180',
    'p700',
    'cGoogle Chrome',
    'PTCP',
    'n192.168.1.2:52000->140.82.112.6:443',
    'n[fe80::1%en0]:52001->[2606:4700::6810]:443',
    'PUDP',
    'n*:63738',
    'p500',
    'cbun',
    'PTCP',
    'n127.0.0.1:52100->127.0.0.1:8020',
  ].join('\n')

  test('lsof’s fields are read, listeners included; listeners by port', () => {
    const sockets = parseLsof(['p601', 'cbun', 'PTCP', 'n127.0.0.1:8020', 'n127.0.0.1:51000->127.0.0.1:4180'].join('\n'))
    expect(sockets.map((one) => [one.localPort, one.remoteHost, one.remotePort])).toEqual([
      [8020, '*', 0],
      [51000, '127.0.0.1', 4180],
    ])
    expect(parseLsof(LSOF)[4]).toMatchObject({ pid: 700, process: 'Google Chrome', localHost: 'fe80::1%en0', remoteHost: '2606:4700::6810', remotePort: 443 })
    expect(parseListeners(['p601', 'f10', 'n127.0.0.1:8020', 'p500', 'n*:4180'].join('\n'))).toEqual(
      new Map([
        [8020, 601],
        [4180, 500],
      ]),
    )
  })

  /** A sampler over the fixtures, counting what it runs. */
  const sampling = (clock = { at: 1000 }, roots = [{ module: 'kehikot.browser', pid: 600, group: true }]) => {
    const ran: string[] = []
    const record = new TrafficRecord()
    let lsof = LSOF
    const sampler = new ProcessSampler({
      record,
      self: 500,
      now: () => clock.at,
      roots: async () => roots,
      run: async (argv) => {
        ran.push(argv[0]!)
        return argv[0] === 'ps' ? PS : argv[0] === 'lsof' ? lsof : null
      },
      name: async (address) => (address === '140.82.112.6' ? 'lb-140-82-112-6-iad.github.com' : null),
    })
    return { sampler, record, ran, clock, roots, setLsof: (text: string) => (lsof = text) }
  }

  test('a look attributes each outgoing connection to its module, once, with no reason; the host’s own on this computer are already recorded', async () => {
    const { sampler, record } = sampling()
    sampler.want()
    sampler.stop()
    const seen = await sampler.look()
    expect(seen.bytes).toBe(false)
    expect(seen.why).toContain('without the bytes')
    expect(seen.connections.map((one) => [one.by, one.process, one.remote, one.port, one.local])).toEqual([
      ['kehikot.browser', 'bun', '127.0.0.1', 4180, true],
      ['kehikot.browser', 'Google Chrome', 'lb-140-82-112-6-iad.github.com', 443, false],
      ['kehikot.browser', 'Google Chrome', '2606:4700::6810', 443, false],
    ])
    expect(seen.connections[0]!.bytesIn).toBeUndefined()
    const rows = record.read(0, 10).calls
    expect(rows).toHaveLength(3)
    expect(rows[1]).toMatchObject({ by: 'kehikot.browser', via: 'process', side: 'seen', reported: 'sampled', reason: null, kind: 'tcp', host: 'lb-140-82-112-6-iad.github.com:443' })
    /* The same connections at the next look are not new. */
    await sampler.look()
    expect(record.newest).toBe(3)
  })

  test('it never runs nettop: one lsof a look, and the process tree once in TREE_MS', async () => {
    const { sampler, ran, clock } = sampling()
    await sampler.look()
    clock.at += EVERY_MS
    await sampler.look()
    clock.at += EVERY_MS
    await sampler.look()
    expect(ran).toEqual(['ps', 'lsof', 'lsof', 'lsof'])
    clock.at += TREE_MS
    await sampler.look()
    expect(ran.slice(4)).toEqual(['ps', 'lsof'])
  })

  test('a module’s root that changed reads the process tree again at once', async () => {
    const { sampler, ran, roots } = sampling()
    await sampler.look()
    roots[0] = { module: 'kehikot.browser', pid: 601, group: false }
    await sampler.look()
    expect(ran).toEqual(['ps', 'lsof', 'ps', 'lsof'])
  })

  test('looks that find the same connections to other computers wait longer, up to QUIET_MS; a change there looks again soon', async () => {
    const { sampler, setLsof, record } = sampling()
    await sampler.look()
    expect(sampler.next).toBe(EVERY_MS)
    await sampler.look()
    expect(sampler.next).toBe(EVERY_MS * 2)
    await sampler.look()
    expect(sampler.next).toBe(EVERY_MS * 4)
    for (let i = 0; i < 5; i++) await sampler.look()
    expect(sampler.next).toBe(QUIET_MS)
    /* A call on this computer that came and went does not hurry the next look, and is still recorded. */
    setLsof(LSOF.replace('n127.0.0.1:51000->127.0.0.1:4180', 'n127.0.0.1:51009->127.0.0.1:4180'))
    await sampler.look()
    expect(sampler.next).toBe(QUIET_MS)
    expect(record.newest).toBe(4)
    setLsof(LSOF.replace('n192.168.1.2:52000->140.82.112.6:443', 'n192.168.1.2:52009->140.82.112.6:443'))
    await sampler.look()
    expect(sampler.next).toBe(EVERY_MS)
  })

  test('lsof’s answer counts even when it exits with an error, as it does when one of the pids has no socket', async () => {
    const asked: { argv: string[]; printed: boolean }[] = []
    const sampler = new ProcessSampler({
      record: new TrafficRecord(),
      self: 500,
      roots: async () => [{ module: 'kehikot.browser', pid: 600, group: true }],
      run: async (argv, how) => {
        asked.push({ argv, printed: how?.printed === true })
        return argv[0] === 'ps' ? PS : LSOF
      },
      name: async () => null,
    })
    expect((await sampler.look()).connections).toHaveLength(3)
    expect(asked.map((one) => [one.argv[0], one.printed])).toEqual([
      ['ps', false],
      ['lsof', true],
    ])
    /* With a real program: `lsof` exits 1 for a pid that has no socket, and its answer is still read. */
    expect(await runQuiet(['sh', '-c', 'echo p1; exit 1'])).toBeNull()
    expect(await runQuiet(['sh', '-c', 'echo p1; exit 1'], { printed: true })).toBe('p1\n')
    expect(await runQuiet(['sh', '-c', 'exit 1'], { printed: true })).toBeNull()
  })

  test('without ps it says connections cannot be told apart, and lists none', async () => {
    const sampler = new ProcessSampler({ record: new TrafficRecord(), self: 500, roots: async () => [], run: async () => null, name: async () => null })
    const seen = await sampler.look()
    expect(seen.connections).toEqual([])
    expect(seen.why).toContain('(ps)')
  })
})

describe('a module’s server asking about traffic (/host/server-ask, protocol 2.20.0)', () => {
  const PASS = 'p'.repeat(40)
  const record = new TrafficRecord()
  record.add(row())
  const door = trafficDoor({ record, budgets: () => [], processes: () => null })
  const desk = (uses: Record<string, string[]>) => {
    const vouched: string[] = []
    const route = serverAskDesk({
      known: (id) => id in uses,
      originOf: async (id) => (id in uses ? 'http://127.0.0.1:8070' : null),
      may: (module, capability) => (uses[module] ?? []).includes(capability),
      projectAt: () => null,
      answer: (module, method, params, root) => answer(module, method, params, { knownModule: (id) => id in uses, root, grants: { may: (m, c) => (uses[m] ?? []).includes(c) }, traffic: { door, via: 'server' } }),
      fetch: (async (url: string) => {
        vouched.push(url)
        return Response.json({ ok: true, minted: new URL(url).searchParams.get('pass') === PASS })
      }) as unknown as typeof fetch,
    }).route
    return { route, vouched }
  }
  const ask = async (route: ReturnType<typeof desk>['route'], body: unknown) => {
    const request = new Request(`http://127.0.0.1:4170${SERVER_ASK_PATH}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const response = await route(request, new URL(request.url))
    return { request, body: (await response!.json()) as Record<string, unknown> }
  }

  test('the Monitor reads the record with no project; the read is not itself recorded', async () => {
    const { route } = desk({ 'kehikot.monitor': ['traffic:read'] })
    const said = await ask(route, { module: 'kehikot.monitor', pass: PASS, method: 'traffic.read', params: {} })
    expect(said.body.ok).toBe(true)
    expect((said.body.data as { calls: unknown[] }).calls).toHaveLength(1)
    expect(receivedRow(said.request, new Response('{}'), 1, 1, { pageOrigins: [] }, null)).toBeNull()
  })

  test('a module that did not declare traffic:read is refused, and reads nothing', async () => {
    const { route } = desk({ 'kehikot.kanban': ['trackers:read'] })
    const said = await ask(route, { module: 'kehikot.kanban', pass: PASS, method: 'traffic.read', params: {} })
    expect(said.body).toMatchObject({ ok: false, refused: 'grant' })
    expect(String(said.body.error)).toContain('traffic:read')
  })

  test('a module notes its own calls from its server, filed as its own', async () => {
    const { route } = desk({ 'kehikot.paper': ['traffic:report'] })
    const said = await ask(route, { module: 'kehikot.paper', pass: PASS, method: 'traffic.note', params: { calls: [{ at: 5, kind: 'POST', host: 'latex.example.com', path: `/compile?token=${TOKEN}`, reason: 'compile' }] } })
    expect(said.body).toEqual({ ok: true, data: { outcome: 'taken', taken: 1, why: '' } })
    expect(record.read(1, 10).calls[0]).toMatchObject({ by: 'kehikot.paper', via: 'server', reported: 'module', path: `/compile?token=${TRAFFIC_REDACTED}` })
  })

  test('a tracker question still has to name its project', async () => {
    const { route } = desk({ 'kehikot.kanban': ['trackers:read'] })
    const request = new Request(`http://127.0.0.1:4170${SERVER_ASK_PATH}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ module: 'kehikot.kanban', pass: PASS, method: 'tracker.get', params: { project: true } }) })
    expect((await route(request, new URL(request.url)))!.status).toBe(400)
  })
})

describe('a call answered from a cache', () => {
  test('is a hit with nothing sent, and a git remote is cut to its host and path', () => {
    const record = new TrafficRecord()
    noteFree(record, `https://x:${TOKEN}@github.com/a/b.git`, 'hit', 'git ls-remote')
    expect(record.read(0, 1).calls[0]).toMatchObject({ cache: 'hit', ok: true, ms: 0, kind: 'git ls-remote', host: 'github.com', path: '/a/b.git' })
  })
})
