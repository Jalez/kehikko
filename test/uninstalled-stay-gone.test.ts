import { afterEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { open } from '../server/projects/canvases.ts'
import { forgetFormerName } from '../server/projects/formerName.ts'
import { addProject } from '../server/projects/projects.ts'
import { Inbox } from '../server/inbox/inbox.ts'
import { inboxDesk } from '../server/inbox/inboxRoutes.ts'
import { readRetired } from '../server/modules/official.ts'
import { readRegistrations } from '../server/modules/registrations.ts'
import { retiredOffer, retiredStill, RETIRED_INBOX_MODULE, RETIRED_ITEM } from '../server/modules/retired.ts'
import { uninstallDesk } from '../server/modules/uninstall.ts'

/**
 * A module the person uninstalled stays uninstalled, and the offer to uninstall the retired ones ends
 * (issue #483): the start's migration (`server/projects/formerName.ts`) and the offer
 * (`server/modules/retired.ts`) over several runs of a host. Every location is a scratch directory,
 * HOME included; nothing here reads a real one.
 */

const RETIRED = readRetired({
  retired: [
    { id: 'kehikot.gone', name: 'Gone', says: 'Replaced.' },
    { id: 'kehikot.old', name: 'Old', says: 'Replaced.' },
  ],
})

const doomed: string[] = []
afterEach(() => {
  for (const one of doomed.splice(0)) rmSync(one, { recursive: true, force: true })
})

function machine() {
  const root = mkdtempSync(join(tmpdir(), 'kehikko-stay-gone-'))
  doomed.push(root)
  const home = join(root, 'home')
  const former = join(home, '.roadmap', 'modules')
  const registry = join(root, 'modules')
  const env = { KEHIKOT_MODULES_DIR: registry, HOME: home }
  mkdirSync(former, { recursive: true })

  const old = (name: string, body = '{"port":7860}', ext = 'json', secondsAgo = 1000) => {
    const file = join(former, `roadmap.${name}.${ext}`)
    writeFileSync(file, body)
    const at = Date.now() / 1000 - secondsAgo
    utimesSync(file, at, at)
    return file
  }
  const register = (id: string, body = '{"port":7900}') => {
    mkdirSync(registry, { recursive: true })
    writeFileSync(join(registry, `${id}.json`), body)
  }
  const unregister = (id: string) => rmSync(join(registry, `${id}.json`))
  const ids = async () => (await readRegistrations(registry)).registrations.map((one) => one.id)

  /** One run of the host: what it logged, its database, and the offer as `server.ts` wires it. */
  async function start(where: () => number[] = () => []) {
    const db = open(join(root, 'frame.sqlite'))
    const lines = forgetFormerName(db, env, () => {})
    const inbox = new Inbox(db)
    const told: number[] = []
    const uninstalling = uninstallDesk({
      db,
      installed: join(root, 'installed'),
      versions: join(root, 'versions'),
      logs: join(root, 'logs'),
      registry,
      registered: async () => (await readRegistrations(registry)).registrations,
      nameOf: (id) => id,
      projects: () => [],
      busy: () => false,
      stop: async () => ({ ok: true }),
      stopVersions: () => {},
      cleanUp: async () => ({ ran: false }),
      agentModule: () => false,
      registryChanged: () => {},
      agentTidy: async () => [],
      forgetInbox: (id) => void inbox.forgetAll(id, ''),
      log: () => {},
    })
    const state = { known: true }
    const offer = retiredOffer({
      inbox,
      where,
      changed: (project) => void told.push(project),
      still: async () => (state.known ? retiredStill(RETIRED, await ids(), () => null) : null),
      uninstall: (id) => uninstalling.uninstall(id),
      tell: () => {},
    })
    const desk = inboxDesk({
      inbox,
      pathOf: () => root,
      changed: () => undefined,
      hostAnswer: (_project, entry, text) => (entry.module === RETIRED_INBOX_MODULE && entry.id === RETIRED_ITEM ? offer.answer(text) : null),
    })
    const press = async (project: number, choice: number) => {
      const url = new URL('/host/inbox/answer', 'http://127.0.0.1:4180')
      const body = { project, module: RETIRED_INBOX_MODULE, item: RETIRED_ITEM, choice, pressed: true }
      const response = await desk.route(new Request(url, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }), url)
      return response!.status
    }
    const asked = (project: number) => inbox.open(project).filter((one) => one.module === RETIRED_INBOX_MODULE && one.id === RETIRED_ITEM)
    return { db, lines, inbox, offer, press, asked, told, state, uninstall: (id: string) => uninstalling.uninstall(id), stop: () => db.close() }
  }

  /** A run that only starts and stops; what it logged. */
  const run = async () => {
    const one = await start()
    one.stop()
    return one.lines
  }

  const project = (db: Database, name: string): number => {
    const folder = join(root, name)
    mkdirSync(folder, { recursive: true })
    const added = addProject(db, folder, name)
    if (!added.ok) throw new Error(added.why)
    return added.project.id
  }
  return { root, home, former, registry, old, register, unregister, ids, start, run, project }
}

describe('a registration from before the rename is copied once', () => {
  test('start → uninstall → start: not registered, and no offer', async () => {
    const at = machine()
    at.old('gone')
    at.old('old')
    at.old('paper')
    const first = await at.start()
    const here = at.project(first.db, 'a')
    expect(await at.ids()).toEqual(['kehikot.gone', 'kehikot.old', 'kehikot.paper'])
    expect((await first.uninstall('kehikot.gone')).ok).toBe(true)
    expect((await first.uninstall('kehikot.old')).ok).toBe(true)
    first.stop()

    const second = await at.start(() => [here])
    expect(await at.ids()).toEqual(['kehikot.paper'])
    expect(second.lines).toEqual([])
    await second.offer.offer()
    expect(second.asked(here)).toEqual([])
    expect(readdirSync(at.former).sort()).toEqual(['roadmap.gone.json', 'roadmap.old.json', 'roadmap.paper.json'])
    second.stop()
  })

  test('a registration deleted by hand stays deleted, and a newer old file does not bring it back', async () => {
    const at = machine()
    at.old('paper')
    await at.run()
    at.unregister('kehikot.paper')
    at.old('paper', '{"port":1}', 'json', 0)
    expect(await at.run()).toEqual([])
    expect(await at.ids()).toEqual([])
  })

  test('one installed again is left as it is, whatever the old file says later', async () => {
    const at = machine()
    at.old('paper')
    await at.run()
    at.register('kehikot.paper', '{"port":7901}')
    at.old('paper', '{"port":1}', 'json', -60)
    await at.run()
    expect(readFileSync(join(at.registry, 'kehikot.paper.json'), 'utf8')).toBe('{"port":7901}')
    expect(readdirSync(at.registry).some((name) => name.includes('.replaced'))).toBe(false)
  })

  test('a machine that has only the old folder gets all of them, whether or not the registry folder is there', async () => {
    for (const made of [false, true]) {
      const at = machine()
      if (made) mkdirSync(at.registry, { recursive: true })
      at.old('gone')
      at.old('paper')
      at.old('yam', 'port: 7861\n', 'yaml')
      expect(await at.run()).toHaveLength(3)
      expect(await at.ids()).toEqual(['kehikot.gone', 'kehikot.paper', 'kehikot.yam'])
    }
  })

  test('so does one whose registry still holds only old names', async () => {
    const at = machine()
    mkdirSync(at.registry, { recursive: true })
    writeFileSync(join(at.registry, 'roadmap.checklist.json'), '{"port":7862}')
    at.old('paper')
    await at.run()
    expect(await at.ids()).toEqual(['kehikot.checklist', 'kehikot.paper'])
  })

  test('a first migration cut short is finished by the next start', async () => {
    const at = machine()
    at.old('gone')
    at.old('paper')
    /* As a run that stopped after copying one and before writing it down leaves it. */
    at.register('kehikot.gone', '{"port":7860}')
    writeFileSync(join(at.registry, '.former-registrations'), '{"settled":[]}')
    await at.run()
    expect(await at.ids()).toEqual(['kehikot.gone', 'kehikot.paper'])
  })

  test('an old registration that appears later is copied once', async () => {
    const at = machine()
    at.old('paper')
    await at.run()
    at.old('notes')
    await at.run()
    expect(await at.ids()).toEqual(['kehikot.notes', 'kehikot.paper'])
    at.unregister('kehikot.notes')
    await at.run()
    expect(await at.ids()).toEqual(['kehikot.paper'])
  })

  test('two old files of one module: the newer wins, as before', async () => {
    const at = machine()
    at.old('paper', '{"port":7001}', 'json', 1000)
    at.old('paper', 'port: 7002\n', 'yaml', 500)
    await at.run()
    expect((await readRegistrations(at.registry)).registrations.map((one) => one.url)).toEqual(['http://127.0.0.1:7002'])
  })
})

describe('a machine an earlier host migrated, with no record', () => {
  test('twins present: nothing changes, nothing is said, and an uninstall then holds', async () => {
    const at = machine()
    at.old('gone')
    at.old('paper')
    at.register('kehikot.gone')
    at.register('kehikot.paper')
    const first = await at.start()
    expect(first.lines).toEqual([])
    expect((await first.uninstall('kehikot.gone')).ok).toBe(true)
    first.stop()
    expect(await at.run()).toEqual([])
    expect(await at.ids()).toEqual(['kehikot.paper'])
  })

  test('the ones not registered now are taken as removed by the person: not copied, named once in the log', async () => {
    const at = machine()
    at.old('gone')
    at.old('old')
    at.old('paper')
    at.register('kehikot.paper')
    const lines = await at.run()
    expect(await at.ids()).toEqual(['kehikot.paper'])
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('kehikot.gone, kehikot.old')
    expect(lines[0]).toContain(at.former)
    expect(lines[0]).toContain('Install')
    expect(await at.run()).toEqual([])
    expect(await at.ids()).toEqual(['kehikot.paper'])
  })

  test('any module registered under the new name says so, even when none of them is an old one', async () => {
    const at = machine()
    at.old('gone')
    at.register('kehikot.newer')
    await at.run()
    expect(await at.ids()).toEqual(['kehikot.newer'])
  })

  test('so does an uninstall on record, with the registry empty', async () => {
    const at = machine()
    at.register('kehikot.gone')
    const before = await at.start()
    expect((await before.uninstall('kehikot.gone')).ok).toBe(true)
    before.stop()
    at.old('gone')
    at.old('old')
    const lines = await at.run()
    expect(await at.ids()).toEqual([])
    expect(lines[0]).toContain('kehikot.gone, kehikot.old')
  })
})

describe('the record', () => {
  const recordOf = (at: ReturnType<typeof machine>) => join(at.registry, '.former-registrations')

  test('is beside the registrations, is no registration itself, and says the ids', async () => {
    const at = machine()
    at.old('paper')
    await at.run()
    expect(JSON.parse(readFileSync(recordOf(at), 'utf8'))).toEqual({ settled: ['kehikot.paper'] })
    expect((await readRegistrations(at.registry)).rejected).toEqual([])
  })

  test('is not made where there is no old folder', async () => {
    const at = machine()
    rmSync(join(at.home, '.roadmap'), { recursive: true })
    await at.run()
    expect(existsSync(recordOf(at))).toBe(false)
  })

  test('is not written again when nothing is new', async () => {
    const at = machine()
    at.old('paper')
    await at.run()
    utimesSync(recordOf(at), 1000, 1000)
    await at.run()
    expect(statSync(recordOf(at)).mtimeMs).toBe(1_000_000)
  })

  test('one that does not read copies nothing, and is written again', async () => {
    for (const body of ['', '{', '[]', '{"settled":"x"}', 'null']) {
      const at = machine()
      at.old('gone')
      mkdirSync(at.registry, { recursive: true })
      writeFileSync(recordOf(at), body)
      const lines = await at.run()
      expect(await at.ids()).toEqual([])
      expect(lines[0]).toContain('kehikot.gone')
      expect(JSON.parse(readFileSync(recordOf(at), 'utf8'))).toEqual({ settled: ['kehikot.gone'] })
    }
  })

  test('entries that are not ids are dropped alone', async () => {
    const at = machine()
    at.old('gone')
    at.old('paper')
    mkdirSync(at.registry, { recursive: true })
    writeFileSync(recordOf(at), '{"settled":["kehikot.gone",5,null]}')
    await at.run()
    expect(await at.ids()).toEqual(['kehikot.paper'])
  })

  test('one that cannot be written: nothing is copied, so nothing can come back', async () => {
    const at = machine()
    at.old('gone')
    mkdirSync(recordOf(at), { recursive: true })
    const lines = await at.run()
    expect(await at.ids()).toEqual([])
    expect(lines.some((line) => line.includes('could not finish migrating registrations'))).toBe(true)
  })

  test('nor on a first migration: the record is written before the first copy', async () => {
    const at = machine()
    at.old('gone')
    mkdirSync(`${recordOf(at)}.tmp`, { recursive: true })
    await at.run()
    expect(await at.ids()).toEqual([])
    rmSync(`${recordOf(at)}.tmp`, { recursive: true })
    await at.run()
    expect(await at.ids()).toEqual(['kehikot.gone'])
  })

  test('an uninstall on record is heard for an old file that appeared after it', async () => {
    const at = machine()
    at.old('paper')
    const first = await at.start()
    at.register('kehikot.gone')
    expect((await first.uninstall('kehikot.gone')).ok).toBe(true)
    first.stop()
    at.old('gone')
    const lines = await at.run()
    expect(await at.ids()).toEqual(['kehikot.paper'])
    expect(lines[0]).toContain('kehikot.gone')
  })
})

describe('malformed old files', () => {
  test('one that cannot be read is said and tried again; the others are still copied', async () => {
    const at = machine()
    mkdirSync(join(at.former, 'roadmap.broken.json'))
    const locked = at.old('locked')
    chmodSync(locked, 0o000)
    at.old('paper')
    writeFileSync(join(at.former, 'roadmap.-.json'), '{}')
    writeFileSync(join(at.former, 'notes.txt'), 'x')
    const lines = await at.run()
    expect(await at.ids()).toEqual(['kehikot.paper'])
    expect(lines.filter((line) => line.startsWith('could not migrate registration'))).toHaveLength(2)
    chmodSync(locked, 0o600)
    await at.run()
    expect(await at.ids()).toEqual(['kehikot.locked', 'kehikot.paper'])
  })

  test('one whose body is no registration is copied once, and rejected as any other', async () => {
    const at = machine()
    at.old('gone', '{ not json')
    await at.run()
    expect((await readRegistrations(at.registry)).rejected).toHaveLength(1)
    at.unregister('kehikot.gone')
    await at.run()
    expect((await readRegistrations(at.registry)).rejected).toEqual([])
  })
})

describe('the offer of the retired modules, over projects and restarts', () => {
  /** A first run put the offer in project a; there is a project b. */
  async function twoProjects() {
    const at = machine()
    at.register('kehikot.gone')
    at.register('kehikot.old')
    const first = await at.start(() => [1])
    const a = at.project(first.db, 'a')
    const b = at.project(first.db, 'b')
    expect([a, b]).toEqual([1, 2])
    await first.offer.offer()
    expect(first.asked(a)).toHaveLength(1)
    first.stop()
    return { at, a, b }
  }
  const goneBoth = (at: ReturnType<typeof machine>) => {
    at.unregister('kehikot.gone')
    at.unregister('kehikot.old')
  }
  /** Answered as the run before this fix left it: the row open, with the answer on it. */
  const answeredEarlier = async (at: ReturnType<typeof machine>, project: number) => {
    const run = await at.start()
    expect(run.inbox.answer(project, RETIRED_INBOX_MODULE, RETIRED_ITEM, 'Uninstall them')).not.toBeNull()
    expect(run.asked(project)).toHaveLength(1)
    run.stop()
  }

  test('put in one project by an earlier run, the person now in another: still asked once, where it is, and answered there', async () => {
    const { at, a, b } = await twoProjects()
    const second = await at.start(() => [b])
    await second.offer.offer()
    /* About this computer: one item, kept in its project; the panel shows it wherever the person stands. */
    expect(second.asked(a)).toHaveLength(1)
    expect(second.asked(b)).toEqual([])
    expect(await second.press(a, 0)).toBe(200)
    expect(second.asked(a)).toEqual([])
    expect(second.asked(b)).toEqual([])
    expect(await at.ids()).toEqual([])
    second.stop()
  })

  test('left open by an earlier run with nothing left to uninstall: closed on start, its page told once', async () => {
    const { at, a } = await twoProjects()
    goneBoth(at)
    const second = await at.start(() => [])
    await second.offer.offer()
    expect(second.asked(a)).toEqual([])
    expect(second.told).toEqual([a])
    await second.offer.offer()
    expect(second.told).toEqual([a])
    second.stop()
  })

  test('answered in an earlier run and still open: closed too, wherever the person looks now', async () => {
    const { at, a, b } = await twoProjects()
    await answeredEarlier(at, a)
    goneBoth(at)
    const next = await at.start(() => [b])
    await next.offer.offer()
    expect(next.asked(a)).toEqual([])
    expect(next.asked(b)).toEqual([])
    next.stop()
  })

  test('answered in an earlier run and still installed: asked afresh, once, so it can be pressed', async () => {
    const { at, a } = await twoProjects()
    await answeredEarlier(at, a)
    const next = await at.start(() => [a])
    await next.offer.offer()
    expect(next.told).toEqual([a])
    await next.offer.offer()
    expect(next.told).toEqual([a])
    expect(await next.press(a, 0)).toBe(200)
    expect(next.asked(a)).toEqual([])
    expect(await at.ids()).toEqual([])
    next.stop()
  })

  test('its words follow where it is held, once, and “Not now” closes it', async () => {
    const { at, a, b } = await twoProjects()
    const second = await at.start(() => [b])
    await second.offer.offer()
    at.unregister('kehikot.old')
    await second.offer.offer()
    expect(second.asked(a).map((one) => one.label)).toEqual(['Gone is retired and still installed. Uninstall it?'])
    expect(second.asked(b)).toEqual([])
    expect(await second.press(a, 1)).toBe(200)
    expect(second.asked(a)).toEqual([])
    expect(second.asked(b)).toEqual([])
    await second.offer.offer()
    expect(second.asked(b)).toEqual([])
    expect(await at.ids()).toEqual(['kehikot.gone'])
    second.stop()
  })

  test('nothing new says nothing: no revision moves', async () => {
    const { at, a, b } = await twoProjects()
    const second = await at.start(() => [b])
    await second.offer.offer()
    const revs = [second.inbox.rev(a), second.inbox.rev(b)]
    await second.offer.offer()
    expect([second.inbox.rev(a), second.inbox.rev(b)]).toEqual(revs)
    /* Already asked where it is: nothing is put anywhere else. */
    expect(second.told).toEqual([])
    second.stop()
  })

  test('put away by the person: not raised again by looking again', async () => {
    const { at, a } = await twoProjects()
    const second = await at.start(() => [a])
    second.inbox.dismiss(a, [{ module: RETIRED_INBOX_MODULE, id: RETIRED_ITEM }])
    await second.offer.offer()
    expect(second.told).toEqual([])
    expect(second.asked(a)[0]!.dismissed).toBe(second.asked(a)[0]!.entered)
    second.stop()
  })

  test('a press after the modules went another way is taken, and closes it', async () => {
    const { at, a } = await twoProjects()
    const second = await at.start(() => [a])
    at.unregister('kehikot.old')
    await second.offer.offer()
    at.unregister('kehikot.gone')
    expect(await second.press(a, 0)).toBe(200)
    expect(second.asked(a)).toEqual([])
    second.stop()
  })

  test('while the registry is not known, what is asked stays, and a press is refused', async () => {
    const { at, a } = await twoProjects()
    const second = await at.start(() => [a])
    second.state.known = false
    await second.offer.offer()
    expect(second.asked(a)).toHaveLength(1)
    expect(await second.press(a, 0)).toBe(409)
    expect(await at.ids()).toEqual(['kehikot.gone', 'kehikot.old'])
    second.stop()
  })
})
