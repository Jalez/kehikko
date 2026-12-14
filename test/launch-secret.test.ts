import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { launchCode, LAUNCH_SECRET_ENV, mintLaunchSecret, SECRET_REFUSAL, SESSION_REFUSAL, sessionCookie } from 'kehikot-module-protocol/serve'

import { own, refusal, type Launch, type Own } from '../server/guard.ts'
import { cookieForRunning } from '../dev/launched.mjs'
import {
  keepLaunchSecret,
  launchSecretFor,
  launchAddress,
  launchingFetch,
  launchLanding,
  loopbackOrigin,
  NONCE_HEADER,
  NONCE_REFUSAL,
  PageNonces,
  launchRule,
  relayed,
  REQUIRED_BY_DEFAULT,
  secretEnv,
  setLaunchSecret,
} from '../server/base/launchSecret.ts'
import { held, WouldRefuse } from '../server/hostLaunch.ts'
import { launchDir, launchSecretFile } from '../server/base/machineDirs.ts'
import { doorsFor, placeDesk } from '../server/agents/placeRoutes.ts'
import { createCanvas, open } from '../server/projects/canvases.ts'
import { createEpic, editParts } from '../server/projects/holdings.ts'
import { Inbox } from '../server/inbox/inbox.ts'
import { addProject } from '../server/projects/projects.ts'
import { ownWrite, refusedFor, sessionFetch } from '../src/host/launchSession.ts'

/**
 * The launch secret (protocol 2.148.0): every refusal the guard makes for want of it, every path it
 * lets through, the landing that sets the page's cookie, the host's own calls that carry it, the file
 * it is kept in, the doors a session is handed, and the page's nonce.
 */

const PORT = 4180
const PAGE = 'http://127.0.0.1:4181'
const SELF: Own = own({}, PORT, [PAGE, 'http://localhost:4181'])
const SECRET = mintLaunchSecret()
const nonces = new PageNonces()
const NONCE = nonces.mint()
const LAUNCH: Launch = { secret: SECRET, nonces }
const JSON_TYPE = { 'content-type': 'application/json' }
const BEARER = { authorization: `Bearer ${SECRET}` }
const COOKIE = { cookie: sessionCookie(SECRET).split(';')[0]! }
const FROM_PAGE = { origin: PAGE, ...JSON_TYPE }

function ask(method: string, pathname: string, headers: Record<string, string> = {}) {
  return refusal({ method, pathname, headers: new Headers({ host: `127.0.0.1:${PORT}`, ...headers }) }, SELF, LAUNCH)
}

describe('the guard holds every request to the launch', () => {
  test('/mcp: refused without the bearer, in the protocol’s words; answered with it', () => {
    expect(ask('POST', '/mcp', JSON_TYPE)).toEqual({ status: 401, why: SECRET_REFUSAL, refused: 'secret' })
    expect(ask('POST', '/mcp', { ...JSON_TYPE, authorization: 'Bearer not-it' })?.status).toBe(401)
    /* The cookie is a page's; the door is for programs. */
    expect(ask('POST', '/mcp', { ...JSON_TYPE, ...COOKIE })?.status).toBe(401)
    expect(ask('POST', '/mcp', { ...JSON_TYPE, ...BEARER })).toBeNull()
  })

  test('/mcp with a forged Origin is still refused, secret or not', () => {
    expect(ask('POST', '/mcp', { ...FROM_PAGE })?.status).toBe(403)
    expect(ask('POST', '/mcp', { ...FROM_PAGE, ...BEARER })?.status).toBe(403)
  })

  test('a program’s write: refused without the bearer, answered with it', () => {
    expect(ask('POST', '/host/canvases', JSON_TYPE)).toEqual({ status: 401, why: SECRET_REFUSAL, refused: 'secret' })
    expect(ask('POST', '/host/canvases', { ...JSON_TYPE, ...BEARER })).toBeNull()
    expect(ask('DELETE', '/host/canvases/3', BEARER)).toBeNull()
  })

  test('a write claiming the page’s Origin: refused without the cookie, and without this start’s nonce', () => {
    expect(ask('POST', '/host/canvases', FROM_PAGE)).toEqual({ status: 401, why: SESSION_REFUSAL, refused: 'secret' })
    expect(ask('POST', '/host/canvases', { ...FROM_PAGE, ...COOKIE })).toEqual({ status: 401, why: NONCE_REFUSAL, refused: 'nonce' })
    expect(ask('POST', '/host/canvases', { ...FROM_PAGE, ...COOKIE, [NONCE_HEADER]: 'forged' })?.refused).toBe('nonce')
    expect(ask('POST', '/host/canvases', { ...FROM_PAGE, ...COOKIE, [NONCE_HEADER]: NONCE })).toBeNull()
    /* The bearer does not stand in for the page's session. */
    expect(ask('POST', '/host/canvases', { ...FROM_PAGE, ...BEARER, [NONCE_HEADER]: NONCE })?.status).toBe(401)
  })

  test('PAGE_ONLY: a forged Origin without the session is refused; a program with the secret is still not the page', () => {
    for (const path of ['/host/trackers', '/host/mine/install']) {
      expect(ask('POST', path, FROM_PAGE)).toEqual({ status: 401, why: SESSION_REFUSAL, refused: 'secret' })
      expect(ask('POST', path, { ...FROM_PAGE, ...COOKIE })?.refused).toBe('nonce')
      expect(ask('POST', path, { ...JSON_TYPE, ...BEARER })?.status).toBe(403)
      expect(ask('POST', path, { ...FROM_PAGE, ...COOKIE, [NONCE_HEADER]: NONCE })).toBeNull()
    }
  })

  test('POST /host/session asks the cookie alone: it is where the nonce comes from', () => {
    expect(ask('POST', '/host/session', FROM_PAGE)?.status).toBe(401)
    expect(ask('POST', '/host/session', { ...FROM_PAGE, ...COOKIE })).toBeNull()
  })

  test('every read under /host/ needs the secret or the cookie', () => {
    expect(ask('GET', '/host/modules')).toEqual({ status: 401, why: SECRET_REFUSAL, refused: 'secret' })
    expect(ask('GET', '/host/modules', { 'sec-fetch-site': 'same-origin' })).toEqual({ status: 401, why: SESSION_REFUSAL, refused: 'secret' })
    expect(ask('GET', '/host/modules', BEARER)).toBeNull()
    expect(ask('GET', '/host/watch', { 'sec-fetch-site': 'same-origin', ...COOKIE })).toBeNull()
    expect(ask('GET', '/host/hello')?.status).toBe(401)
  })

  test('the exceptions: /host/health (the shell’s probe before any session) and the page itself', () => {
    expect(ask('GET', '/host/health')).toBeNull()
    expect(ask('HEAD', '/host/health')).toBeNull()
    /* Only the read: a write there is a write. */
    expect(ask('POST', '/host/health', JSON_TYPE)?.status).toBe(401)
    expect(ask('GET', '/')).toBeNull()
    expect(ask('GET', '/assets/index.js', { 'sec-fetch-site': 'same-origin' })).toBeNull()
  })

  test('without a launch, nothing of it is asked (the guard’s own rules alone)', () => {
    const asked = (method: string, pathname: string, headers: Record<string, string>) =>
      refusal({ method, pathname, headers: new Headers({ host: `127.0.0.1:${PORT}`, ...headers }) }, SELF)
    expect(asked('POST', '/mcp', JSON_TYPE)).toBeNull()
    expect(asked('GET', '/host/modules', {})).toBeNull()
  })
})

describe('the page opened with the launch code', () => {
  const page = 'http://127.0.0.1:4181'

  test('this start’s code: the session cookie, and a 303 to the same address without the code', () => {
    const url = new URL(`http://127.0.0.1:4180/?open=7&kehikot-launch=${launchCode(SECRET)}`)
    const landed = launchLanding(url, 'GET', SECRET, page)!
    expect(landed.status).toBe(303)
    expect(landed.headers.get('location')).toBe(`${page}/?open=7`)
    expect(landed.headers.get('set-cookie')).toBe(sessionCookie(SECRET))
    expect(landed.headers.get('set-cookie')).toContain('HttpOnly')
    expect(landed.headers.get('set-cookie')).toContain('SameSite=Strict')
    expect(landed.headers.get('referrer-policy')).toBe('no-referrer')
  })

  test('another code: no cookie, and the code is dropped from the address all the same', () => {
    const landed = launchLanding(new URL('http://127.0.0.1:4170/?kehikot-launch=guess'), 'GET', SECRET, '')!
    expect(landed.status).toBe(303)
    expect(landed.headers.get('location')).toBe('/')
    expect(landed.headers.has('set-cookie')).toBe(false)
  })

  test('no code, or not a read: not a landing', () => {
    expect(launchLanding(new URL('http://127.0.0.1:4170/'), 'GET', SECRET, '')).toBeNull()
    expect(launchLanding(new URL(`http://127.0.0.1:4170/?kehikot-launch=${launchCode(SECRET)}`), 'POST', SECRET, '')).toBeNull()
  })

  test('the printed address carries the code, never the secret', () => {
    const address = launchAddress('http://127.0.0.1:4180', SECRET)
    expect(address).toBe(`http://127.0.0.1:4180/?kehikot-launch=${launchCode(SECRET)}`)
    expect(address).not.toContain(SECRET)
  })
})

describe('the host’s own calls carry the secret; a relayed one never does', () => {
  const seen: Array<{ url: string; authorization: string | null }> = []
  const inner = (async (input: string | URL | Request, init?: RequestInit) => {
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
    seen.push({ url: input instanceof Request ? input.url : String(input), authorization: headers.get('authorization') })
    return new Response('ok')
  }) as unknown as typeof fetch
  const modules = new Set(['http://127.0.0.1:4601', 'http://127.0.0.1:4180'])
  const carried = launchingFetch(inner, SECRET, (origin) => modules.has(origin))

  beforeEach(() => {
    seen.length = 0
  })

  test('to a module’s origin (by any loopback name) and the host’s own door, with the bearer', async () => {
    await carried('http://127.0.0.1:4601/mcp', { method: 'POST' })
    await carried('http://localhost:4601/healthz')
    await carried(new Request('http://127.0.0.1:4180/mcp', { method: 'POST', headers: { accept: 'application/json' } }))
    expect(seen.map((one) => one.authorization)).toEqual([`Bearer ${SECRET}`, `Bearer ${SECRET}`, `Bearer ${SECRET}`])
  })

  test('never to anywhere else, never over a call’s own authorization, never while relaying', async () => {
    await carried('https://api.github.com/repos/x/y')
    await carried('http://127.0.0.1:9999/')
    await carried('http://127.0.0.1:4601/mcp', { headers: { authorization: 'Bearer theirs' } })
    await relayed(() => carried('http://127.0.0.1:4601/mcp', { method: 'POST' }))
    expect(seen.map((one) => one.authorization)).toEqual([null, null, 'Bearer theirs', null])
  })

  test('loopback names are one origin', () => {
    expect(loopbackOrigin('http://localhost:4601/x')).toBe('http://127.0.0.1:4601')
    expect(loopbackOrigin('http://[::1]:4601')).toBe('http://127.0.0.1:4601')
    expect(loopbackOrigin('https://example.com/x')).toBe('https://example.com')
    expect(loopbackOrigin('not a url')).toBeNull()
  })
})

describe('where the secret is kept, and who is handed it', () => {
  let dir: string
  beforeEach(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'launch-secret-')))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  test('one file per port under the machine directory, moved by KEHIKOT_LAUNCH_DIR', () => {
    expect(launchSecretFile(4170, { HOME: '/Users/x' }, 'darwin')).toBe('/Users/x/Library/Application Support/Kehikot/launch/4170')
    expect(launchSecretFile(4180, { KEHIKOT_LAUNCH_DIR: '/s/launch' })).toBe('/s/launch/4180')
    expect(launchDir({ XDG_DATA_HOME: '/d' }, 'linux')).toBe('/d/kehikot/launch')
  })

  test('written readable only by this account, over a file an earlier start left with a wider mode', async () => {
    const file = join(dir, 'launch', '4180')
    await keepLaunchSecret(file, 'first')
    writeFileSync(file, 'old')
    const { chmodSync } = await import('node:fs')
    chmodSync(file, 0o644)
    await keepLaunchSecret(file, SECRET)
    expect(readFileSync(file, 'utf8')).toBe(SECRET)
    expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(statSync(join(dir, 'launch')).mode & 0o777).toBe(0o700)
  })

  test('stable per port: reused while the file is this account’s alone, minted when missing, rotated by deleting it', async () => {
    const file = join(dir, 'launch', '4180')
    const minted: string[] = []
    const mint = () => {
      const one = mintLaunchSecret()
      minted.push(one)
      return one
    }
    const first = await launchSecretFor(file, mint)
    expect(await launchSecretFor(file, mint)).toBe(first)
    expect(minted).toEqual([first])
    rmSync(file)
    const rotated = await launchSecretFor(file, mint)
    expect(rotated).not.toBe(first)
    expect(readFileSync(file, 'utf8')).toBe(rotated)
  })

  test('never reused from a file or folder anybody else could read, or one that holds no secret', async () => {
    const { chmodSync } = await import('node:fs')
    const file = join(dir, 'launch', '4180')
    const kept = await launchSecretFor(file, mintLaunchSecret)
    chmodSync(file, 0o644)
    const afterWideFile = await launchSecretFor(file, mintLaunchSecret)
    expect(afterWideFile).not.toBe(kept)
    expect(statSync(file).mode & 0o777).toBe(0o600)
    chmodSync(join(dir, 'launch'), 0o755)
    const afterWideFolder = await launchSecretFor(file, mintLaunchSecret)
    expect(afterWideFolder).not.toBe(afterWideFile)
    expect(statSync(join(dir, 'launch')).mode & 0o777).toBe(0o700)
    writeFileSync(file, 'not a secret')
    chmodSync(file, 0o600)
    expect(await launchSecretFor(file, mintLaunchSecret)).not.toBe('not a secret')
  })

  test('a module is handed this start’s secret, over anything inherited; never another host’s', () => {
    expect(secretEnv(SECRET)).toEqual({ [LAUNCH_SECRET_ENV]: SECRET })
    expect(secretEnv(null)).toEqual({ [LAUNCH_SECRET_ENV]: '' })
  })

  test('a module is handed the secret only once the launch is required: holding it fences its own doors', () => {
    try {
      setLaunchSecret(SECRET, false)
      expect(secretEnv()).toEqual({ [LAUNCH_SECRET_ENV]: '' })
      setLaunchSecret(SECRET, true)
      expect(secretEnv()).toEqual({ [LAUNCH_SECRET_ENV]: SECRET })
    } finally {
      setLaunchSecret(null)
    }
  })

  test('the switch: KEHIKOT_LAUNCH_REQUIRE, and the page held only behind a shell that opens it with the code', () => {
    expect(launchRule({}, true)).toEqual({ programs: REQUIRED_BY_DEFAULT, page: false })
    expect(launchRule({ KEHIKOT_LAUNCH_REQUIRE: '0' }, false)).toEqual({ programs: false, page: false })
    expect(launchRule({ KEHIKOT_LAUNCH_REQUIRE: '1' }, true)).toEqual({ programs: true, page: false })
    expect(launchRule({ KEHIKOT_LAUNCH_REQUIRE: '1', KEHIKKO_SHELL_LAUNCH: '1' }, true)).toEqual({ programs: true, page: true })
    /* A development host prints the address with the code itself. */
    expect(launchRule({ KEHIKOT_LAUNCH_REQUIRE: '1' }, false)).toEqual({ programs: true, page: true })
    expect(launchRule({ KEHIKOT_LAUNCH_REQUIRE: 'yes' }, false).programs).toBe(REQUIRED_BY_DEFAULT)
  })

  test('which refusals a rule holds: programs’ under programs, the page’s under page, the where-from rules always', () => {
    const program = refusal({ method: 'POST', pathname: '/mcp', headers: new Headers(JSON_TYPE) }, SELF, LAUNCH)!
    const pageWrite = refusal({ method: 'POST', pathname: '/host/arranging', headers: new Headers({ origin: PAGE, 'content-type': 'application/json' }) }, SELF, LAUNCH)!
    expect(program.refused).toBe('secret')
    expect(pageWrite.refused).toBe('secret')
    const off = { programs: false, page: false }
    expect(held(program, off)).toBe(false)
    expect(held(pageWrite, off)).toBe(false)
    expect(held(program, { programs: true, page: false })).toBe(true)
    expect(held(pageWrite, { programs: true, page: false })).toBe(false)
    expect(held(pageWrite, { programs: true, page: true })).toBe(true)
    expect(held({ status: 403, why: 'elsewhere' }, off)).toBe(true)
  })

  test('what would be refused is logged once per method, route and reason, and never a header’s value', () => {
    const lines: string[] = []
    const log = console.log
    console.log = (line: string) => void lines.push(line)
    try {
      const would = new WouldRefuse()
      const program = { status: 401 as const, why: 'x', refused: 'secret' as const }
      would.note('POST', '/mcp', program)
      would.note('POST', '/mcp', program)
      would.note('GET', '/host/modules', program)
      expect(lines).toHaveLength(2)
      expect(lines[0]).toContain('would refuse POST /mcp')
      expect(lines[0]).toContain('KEHIKOT_LAUNCH_REQUIRE is off')
    } finally {
      console.log = log
    }
  })

  test('the page’s nonces: minted, known, the oldest forgotten past the bound', () => {
    const few = new PageNonces(2)
    const a = few.mint()
    const b = few.mint()
    expect(few.has(a) && few.has(b)).toBe(true)
    few.mint()
    expect(few.has(a)).toBe(false)
    expect(few.has(b)).toBe(true)
    expect(few.has(null)).toBe(false)
  })
})

describe('the doors /host/place hands out carry the secret, at Root and at depth', () => {
  let folder: string
  afterEach(() => rmSync(folder, { recursive: true, force: true }))

  test('every door, the host’s and each module’s, with the same headers; none without a secret', () => {
    const doors = doorsFor({ token: 'a'.repeat(22), canvas: null }, 'http://127.0.0.1:4180/mcp', [], new Map(), { authorization: `Bearer ${SECRET}` })
    expect(doors).toEqual([expect.objectContaining({ module: 'kehikko', headers: { authorization: `Bearer ${SECRET}` } })])
    expect(doorsFor({ token: 'a'.repeat(22), canvas: null }, 'http://127.0.0.1:4180/mcp', [], new Map())[0]).not.toHaveProperty('headers')
    folder = mkdtempSync(join(tmpdir(), 'launch-doors-'))
  })

  /* A project with a space and a sub-space (depth 2): the doors are the same rule at every depth, since a
     place's space is the module's record and the doors depend only on the kehikko. */
  test('issued for a session with no kehikko (Root) and for one on a kehikko, in a project with nested spaces', async () => {
    folder = realpathSync(mkdtempSync(join(tmpdir(), 'launch-doors-')))
    const db = open(':memory:')
    const added = addProject(db, folder, 'thesis')
    if (!added.ok) throw new Error(added.why)
    createEpic(folder, { title: 'Methods', slug: 'methods' })
    editParts(folder, 'methods', { add: { name: 'Data' } })
    const canvas = createCanvas(db, 'writing', added.project.id)
    const desk = placeDesk({
      db,
      inbox: new Inbox(db),
      hostUrl: () => 'http://127.0.0.1:4180/mcp',
      doors: async () => [{ module: 'a.one', declared: null, url: 'http://127.0.0.1:4601/mcp', transport: 'http' }],
      known: () => new Map(),
      open: () => null,
      changed: () => {},
      originOf: async () => null,
      doorHeaders: () => ({ authorization: `Bearer ${SECRET}` }),
    })
    const place = async (token: string, kehikko: string | null) => {
      const url = new URL('http://127.0.0.1:4180/host/place')
      const response = await desk.route(new Request(url, { method: 'POST', body: JSON.stringify({ module: 'kehikot.claude', token, project: folder, kehikko }) }), url)
      return (await response!.json()) as { ok: boolean; doors: Array<{ headers?: Record<string, string> }> }
    }
    for (const [token, kehikko] of [['r'.repeat(22), null], ['d'.repeat(22), canvas.key]] as const) {
      const said = await place(token, kehikko)
      expect(said.ok).toBe(true)
      expect(said.doors.length).toBeGreaterThan(0)
      for (const door of said.doors) expect(door.headers).toEqual({ authorization: `Bearer ${SECRET}` })
    }
    db.close()
  })
})

describe('the page sends its nonce on every write to its own host', () => {
  const ORIGIN = 'http://127.0.0.1:4181'

  test('which requests are its own writes', () => {
    expect(ownWrite('/host/canvases', { method: 'POST' }, ORIGIN)).toBe(true)
    expect(ownWrite(`${ORIGIN}/host/canvases`, { method: 'DELETE' }, ORIGIN)).toBe(true)
    expect(ownWrite('/host/canvases', undefined, ORIGIN)).toBe(false)
    expect(ownWrite('/host/session', { method: 'POST' }, ORIGIN)).toBe(false)
    expect(ownWrite('http://127.0.0.1:4601/api', { method: 'POST' }, ORIGIN)).toBe(false)
  })

  test('asks for a nonce once, sends it, renews it once when the host forgot it, and leaves reads alone', async () => {
    let held = 'n1'
    let minted = 0
    const sent: Array<{ path: string; nonce: string | null }> = []
    const inner = async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input), ORIGIN).pathname
      if (path === '/host/session') return Response.json({ ok: true, nonce: `n${++minted}` })
      const nonce = new Headers(init?.headers).get(NONCE_HEADER)
      sent.push({ path, nonce })
      if ((init?.method ?? 'GET') !== 'GET' && nonce !== held) return Response.json({ ok: false, refused: 'nonce' }, { status: 401 })
      return Response.json({ ok: true })
    }
    let told = 0
    const page = sessionFetch(inner, ORIGIN, () => told++)
    expect((await page('/host/canvases', { method: 'POST', body: '{}' })).status).toBe(200)
    expect((await page('/host/spaces', { method: 'POST', body: '{}' })).status).toBe(200)
    expect(minted).toBe(1)
    held = 'n2'
    expect((await page('/host/canvases', { method: 'POST', body: '{}' })).status).toBe(200)
    expect(minted).toBe(2)
    await page('/host/modules')
    expect(sent.map((one) => one.nonce)).toEqual(['n1', 'n1', 'n1', 'n2', null])
    expect(told).toBe(0)
  })

  test('a page without the session is told once how to open it, and nothing is retried', async () => {
    let calls = 0
    const inner = async () => {
      calls++
      return Response.json({ ok: false, refused: 'secret', error: SESSION_REFUSAL }, { status: 401 })
    }
    let told = 0
    const page = sessionFetch(inner, ORIGIN, () => told++)
    await page('/host/modules')
    await page('/host/canvases', { method: 'POST', body: '{}' })
    expect(told).toBe(1)
    /* One read, the nonce asked once, one write: no retry. */
    expect(calls).toBe(3)
    expect(await refusedFor(Response.json({ refused: 'nonce' }, { status: 401 }))).toBe('nonce')
    expect(await refusedFor(Response.json({ refused: 'nonce' }, { status: 403 }))).toBeNull()
  })
})

describe('a drive pointed at a running host by address gets its page a session', () => {
  test('from the secret kept for the page’s port or the one below it, and nothing without one', () => {
    const dir = mkdtempSync(join(tmpdir(), 'drive-launch-'))
    try {
      const env = { KEHIKOT_LAUNCH_DIR: dir }
      expect(cookieForRunning('http://127.0.0.1:4181/', env)).toBeNull()
      writeFileSync(join(dir, '4180'), `${SECRET}\n`, { mode: 0o600 })
      const cookie = cookieForRunning('http://127.0.0.1:4181/', env)
      expect(`${cookie?.name}=${cookie?.value}`).toBe(COOKIE.cookie)
      expect(cookie).toMatchObject({ domain: '127.0.0.1', path: '/', httpOnly: true, sameSite: 'Strict' })
      expect(ask('GET', '/host/watch', { 'sec-fetch-site': 'same-origin', cookie: `${cookie?.name}=${cookie?.value}` })).toBeNull()
      expect(cookieForRunning('http://127.0.0.1:4180/', env)?.value).toBe(cookie?.value)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
