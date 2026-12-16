import { describe, expect, test } from 'bun:test'

import { LIMITS } from 'kehikot-module-protocol'

import {
  agentOfPath,
  callerOf,
  exeName,
  GONE_SAID,
  owners,
  FOUND_MS,
  parseLsofPeers,
  PeerLookup,
  PEERS_MS,
  WANTED_MAX,
  remoteCaller,
  type Found,
} from '../server/base/callers.ts'
import { parsePs } from '../server/base/processTable.ts'
import { receivedRow, tag } from '../server/base/traffic.ts'

/*
 * Who sent a request the host received (protocol 2.25.0): the client's port → the pid at that end
 * (lsof of the host's port) → its parents (ps) → the nearest owner this host knows, named in a person's
 * words. Every program here is stubbed: nothing runs.
 */

const HOST_PORT = 4180
const SELF = 500

/* `lsof -nP -iTCP:4180 -sTCP:ESTABLISHED -F pn`: both ends of each connection to the host, the pid at each. */
const LSOF = [
  ['500', '127.0.0.1:4180->127.0.0.1:51001'],
  ['601', '127.0.0.1:51001->127.0.0.1:4180'],
  ['902', '127.0.0.1:51002->127.0.0.1:4180'],
  ['950', '127.0.0.1:51003->127.0.0.1:4180'],
  ['611', '127.0.0.1:51004->127.0.0.1:4180'],
  ['700', '127.0.0.1:51005->127.0.0.1:4180'],
  ['801', '[::1]:51006->[::1]:4180'],
  ['400', '127.0.0.1:51007->127.0.0.1:4180'],
  ['603', '127.0.0.1:51008->127.0.0.1:4180'],
]
  .map(([pid, name]) => `p${pid}\nf12\nn${name}`)
  .join('\n')

/* `lsof -nP -iTCP -sTCP:LISTEN -F pn`: Notes, started by hand, listens on 8021. */
const LISTEN = 'p801\nf7\nn*:8021\np500\nf9\nn127.0.0.1:4180\n'

/*
 * 400 Kehikot (the desktop app) → 500 the host. 600 a module the host started (Paper, its group
 * 600) → 601 its server, and 610 a module the host started (Claude) → 611 `claude`, a session.
 * 800 zsh in a terminal → 801 a module started by hand (Notes, listening on 8021) → 802 under it;
 * 800 also ran 803, the same group, which is not the module's. 900 zsh → 902 curl. 940 zsh → 950
 * Claude Code (named by its version). 700 Chrome, under launchd.
 */
const PS = [
  '    1     0     1 launchd',
  '  400     1   400 Kehikot',
  '  500   400   500 bun',
  '  600   500   600 sh',
  '  601   600   600 bun',
  '  603   600   600 git',
  '  610   500   610 sh',
  '  611   610   610 claude',
  '  700     1   700 Google Chrome He',
  '  800     1   800 -zsh',
  '  801   800   801 bun',
  '  802   801   801 esbuild',
  '  803   800   801 node',
  '  900     1   900 zsh',
  '  902   900   900 curl',
  '  940     1   940 zsh',
  '  950   940   950 2.1.310',
].join('\n')

function stubbed(over: Partial<Record<string, string | null>> = {}) {
  const ran: string[][] = []
  const clock = { now: 1_000_000 }
  const run = async (argv: string[]) => {
    ran.push(argv)
    const key = argv[0]!
    if (key === 'lsof' && argv.includes('txt')) return over.txt ?? (argv.includes('950') ? 'p950\nftxt\nn/Users/me/.local/share/claude/versions/2.1.310\n' : null)
    if (key in over) return over[key] ?? null
    if (key === 'lsof' && argv.includes('-sTCP:LISTEN')) return LISTEN
    if (key === 'lsof' && argv.includes('-sTCP:ESTABLISHED')) return LSOF
    if (key === 'ps') return PS
    return null
  }
  const lookup = new PeerLookup({
    run,
    port: HOST_PORT,
    self: SELF,
    now: () => clock.now,
    started: () => [
      { module: 'kehikot.paper', pid: 600, group: true },
      { module: 'kehikot.claude', pid: 610, group: true },
    ],
    unstarted: () => [{ module: 'kehikot.notes', port: 8021 }],
  })
  return { lookup, ran, clock }
}

const NAMES = { paper: 'Paper', claude: 'Claude', notes: 'Notes' } as Record<string, string>
const names = { module: (id: string) => NAMES[id.replace('kehikot.', '')] ?? id }

describe('reading who holds a connection', () => {
  test('lsof: each connection to the host by the client’s port, with its pid; IPv6 in brackets', () => {
    expect(parseLsofPeers('p902\nn127.0.0.1:51002->127.0.0.1:4180\np500\nn127.0.0.1:4180->127.0.0.1:51002\n')[0]).toMatchObject({ localPort: 51002, remotePort: 4180, pid: 902 })
    expect(parseLsofPeers(LSOF).find((row) => row.localPort === 51006)).toMatchObject({ localHost: '::1', remotePort: 4180, pid: 801 })
  })
})

describe('owners', () => {
  test('a module the host started is its whole group; one started by hand is what is under its listener; the desktop app is Kehikot', () => {
    const owner = owners(parsePs(PS), [{ module: 'kehikot.paper', pid: 600, group: true }, { module: 'kehikot.notes', pid: 801, group: false }], SELF)
    expect(owner.get(601)).toBe('kehikot.paper')
    expect(owner.get(802)).toBe('kehikot.notes')
    /* In the group of the terminal job, not under the module: not the module's. */
    expect(owner.has(803)).toBe(false)
    expect(owner.has(800)).toBe(false)
    expect(owner.get(500)).toBe('kehikko')
    expect(owner.get(400)).toBe('kehikko')
  })

  test('a host started from a terminal, or by a script runner, does not make the terminal Kehikot', () => {
    const fromShell = parsePs('  1 0 1 launchd\n 90 1 90 zsh\n 500 90 500 bun\n')
    expect(owners(fromShell, [], SELF).has(90)).toBe(false)
    const fromNode = parsePs('  1 0 1 launchd\n 90 1 90 node\n 500 90 500 bun\n')
    expect(owners(fromNode, [], SELF).has(90)).toBe(false)
  })
})

describe('peer port → pid → owner', () => {
  test('a module the host started', async () => {
    const { lookup } = stubbed()
    const found = await lookup.find(51001)
    expect(found).toEqual({ pid: 601, exe: 'bun', parent: 'sh', owner: 'kehikot.paper' })
    expect(callerOf(found, names)).toMatchObject({ kind: 'module', name: 'Paper', how: 'process', process: 'bun', pid: 601 })
  })

  test('a module started by hand, found by the process on its registered port', async () => {
    const { lookup } = stubbed()
    expect(callerOf(await lookup.find(51006), names)).toMatchObject({ kind: 'module', name: 'Notes', how: 'process' })
  })

  test('an agent session a module started: "Claude session", and on its place when it has one', async () => {
    const { lookup } = stubbed()
    const found = await lookup.find(51004)
    expect(callerOf(found, names)).toMatchObject({ kind: 'session', name: 'Claude session', process: 'claude', parent: 'sh' })
    expect(callerOf(found, { ...names, place: 'Wide · methods' })).toMatchObject({ kind: 'session', name: 'Claude session on Wide · methods', place: 'Wide · methods' })
  })

  test('curl from a terminal: its name and its shell', async () => {
    const { lookup } = stubbed()
    expect(callerOf(await lookup.find(51002), names)).toEqual({ kind: 'program', name: 'curl, from your terminal (zsh)', how: 'process', process: 'curl', parent: 'zsh', pid: 902 })
  })

  test('Claude Code named by its version is told by its executable’s path, and is outside Kehikot', async () => {
    const { lookup, ran } = stubbed()
    const found = await lookup.find(51003)
    expect(found!.exe).toBe('claude')
    expect(callerOf(found, names)).toMatchObject({ kind: 'program', name: 'Claude Code, started outside Kehikot', process: 'claude', parent: 'zsh' })
    expect(ran.some((argv) => argv[0] === 'lsof' && argv.includes('txt') && argv.includes('950'))).toBe(true)
  })

  test('a program under launchd: its name alone', async () => {
    const { lookup } = stubbed()
    expect(callerOf(await lookup.find(51005), names)).toMatchObject({ kind: 'program', name: 'Google Chrome He' })
  })

  test('the desktop app is Kehikot', async () => {
    const { lookup } = stubbed()
    expect(callerOf(await lookup.find(51007), names)).toMatchObject({ kind: 'host', name: 'Kehikot', how: 'process' })
  })

  test('a connection already closed: a program that closed before it could be named', async () => {
    const { lookup } = stubbed()
    expect(await lookup.find(59999)).toBeNull()
    expect(callerOf(null, names)).toEqual({ kind: 'gone', name: GONE_SAID, how: 'closed' })
  })

  test('a pid that exited between the two listings is gone too', async () => {
    const { lookup } = stubbed({ ps: '    1     0     1 launchd\n  500     1   500 bun\n' })
    expect(await lookup.find(51002)).toBeNull()
  })

  const count = (ran: string[][], what: 'connections' | 'ps') =>
    ran.filter((argv) => (what === 'ps' ? argv[0] === 'ps' : argv[0] === 'lsof' && argv.includes('-sTCP:ESTABLISHED'))).length

  test('cheap: one listing for lookups asked together, of their connections’ ports alone; none for a connection already known', async () => {
    const { lookup, ran } = stubbed()
    await Promise.all([lookup.find(51001), lookup.find(51002), lookup.find(51006)])
    expect(count(ran, 'connections')).toBe(1)
    expect(ran.find((argv) => argv.includes('-sTCP:ESTABLISHED'))).toEqual(['lsof', '-nP', '-iTCP:51001', '-iTCP:51002', '-iTCP:51006', '-sTCP:ESTABLISHED', '-F', 'pn'])
    expect(ran.some((argv) => argv[0] === 'netstat')).toBe(false)
    const listings = ran.length
    expect(lookup.known(51001)).toBe(true)
    expect(await lookup.find(51001)).toMatchObject({ pid: 601, owner: 'kehikot.paper' })
    /* A keep-alive connection's next request asks nothing at all: no listing, no table. */
    expect(ran.length).toBe(listings)
  })

  test('a connection in use stays known: each request keeps it, one left idle is looked up again', async () => {
    const { lookup, ran, clock } = stubbed()
    await lookup.find(51002)
    const first = count(ran, 'connections')
    for (let i = 0; i < 5; i++) {
      clock.now += PEERS_MS / 2
      expect((await lookup.find(51002))?.exe).toBe('curl')
    }
    expect(count(ran, 'connections')).toBe(first)
    clock.now += PEERS_MS + 1
    await lookup.find(51002)
    expect(count(ran, 'connections')).toBe(first + 1)
  })

  test('a process named once is known by its pid: its new connection asks for the pid and no process table', async () => {
    const { lookup, ran, clock } = stubbed({ txt: null })
    await lookup.find(51002)
    const tables = count(ran, 'ps')
    expect(tables).toBeGreaterThan(0)
    clock.now += PEERS_MS + 1
    /* The same curl, on a connection the lookup has not seen. */
    expect(await lookup.find(51002)).toMatchObject({ pid: 902, exe: 'curl', parent: 'zsh' })
    expect(count(ran, 'ps')).toBe(tables)
    clock.now += FOUND_MS
    await lookup.find(51002)
    expect(count(ran, 'ps')).toBe(tables + 1)
  })

  test('a module the host started, calling by the pid it was started as: named from what the host knows, no process table', async () => {
    const ran: string[][] = []
    const lookup = new PeerLookup({
      run: async (argv) => {
        ran.push(argv)
        return argv[0] === 'lsof' ? 'p600\nn127.0.0.1:51010->127.0.0.1:4180\n' : null
      },
      port: HOST_PORT,
      self: SELF,
      started: () => [{ module: 'kehikot.paper', pid: 600, group: true }],
      unstarted: () => [],
    })
    expect(callerOf(await lookup.find(51010), names)).toMatchObject({ kind: 'module', name: 'Paper', how: 'process', pid: 600 })
    expect(ran.some((argv) => argv[0] === 'ps')).toBe(false)
  })

  test('peek: what is known of a connection, asking nothing', async () => {
    const { lookup, ran } = stubbed()
    expect(lookup.peek(51004)).toBeUndefined()
    expect(ran).toHaveLength(0)
    await lookup.find(51004)
    const asked = ran.length
    expect(lookup.peek(51004)).toMatchObject({ pid: 611, exe: 'claude', owner: 'kehikot.claude' })
    expect(lookup.peek(59999)).toBeUndefined()
    expect(ran).toHaveLength(asked)
  })

  test('a connection no listing holds is not looked for again on its every request (Jalez/kehikko#384)', async () => {
    const { lookup, ran } = stubbed()
    expect(await lookup.find(59999)).toBeNull()
    expect(await lookup.find(59999)).toBeNull()
    expect(await lookup.find(59999)).toBeNull()
    expect(count(ran, 'connections')).toBe(1)
  })

  test('a child of a module the host started is that module’s, by its table', async () => {
    const { lookup } = stubbed()
    expect(await lookup.find(51008)).toMatchObject({ pid: 603, exe: 'git', owner: 'kehikot.paper' })
  })

  test('a burst of more than WANTED_MAX connections at once lists the host’s port whole, once', async () => {
    const { lookup, ran } = stubbed()
    await Promise.all(Array.from({ length: WANTED_MAX + 1 }, (_one, at) => lookup.find(52000 + at)))
    const listings = ran.filter((argv) => argv.includes('-sTCP:ESTABLISHED'))
    expect(listings).toEqual([['lsof', '-nP', `-iTCP:${HOST_PORT}`, '-sTCP:ESTABLISHED', '-F', 'pn']])
  })

  test('never a command line: ps is asked for the accounting name only, lsof only for the executable', async () => {
    const { lookup, ran } = stubbed()
    await Promise.all([lookup.find(51002), lookup.find(51003)])
    const ps = ran.filter((one) => one[0] === 'ps')
    expect(ps.length).toBeGreaterThan(0)
    for (const argv of ps) expect(argv).toEqual(['ps', '-A', '-o', 'pid=,ppid=,pgid=,ucomm='])
    for (const argv of ran) expect(argv.join(' ')).not.toMatch(/\bcomm=|\bargs\b|\bcommand\b/)
    for (const argv of ran.filter((one) => one[0] === 'lsof' && one.includes('-p'))) expect(argv).toEqual(['lsof', '-a', '-p', '950', '-d', 'txt', '-F', 'n'])
    for (const argv of ran.filter((one) => one[0] === 'lsof' && !one.includes('-p'))) expect(argv.join(' ')).toMatch(/^lsof -nP( -iTCP(:\d+)?)+ -sTCP:(ESTABLISHED|LISTEN) -F pn$/)
    expect(exeName('/usr/bin/curl')).toBe('curl')
    expect(exeName('-zsh')).toBe('zsh')
    expect(exeName('x'.repeat(80)).length).toBe(LIMITS.TRAFFIC_KIND)
  })

  test('the executable’s path says only which agent it is', () => {
    expect(agentOfPath('/Users/me/.local/share/claude/versions/2.1.310')).toBe('claude')
    expect(agentOfPath('/opt/homebrew/bin/codex')).toBe('codex')
    expect(agentOfPath('/usr/local/bin/node')).toBeNull()
    const caller = callerOf({ pid: 9, exe: 'claude', parent: 'zsh', owner: null }, names)
    expect(JSON.stringify(caller)).not.toContain('/Users/')
  })
})

describe('the row of a received request names its caller', () => {
  const from = { pageOrigins: ['http://127.0.0.1:4181'], moduleAt: (origin: string) => (origin === 'http://127.0.0.1:8031' ? 'kehikot.paper' : null), nameOf: names.module }
  const ok = new Response('{}', { status: 200 })
  const at = (path: string, init: RequestInit = {}) => new Request(`http://127.0.0.1:4180${path}`, init)

  test('the page, by its origin: Kehikot', () => {
    expect(receivedRow(at('/host/health', { headers: { origin: 'http://127.0.0.1:4181' } }), ok, 1, 1, from, { address: '127.0.0.1', port: 1 })).toMatchObject({ by: 'kehikko', via: 'page', caller: { kind: 'host', name: 'Kehikot', how: 'origin' } })
  })

  test('a module’s page, by the module’s origin', () => {
    expect(receivedRow(at('/host/hello', { headers: { origin: 'http://127.0.0.1:8031' } }), ok, 1, 1, from, { address: '127.0.0.1', port: 1 })).toMatchObject({ by: 'kehikot.paper', via: 'page', caller: { kind: 'module', name: 'Paper', how: 'origin' } })
  })

  test('a module’s server the route named', () => {
    const request = at('/host/server-ask', { method: 'POST' })
    tag(request, { by: 'kehikot.paper', via: 'server', reason: 'epics.list' })
    expect(receivedRow(request, ok, 1, 1, from, { address: '127.0.0.1', port: 1 })).toMatchObject({ by: 'kehikot.paper', caller: { kind: 'module', name: 'Paper', how: 'route' } })
  })

  test('an MCP call with a place token: that conversation’s session, even with no process found', () => {
    const request = at('/mcp?kehikot-place=abcdefghijklmnopqrstuvwxyz', { method: 'POST' })
    tag(request, { by: 'kehikot.claude', via: 'process', caller: { kind: 'session', name: 'Claude session on Wide · methods', how: 'token', place: 'Wide · methods' } })
    const row = receivedRow(request, ok, 1, 1, from, { address: '127.0.0.1', port: 1 }, undefined)
    expect(row).toMatchObject({ by: 'kehikot.claude', via: 'process', caller: { kind: 'session', name: 'Claude session on Wide · methods', how: 'token' } })
    expect(row!.path).not.toContain('abcdefghijklmnopqrstuvwxyz')
    const found: Found = { pid: 611, exe: 'claude', parent: 'sh', owner: 'kehikot.claude' }
    expect(receivedRow(request, ok, 1, 1, from, { address: '127.0.0.1', port: 1 }, found)!.caller).toMatchObject({ how: 'token', process: 'claude', pid: 611 })
  })

  test('an MCP session recorded with set_my_place, outside Kehikot: the program, on its place', () => {
    const request = at('/mcp', { method: 'POST' })
    tag(request, { place: 'Wide · methods' })
    expect(receivedRow(request, ok, 1, 1, from, { address: '127.0.0.1', port: 1 }, { pid: 950, exe: 'claude', parent: 'zsh', owner: null })).toMatchObject({
      by: '',
      via: 'process',
      caller: { kind: 'program', name: 'Claude Code, started outside Kehikot, on Wide · methods', place: 'Wide · methods' },
    })
  })

  test('another computer, by its address', () => {
    expect(receivedRow(at('/host/health'), ok, 1, 1, from, { address: '192.168.1.20', port: 1 })).toMatchObject({ by: '', caller: { kind: 'remote', name: 'Another computer (192.168.1.20)', how: 'address' } })
    expect(remoteCaller('::ffff:10.0.0.2').name).toBe('Another computer (10.0.0.2)')
  })

  test('a program that closed before it could be named; and never "unknown"', () => {
    const row = receivedRow(at('/host/health'), ok, 1, 1, from, null, null)
    expect(row).toMatchObject({ by: '', caller: { kind: 'gone', name: 'A program that closed before it could be named', how: 'closed' } })
    expect(JSON.stringify(row).toLowerCase()).not.toContain('unknown')
  })
})
