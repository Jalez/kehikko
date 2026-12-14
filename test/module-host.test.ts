import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs'
import { connect, createServer } from 'node:net'
import { join } from 'node:path'

import { setLaunchSecret } from '../server/base/launchSecret.ts'
import { connectModuleHost, ModuleHostRefused, type ModuleHostClient } from '../server/moduleHost/client.ts'
import { openModuleHost, type ModuleHost } from '../server/moduleHost/supervisor.ts'
import { moduleHostSocket, moduleHostToken, type Event, type StartModule } from '../server/moduleHost/wire.ts'

/*
 * The module host (hybrid B, H1): modules as Workers in one process, asked over a Unix socket.
 * Real Workers, real fixture modules — one on the protocol's `run()` (2.177.0) and one that
 * throws, exits, blocks or leaks on request — and real ports from the OS. Nothing here is the
 * person's: the socket folder is under /tmp (a Unix socket path is at most 103 bytes), the
 * modules register into the suite's scratch registry.
 */

const FIXTURES = join(import.meta.dirname, 'fixtures', 'moduleHost')
const MODULE = join(FIXTURES, 'module.ts')
const FAULTY = join(FIXTURES, 'faulty.ts')
const SECRET = 'a-launch-secret-for-tests-only'
const TOKEN = moduleHostToken(SECRET)

let scratch = ''
let checkout = ''
beforeAll(() => {
  scratch = realpathSync(mkdtempSync('/tmp/kmh-'))
  /* `run()` serves a build only at the commit it started at: a checkout of its own. */
  checkout = join(scratch, 'checkout')
  execFileSync('mkdir', ['-p', checkout])
  const git = (...args: string[]) => execFileSync('git', args, { cwd: checkout })
  git('init', '-q')
  git('-c', 'user.email=test@example.invalid', '-c', 'user.name=Test', 'commit', '-q', '--allow-empty', '-m', 'one')
})
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

const opened: ModuleHost[] = []
const clients: ModuleHostClient[] = []
afterEach(async () => {
  for (const client of clients.splice(0)) client.close()
  for (const host of opened.splice(0)) {
    await host.stopAll(200)
    await host.close()
  }
})

let sockets = 0
async function open(): Promise<{ host: ModuleHost; client: ModuleHostClient; events: Event[] }> {
  sockets += 1
  const host = await openModuleHost({ socket: join(scratch, 'run', `h${sockets}.sock`), token: TOKEN })
  opened.push(host)
  const client = await connectModuleHost(host.socket!, TOKEN)
  clients.push(client)
  const events: Event[] = []
  client.on((event) => events.push(event))
  return { host, client, events }
}

async function freePort(): Promise<number> {
  return await new Promise((done) => {
    const server = createServer()
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      server.close(() => done(typeof address === 'object' && address ? address.port : 0))
    })
  })
}

async function until<T>(what: () => T | undefined | null | false, ms = 8000): Promise<T> {
  const end = Date.now() + ms
  for (;;) {
    const got = what()
    if (got) return got
    if (Date.now() > end) throw new Error('timed out')
    await Bun.sleep(20)
  }
}

async function get(port: number, path: string, ms = 1000): Promise<number> {
  try {
    return (await fetch(`http://127.0.0.1:${port}${path}`, { signal: AbortSignal.timeout(ms) })).status
  } catch {
    return 0
  }
}

/** Until something answers 200 at this port. */
async function upAt(port: number, ms = 8000): Promise<void> {
  const end = Date.now() + ms
  while ((await get(port, '/', 300)) !== 200) {
    if (Date.now() > end) throw new Error(`nothing answered at ${port}`)
    await Bun.sleep(20)
  }
}

let modules = 0
async function moduleOn(port: number, id = `kehikot.fixture${(modules += 1)}`): Promise<StartModule & { marker: string }> {
  const marker = join(scratch, `${id}.stopped`)
  return {
    id,
    entry: MODULE,
    dir: FIXTURES,
    port,
    log: join(scratch, 'logs', `${id}.log`),
    marker,
    env: {
      ...(process.env as Record<string, string>),
      FIXTURE_ID: id,
      FIXTURE_DIR: checkout,
      FIXTURE_MARKER: marker,
    },
  }
}

async function faultyOn(port: number): Promise<StartModule> {
  return { id: 'kehikot.faulty', entry: FAULTY, dir: FIXTURES, port, log: join(scratch, 'logs', 'kehikot.faulty.log'), env: {} }
}

const listening = (events: Event[], id: string) => events.find((event) => event.event === 'listening' && event.id === id)
const exit = (events: Event[], id: string) =>
  events.find((event): event is Extract<Event, { event: 'exit' }> => event.event === 'exit' && event.id === id)

describe('the control socket', () => {
  test('the token is the launch secret through HMAC "kehikot supervisor", and the socket path stays short', () => {
    expect(moduleHostToken(SECRET)).toBe(new Bun.CryptoHasher('sha256', SECRET).update('kehikot supervisor').digest('base64url'))
    expect(moduleHostSocket(4170, '/x/run')).toBe('/x/run/module-host-4170.sock')
    expect(() => moduleHostSocket(4170, `/${'d'.repeat(120)}`)).toThrow(/103/)
  })

  test("with no secret given, the token is this host start's own, and none before it holds one", () => {
    setLaunchSecret(null, false)
    try {
      expect(moduleHostToken()).toBeNull()
      setLaunchSecret(SECRET, false)
      expect(moduleHostToken()).toBe(TOKEN)
    } finally {
      setLaunchSecret(null, false)
    }
  })

  test('only this user may enter its folder or open the socket', async () => {
    const { host } = await open()
    expect(statSync(join(scratch, 'run')).mode & 0o777).toBe(0o700)
    expect(statSync(host.socket!).mode & 0o777).toBe(0o600)
  })

  test('a wrong token, no hello, or anything else first is refused and asked nothing', async () => {
    const { host } = await open()
    await expect(connectModuleHost(host.socket!, moduleHostToken('another secret'))).rejects.toBeInstanceOf(ModuleHostRefused)
    await expect(connectModuleHost(host.socket!, SECRET)).rejects.toBeInstanceOf(ModuleHostRefused)

    /* A program that skips hello and asks straight away is told "token" and closed. */
    const said = await new Promise<string>((done) => {
      const raw = connect(host.socket!)
      let got = ''
      raw.setEncoding('utf8')
      raw.on('connect', () => raw.write(`${JSON.stringify({ op: 'status', ask: 1 })}\n`))
      raw.on('data', (chunk: string) => (got += chunk))
      raw.on('close', () => done(got))
    })
    expect(JSON.parse(said)).toEqual({ refused: 'token' })
  })

  test('a second module host at the same socket is refused while the first listens', async () => {
    const { host } = await open()
    await expect(openModuleHost({ socket: host.socket!, token: TOKEN })).rejects.toThrow(/already listens/)
  })

  test('it stops only ids it started, and refuses a start it cannot run', async () => {
    const { client } = await open()
    await expect(client.stop('kehikot.never-started')).rejects.toThrow(/was not started here/)
    const bad = await moduleOn(0)
    await expect(client.start({ ...bad, entry: '/etc/passwd' })).rejects.toThrow(/inside its dir/)
  })
})

describe('modules as Workers', () => {
  test('a run() module listens, answers, logs to its own file, and its onStop runs on stop', async () => {
    const { client, events } = await open()
    const port = await freePort()
    const one = await moduleOn(port)
    const started = await client.start(one)
    expect(started).toMatchObject({ id: one.id, alive: true, port })
    await until(() => listening(events, one.id))
    expect(await get(port, '/healthz')).toBe(200)

    /* Its stdout and stderr are in its log, after a run header, and in no other module's. */
    const two = await moduleOn(await freePort())
    await client.start(two)
    await until(() => listening(events, two.id))
    const log = await until(() => {
      const text = existsSync(one.log) ? readFileSync(one.log, 'utf8') : ''
      return text.includes('on stderr') && text
    })
    expect(log).toContain('--- kehikko started this at ')
    expect(log).toContain(`hello from ${one.id} on stdout`)
    expect(log).not.toContain(two.id)
    expect(readFileSync(two.log, 'utf8')).not.toContain(one.id)

    const stopped = await client.stop(one.id, 2000)
    expect(stopped).toMatchObject({ stopped: true, terminated: false })
    expect(readFileSync(one.marker, 'utf8')).toBe(`onStop ran for ${one.id}`)
    await until(() => exit(events, one.id))
    expect(await get(port, '/healthz', 300)).toBe(0)

    /* The other was never touched. */
    expect(await get(two.port, '/healthz')).toBe(200)
    const status = await client.status()
    expect(status.find((one_) => one_.id === one.id)).toMatchObject({ alive: false, listening: port })
    expect(status.find((one_) => one_.id === two.id)).toMatchObject({ alive: true })
  }, 20000)

  test('a module that finds itself already running says leaving, and only its Worker ends', async () => {
    const { client, events } = await open()
    const port = await freePort()
    const one = await moduleOn(port)
    await client.start(one)
    await until(() => listening(events, one.id))

    await client.start({ ...one, id: 'kehikot.second-copy' })
    const left = await until(() => events.find((event) => event.event === 'leaving'))
    expect(left).toMatchObject({ id: 'kehikot.second-copy', status: 'already-running', code: 0 })
    expect(await until(() => exit(events, 'kehikot.second-copy'))).toMatchObject({ code: 0 })
    const status = await client.status()
    expect(status.find((said) => said.id === 'kehikot.second-copy')).toMatchObject({
      alive: false,
      exitCode: 0,
      leaving: { status: 'already-running', code: 0 },
    })
    expect(await get(port, '/healthz')).toBe(200)
  }, 20000)

  for (const fault of ['throw', 'exit', 'block', 'leak'] as const) {
    test(`a module that ${fault === 'leak' ? 'leaks' : fault === 'block' ? 'blocks its loop' : fault === 'exit' ? 'calls process.exit' : 'throws'} leaves the others answering`, async () => {
      const { client, events } = await open()
      const good = await moduleOn(await freePort())
      await client.start(good)
      await until(() => listening(events, good.id))
      const bad = await faultyOn(await freePort())
      await client.start(bad)
      await upAt(bad.port)
      await until(() => existsSync(bad.log) && readFileSync(bad.log, 'utf8').includes('faulty is up'))

      expect(await get(bad.port, `/${fault}`)).toBe(200)
      /* The others answer, every time, while it misbehaves. */
      for (let i = 0; i < 10; i += 1) {
        expect(await get(good.port, '/healthz', 500)).toBe(200)
        await Bun.sleep(30)
      }

      if (fault === 'throw' || fault === 'exit') {
        const ended = await until(() => exit(events, bad.id))
        expect(ended.code).toBe(fault === 'exit' ? 7 : 1)
        if (fault === 'throw') expect(readFileSync(bad.log, 'utf8')).toContain('faulty threw on purpose')
        expect(readFileSync(bad.log, 'utf8')).toContain(`exited with code ${ended.code}`)
      } else {
        /* It never answers kehikot.stop: it is terminated once the grace is over. */
        const started = Date.now()
        const stopped = await client.stop(bad.id, 300)
        expect(stopped).toMatchObject({ stopped: false, terminated: true })
        expect(Date.now() - started).toBeGreaterThanOrEqual(300)
        expect(readFileSync(bad.log, 'utf8')).toContain('did not answer a stop within 300 ms; terminated')
      }
      expect(await get(bad.port, '/', 300)).toBe(0)
      expect(await get(good.port, '/healthz')).toBe(200)

      /* And it can be started again on its own, its port free once more. */
      await client.start(bad)
      await upAt(bad.port)
    }, 20000)
  }
})

describe('the module host as a process', () => {
  test('SIGTERM stops every module gracefully, removes its socket and exits 0', async () => {
    const socket = join(scratch, 'run', 'main.sock')
    const child = spawn(process.execPath, [join(import.meta.dirname, '..', 'server', 'moduleHost', 'main.ts')], {
      env: { ...process.env, KEHIKOT_MODULE_HOST_SOCKET: socket, KEHIKOT_MODULE_HOST_TOKEN: TOKEN },
      stdio: 'ignore',
    })
    const gone = new Promise<number | null>((done) => child.on('exit', (code) => done(code)))
    try {
      await until(() => existsSync(socket))
      const client = await connectModuleHost(socket, TOKEN)
      clients.push(client)
      const events: Event[] = []
      client.on((event) => events.push(event))
      const one = await moduleOn(await freePort())
      await client.start(one)
      await until(() => listening(events, one.id))

      child.kill('SIGTERM')
      expect(await gone).toBe(0)
      expect(readFileSync(one.marker, 'utf8')).toBe(`onStop ran for ${one.id}`)
      expect(existsSync(socket)).toBe(false)
      expect(await get(one.port, '/healthz', 300)).toBe(0)
    } finally {
      if (child.exitCode === null) child.kill('SIGKILL')
    }
  }, 20000)

  test('it never starts without its socket and token', async () => {
    const child = spawn(process.execPath, [join(import.meta.dirname, '..', 'server', 'moduleHost', 'main.ts')], {
      env: { ...process.env, KEHIKOT_MODULE_HOST_SOCKET: '', KEHIKOT_MODULE_HOST_TOKEN: '' },
      stdio: 'ignore',
    })
    expect(await new Promise((done) => child.on('exit', done))).toBe(2)
  })
})
