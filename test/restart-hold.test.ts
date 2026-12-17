import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { RESTART_REASON_ENV, RESTART_VERSION_ENV, WORK_QUEUE } from 'kehikot-module-protocol'

import { BOOT_WINDOW_MS, HOLD_CHECK_MS, HOLD_GAP_MS, holdTick, HOLD_GRACE_MS, HOLD_LOOK_MS, overSaid, REASON_FRESH_MS, RestartEnv, RestartHold, takeRestartReason, writeRestartReason, type HolderSeen, type QueueProvider } from '../server/modules/restartHold.ts'
import { holderLook, type HolderDeps } from '../server/modules/restartHolder.ts'
import { restartDesk } from '../server/modules/restartRoutes.ts'
import { askRestart, heldSaid, restartState } from '../src/host/restartQueue.ts'

/* Protocol 2.110.0: why a module was started again, and an app restart held behind queued work. */

describe('the reason the last host saved', () => {
  test('read once by the next host, when fresh', () => {
    const db = new Database(':memory:')
    writeRestartReason(db, { reason: 'app-update', version: '0.7.36' }, 1_000)
    expect(takeRestartReason(db, 2_000)).toEqual({ reason: 'app-update', version: '0.7.36' })
    expect(takeRestartReason(db, 3_000)).toBeNull()
  })
  test('a stale one, or one from the future, is no reason', () => {
    const db = new Database(':memory:')
    writeRestartReason(db, { reason: 'app-restart', version: null }, 1_000)
    expect(takeRestartReason(db, 1_000 + REASON_FRESH_MS + 1)).toBeNull()
    writeRestartReason(db, { reason: 'app-restart', version: null }, 5_000)
    expect(takeRestartReason(db, 1_000)).toBeNull()
  })
})

describe('what a module is told at its start', () => {
  test('the app’s reason, for modules started in the first minutes', () => {
    let now = 0
    const env = new RestartEnv({ reason: 'app-update', version: '0.7.36' }, 0, () => now)
    expect(env.envFor('kehikot.claude')).toEqual({ [RESTART_REASON_ENV]: 'app-update', [RESTART_VERSION_ENV]: '0.7.36' })
    now = BOOT_WINDOW_MS + 1
    expect(env.envFor('kehikot.claude')).toEqual({})
  })
  test('this host’s own update or restart of one module, for its next start only', () => {
    const env = new RestartEnv(null, 0, () => 0)
    env.note('kehikot.codex', 'module-update')
    expect(env.envFor('kehikot.claude')).toEqual({})
    expect(env.envFor('kehikot.codex')).toEqual({ [RESTART_REASON_ENV]: 'module-update' })
    expect(env.envFor('kehikot.codex')).toEqual({})
  })
})

describe('holding a restart behind queued work', () => {
  const queue = { module: 'kehikot.queue', name: 'Queue', descriptor: { name: 'Queue', run: { test: 'q run -- {command}' }, hold: '/api/hold' } }
  const TOKEN = 'abcdefghij0123456789'
  const hold = (answer: unknown, providers: QueueProvider[] = [queue]) => {
    const calls: unknown[] = []
    const h = new RestartHold({ providers: () => providers, call: async (module, path, body) => (calls.push({ module, path, body }), answer), token: () => TOKEN, clock: () => 7 })
    return { h, calls }
  }

  test('held by the work queue that says hold: it waits, and only that queue’s token lets it go', async () => {
    const { h, calls } = hold({ held: true, ahead: 2 })
    const asked = await h.ask({ reason: 'app-update', version: '0.7.36', label: 'Restart Kehikot to update to 0.7.36' })
    expect(asked).toEqual({ held: true, restart: { reason: 'app-update', version: '0.7.36', by: 'Queue', ahead: 2, at: 7 } })
    expect(calls).toEqual([{ module: 'kehikot.queue', path: '/api/hold', body: { token: TOKEN, reason: 'app-update', label: 'Restart Kehikot to update to 0.7.36' } }])
    expect(h.release('kehikot.other', { token: TOKEN, go: true }).outcome).toBe('unknown')
    expect(h.release('kehikot.queue', { token: 'zyxwvutsrq9876543210', go: true }).outcome).toBe('unknown')
    expect(h.release('kehikot.queue', { token: TOKEN, go: true })).toEqual({ outcome: 'restarting', why: '', restart: { reason: 'app-update', version: '0.7.36' } })
    expect(h.state()).toBeNull()
  })

  test('cancelled in the queue: let go, no restart', async () => {
    const { h } = hold({ held: true, ahead: 1 })
    await h.ask({ reason: 'app-update', version: null, label: 'Restart Kehikot' })
    expect(h.release('kehikot.queue', { token: TOKEN, go: false })).toEqual({ outcome: 'cancelled', why: '' })
    expect(h.release('kehikot.queue', { token: TOKEN, go: true }).outcome).toBe('unknown')
  })

  test('not held — go now — with no queue that holds, nothing ahead, or a queue that cannot be asked', async () => {
    expect(await hold({ held: true, ahead: 1 }, []).h.ask({ reason: 'app-update', version: null, label: 'x' })).toEqual({ held: false, why: null })
    const noHold = { ...queue, descriptor: { name: 'Queue', run: { test: 'q run -- {command}' } } }
    expect(await hold({ held: true, ahead: 1 }, [noHold]).h.ask({ reason: 'app-update', version: null, label: 'x' })).toEqual({ held: false, why: null })
    expect(await hold({ held: false, ahead: 0 }).h.ask({ reason: 'app-update', version: null, label: 'x' })).toEqual({ held: false, why: null })
    const failing = new RestartHold({ providers: () => [queue], call: async () => Promise.reject(new Error('it did not answer within 3 s')) })
    const said = await failing.ask({ reason: 'app-update', version: null, label: 'x' })
    expect(said.held).toBe(false)
    expect((said as { why: string }).why).toContain('Queue could not be asked')
  })

  test('Restart now lets the hold go', async () => {
    const { h } = hold({ held: true, ahead: 3 })
    await h.ask({ reason: 'app-update', version: '1.0.0', label: 'x' })
    expect(h.drop()?.version).toBe('1.0.0')
    expect(h.release('kehikot.queue', { token: TOKEN, go: true }).outcome).toBe('unknown')
  })

  test('two that hold: the first by module id is asked, whatever order they are read in, and only it', async () => {
    const other = { ...queue, module: 'kehikot.a-other', name: 'Other' }
    const noHold = { module: 'kehikot.a', name: 'None', descriptor: { name: 'None', run: { test: 'n -- {command}' } } }
    for (const providers of [[queue, other, noHold], [noHold, other, queue]]) {
      const { h, calls } = hold({ held: true, ahead: 1 }, providers)
      expect(await h.ask({ reason: 'app-update', version: null, label: 'x' })).toMatchObject({ held: true, restart: { by: 'Other' } })
      expect(calls).toMatchObject([{ module: 'kehikot.a-other' }])
      expect(h.holder()).toBe('kehikot.a-other')
      expect(h.release('kehikot.queue', { token: TOKEN, go: true }).outcome).toBe('unknown')
    }
  })

  test('the work queue is found by its service, never by a name', () => {
    expect(WORK_QUEUE).toBe('work.queue')
  })
})

describe('a hold whose holder is gone', () => {
  const TOKEN = 'abcdefghij0123456789'
  const provider = (module: string, name: string): QueueProvider => ({ module, name, descriptor: { name, run: { test: 'q -- {command}' }, hold: '/api/hold' } })
  const BOOT = 1_000_000
  let now = 0
  let seen: HolderSeen = 'answers'
  let looked: string[] = []
  let asked: string[] = []

  /** A host past its first minutes, with a restart held by the first of `providers`. */
  async function held(providers = [provider('kehikot.queue', 'Queue')], startedAgo = BOOT_WINDOW_MS + 1) {
    now = BOOT + startedAgo
    seen = 'answers'
    looked = []
    asked = []
    const h = new RestartHold({
      providers: () => providers,
      call: async (module) => (asked.push(module), { held: true, ahead: 2 }),
      look: async (module) => (looked.push(module), seen),
      bootAt: BOOT,
      clock: () => now,
      token: () => TOKEN,
    })
    await h.ask({ reason: 'app-update', version: '0.7.36', label: 'x' })
    return h
  }
  /** Look every `HOLD_CHECK_MS` for `ms`, as the timer does: what came of it, and how long it took. */
  async function watch(h: RestartHold, ms: number) {
    for (let at = 0; at <= ms; at += HOLD_CHECK_MS) {
      const over = await h.check()
      if (over) return { over, at }
      now += HOLD_CHECK_MS
    }
    return null
  }
  const GOES = { reason: 'app-update' as const, version: '0.7.36' }

  for (const [gone, why] of [['stopped', 'Queue stopped'], ['uninstalled', 'Queue was uninstalled'], ['withdrawn', 'Queue no longer holds restarts']] as const) {
    test(`${gone}: let go at the first check, the restart goes, and why is said`, async () => {
      const h = await held()
      seen = gone
      const over = await h.check()
      expect(over).toEqual({ restart: GOES, why })
      expect(overSaid(over!)).toBe(`${why}, so the restart goes now.`)
      expect(h.state()).toBeNull()
      expect(h.holder()).toBeNull()
    })
  }

  test('it goes once: no second check, no late release, nothing left for Restart now', async () => {
    const h = await held()
    seen = 'stopped'
    expect(await h.check()).not.toBeNull()
    expect(await h.check()).toBeNull()
    expect(h.release('kehikot.queue', { token: TOKEN, go: true }).outcome).toBe('unknown')
    expect(h.release('kehikot.queue', { token: TOKEN, go: false }).outcome).toBe('unknown')
    expect(h.drop()).toBeNull()
  })

  test('not answering: only after the whole grace without one answer', async () => {
    const h = await held()
    seen = 'silent'
    expect(await watch(h, HOLD_GRACE_MS * 2)).toEqual({ over: { restart: GOES, why: 'Queue does not answer' }, at: HOLD_GRACE_MS })
  })

  test('one answer in between starts the count again', async () => {
    const h = await held()
    seen = 'silent'
    expect(await watch(h, HOLD_GRACE_MS - HOLD_CHECK_MS)).toBeNull()
    seen = 'answers'
    expect(await h.check()).toBeNull()
    now += HOLD_CHECK_MS
    seen = 'silent'
    expect((await watch(h, HOLD_GRACE_MS * 2))?.at).toBe(HOLD_GRACE_MS)
  })

  test('its own restart, update or install in hand counts for nothing, and starts the count again', async () => {
    const h = await held()
    seen = 'in-hand'
    expect(await watch(h, HOLD_GRACE_MS * 20)).toBeNull()
    seen = 'silent'
    expect(await watch(h, HOLD_GRACE_MS - HOLD_CHECK_MS)).toBeNull()
    seen = 'in-hand'
    expect(await h.check()).toBeNull()
    now += HOLD_CHECK_MS
    seen = 'silent'
    expect((await watch(h, HOLD_GRACE_MS * 2))?.at).toBe(HOLD_GRACE_MS)
  })

  test('a computer that slept: two looks far apart are not one run of no answers', async () => {
    const h = await held()
    seen = 'silent'
    expect(await h.check()).toBeNull()
    now += 8 * 60 * 60_000
    expect(await h.check()).toBeNull()
    now += HOLD_GAP_MS + 1
    expect((await watch(h, HOLD_GRACE_MS * 2))?.at).toBe(HOLD_GRACE_MS)
  })

  test('a slow look is still one run: the gap is longer than a check and a look that timed out', () => {
    expect(HOLD_GAP_MS).toBeGreaterThan(HOLD_CHECK_MS + HOLD_LOOK_MS)
    expect(HOLD_GRACE_MS / HOLD_GAP_MS).toBeGreaterThanOrEqual(2)
  })

  test('the host’s first minutes: not answering counts for nothing, stopped still does', async () => {
    const h = await held(undefined, 0)
    seen = 'silent'
    const got = await watch(h, BOOT_WINDOW_MS * 2)
    expect(got!.at).toBeGreaterThan(BOOT_WINDOW_MS + HOLD_GRACE_MS - 1)
    const again = await held(undefined, 0)
    seen = 'stopped'
    expect(await again.check()).not.toBeNull()
  })

  test('a holder that answers is never let go of by age', async () => {
    const h = await held()
    expect(await watch(h, 24 * 60 * 60_000)).toBeNull()
    expect(h.state()).not.toBeNull()
  })

  test('a person who cancelled, or went past it, while the holder was looked at: the check ends nothing', async () => {
    for (const act of ['cancel', 'now', 'again'] as const) {
      now = BOOT + BOOT_WINDOW_MS + 1
      let answer = (_: HolderSeen): void => {}
      let n = 0
      const h = new RestartHold({
        providers: () => [provider('kehikot.queue', 'Queue')],
        call: async () => ({ held: true, ahead: 1 }),
        look: () => new Promise((done) => (answer = done)),
        clock: () => now,
        token: () => `${TOKEN}${n++}`,
      })
      await h.ask({ ...GOES, label: 'x' })
      const checking = h.check()
      if (act === 'cancel') expect(h.release('kehikot.queue', { token: `${TOKEN}0`, go: false }).outcome).toBe('cancelled')
      if (act === 'now') h.drop()
      if (act === 'again') await h.ask({ ...GOES, label: 'x' })
      answer('stopped')
      expect(await checking).toBeNull()
      expect(h.state() !== null).toBe(act === 'again')
    }
  })

  test('two looks never run at once', async () => {
    let looks = 0
    let answer = (_: HolderSeen): void => {}
    const h = new RestartHold({ providers: () => [provider('kehikot.queue', 'Queue')], call: async () => ({ held: true, ahead: 1 }), look: () => (looks++, new Promise((done) => (answer = done))) })
    await h.ask({ ...GOES, label: 'x' })
    const first = h.check()
    expect(await h.check()).toBeNull()
    expect(looks).toBe(1)
    answer('stopped')
    expect(await first).not.toBeNull()
  })

  test('the first of two stops: the restart goes, and the second is never asked', async () => {
    const h = await held([provider('kehikot.b', 'Second'), provider('kehikot.a', 'First')])
    seen = 'stopped'
    expect(await h.check()).toEqual({ restart: GOES, why: 'First stopped' })
    expect(asked).toEqual(['kehikot.a'])
    expect(looked).toEqual(['kehikot.a'])
    expect(h.state()).toBeNull()
  })

  test('nothing held: nothing is looked at', async () => {
    const h = await held()
    h.drop()
    expect(await h.check()).toBeNull()
    expect(looked).toEqual([])
  })

  test('a restart that could not go says so', () => {
    expect(overSaid({ restart: GOES, why: 'Queue stopped' }, 'Quit and reopen it yourself.')).toBe('Queue stopped, so the restart it held was let go, but Kehikot did not restart. Quit and reopen it yourself.')
  })
})

describe('what the host sees of the holder', () => {
  const Q = 'kehikot.queue'
  const ready = (services: Record<string, unknown>) => ({ condition: 'ready', module: { services } }) as never
  const holding = ready({ [WORK_QUEUE]: { name: 'Queue', run: { test: 'q -- {command}' }, hold: '/api/hold' } })
  const silent = { condition: 'silent' } as never
  const see = (over: Partial<HolderDeps>) =>
    holderLook({ inHand: () => false, stopped: () => false, uninstalled: () => false, registration: async () => ({ id: Q, url: 'http://127.0.0.1:1' }) as never, look: async () => holding, ...over })(Q)

  test('answering as itself it is there, whatever the host states', async () => {
    expect(await see({})).toBe('answers')
    expect(await see({ stopped: () => true, uninstalled: () => true })).toBe('answers')
  })
  test('in hand before the look, or taken in hand during it', async () => {
    expect(await see({ inHand: () => true, look: async () => Promise.reject(new Error('looked')) })).toBe('in-hand')
    let n = 0
    expect(await see({ inHand: () => n++ > 0, look: async () => silent, stopped: () => true })).toBe('in-hand')
  })
  test('nothing answers as it: stopped when the host states so, else silent', async () => {
    expect(await see({ look: async () => silent })).toBe('silent')
    expect(await see({ look: async () => Promise.reject(new Error('refused')) })).toBe('silent')
    expect(await see({ look: async () => silent, stopped: () => true })).toBe('stopped')
    expect(await see({ look: async () => ({ condition: 'incompatible' }) as never })).toBe('silent')
  })
  test('no registration: uninstalled when the host’s record says so; one that is only not there has the grace', async () => {
    expect(await see({ registration: async () => null, uninstalled: () => true })).toBe('uninstalled')
    expect(await see({ registration: async () => null })).toBe('silent')
  })
  test('it answers and no longer provides the service, or no longer holds', async () => {
    expect(await see({ look: async () => ready({}) })).toBe('withdrawn')
    expect(await see({ look: async () => ready({ [WORK_QUEUE]: { name: 'Queue', run: { test: 'q -- {command}' } } }) })).toBe('withdrawn')
  })
})

describe('the host’s wiring', () => {
  const source = readFileSync(join(import.meta.dir, '..', 'server', 'server.ts'), 'utf8')
  /* The supervisor's wiring, the restart hold among it, is `supervisorWiring.ts`. */
  const wiring = readFileSync(join(import.meta.dir, '..', 'server', 'supervisorWiring.ts'), 'utf8')
  const between = (from: string, to: string, text = source) => text.slice(text.indexOf(from), text.indexOf(to, text.indexOf(from)))
  test('every way a holder is in hand, and the host’s own states of it', () => {
    expect(wiring.indexOf('new RestartHold({')).toBeGreaterThan(-1)
    const block = between('new RestartHold({', 'bootAt: restartEnv.bootAt', wiring)
    for (const part of ['moduleInFlight(id)', 'working.has(id)', 'jobSteps.get(id)?.ended === false', 'stoppedByPerson.has(id) || failures.has(id)', 'uninstalledModules(db, new Set(), 0)', 'HOLD_LOOK_MS']) expect(block).toContain(part)
  })
  test('a holder is needed while it holds, so the host does not stop it for being idle', () => {
    expect(wiring.indexOf('function wantedNow(')).toBeGreaterThan(-1)
    expect(between('function wantedNow(', '\n  }\n', wiring)).toContain('out.needed.add(holder)')
  })
  test('looked over on a clock armed by the news that a hold moved, only while one is held', () => {
    const block = between('const holdClock = armedClock({', '\n})\n')
    expect(block).toContain('everyMs: HOLD_CHECK_MS')
    expect(block).toContain('wanted: () => restartHold.holder() !== null')
    expect(block).toMatch(/tick: \(\) => holdTick\(restartHold, \(\) => void because\('[^']+', restartHoldOver\)\.catch\(\(\) => undefined\)\)/)
    expect(source).toContain("if ('restart' in news) holdClock.arm()")
  })
})

describe('the routes', () => {
  const asking = async (routes: ReturnType<typeof restartDesk>, path: string) => {
    const url = new URL(`http://127.0.0.1${path}`)
    return (await routes.route(new Request(url, { method: 'POST', body: JSON.stringify({ reason: 'app-update', version: '0.7.36' }) }), url))!.json()
  }
  const desk = (asked: { held: false; why: string | null }) => {
    const did: string[] = []
    const routes = restartDesk({
      db: new Database(':memory:'),
      restartFile: null,
      restartHold: { ask: async () => asked, drop: () => (did.push('drop'), null), state: () => null },
      restartChanged: () => did.push('changed'),
      restartFor: () => (did.push('restart'), { ok: true, page: true }),
      takeRestartGo: () => (did.push('take'), null),
    })
    return { routes, did }
  }
  test('Restart now takes an update let go and not yet read: one restart', async () => {
    const { routes, did } = desk({ held: false, why: null })
    await asking(routes, '/host/restart/now')
    expect(did).toEqual(['drop', 'take', 'restart', 'changed'])
  })
  test('not held, so it goes: an earlier one still held is let go', async () => {
    const { routes, did } = desk({ held: false, why: null })
    expect(await asking(routes, '/host/restart/queue')).toMatchObject({ held: false, page: true })
    expect(did).toEqual(['restart', 'drop'])
  })
})

describe('the page', () => {
  const answering = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch
  test('a hold is said; anything else is go now', async () => {
    const restart = { reason: 'app-update' as const, version: '0.7.36', by: 'Queue', ahead: 2, at: 1 }
    expect(await askRestart('0.7.36', answering(200, { held: true, restart }))).toEqual({ held: true, restart })
    expect(await askRestart('0.7.36', answering(200, { held: false, page: true }))).toEqual({ held: false })
    expect(await askRestart('0.7.36', answering(404, {}))).toEqual({ held: false })
    expect(await askRestart('0.7.36', (async () => Promise.reject(new Error('down'))) as unknown as typeof fetch)).toEqual({ held: false })
  })
  test('the state says what is held and whether to apply now', async () => {
    expect(await restartState(answering(200, { held: null, go: { version: '0.7.36' } }))).toEqual({ held: null, go: true })
    expect(await restartState(answering(200, { held: null, go: null }))).toEqual({ held: null, go: false })
  })
  test('the words', () => {
    expect(heldSaid({ reason: 'app-update', version: null, by: 'Queue', ahead: 2, at: 0 })).toBe('Waiting in Queue: restarts when the 2 runs ahead finish.')
    expect(heldSaid({ reason: 'app-update', version: null, by: 'Queue', ahead: 1, at: 0 })).toBe('Waiting in Queue: restarts when the run ahead finishes.')
  })
})

describe('the hold’s clock, idle', () => {
  test('with no restart held a tick looks at nothing, so it gives no reason and wakes nothing', () => {
    let looked = 0
    holdTick({ holder: () => null }, () => (looked += 1))
    expect(looked).toBe(0)
  })
  test('with one held, every tick looks the hold over', () => {
    let looked = 0
    holdTick({ holder: () => 'kehikot.queue' }, () => (looked += 1))
    holdTick({ holder: () => 'kehikot.queue' }, () => (looked += 1))
    expect(looked).toBe(2)
  })
  test('the host’s clock goes through it: no `because` on a tick with nothing held', () => {
    const source = readFileSync(join(import.meta.dir, '..', 'server', 'server.ts'), 'utf8')
    const line = source.split('\n').find((one) => one.includes('is the holder of a held restart still there')) ?? ''
    expect(line).toContain('holdTick(restartHold, () =>')
    expect(line.indexOf('holdTick(')).toBeLessThan(line.indexOf('because('))
  })
})
