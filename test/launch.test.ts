import { afterEach, describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { allocatorEnv } from '../server/modules/allocatorEnv.ts'
import { answered, ASK_LONGEST_MS, gone, moduleEnv, nextAsk, RUN_SCRIPT, start, startable, type Runnable } from '../server/modules/launch.ts'
import { idleGcEnv } from '../server/modules/idleGc.ts'
import { spawnModuleHost } from '../server/supervisor/shared.ts'
import type { Registration } from '../server/modules/registrations.ts'

/**
 * Whether a module can be started, and every way the answer is no.
 *
 * `start` itself spawns a process and is not exercised here — what is worth
 * testing is the gate in front of it, because every rule it enforces is a way
 * this could have become something other than "run the script the owner put in
 * the directory they named".
 */

const made: string[] = []
function dir(): string {
  const path = join(tmpdir(), `kehikko-launch-${process.pid}-${made.length}`)
  rmSync(path, { recursive: true, force: true })
  mkdirSync(path, { recursive: true })
  made.push(path)
  return path
}
afterEach(() => {
  for (const path of made.splice(0)) rmSync(path, { recursive: true, force: true })
})

const registration = (over: Partial<Registration> = {}): Registration => ({
  id: 'kehikot.thing',
  url: 'http://127.0.0.1:7999',
  file: '/somewhere/kehikot.thing.json',
  ...over,
})

describe('a module the host can start', () => {
  test('a directory with an executable run.sh in it', () => {
    const root = dir()
    writeFileSync(join(root, RUN_SCRIPT), '#!/bin/sh\necho hello\n')
    chmodSync(join(root, RUN_SCRIPT), 0o755)

    const can = startable(registration({ dir: root }))
    expect(can.ok).toBe(true)
    if (!can.ok) return
    expect(can.run.script).toBe(join(root, RUN_SCRIPT))
    expect(can.run.dir).toBe(root)
    /* The port comes from the registered url, so the module listens where the
       host will look for it rather than wherever it defaults to. */
    expect(can.run.port).toBe(7999)
    expect(can.run.command).toBe(`PORT=7999 ${join(root, RUN_SCRIPT)}`)
  })

  test('a url with no port asks for nothing and says so in the command', () => {
    const root = dir()
    writeFileSync(join(root, RUN_SCRIPT), '#!/bin/sh\n')
    chmodSync(join(root, RUN_SCRIPT), 0o755)

    const can = startable(registration({ dir: root, url: 'http://127.0.0.1' }))
    expect(can.ok).toBe(true)
    if (!can.ok) return
    expect(can.run.port).toBeNull()
    expect(can.run.command).toBe(join(root, RUN_SCRIPT))
  })
})

describe('every no is a sentence naming what to fix', () => {
  test('no registration at all', () => {
    const can = startable(null)
    expect(can.ok).toBe(false)
  })

  test('registered without a directory is not a fault', () => {
    /* The commonest case: a module somebody starts themselves. The container should
       say so rather than offering a button that cannot work. */
    const can = startable(registration())
    expect(can.ok).toBe(false)
    if (can.ok) return
    expect(can.why).toContain('no folder set')
    expect(can.why).toContain('kehikot.thing.json')
  })

  test('a relative directory is refused rather than resolved against wherever the host started', () => {
    const can = startable(registration({ dir: 'modules/thing' }))
    expect(can.ok).toBe(false)
    if (can.ok) return
    expect(can.why).toContain('full path')
  })

  test('a directory that is not there', () => {
    const can = startable(registration({ dir: join(tmpdir(), 'kehikko-not-here-at-all') }))
    expect(can.ok).toBe(false)
    if (can.ok) return
    expect(can.why).toContain('not there')
  })

  test('a directory with no run.sh', () => {
    const can = startable(registration({ dir: dir() }))
    expect(can.ok).toBe(false)
    if (can.ok) return
    expect(can.why).toContain(RUN_SCRIPT)
  })

  test('a run.sh that is not executable says which of the two it failed', () => {
    /* "No such file" and "not executable" send a person to different fixes, so
       they are different sentences. */
    const root = dir()
    writeFileSync(join(root, RUN_SCRIPT), '#!/bin/sh\n')
    chmodSync(join(root, RUN_SCRIPT), 0o644)

    const can = startable(registration({ dir: root }))
    expect(can.ok).toBe(false)
    if (can.ok) return
    expect(can.why).toContain('not executable')
    expect(can.why).toContain('chmod +x')
  })

  test('a file where the directory should be', () => {
    const root = dir()
    const file = join(root, 'a-file')
    writeFileSync(file, 'not a directory')
    const can = startable(registration({ dir: file }))
    expect(can.ok).toBe(false)
    if (can.ok) return
    expect(can.why).toContain('not a directory')
  })
})

describe('the script is one name, and it stays inside', () => {
  test('a directory that climbs out cannot reach a script above it', () => {
    /* A registration is a file somebody wrote, so this is not defence against
       an attacker so much as against a path that quietly means something else.
       `resolve` collapses the `..` before anything is run, and what is checked
       is the collapsed path. */
    const root = dir()
    const climbing = join(root, 'inner', '..', '..')
    const can = startable(registration({ dir: climbing }))
    if (can.ok) {
      /* If it resolves to a real directory with a run.sh, the script must still
         be the one inside THAT directory and nowhere else. */
      expect(can.run.script).toBe(join(can.run.dir, RUN_SCRIPT))
      expect(can.run.script.startsWith(can.run.dir)).toBe(true)
    } else {
      expect(can.why.length).toBeGreaterThan(0)
    }
  })

  test('the script name is not something a registration can choose', () => {
    /* There is no field for it. A registration names a directory; the host
       names the script. That is what keeps a registration from becoming a
       place to write a command line. */
    const root = dir()
    writeFileSync(join(root, RUN_SCRIPT), '#!/bin/sh\n')
    chmodSync(join(root, RUN_SCRIPT), 0o755)
    const can = startable(
      registration({ dir: root, ...({ run: 'anything-else.sh', script: '/bin/sh' } as object) }),
    )
    expect(can.ok).toBe(true)
    if (!can.ok) return
    expect(can.run.script).toBe(join(root, RUN_SCRIPT))
  })
})

describe('what a module the host started is given', () => {
  test("the host's own environment, and the port it is registered on", async () => {
    /*
     * The one test in this file that runs a process, and it earns it.
     *
     * Every module in this workspace decides who may frame it from
     * `KEHIKOT_ORIGINS` (older ones the single `KEHIKOT_ORIGIN`),
     * defaulting to the browser's origin. The desktop shell's
     * window is `tauri://localhost` and it sets that variable on the host it
     * launches — so a module the host starts is framed correctly only if this
     * spawn passes the environment through. Get it wrong and the failure is a
     * blank container and one line in a console nobody has open, which is
     * exactly the kind of thing worth holding still.
     */
    const root = dir()
    const wrote = join(root, 'env.txt')
    /* Written aside and renamed into place, so `env.txt` exists only once it holds every line: `>` alone
       creates it empty first, and a poll that lands between the two reads no list. */
    writeFileSync(
      join(root, RUN_SCRIPT),
      `#!/bin/sh\nprintf '%s\\n%s\\n%s\\n%s' "\${KEHIKOT_ORIGIN:-none}" "\${KEHIKOT_ORIGINS:-none}" "\${PORT:-none}" "\${BUN_GC_TIMER_DISABLE:-none}" > "${wrote}.part" && mv "${wrote}.part" "${wrote}"\n`,
    )
    chmodSync(join(root, RUN_SCRIPT), 0o755)

    const before = { kehikot: process.env.KEHIKOT_ORIGIN, origins: process.env.KEHIKOT_ORIGINS }
    delete process.env.KEHIKOT_ORIGINS
    process.env.KEHIKOT_ORIGIN = 'tauri://localhost'
    try {
      const can = startable(registration({ dir: root }))
      expect(can.ok).toBe(true)
      if (!can.ok) return
      expect(start(can.run).ok).toBe(true)

      for (let waited = 0; waited < 60 && !existsSync(wrote); waited += 1) {
        await new Promise((wake) => setTimeout(wake, 50))
      }
      /* Both current names carry the one list, the shell's origin first: every
         module puts whichever it reads straight into `frame-ancestors`. */
      const [kehikot, list, port, gcTimer] = readFileSync(wrote, 'utf8').split('\n')
      expect(list!.split(' ')[0]).toBe('tauri://localhost')
      expect(list!.split(' ')).toContain('http://127.0.0.1:4181')
      expect(list!.split(' ')).toContain('http://127.0.0.1:4170')
      expect(kehikot).toBe(list)
      expect(port).toBe('7999')
      /* Bun's idle garbage-collection timer off: an idle module sleeps (`idleGcEnv`). */
      expect(gcTimer).toBe(process.env.BUN_GC_TIMER_DISABLE ?? '1')
    } finally {
      if (before.kehikot === undefined) delete process.env.KEHIKOT_ORIGIN
      else process.env.KEHIKOT_ORIGIN = before.kehikot
      if (before.origins === undefined) delete process.env.KEHIKOT_ORIGINS
      else process.env.KEHIKOT_ORIGINS = before.origins
    }
  })
})

/*
 * Waiting for a started module asks its manifest at widening intervals (`nextAsk`): Monitor's
 * record showed a module that took five and a half seconds to start asked twenty-nine times at a
 * flat 300 ms, nearly all of them refused, for every module of a restart round.
 */
describe('waiting for a module to answer', () => {
  test('the asks widen from 300 ms to one a second', () => {
    const waits = [300]
    while (waits.length < 8) waits.push(nextAsk(waits.at(-1)!))
    expect(waits).toEqual([300, 450, 675, 1000, 1000, 1000, 1000, 1000])
    expect(ASK_LONGEST_MS).toBe(1000)
  })

  test('a module that takes three seconds to come up is asked a handful of times, and seen', async () => {
    const began = Date.now()
    let asks = 0
    const server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch() {
        asks += 1
        return Date.now() - began < 3_000 ? new Response('starting', { status: 503 }) : Response.json({ ok: true })
      },
    })
    try {
      expect(await answered(`http://127.0.0.1:${server.port}`, '/.well-known/kehikot-module.json', 10_000)).toBe(true)
      /* At a flat 300 ms this was eleven. */
      expect(asks).toBeLessThanOrEqual(7)
      expect(Date.now() - began).toBeLessThan(4_200)
    } finally {
      server.stop(true)
    }
  }, 15_000)
})

describe('waiting for a module to let go of its port', () => {
  test('a server that takes the connection and does not answer is still there; one that refuses it is gone', async () => {
    let connections = 0
    const server = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { open: () => void connections++, data() {} } })
    const origin = `http://127.0.0.1:${server.port}`
    let said: boolean | null = null
    const waiting = gone(origin, '/.well-known/kehikot-module.json').then((is) => (said = is))
    await Bun.sleep(1200)
    expect(connections).toBeGreaterThan(0)
    expect(said).toBeNull()
    server.stop(true)
    expect(await waiting).toBe(true)
  })
})

describe('a module is told which host started it (KEHIKOT_HOST, protocol 2.95.0)', () => {
  test('this host, over anything inherited or registered', async () => {
    const { mkdtempSync, writeFileSync, chmodSync, readFileSync, existsSync } = await import('node:fs')
    const { join } = await import('node:path')
    const { tmpdir } = await import('node:os')
    const { setHostOrigin, start, HOST_ENV, hostEnv } = await import('../server/modules/launch.ts')
    const dir = mkdtempSync(join(tmpdir(), 'host-env-'))
    const out = join(dir, 'said')
    const script = join(dir, 'run.sh')
    /* Written aside and renamed into place: `> "$out"` alone creates the file empty before printf
       fills it, and a poll that lands between the two read "" — the flake this once was on CI. A
       rename is atomic, so `out` exists only once it holds the whole value. */
    writeFileSync(script, `#!/bin/sh\nprintf '%s' "$KEHIKOT_HOST" > "${out}.part" && mv "${out}.part" "${out}"\n`)
    chmodSync(script, 0o755)
    const before = process.env[HOST_ENV]
    process.env[HOST_ENV] = 'http://127.0.0.1:47700'
    try {
      setHostOrigin('http://127.0.0.1:4170')
      const started = start({ dir, script, port: null, url: 'http://127.0.0.1:1', command: 'run.sh', env: { [HOST_ENV]: 'http://127.0.0.1:47701' } })
      expect(started.ok).toBe(true)
      const until = Date.now() + 5000
      while (!existsSync(out) && Date.now() < until) await new Promise((wake) => setTimeout(wake, 20))
      expect(readFileSync(out, 'utf8')).toBe('http://127.0.0.1:4170')
      expect(hostEnv(null)).toEqual({})
    } finally {
      if (before === undefined) process.env[HOST_ENV] = ''
      else process.env[HOST_ENV] = before
    }
  })
})

describe('Bun’s idle clock in a module the host starts', () => {
  test('off, unless the host was given a value of its own', () => {
    expect(idleGcEnv({})).toEqual({ BUN_GC_TIMER_DISABLE: '1' })
    expect(idleGcEnv({ BUN_GC_TIMER_DISABLE: '0' })).toEqual({ BUN_GC_TIMER_DISABLE: '0' })
  })
  test('set before what a registration says, so a module can say otherwise', () => {
    const source = readFileSync(join(import.meta.dir, '..', 'server', 'modules', 'launch.ts'), 'utf8')
    expect(source.indexOf('...idleGcEnv()')).toBeGreaterThan(-1)
    expect(source.indexOf('...idleGcEnv()')).toBeLessThan(source.indexOf('...(run.env ?? {}),'))
  })
})

describe('the allocator thread', () => {
  test('off in the module host, unless this host was given a value of its own; nothing else inherits the variable', async () => {
    expect(allocatorEnv(undefined)).toEqual({ MIMALLOC_SCAVENGER: '0' })
    expect(allocatorEnv('1')).toEqual({ MIMALLOC_SCAVENGER: '1' })
    expect(process.env.MIMALLOC_SCAVENGER).toBeUndefined()
    expect(moduleEnv({ id: 'kehikot.x', script: '/bin/sh', dir: tmpdir(), port: null } as unknown as Runnable, 'token')).not.toHaveProperty('MIMALLOC_SCAVENGER')
    const started = spawnModuleHost({ id: 'kehikot.module-host', script: '/bin/sh', args: ['-c', 'echo "scavenger=$MIMALLOC_SCAVENGER"'], dir: tmpdir(), port: null } as unknown as Runnable, () => {})
    if (!started.ok) throw new Error(started.why)
    let said = ''
    for await (const chunk of started.input) said += String(chunk)
    expect(said.trim()).toBe(`scavenger=${allocatorEnv().MIMALLOC_SCAVENGER}`)
  })
})
