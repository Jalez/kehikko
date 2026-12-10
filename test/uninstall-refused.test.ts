import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Inbox } from '../server/inbox/inbox.ts'
import { inboxDesk } from '../server/inbox/inboxRoutes.ts'
import { retiredOffer, RETIRED_INBOX_MODULE, RETIRED_ITEM } from '../server/modules/retired.ts'
import { systemProcesses, type Processes } from '../server/modules/takeover.ts'
import { uninstallDesk, type UninstallOutcome } from '../server/modules/uninstall.ts'
import { refusedStop, stopAnswerer, whoAnswers, type Answerer } from '../server/modules/whoAnswers.ts'
import { open } from '../server/projects/canvases.ts'
import { addProject } from '../server/projects/projects.ts'

/**
 * Jalez/kehikko#693: an Uninstall refused because the module runs as somebody's own process says why where the
 * person pressed, names the process, offers a confirmed Stop of that one pid, and does not raise the question again
 * until the cause is gone. Every refusal is logged like a success.
 */

const GONE = { id: 'kehikot.gone', name: 'Gone' }
const DIR = '/work/kehikko-gone'
const WHO: Answerer = { pid: 4242, port: 21359, command: 'node vite --force', cwd: DIR, inDir: true }
const REFUSED = `Gone answers at http://127.0.0.1:21359 and Kehikot did not start it: it is process 4242 (node vite --force), running from ${DIR}. Stop it there, then press Uninstall again. Nothing was removed.`

describe('the retired offer, when its Uninstall is refused', () => {
  let db: Database
  let folder: string
  let project: number
  let inbox: Inbox
  let registered: Set<string>
  let answering: boolean | null
  let refuse: boolean
  let uninstalls: string[]
  let stops: Array<[string, number]>
  let stopFails: string | null
  let told: string[]
  let logged: string[]
  let offer: ReturnType<typeof retiredOffer>
  let desk: ReturnType<typeof inboxDesk>

  beforeEach(() => {
    db = open(':memory:')
    folder = mkdtempSync(join(tmpdir(), 'kehikko-693-'))
    const added = addProject(db, folder, 'p')
    if (!added.ok) throw new Error(added.why)
    project = added.project.id
    inbox = new Inbox(db)
    registered = new Set([GONE.id])
    answering = true
    refuse = true
    uninstalls = []
    stops = []
    stopFails = null
    told = []
    logged = []
    offer = retiredOffer({
      inbox,
      where: () => [project],
      changed: () => undefined,
      still: async () => (registered.has(GONE.id) ? [GONE] : []),
      uninstall: async (id): Promise<UninstallOutcome> => {
        uninstalls.push(id)
        if (refuse) return { ok: false, why: REFUSED, status: 409, answerer: WHO }
        registered.delete(id)
        return { ok: true, id, name: 'Gone', removed: [], left: [], freed: 0, said: 'Gone is uninstalled.' }
      },
      tell: (line) => void told.push(line),
      answers: () => answering,
      stopProcess: async (id, pid) => {
        stops.push([id, pid])
        if (stopFails) return { ok: false, why: stopFails }
        refuse = false
        return { ok: true, killed: false }
      },
      log: (line) => void logged.push(line),
    })
    desk = inboxDesk({
      inbox,
      pathOf: (id) => (id === project ? folder : undefined),
      changed: () => undefined,
      hostAnswer: (_project, entry, text) => (entry.module === RETIRED_INBOX_MODULE && entry.id === RETIRED_ITEM ? offer.answer(text) : null),
    })
  })
  afterEach(() => {
    db.close()
    rmSync(folder, { recursive: true, force: true })
  })

  const item = () => inbox.open(project).filter((one) => one.module === RETIRED_INBOX_MODULE)
  const press = async (choice: string) => {
    const at = item()[0]!.question!.choices.indexOf(choice)
    expect(at).toBeGreaterThanOrEqual(0)
    const url = new URL('/host/inbox/answer', 'http://127.0.0.1:4180')
    const body = { project, module: RETIRED_INBOX_MODULE, item: RETIRED_ITEM, choice: at, pressed: true }
    const response = await desk.route(new Request(url, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }), url)
    return { status: response!.status, body: (await response!.json()) as Record<string, unknown> }
  }

  test('the refusal takes the question’s place, says why and names the process; the question is not raised again', async () => {
    await offer.offer()
    expect(item()[0]!.label).toBe('Gone is retired and still installed. Uninstall it?')
    expect((await press('Uninstall it')).status).toBe(200)
    expect(item()).toHaveLength(1)
    expect(item()[0]!.label).toBe('Gone was not uninstalled')
    expect(item()[0]!.question!.text).toContain('process 4242 (node vite --force), running from /work/kehikko-gone')
    expect(item()[0]!.question!.choices).toEqual(['Stop it', 'Try again', 'Not now'])
    /* No separate line about it: the item carries it. */
    expect(told).toEqual([])
    /* Sweeps while it still answers: the refusal stands. */
    await offer.offer()
    await offer.offer()
    expect(item()[0]!.label).toBe('Gone was not uninstalled')
    expect(uninstalls).toEqual([GONE.id])
  })

  test('the question comes back once the sweep sees the module no longer answer', async () => {
    await offer.offer()
    await press('Uninstall it')
    answering = false
    await offer.offer()
    expect(item()[0]!.label).toBe('Gone is retired and still installed. Uninstall it?')
    expect(item()[0]!.question!.choices).toEqual(['Uninstall it', 'Not now'])
  })

  test('Try again uninstalls again, and Not now puts it away', async () => {
    await offer.offer()
    await press('Uninstall it')
    refuse = false
    await press('Try again')
    expect(uninstalls).toEqual([GONE.id, GONE.id])
    expect(told).toEqual(['Gone is uninstalled.'])
    expect(item()).toEqual([])
  })

  test('Stop it asks to confirm by pid; the confirm stops that pid, then uninstalls', async () => {
    await offer.offer()
    await press('Uninstall it')
    await press('Stop it')
    expect(stops).toEqual([])
    expect(item()[0]!.label).toBe('Stop process 4242?')
    expect(item()[0]!.question!.choices).toEqual(['Stop process 4242', 'Cancel'])
    await press('Stop process 4242')
    expect(stops).toEqual([[GONE.id, 4242]])
    expect(uninstalls).toEqual([GONE.id, GONE.id])
    expect(item()).toEqual([])
    expect(logged.some((line) => line.includes('process 4242, answering as kehikot.gone, was stopped on a press'))).toBe(true)
  })

  test('Cancel stops nothing; a Stop the re-check refuses is said in the item and logged', async () => {
    await offer.offer()
    await press('Uninstall it')
    await press('Stop it')
    await press('Cancel')
    expect(stops).toEqual([])
    expect(item()[0]!.label).toBe('Gone was not uninstalled')
    stopFails = 'Process 5151 listens on port 21359 now, not process 4242, which you were shown. Nothing was stopped.'
    await press('Stop it')
    await press('Stop process 4242')
    expect(item()[0]!.label).toBe('Gone was not uninstalled')
    expect(item()[0]!.question!.text).toContain('not process 4242')
    expect(item()[0]!.question!.choices).toEqual(['Try again', 'Not now'])
    expect(logged.some((line) => line.includes('was not stopped on a press'))).toBe(true)
  })

  test('a process not running from the registered folder is named, and no Stop is offered', async () => {
    const elsewhere = retiredOffer({
      inbox,
      where: () => [project],
      changed: () => undefined,
      still: async () => [GONE],
      uninstall: async () => ({ ok: false, why: 'refused', status: 409, answerer: { ...WHO, cwd: '/somewhere/else', inDir: false } }),
      tell: () => undefined,
    })
    await elsewhere.offer()
    await elsewhere.answer('Uninstall it')
    expect(item()[0]!.question!.choices).toEqual(['Try again', 'Not now'])
    expect(await elsewhere.answer('Stop it')).toMatchObject({ ok: false })
  })
})

describe('an Uninstall refused is logged like one done', () => {
  test('the refusal, with its reason and who it was for, is a host log line', async () => {
    const db = open(':memory:')
    const logged: string[] = []
    const root = mkdtempSync(join(tmpdir(), 'kehikko-693-log-'))
    const desk = uninstallDesk({
      db,
      installed: join(root, 'installed'),
      versions: join(root, 'versions'),
      logs: join(root, 'logs'),
      registry: join(root, 'modules'),
      registered: async () => [{ id: GONE.id, url: 'http://127.0.0.1:21359', dir: DIR }],
      nameOf: () => 'Gone',
      projects: () => [],
      busy: () => false,
      stop: async () => ({ ok: false, why: REFUSED.replace('. Nothing was removed.', ''), answerer: WHO }),
      stopVersions: () => undefined,
      cleanUp: async () => ({ ran: false }),
      agentModule: () => false,
      registryChanged: () => undefined,
      agentTidy: async () => [],
      forgetInbox: () => undefined,
      log: (line) => void logged.push(line),
    })
    const pressed = await desk.uninstall(GONE.id)
    expect(pressed).toMatchObject({ ok: false, status: 409, answerer: WHO })
    const asked = await desk.uninstall(GONE.id, { by: 'Claude’s conversation on the person’s word' })
    expect(asked.ok).toBe(false)
    expect(logged).toEqual([`kehikko: kehikot.gone was not uninstalled on a press — ${REFUSED}`, `kehikko: kehikot.gone was not uninstalled for Claude’s conversation on the person’s word — ${REFUSED}`])
    db.close()
    rmSync(root, { recursive: true, force: true })
  })
})

/** An operating system with one listener, for the Stop's checks. */
function machine(over: { listener?: number | null; cwd?: string | null; freesOn?: NodeJS.Signals | null } = {}) {
  const m = { listener: 4242 as number | null, cwd: DIR as string | null, freesOn: 'SIGTERM' as NodeJS.Signals | null, signals: [] as Array<[number, NodeJS.Signals]>, groups: [] as number[], ...over }
  const os: Processes = {
    listenerOf: async () => m.listener,
    cwdOf: async () => m.cwd,
    groupOf: async () => 4000,
    commandOf: async () => 'node vite --force',
    signalGroup: (pgid) => void m.groups.push(pgid),
    signal: (pid, signal) => {
      m.signals.push([pid, signal])
      if (signal === m.freesOn || signal === 'SIGKILL') m.listener = null
    },
    portFree: async () => m.listener === null,
    ownGroup: async () => 500,
    sleep: async () => undefined,
  }
  return { m, os }
}

describe('the Stop press checks the pid, the registered port and the registered folder', () => {
  const registration = { url: 'http://127.0.0.1:21359', dir: DIR }

  test('the process named, with its command and folder', async () => {
    const { os } = machine()
    expect(await whoAnswers(registration, os)).toEqual(WHO)
    expect((await refusedStop('Gone', registration, os)).why).toBe(REFUSED.replace('. Nothing was removed.', ''))
  })

  test('one in another folder is named, and Kehikot says it will not stop it', async () => {
    const { os } = machine({ cwd: '/somewhere/else' })
    const said = await refusedStop('Gone', registration, os)
    expect(said.answerer?.inDir).toBe(false)
    expect(said.why).toContain('That is not Gone’s folder (/work/kehikko-gone), so Kehikot will not stop it.')
  })

  test('the pid shown, on the registered port, in the registered folder: SIGTERM to that one pid, never a group', async () => {
    const { m, os } = machine()
    expect(await stopAnswerer(registration, 4242, os)).toEqual({ ok: true, killed: false })
    expect(m.signals).toEqual([[4242, 'SIGTERM']])
    expect(m.groups).toEqual([])
  })

  test('another pid on the port now: nothing is signalled', async () => {
    const { m, os } = machine({ listener: 5151 })
    const out = await stopAnswerer(registration, 4242, os)
    expect(out).toEqual({ ok: false, why: 'Process 5151 listens on port 21359 now, not process 4242, which you were shown. Nothing was stopped.' })
    expect(m.signals).toEqual([])
  })

  test('running from another folder: nothing is signalled', async () => {
    const { m, os } = machine({ cwd: '/somewhere/else' })
    expect((await stopAnswerer(registration, 4242, os)).ok).toBe(false)
    expect(m.signals).toEqual([])
  })

  test('no registered folder or no port: nothing is signalled', async () => {
    const { m, os } = machine()
    expect((await stopAnswerer({ url: 'http://127.0.0.1:21359' }, 4242, os)).ok).toBe(false)
    expect((await stopAnswerer({ url: 'not a url', dir: DIR }, 4242, os)).ok).toBe(false)
    expect(m.signals).toEqual([])
  })

  test('SIGKILL only for that same pid still listening after SIGTERM', async () => {
    const { m, os } = machine({ freesOn: null })
    expect(await stopAnswerer(registration, 4242, os)).toEqual({ ok: true, killed: true })
    expect(m.signals).toEqual([[4242, 'SIGTERM'], [4242, 'SIGKILL']])
  })
})

const hasLsof = ['lsof', '/usr/sbin/lsof', '/usr/bin/lsof'].some((one) => spawnSync(one, ['-v'], { stdio: 'ignore' }).error === undefined)

describe('naming a real process in a scratch folder', () => {
  let scratch: string
  let child: ChildProcess | null = null

  beforeEach(() => {
    scratch = mkdtempSync(join(tmpdir(), 'kehikko-693-scratch-'))
    mkdirSync(join(scratch, 'module'), { recursive: true })
    writeFileSync(join(scratch, 'module', 'serve.ts'), 'const s = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("ok") }); console.log(s.port)\n')
  })
  afterEach(() => {
    /* Only the scratch server this test started, by its pid. */
    if (child?.pid && child.exitCode === null) child.kill('SIGKILL')
    rmSync(scratch, { recursive: true, force: true })
  })

  test.skipIf(!hasLsof)('its pid, command and folder; the Stop refuses the wrong folder and stops the right one', async () => {
    const dir = join(scratch, 'module')
    const started = spawn(process.execPath, ['serve.ts'], { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'] })
    child = started
    const port = await new Promise<number>((done) => started.stdout!.once('data', (chunk: Buffer) => done(Number(chunk.toString().trim()))))
    const registration = { url: `http://127.0.0.1:${port}`, dir }
    const who = await whoAnswers(registration, systemProcesses)
    expect(who).toMatchObject({ pid: started.pid, port, inDir: true })
    expect(who!.command).toContain('serve.ts')
    expect((await refusedStop('Scratch', registration, systemProcesses)).why).toContain(`process ${started.pid}`)
    /* The registration names another folder: nothing is stopped. */
    expect((await stopAnswerer({ ...registration, dir: scratch + '-other' }, started.pid!, systemProcesses)).ok).toBe(false)
    expect(started.exitCode).toBeNull()
    const exited = new Promise((done) => started.once('exit', done))
    expect((await stopAnswerer(registration, started.pid!, systemProcesses)).ok).toBe(true)
    await exited
  }, 20_000)
})
