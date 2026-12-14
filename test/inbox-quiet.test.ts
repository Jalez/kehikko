import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inboxLogRowSchema, inboxItemSchema, type ActivityItem } from 'kehikot-module-protocol'

import { activityText } from '../server/mcp/canvasText.ts'
import { open } from '../server/projects/canvases.ts'
import { HEARD_SAID_MS, Inbox } from '../server/inbox/inbox.ts'
import { inboxDesk } from '../server/inbox/inboxRoutes.ts'
import { activityRowsFor, readInboxText } from '../server/inbox/inboxText.ts'
import { ModuleQuiet, QUIET_GRACE_MS, QUIET_SAFETY_MS } from '../server/inbox/moduleQuiet.ts'
import { addProject } from '../server/projects/projects.ts'
import { TRACKER_NOTICES_MODULE } from '../src/shared/trackerNotices.ts'
import { itemOf, logRowOf } from '../src/host/inboxDoor.ts'
import { byPressing, isDismissable, needing, needingAcross, quietWords, type Entry, type LogRow, type Present } from '../src/shared/inbox.ts'

/**
 * A module that is not running closes nothing: its items stay, say when its list
 * was last heard, and that it is not running (protocol 2.113.0).
 */

const item = (id: string, state: ActivityItem['state'] = 'attention', more: Partial<ActivityItem> = {}): ActivityItem => ({ id, state, label: `Label ${id}`, ...more })
const M = 'a.module'

describe('which modules are not running', () => {
  let now: number
  let told: string[][]
  let answering: Map<string, boolean>
  let inFlight: Set<string>
  let asleep: Set<string>
  let stopped: Set<string>
  let here: string[]
  let quiet: ModuleQuiet
  beforeEach(() => {
    now = 1_000_000
    told = []
    answering = new Map()
    inFlight = new Set()
    asleep = new Set()
    stopped = new Set()
    here = [M]
    quiet = new ModuleQuiet({
      modules: () => here,
      answering: (id) => answering.get(id) ?? null,
      inFlight: (id) => inFlight.has(id),
      asleep: (id) => asleep.has(id),
      stopped: (id) => stopped.has(id),
      changed: (ids) => void told.push([...ids]),
      now: () => now,
    })
  })
  const at = (ms: number) => {
    now += ms
    quiet.check()
    return quiet.is(M)
  }

  test('a host that has just started knows nothing against a module it has not looked at, however long', () => {
    expect(at(0)).toBe(false)
    expect(at(QUIET_GRACE_MS * 10)).toBe(false)
    /* Stopped is something the host did since it started; asleep waits for a look too. */
    asleep.add(M)
    expect(at(0)).toBe(false)
    expect(told).toEqual([])
  })

  test('not answering is quiet only past the grace, and answering within it begins it again', () => {
    answering.set(M, false)
    expect(at(0)).toBe(false)
    expect(at(QUIET_GRACE_MS - 1)).toBe(false)
    answering.set(M, true)
    expect(at(0)).toBe(false)
    answering.set(M, false)
    expect(at(1)).toBe(false)
    expect(at(QUIET_GRACE_MS - 1)).toBe(false)
    expect(at(1)).toBe(true)
    expect(told).toEqual([[M]])
    at(1000)
    expect(told).toEqual([[M]])
    answering.set(M, true)
    expect(at(1)).toBe(false)
    expect(told).toEqual([[M], [M]])
  })

  test('stopped by the host, by a person, or ended for good is quiet at once', () => {
    answering.set(M, false)
    stopped.add(M)
    expect(at(0)).toBe(true)
    stopped.clear()
    /* Nothing needed it: the host's last look is older than its stop, and still says it answered. */
    answering.set(M, true)
    expect(at(0)).toBe(false)
    asleep.add(M)
    expect(at(0)).toBe(true)
  })

  test('a person’s stop of one that answers all the same says nothing: somebody else runs it', () => {
    answering.set(M, true)
    stopped.add(M)
    expect(at(QUIET_GRACE_MS)).toBe(false)
  })

  test('never while starting, updating or restarting, and the grace begins after', () => {
    answering.set(M, false)
    stopped.add(M)
    asleep.add(M)
    inFlight.add(M)
    expect(at(QUIET_GRACE_MS * 2)).toBe(false)
    stopped.clear()
    asleep.clear()
    inFlight.clear()
    expect(at(1)).toBe(false)
    expect(at(QUIET_GRACE_MS - 1)).toBe(false)
    inFlight.add(M)
    expect(at(1000)).toBe(false)
    inFlight.clear()
    expect(at(QUIET_GRACE_MS)).toBe(false)
    expect(at(QUIET_GRACE_MS)).toBe(true)
    expect(told).toEqual([[M]])
  })

  test('one that is no longer registered is not said to be anything', () => {
    answering.set(M, false)
    stopped.add(M)
    expect(at(0)).toBe(true)
    here = []
    expect(at(0)).toBe(false)
  })

  test('the host’s wiring: every way a module is in hand, and a pinned version that runs', () => {
    /* The Inbox's wiring (`inboxWiring.ts`), made where `server.ts` always made it, from what the server passes. */
    const server = readFileSync(join(import.meta.dir, '..', 'server', 'server.ts'), 'utf8')
    const made = server.slice(server.indexOf('const { moduleQuiet, inboxRoutes, clearing } = inboxWiring({'))
    expect(made.length).toBeLessThan(server.length)
    for (const passed of ['versionRuns,', 'moduleInFlight,', 'sleeping,', 'stoppedByPerson,', 'failures,']) expect(made.slice(0, made.indexOf('\n})'))).toContain(passed)
    const source = readFileSync(join(import.meta.dir, '..', 'server', 'inboxWiring.ts'), 'utf8')
    /* `moduleInFlight` is the supervisor's wiring (`supervisorWiring.ts`). */
    const wiring = readFileSync(join(import.meta.dir, '..', 'server', 'supervisorWiring.ts'), 'utf8')
    const inFlight = wiring.indexOf('const moduleInFlight = (id: string): boolean =>')
    expect(inFlight).toBeGreaterThan(0)
    const block = source.slice(source.indexOf('new ModuleQuiet({'), source.indexOf('moduleQuiet.start()')) + wiring.slice(inFlight, wiring.indexOf('\n\n', inFlight))
    expect(block).toContain('inFlight: moduleInFlight,')
    for (const said of [
      "presence.condition !== 'silent'",
      "one.state === 'running'",
      'supervisor.isStarting(id',
      'inHand.has(id)',
      'restarts.pressedStarts.has(id)',
      'theirs.has(id)',
      'states.heldAfterEnd(id',
      'sleeping.has(id)',
      'stoppedByPerson.has(id) || failures.has(id)',
      'inbox.quietChanged(ids)',
      'wakes.inboxChanged(',
      'trackers.fullyReadAt(root)',
    ])
      expect(block).toContain(said)
  })
})

describe('the record', () => {
  let db: Database
  let folders: string[]
  let project: number
  let other: number
  let inbox: Inbox
  let clock: number
  let quiet: Set<string>
  let read: number | null
  beforeEach(() => {
    db = open(':memory:')
    folders = ['one', 'two'].map((name) => mkdtempSync(join(tmpdir(), `kehikko-quiet-${name}-`)))
    const ids = folders.map((folder, i) => {
      const added = addProject(db, folder, `p${i}`)
      if (!added.ok) throw new Error(added.why)
      return added.project.id
    })
    project = ids[0]!
    other = ids[1]!
    clock = 10_000_000
    quiet = new Set()
    read = null
    inbox = start()
  })
  afterEach(() => {
    db.close()
    for (const folder of folders) rmSync(folder, { recursive: true, force: true })
  })
  /** The host, starting: the same database, and nothing known of any module. */
  const start = () => {
    const made = new Inbox(db, () => clock)
    made.freshBy({ quiet: (id) => quiet.has(id), trackersRead: () => read })
    return made
  }
  const said = (of = project) => inbox.open(of).map((e) => [e.id, e.heard, e.quiet])

  test('heard is per project and module, moves with an unchanged list, and the revision with it at most once a minute', () => {
    const first = inbox.report(project, M, 'M', [item('a')])
    inbox.report(other, M, 'M', [item('b')])
    expect(first.open.map((e) => e.heard)).toEqual([10_000_000])
    clock += HEARD_SAID_MS - 1
    const again = inbox.report(project, M, 'M', [item('a')])
    expect(again.rev).toBe(first.rev)
    expect(said()).toEqual([['a', clock, undefined]])
    expect(said(other)).toEqual([['b', 10_000_000, undefined]])
    clock += 1
    const late = inbox.report(project, M, 'M', [item('a')])
    expect(late.rev).toBe(first.rev + 1)
    expect(late.news).toEqual([])
    clock += 1000
    expect(inbox.report(project, M, 'M', [item('a')]).rev).toBe(late.rev)
    /* Nothing open: nothing anybody could draw. */
    inbox.report(project, M, 'M', [])
    const empty = inbox.rev(project)
    clock += HEARD_SAID_MS * 5
    expect(inbox.report(project, M, 'M', []).rev).toBe(empty)
  })

  test('what the module did not say is not hearing it', () => {
    inbox.report(project, M, 'M', [item('a')])
    clock += 5
    inbox.report(project, M, 'M', [], { unreported: true })
    clock += 5
    inbox.report(project, 'b.module', 'B', [], { unplaced: true })
    expect(db.query('select module, at from inbox_heard').all()).toEqual([{ module: M, at: 10_000_000 }])
  })

  test('a module that stopped keeps its items, marked, in every project, one that nobody opened too', () => {
    inbox.report(project, M, 'M', [item('a'), item('w', 'working')])
    inbox.report(other, M, 'M', [item('b')])
    inbox.report(other, 'b.module', 'B', [item('c')])
    const before = [inbox.rev(project), inbox.rev(other)]
    quiet.add(M)
    expect(inbox.quietChanged([M])).toEqual([
      { project, rev: before[0]! + 1 },
      { project: other, rev: before[1]! + 1 },
    ])
    expect(said()).toEqual([['a', 10_000_000, true], ['w', 10_000_000, true]])
    expect(said(other)).toEqual([['b', 10_000_000, true], ['c', 10_000_000, undefined]])
    expect(inbox.snapshot(other).open.map((e) => e.quiet)).toEqual([true, undefined])
    /* A module with nothing open moves nothing. */
    expect(inbox.quietChanged(['c.module'])).toEqual([])
  })

  test('answering again with the same list: unmarked, not news, seen and dismissed as they were; with an empty one it closes', () => {
    inbox.report(project, M, 'M', [item('a'), item('d', 'done')])
    inbox.see(project, [{ module: M, id: 'd' }])
    inbox.dismiss(project, [{ module: M, id: 'a' }])
    quiet.add(M)
    clock += 60 * 60_000
    quiet.clear()
    const back = inbox.report(project, M, 'M', [item('a'), item('d', 'done')])
    expect(back.news).toEqual([])
    expect(back.open.map((e) => [e.id, e.quiet, e.heard, e.seen === e.entered, e.dismissed === e.entered])).toEqual([
      ['a', undefined, clock, false, true],
      ['d', undefined, clock, true, false],
    ])
    inbox.report(project, M, 'M', [])
    expect(inbox.all(project).map((e) => e.how)).toEqual(['listed', 'listed'])
  })

  test('a host that starts again holds when each was heard, and knows nothing against a module yet', () => {
    inbox.report(project, M, 'M', [item('a')])
    quiet.add(M)
    expect(said()).toEqual([['a', 10_000_000, true]])
    quiet.clear()
    inbox = start()
    expect(said()).toEqual([['a', 10_000_000, undefined]])
  })

  test('the host’s own lists are never quiet; a tracker notice is as old as the project’s last reading; an offer says nothing', () => {
    inbox.report(project, TRACKER_NOTICES_MODULE, 'Tracker', [item('t')], { origin: 'host' })
    inbox.report(project, 'kehikko', 'Kehikot', [item('k')], { origin: 'host' })
    inbox.report(project, M, 'M', [])
    inbox.offer(project, M, 'M', 's1', 'Come and see', undefined, {})
    for (const id of [TRACKER_NOTICES_MODULE, 'kehikko', M]) quiet.add(id)
    read = 77
    const by = Object.fromEntries(inbox.open(project).map((e) => [e.id, [e.heard, e.quiet]]))
    expect(by).toEqual({ t: [77, undefined], k: [undefined, undefined], 'offer:s1': [undefined, undefined] })
    read = null
    expect(inbox.open(project).find((e) => e.id === 't')!.heard).toBeUndefined()
    const rev = inbox.rev(project)
    expect(inbox.quietChanged([M])).toEqual([])
    expect(inbox.rev(project)).toBe(rev)
  })

  test('uninstalled, or its kehikko gone, still closes a quiet item', () => {
    inbox.report(project, M, 'M', [item('a', 'attention', { place: { kehikko: 'k1' } })])
    inbox.report(project, 'b.module', 'B', [item('b')])
    quiet.add(M)
    quiet.add('b.module')
    inbox.retire(project, { modules: new Set([M]), kehikot: new Set(['k2']), epics: null })
    expect(inbox.all(project).map((e) => [e.id, e.how])).toEqual([['a', 'gone'], ['b', 'gone']])
  })

  test('a working item is dismissed only while its module is not running', () => {
    inbox.report(project, M, 'M', [item('w', 'working')])
    expect(inbox.dismiss(project, [{ module: M, id: 'w' }]).changed).toBe(0)
    quiet.add(M)
    expect(inbox.dismiss(project, [{ module: M, id: 'w' }]).changed).toBe(1)
    /* Back with another since: shown again. */
    inbox.report(project, M, 'M', [item('w', 'working', { since: clock + 1 })])
    expect(inbox.open(project)[0]!.dismissed).not.toBe(inbox.open(project)[0]!.entered)
  })

  test('the routes: silent from an older page closes nothing; unplaced is held to what the project has', async () => {
    inbox.report(project, M, 'M', [item('a')])
    let present: Present = { modules: new Set([M]), kehikot: null, epics: null, placed: new Set([M]) }
    const changed: number[] = []
    const desk = inboxDesk({ inbox, pathOf: () => '/p', present: () => present, changed: (_p, rev) => void changed.push(rev) })
    const post = async (body: object) => {
      const url = new URL('http://127.0.0.1:1/host/inbox/report')
      const response = await desk.route(new Request(url, { method: 'POST', body: JSON.stringify({ project, module: M, name: 'M', items: [], ...body }) }), url)
      return (await response!.json()) as { ok: boolean; open: Entry[]; news: Entry[] }
    }
    expect(await post({ silent: true })).toMatchObject({ ok: true, open: [{ id: 'a' }], news: [] })
    expect(await post({ unplaced: true })).toMatchObject({ ok: true, open: [{ id: 'a' }], news: [] })
    expect(changed).toEqual([])
    present = { ...present, placed: new Set() }
    expect(await post({ unplaced: true })).toMatchObject({ ok: true, open: [] })
    expect(inbox.all(project).map((e) => e.how)).toEqual(['gone'])
    expect(changed).toHaveLength(1)
  })

  test('agents are told in words, in both readings', () => {
    inbox.report(project, M, 'M', [item('a')])
    inbox.report(project, 'b.module', 'B', [item('b')])
    quiet.add(M)
    clock += 3 * 60_000
    const canvas = { id: 1, key: 'wide', name: 'Wide', project } as unknown as Parameters<typeof readInboxText>[2]
    const lines = readInboxText(inbox, db, canvas, 'open', { scope: 'everywhere', earlier: 0 }, clock).split('\n')
    expect(lines.find((one) => one.includes('Label a'))).toContain('its module is not running, last heard 3 min ago: may be out of date')
    const live = lines.find((one) => one.includes('Label b'))!
    expect(live).toContain('last heard 3 min ago')
    expect(live).not.toContain('not running')
    const rows = activityRowsFor(inbox, db, project, clock).map(activityText)
    expect(rows.find((one) => one.includes('Label a'))).toContain('its module is not running, last heard 3 min ago: may be out of date')
    expect(rows.find((one) => one.includes('Label b'))).not.toContain('not running')
  })
})

describe('the order and the page’s words', () => {
  const entry = (id: string, more: Partial<Entry> = {}): Entry => ({
    module: M,
    name: 'M',
    id,
    state: 'attention',
    label: id,
    priority: 'normal',
    refs: [],
    entered: 10,
    opened: 10,
    closed: null,
    how: null,
    seen: null,
    dismissed: null,
    origin: 'activity',
    ...more,
  })
  test('a quiet item still needs the person, after the live ones of its priority and before a lower one', () => {
    const list = [
      entry('low', { priority: 'low' }),
      entry('quiet', { entered: 1, quiet: true }),
      entry('live', { entered: 9 }),
      entry('urgent-quiet', { priority: 'urgent', quiet: true }),
    ]
    expect(needing(list).map((e) => e.id)).toEqual(['urgent-quiet', 'live', 'quiet', 'low'])
    expect([...list].sort(byPressing).map((e) => e.id)).toEqual(['urgent-quiet', 'live', 'quiet', 'low'])
    /* Across projects too: the open project's quiet one after another's live one. */
    expect(needingAcross([{ project: 1, entries: [list[1]!] }, { project: 2, entries: [list[2]!] }], 1).map((one) => one.entry.id)).toEqual(['live', 'quiet'])
  })
  test('the words, with and without when it was heard', () => {
    expect(quietWords({ quiet: true, heard: 0 }, 3 * 60_000)).toBe('its module is not running, last heard 3 min ago: may be out of date')
    expect(quietWords({ quiet: true }, 0)).toBe('its module is not running: may be out of date')
    expect(quietWords({ heard: 5 }, 9)).toBeNull()
    expect([isDismissable(entry('w', { state: 'working' })), isDismissable(entry('w', { state: 'working', quiet: true })), isDismissable(entry('a'))]).toEqual([false, true, true])
  })
  const names = { epic: () => null, part: () => null, kehikko: () => 'Wide' }
  test('an item and a row of Earlier as a page reads them', () => {
    const at = { space: null }
    expect(inboxItemSchema.parse(itemOf(entry('a', { heard: 5.7, quiet: true }), names, at, 'P'))).toMatchObject({ heard: 5, quiet: true })
    const plain = inboxItemSchema.parse(itemOf(entry('a'), names, at, 'P'))
    expect('heard' in plain || 'quiet' in plain).toBe(false)
    const row = { key: 'c:a', kind: 'closed', module: M, name: 'M', id: 'a', state: 'done', label: 'a', place: { kehikko: 'k' }, priority: 'normal', refs: [], at: 5, how: 'listed', origin: 'activity' } as LogRow
    expect(inboxLogRowSchema.parse(logRowOf(row, names, 'P', { name: 'M', icon: 'lucide:bell' }))).toMatchObject({ place: { kehikko: 'Wide' }, icon: 'lucide:bell' })
    const bare = inboxLogRowSchema.parse(logRowOf({ ...row, place: undefined }, names, 'P', { icon: 'not an icon' }))
    expect(bare.place).toBeUndefined()
    expect(bare.icon).toBeUndefined()
  })
})

describe('which modules are quiet, looked over on demand', () => {
  const hand = () => {
    const live = new Map<number, { ms: number; run: () => void }>()
    let next = 0
    return {
      live,
      timers: {
        every: (ms: number, run: () => void) => (live.set(next, { ms, run }), next++),
        clear: (handle: unknown) => void live.delete(handle as number),
      },
      fire: (ms: number) => [...live.values()].filter((one) => one.ms === ms).forEach((one) => one.run()),
      clocks: () => [...live.values()].map((one) => one.ms).sort((a, b) => a - b),
    }
  }
  test('every module answering: no clock, only the slow net', () => {
    const timers = hand()
    const quiet = new ModuleQuiet({ modules: () => ['kehikot.a'], answering: () => true, inFlight: () => false, asleep: () => false, stopped: () => false, changed: () => {} })
    quiet.start(10_000, timers.timers)
    expect(quiet.waiting()).toBe(false)
    expect(timers.clocks()).toEqual([QUIET_SAFETY_MS])
  })
  test('one stops answering: news checks it, a clock counts its grace, and it stops once it is quiet', async () => {
    const timers = hand()
    let now = 0
    let answering = true
    const told: string[][] = []
    const quiet = new ModuleQuiet({ modules: () => ['kehikot.a'], answering: () => answering, inFlight: () => false, asleep: () => false, stopped: () => false, changed: (ids) => void told.push([...ids]), now: () => now })
    quiet.start(10_000, timers.timers)
    answering = false
    quiet.soon()
    quiet.soon()
    await Promise.resolve()
    expect(quiet.waiting()).toBe(true)
    expect(timers.clocks()).toEqual([10_000, QUIET_SAFETY_MS])
    now = QUIET_GRACE_MS
    timers.fire(10_000)
    expect(told).toEqual([['kehikot.a']])
    expect(quiet.waiting()).toBe(false)
    timers.fire(10_000)
    expect(timers.clocks()).toEqual([QUIET_SAFETY_MS])
  })
  test('the host checks it on its news of modules', () => {
    const wiring = readFileSync(join(import.meta.dir, '..', 'server', 'inboxWiring.ts'), 'utf8')
    expect(wiring).toContain("if ('registry' in news || 'restart' in news) moduleQuiet.soon()")
  })
})
