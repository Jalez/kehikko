import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { PeerLookup, type FrontDeps } from '../server/base/callers.ts'
import { askShell, frontOf, readAnswer, FRONT_RECORDS_VAR, LISTEN_PORT_VAR } from '../server/base/front.ts'
import { fromThePage } from '../server/base/traffic.ts'
import { own, PAGE_ONLY, refusal } from '../server/guard.ts'

/*
 * Behind the desktop shell's front (`base/front.ts`): the host listens on a private port, PORT stays public, and who a
 * caller is by its process is read THROUGH the shell's record of each connection. A connection from the shell with no
 * record is unknown — never the shell (Kehikot) — and no page-only rule loosens: they read headers, and only headers.
 * Nothing here reaches a real shell or the person's machine.
 */

const PUBLIC = 4170
const INNER = 47_211
const SHELL = 400
const SELF = 500

/* netstat as macOS prints it: callers connected to the shell's public port, and the shell's connections to this host. */
const row = (local: string, remote: string, who: string) =>
  `tcp4       0      0  ${local.padEnd(22)} ${remote.padEnd(22)} ESTABLISHED          540          787  408128  146988 ${who.padStart(20)}  00102 00020000 0000000003756a24 10180081 04080900      2      0 000000`
const NETSTAT = [
  'Active Internet connections (including servers)',
  row(`127.0.0.1.52001`, `127.0.0.1.${PUBLIC}`, 'curl:902'),
  row(`127.0.0.1.${PUBLIC}`, `127.0.0.1.52001`, `kehikko-desktop:${SHELL}`),
  row(`127.0.0.1.53001`, `127.0.0.1.${INNER}`, `kehikko-desktop:${SHELL}`),
  row(`127.0.0.1.${INNER}`, `127.0.0.1.53001`, `bun:${SELF}`),
  row(`127.0.0.1.53002`, `127.0.0.1.${INNER}`, `kehikko-desktop:${SHELL}`),
].join('\n')
const PS = ['    1     0     1 launchd', `  ${SHELL}     1   ${SHELL} kehikko-desktop`, `  ${SELF}   ${SHELL}   ${SELF} bun`, '  900     1   900 zsh', '  902   900   900 curl'].join('\n')

function lookup(records: Map<number, number>, asked: number[] = []) {
  const front: FrontDeps = {
    port: PUBLIC,
    pid: () => SHELL,
    client: async (port) => {
      asked.push(port)
      return records.get(port) ?? null
    },
  }
  return new PeerLookup({
    run: async (argv) => (argv[0] === 'netstat' ? NETSTAT : argv[0] === 'ps' ? PS : null),
    port: INNER,
    self: SELF,
    netstat: true,
    started: () => [],
    unstarted: () => [],
    front,
  })
}

describe('the environment that says there is a front', () => {
  test('both variables and a private port that is not the public one; anything else is no front', () => {
    const asked = { [LISTEN_PORT_VAR]: String(INNER), [FRONT_RECORDS_VAR]: '/tmp/front.sock' }
    const front = frontOf(asked, PUBLIC)
    expect(front.listen).toBe(INNER)
    expect(front.deps?.port).toBe(PUBLIC)
    expect(frontOf({}, PUBLIC)).toEqual({ listen: PUBLIC, deps: null })
    expect(frontOf({ [LISTEN_PORT_VAR]: String(INNER) }, PUBLIC)).toEqual({ listen: PUBLIC, deps: null })
    expect(frontOf({ ...asked, [LISTEN_PORT_VAR]: String(PUBLIC) }, PUBLIC)).toEqual({ listen: PUBLIC, deps: null })
    expect(frontOf({ ...asked, [LISTEN_PORT_VAR]: '80' }, PUBLIC)).toEqual({ listen: PUBLIC, deps: null })
  })

  test('the shell’s answer is a port, or nothing', () => {
    expect(readAnswer('52001\n')).toBe(52001)
    expect(readAnswer('-\n')).toBeNull()
    expect(readAnswer('0\n')).toBeNull()
    expect(readAnswer('70000\n')).toBeNull()
    expect(readAnswer('12ab\n')).toBeNull()
  })
})

describe('who called, through the front', () => {
  test('a connection the shell holds a record of is its caller, asked for that connection', async () => {
    const asked: number[] = []
    const found = await lookup(new Map([[53001, 52001]]), asked).find(53001)
    expect(found).toMatchObject({ pid: 902, exe: 'curl', owner: null })
    expect(asked).toEqual([53001])
  })

  test('a connection from the shell with no record is unknown — never the shell, which is Kehikot', async () => {
    expect(await lookup(new Map()).find(53002)).toBeNull()
    /* A record naming a caller port nobody holds any more: unknown too. */
    expect(await lookup(new Map([[53002, 59999]])).find(53002)).toBeNull()
  })

  test('the record is asked again for every request on a connection, so a closed and reused one is not believed', async () => {
    const records = new Map([[53001, 52001]])
    const asked: number[] = []
    const peers = lookup(records, asked)
    expect((await peers.find(53001))?.exe).toBe('curl')
    records.delete(53001)
    expect(await peers.find(53001)).toBeNull()
    expect(asked).toEqual([53001, 53001])
  })
})

describe('no decision loosens behind the front', () => {
  const SELF_OWN = own({}, PUBLIC, [`http://127.0.0.1:${PUBLIC}`, `http://localhost:${PUBLIC}`])
  const proxied = (pathname: string, headers: Record<string, string> = {}) =>
    refusal({ method: 'POST', pathname, headers: new Headers({ host: `127.0.0.1:${PUBLIC}`, 'content-type': 'application/json', ...headers }) }, SELF_OWN)

  test('every page-only route refuses a request that is not the page’s, whatever its caller lookup found (none here)', () => {
    expect(PAGE_ONLY.length).toBeGreaterThan(5)
    for (const path of PAGE_ONLY) {
      /* A program with no Origin: what a caller whose record is missing looks like to every rule. */
      expect(proxied(path)).not.toBeNull()
      /* Another origin. */
      expect(proxied(path, { origin: 'http://127.0.0.1:9999' })).not.toBeNull()
      /* The page's own origin, as a press: allowed, by its headers alone. */
      expect(proxied(path, { origin: `http://127.0.0.1:${PUBLIC}`, 'sec-fetch-site': 'same-origin' })).toBeNull()
    }
  })

  test('the page is told by its headers; the private port is not one of this host’s names', () => {
    expect(fromThePage(new Request(`http://127.0.0.1:${PUBLIC}/host/x`), [`http://127.0.0.1:${PUBLIC}`])).toBe(false)
    const direct = refusal({ method: 'GET', pathname: '/host/health', headers: new Headers({ host: `127.0.0.1:${INNER}` }) }, SELF_OWN)
    expect(direct).not.toBeNull()
  })
})

describe('asking the shell’s socket', () => {
  let dir = ''
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true })
    dir = ''
  })

  test('one line asked, one line answered; no socket, or no answer, is null', async () => {
    dir = mkdtempSync(join(tmpdir(), 'kehikko-front-'))
    const path = join(dir, 'front.sock')
    const server = Bun.listen({
      unix: path,
      socket: {
        data(socket, chunk) {
          const port = Number(chunk.toString().trim())
          socket.write(port === 53001 ? '52001\n' : '-\n')
          socket.end()
        },
      },
    })
    try {
      expect(await askShell(path, 53001)).toBe(52001)
      expect(await askShell(path, 53002)).toBeNull()
    } finally {
      server.stop(true)
    }
    expect(await askShell(join(dir, 'nobody.sock'), 53001)).toBeNull()
  })
})
