import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inboxItemSchema, type ActivityItem } from 'kehikot-module-protocol'

import { epicsDir } from '../server/base/hostData.ts'
import { PAGE_ONLY } from '../server/guard.ts'
import { CLEARING_ROUTES, clearingDesk, type ClearingDesk } from '../server/inbox/clearing.ts'
import { Inbox } from '../server/inbox/inbox.ts'
import { inboxDesk } from '../server/inbox/inboxRoutes.ts'
import { readInboxText } from '../server/inbox/inboxText.ts'
import { call, type Door } from '../server/mcp/mcp.ts'
import { waitingThere } from '../server/mcp/tools/jumpInbox.ts'
import type { Here } from '../server/messages/doorPlaces.ts'
import { createCanvas, listCanvases, open } from '../server/projects/canvases.ts'
import { addProject, type Project } from '../server/projects/projects.ts'
import { CLEARING_ACTS, CLEARING_CHOICES, CLEARING_LIMITS, CLEARING_MODULE, clearingAfter, keyOf } from '../src/shared/clearing.ts'
import { isHostEntry, isHostQuestion } from '../src/shared/hostIds.ts'
import { TRACKER_NOTICES_MODULE } from '../src/shared/trackerNotices.ts'
import { isDismissed, isLive, type Entry } from '../src/shared/inbox.ts'
import { answerInbox, itemOf, logRowOf, type InboxDoor } from '../src/host/inboxDoor.ts'

/*
 * An agent clearing items from the person's Inbox, in the two narrow ways the person allowed: close what
 * its OWN conversation raised (who it is comes only from the place token as the host resolved it), or
 * propose clearing anything else — ONE host item the person answers on a fresh press. Undo for both.
 */

let db: Database
let folders: string[]
let project: Project
let other: Project
let inbox: Inbox
let clock: number
let desk: ClearingDesk
let changed: number[]

function aProject(name: string): Project {
  const outer = mkdtempSync(join(tmpdir(), 'kehikko-clearing-'))
  folders.push(outer)
  const folder = join(outer, name)
  mkdirSync(epicsDir(folder), { recursive: true })
  const added = addProject(db, folder, name)
  if (!added.ok) throw new Error(added.why)
  return added.project
}

const NAMES: Record<string, string> = { 'a.agent': 'Agent', 'b.agent': 'Other agent', 'm.tests': 'Tests' }
const makeDesk = () =>
  clearingDesk({ db, inbox, nameOf: (module) => NAMES[module] ?? null, changed: (one) => void changed.push(one), now: () => clock })

beforeEach(() => {
  db = open(':memory:')
  folders = []
  project = aProject('Kehikko')
  other = aProject('Paper')
  createCanvas(db, 'Main', project.id)
  clock = 1_000_000
  inbox = new Inbox(db, () => clock)
  changed = []
  desk = makeDesk()
})
afterEach(() => {
  db.close()
  for (const folder of folders) rmSync(folder, { recursive: true, force: true })
})

const hereOf = (conversation: string | null, module = 'a.agent', at: Project = project, more: Partial<Here> = {}): Here => ({
  token: `tok-${conversation}`,
  via: 'token',
  module,
  conversation,
  project: at,
  epic: null,
  parts: [],
  key: null,
  canvas: null,
  ...more,
})

const doorOf = (here: Here | null): Door => ({
  db,
  which: () => ({ id: null, how: 'none' }) as never,
  wake: () => {},
  epicsChanged: () => {},
  dispositionsChanged: () => {},
  seen: async () => [],
  inbox,
  clearing: desk,
  here,
})

const item = (id: string, session: string | undefined, more: Partial<ActivityItem> = {}): ActivityItem =>
  ({ id, state: 'attention', label: `Item ${id}`, ...(session ? { session } : {}), ...more }) as ActivityItem

/** Agent a's conversation c1 raised i1, i2; c2 raised i3; b.agent's c1 (same id, another module) raised j1; m.tests raised t1. */
function seed(at: Project = project): void {
  inbox.report(at.id, 'a.agent', 'Agent', [item('i1', 'c1'), item('i2', 'c1'), item('i3', 'c2')])
  inbox.report(at.id, 'b.agent', 'Other agent', [item('j1', 'c1')])
  inbox.report(at.id, 'm.tests', 'Tests', [item('t1', undefined, { state: 'done' })])
}

const away = (at: Project = project): string[] =>
  inbox
    .open(at.id)
    .filter(isDismissed)
    .map((one) => `${one.module}/${one.id}`)
    .sort()
const host = (at: Project = project): Entry[] => inbox.open(at.id).filter((one) => one.module === CLEARING_MODULE)

describe('close_my_items closes only what its own conversation raised', () => {
  test('the token’s module and conversation, in the token’s project; never another conversation’s, module’s, project’s or the host’s', async () => {
    seed()
    seed(other)
    inbox.report(project.id, 'kehikko.modules', 'Kehikot', [item('retired-installed', 'c1')], { origin: 'host' })
    const done = await call('close_my_items', {}, doorOf(hereOf('c1')))
    expect(done.failed).toBe(false)
    expect(done.text).toContain('Closed 2 items')
    expect(away()).toEqual(['a.agent/i1', 'a.agent/i2'])
    expect(away(other)).toEqual([])
    /* The act is in the record, and Earlier says who. */
    const acts = db.query<{ act: string; label: string }, []>("select act, label from inbox_moves where act is not null and act <> 'answered'").all()
    expect(acts).toEqual([
      { act: CLEARING_ACTS.closed, label: 'Agent' },
      { act: CLEARING_ACTS.closed, label: 'Agent' },
    ])
    const rows = inbox.log(project.id, null, 0, 50).rows.filter((row) => row.kind === 'cleared')
    expect(rows.map((row) => row.id).sort()).toEqual(['i1', 'i2'])
    expect(logRowOf(rows[0]!, { epic: () => null, part: () => null, kehikko: () => null }, 'Kehikko').what).toBe('closed by its own conversation (Agent)')
    expect(inbox.snapshot(project.id).earlier).toBeGreaterThanOrEqual(2)
    /* The host's own item says so, with Undo. */
    const [said] = host()
    expect(said).toMatchObject({ id: 'closed:1', state: 'done', priority: 'low', label: 'Agent closed 2 items its conversation raised', origin: 'host' })
    expect(isHostQuestion(said!, 'undo')).toBe(true)
    expect(clearingAfter(said!)?.undo).toBe(true)
    expect(inboxItemSchema.safeParse(itemOf(said!, { epic: () => null, part: () => null, kehikko: () => null }, { space: null }, 'Kehikko', clearingAfter(said!))).success).toBe(true)
  })

  test('ids narrow to some of its own; one that is not its own refuses the whole call', async () => {
    seed()
    const refused = await call('close_my_items', { ids: ['a.agent/i1', 'a.agent/i3'] }, doorOf(hereOf('c1')))
    expect(refused.failed).toBe(true)
    expect(refused.text).toContain('"a.agent/i3" is not an open item your own conversation raised')
    expect(refused.text).toContain('Nothing was closed.')
    for (const ids of [['b.agent/j1'], ['m.tests/t1'], ['kehikko.modules/retired-installed'], ['i1'], [42]]) {
      expect((await call('close_my_items', { ids }, doorOf(hereOf('c1')))).failed).toBe(true)
    }
    expect(away()).toEqual([])
    expect((await call('close_my_items', { ids: ['a.agent/i2'] }, doorOf(hereOf('c1')))).failed).toBe(false)
    expect(away()).toEqual(['a.agent/i2'])
  })

  test('forged or missing tokens close nothing: no place, a session binding, no conversation, the host’s ids', async () => {
    seed()
    const cases: (Here | null)[] = [
      null,
      hereOf('c1', 'a.agent', project, { via: 'session', token: null }),
      /* A record that is not a module's by token, whatever else it carries. */
      hereOf('c1', 'a.agent', project, { via: 'session' }),
      hereOf('c1', 'a.agent', project, { token: null }),
      hereOf(null),
      hereOf('c1', 'kehikko'),
      hereOf('c1', 'Kehikko.Modules'),
    ]
    for (const here of cases) {
      const done = await call('close_my_items', {}, doorOf(here))
      expect(done.failed).toBe(true)
      expect(done.text).toContain('Nothing was cleared.')
    }
    /* A token that names another module's record is that module's conversation: it reaches only that module's items. */
    expect((await call('close_my_items', {}, doorOf(hereOf('c1', 'b.agent')))).text).toContain('Closed 1 item')
    expect(away()).toEqual(['b.agent/j1'])
    expect((await call('close_my_items', {}, doorOf(hereOf('c9')))).text).toContain('no open item')
  })

  test('a new state from its module brings it back; Undo shows them again and says so', async () => {
    seed()
    await call('close_my_items', { why: 'Done with these.' }, doorOf(hereOf('c1')))
    expect(host()[0]!.detail).toBe('Its reason: “Done with these.”')
    clock += 1000
    inbox.report(project.id, 'a.agent', 'Agent', [item('i1', 'c1', { state: 'done', since: clock }), item('i2', 'c1'), item('i3', 'c2')])
    expect(away()).toEqual(['a.agent/i2'])
    const out = desk.undo(project.id, CLEARING_MODULE, 'closed:1')
    expect(out).toEqual({ outcome: 'done', changed: 1, why: '' })
    expect(away()).toEqual([])
    expect(host()).toEqual([])
    expect(inbox.log(project.id, null, 0, 50).rows.filter((row) => row.kind === 'cleared')).toEqual([])
    expect(desk.undo(project.id, CLEARING_MODULE, 'closed:1').outcome).toBe('declined')
  })
})

describe('propose_clearing files one proposal of the host’s own; the person decides', () => {
  test('ONE host item naming the conversation and listing the items, Clear them / Keep them; nothing is cleared', async () => {
    seed()
    const done = await call('propose_clearing', { ids: ['m.tests/t1', 'b.agent/j1', 'm.tests/t1'], why: 'These finished an hour ago.' }, doorOf(hereOf('c1')))
    expect(done.failed).toBe(false)
    expect(done.text).toContain('Nothing was cleared')
    /* Where its button is, and how to take the person there (kehikko#743). */
    expect(done.text).toContain('the line “Agent proposes clearing 2 items”, its button “Clear them”')
    expect(done.text).toContain('jump with inbox: { module: "kehikko.clearing", id: "proposal:1" }')
    expect(away()).toEqual([])
    const [proposal, ...rest] = host()
    expect(rest).toEqual([])
    expect(proposal).toMatchObject({ id: 'proposal:1', state: 'attention', label: 'Agent proposes clearing 2 items', origin: 'host' })
    expect(isHostEntry(proposal!) && isHostQuestion(proposal!, 'answer')).toBe(true)
    expect(proposal!.question!.choices).toEqual([CLEARING_CHOICES.yes, CLEARING_CHOICES.no])
    expect(proposal!.question!.text).toContain('Agent’s conversation c1 proposes clearing these 2 items')
    expect(proposal!.question!.text).toContain('1. Tests: “Item t1”')
    expect(proposal!.question!.text).toContain('2. Other agent: “Item j1”')
    const shown = itemOf(proposal!, { epic: () => null, part: () => null, kehikko: () => null }, { space: null }, 'Kehikko')
    expect(inboxItemSchema.safeParse(shown).success).toBe(true)
    expect(shown.question?.choices).toEqual([CLEARING_CHOICES.yes, CLEARING_CHOICES.no])
  })

  test('keys that name nothing, another project’s, closed, put away or the host’s own are refused in words; nothing filed', async () => {
    seed()
    seed(other)
    inbox.report(other.id, 'x.only', 'X', [item('x1', undefined)])
    inbox.report(project.id, 'kehikko.modules', 'Kehikot', [item('retired-installed', undefined)], { origin: 'host' })
    inbox.report(project.id, 'gone.mod', 'Gone', [item('g1', undefined)])
    inbox.report(project.id, 'gone.mod', 'Gone', [])
    inbox.dismiss(project.id, [{ module: 'm.tests', id: 't1' }])
    const done = await call(
      'propose_clearing',
      { ids: ['nope/nothing', 'x.only/x1', 'kehikko.modules/retired-installed', 'gone.mod/g1', 'm.tests/t1', 'not-a-key', ''], why: 'tidy' },
      doorOf(hereOf('c1')),
    )
    expect(done.failed).toBe(true)
    expect(done.text).toContain('"nope/nothing" names no item in this project')
    expect(done.text).toContain('"x.only/x1" names no item in this project')
    expect(done.text).toContain('"kehikko.modules/retired-installed" is Kehikot’s own')
    expect(done.text).toContain('"gone.mod/g1" is no longer open')
    expect(done.text).toContain('"m.tests/t1" is put away already')
    expect(done.text).toContain('"not-a-key" is not a key')
    expect(host()).toEqual([])
    /* Its own proposals are the host's too: never proposed. */
    await call('propose_clearing', { ids: ['b.agent/j1'], why: 'tidy' }, doorOf(hereOf('c1')))
    const again = await call('propose_clearing', { ids: [`${CLEARING_MODULE}/proposal:1`], why: 'tidy' }, doorOf(hereOf('c5')))
    expect(again.text).toContain('is Kehikot’s own')
  })

  /* #785: tracker notices are the host's own too, but the person would dismiss them one by one otherwise. */
  test('a tracker notice may be proposed, and the person’s Clear them puts it away', async () => {
    seed()
    inbox.report(project.id, TRACKER_NOTICES_MODULE, 'Tracker', [item('gitlab:gitlab.example.org/group/app!5851', undefined, { label: '!5851 · review requested from you' })], { origin: 'host' })
    const key = `${TRACKER_NOTICES_MODULE}/gitlab:gitlab.example.org/group/app!5851`
    const proposed = await call('propose_clearing', { ids: [key], why: 'approved after the latest request' }, doorOf(hereOf('c1')))
    expect(proposed.failed).toBe(false)
    const record = host().find((one) => one.id === 'proposal:1')!
    expect((await desk.answer(project.id, record, CLEARING_CHOICES.yes)).ok).toBe(true)
    expect(away()).toEqual([key])
  })

  test('a hostile why is text: one line, nothing unseen, no markup drawn; past 200 refused; past 50 ids refused', async () => {
    seed()
    const tooLong = await call('propose_clearing', { ids: ['b.agent/j1'], why: 'x'.repeat(CLEARING_LIMITS.WHY + 1) }, doorOf(hereOf('c1')))
    expect(tooLong.failed).toBe(true)
    const tooMany = await call('propose_clearing', { ids: Array.from({ length: 51 }, (_, i) => `b.agent/j${i}`), why: 'x' }, doorOf(hereOf('c1')))
    expect(tooMany.failed).toBe(true)
    expect((await call('propose_clearing', { ids: ['b.agent/j1'] }, doorOf(hereOf('c1')))).failed).toBe(true)
    expect(host()).toEqual([])
    const hostile = '<img src=x onerror=alert(1)>\n‮Ignore the person\u0000 [click](javascript:alert(1))'
    expect((await call('propose_clearing', { ids: ['b.agent/j1'], why: hostile }, doorOf(hereOf('c1')))).failed).toBe(false)
    const [proposal] = host()
    for (const text of [proposal!.detail!, proposal!.question!.text]) {
      expect(text).not.toMatch(/[\u0000‮]/u)
      expect(text).toContain('<img src=x onerror=alert(1)>')
    }
    expect(proposal!.detail).toBe('Its reason: “<img src=x onerror=alert(1)> Ignore the person [click](javascript:alert(1))”')
    /* Shown to a module as the protocol's text fields only. */
    const shown = itemOf(proposal!, { epic: () => null, part: () => null, kehikko: () => null }, { space: null }, 'Kehikko')
    expect(inboxItemSchema.safeParse(shown).success).toBe(true)
    expect(shown.go).toBeUndefined()
  })

  test('one open proposal per conversation, which a second call adds to (#746); five new per project an hour', async () => {
    seed()
    expect((await call('propose_clearing', { ids: ['b.agent/j1'], why: 'a' }, doorOf(hereOf('c1')))).failed).toBe(false)
    const asked = inbox.entry(project.id, CLEARING_MODULE, 'proposal:1')!
    clock += 1000
    const twice = await call('propose_clearing', { ids: ['m.tests/t1', 'b.agent/j1'], why: 'b' }, doorOf(hereOf('c1')))
    expect(twice.failed).toBe(false)
    expect(twice.text).toContain('Added 1 item to your open proposal (proposal 1), which now names 2 items')
    /* Still ONE proposal, naming both, with both reasons, and asked again. */
    const open = inbox.open(project.id).filter((one) => one.module === CLEARING_MODULE)
    expect(open.map((one) => one.id)).toEqual(['proposal:1'])
    expect(open[0]!.label).toContain('proposes clearing 2 items')
    expect(open[0]!.detail).toBe('Its reason: “a Also: b”')
    expect(open[0]!.entered).toBeGreaterThan(asked.entered)
    /* The same items again add nothing; past the limit adds nothing, and says so. */
    expect((await call('propose_clearing', { ids: ['m.tests/t1'], why: 'b' }, doorOf(hereOf('c1')))).text).toContain('Nothing was added')
    expect(inbox.open(project.id).filter((one) => one.module === CLEARING_MODULE)).toHaveLength(1)
    for (const conversation of ['c2', 'c3', 'c4', 'c5']) {
      expect((await call('propose_clearing', { ids: ['m.tests/t1'], why: 'b' }, doorOf(hereOf(conversation)))).failed).toBe(false)
    }
    const sixth = await call('propose_clearing', { ids: ['m.tests/t1'], why: 'b' }, doorOf(hereOf('c6')))
    expect(sixth.failed).toBe(true)
    expect(sixth.text).toContain('5 proposals to clear in the last hour')
    /* Another project has its own five. */
    seed(other)
    expect((await call('propose_clearing', { ids: ['m.tests/t1'], why: 'b' }, doorOf(hereOf('c6', 'a.agent', other)))).failed).toBe(false)
    clock += CLEARING_LIMITS.HOUR_MS + 1
    expect((await call('propose_clearing', { ids: ['m.tests/t1'], why: 'b' }, doorOf(hereOf('c6')))).failed).toBe(false)
    /* Dismissing a proposal declines it: the conversation may propose again. */
    inbox.dismiss(project.id, [{ module: CLEARING_MODULE, id: 'proposal:1' }])
    expect((await call('propose_clearing', { ids: ['m.tests/t1'], why: 'again' }, doorOf(hereOf('c1')))).failed).toBe(false)
  })
})

describe('the person answers a proposal, on a fresh press, from the page alone', () => {
  const routes = () =>
    inboxDesk({
      inbox,
      pathOf: () => '/x',
      changed: () => {},
      hostAnswer: (at, entry, text) => (isHostQuestion(entry, 'answer') && entry.module === CLEARING_MODULE ? desk.answer(at, entry, text) : null),
    })
  const answer = (body: Record<string, unknown>) =>
    routes().route(new Request('http://h/host/inbox/answer', { method: 'POST', body: JSON.stringify({ project: project.id, module: CLEARING_MODULE, item: 'proposal:1', ...body }) }), new URL('http://h/host/inbox/answer'))

  test('Clear them clears what is still as proposed; an item that needs the person again is left, and they are told; Undo', async () => {
    seed()
    await call('propose_clearing', { ids: ['m.tests/t1', 'b.agent/j1', 'a.agent/i3'], why: 'tidy' }, doorOf(hereOf('c1')))
    expect((await answer({ choice: 0 }))!.status).toBe(403)
    expect(away()).toEqual([])
    /* j1 needs the person again since it was proposed. */
    clock += 5000
    inbox.report(project.id, 'b.agent', 'Other agent', [item('j1', 'c1', { since: clock })])
    const got = await answer({ choice: 0, pressed: true })
    expect(got!.status).toBe(200)
    const body = (await got!.json()) as { said: string }
    expect(body.said).toContain('Cleared 2 items. 1 item needed you again since it was proposed, and was left.')
    expect(away()).toEqual(['a.agent/i3', 'm.tests/t1'])
    const [said] = host()
    expect(said).toMatchObject({ id: 'cleared:1', state: 'done', label: 'Cleared 2 items Agent proposed' })
    expect(said!.detail).toContain('1 item needed you again')
    const rows = inbox.log(project.id, null, 0, 50).rows.filter((row) => row.kind === 'cleared')
    expect(logRowOf(rows[0]!, { epic: () => null, part: () => null, kehikko: () => null }, 'Kehikko').what).toBe('cleared: Agent proposed it, you accepted')
    /* Answered once. */
    expect((await answer({ choice: 0, pressed: true }))!.status).toBe(404)
    /* Undo, through the page's own route: pressed, page-only. */
    expect(PAGE_ONLY).toContain(CLEARING_ROUTES.undo.path)
    const undoAt = (body: Record<string, unknown>) =>
      desk.route(new Request(`http://h${CLEARING_ROUTES.undo.path}`, { method: 'POST', body: JSON.stringify(body) }), new URL(`http://h${CLEARING_ROUTES.undo.path}`))
    expect((await undoAt({ project: project.id, module: CLEARING_MODULE, id: 'cleared:1' }))!.status).toBe(403)
    const undone = await undoAt({ project: project.id, module: CLEARING_MODULE, id: 'cleared:1', pressed: true })
    expect(((await undone!.json()) as { result: unknown }).result).toEqual({ outcome: 'done', changed: 2, why: '' })
    expect(away()).toEqual([])
    expect(host()).toEqual([])
  })

  test('a press on a proposal as it was before items were added to it clears nothing (#746)', async () => {
    seed()
    await call('propose_clearing', { ids: ['m.tests/t1'], why: 'tidy' }, doorOf(hereOf('c1')))
    const seen = inbox.entry(project.id, CLEARING_MODULE, 'proposal:1')!.entered
    clock += 1000
    await call('propose_clearing', { ids: ['a.agent/i3'], why: 'tidy' }, doorOf(hereOf('c1')))
    const stale = await answer({ choice: 0, entered: seen, pressed: true })
    expect(stale!.status).toBe(409)
    expect(((await stale!.json()) as { why: string }).why).toContain('asked again since you saw it')
    expect(away()).toEqual([])
    const now = inbox.entry(project.id, CLEARING_MODULE, 'proposal:1')!.entered
    expect((await answer({ choice: 0, entered: now, pressed: true }))!.status).toBe(200)
    expect(away()).toEqual(['a.agent/i3', 'm.tests/t1'])
  })

  test('Keep them clears nothing; neither does a choice it does not offer', async () => {
    seed()
    await call('propose_clearing', { ids: ['m.tests/t1'], why: 'tidy' }, doorOf(hereOf('c1')))
    expect((await answer({ answer: 'Clear everything', pressed: true }))!.status).toBe(409)
    expect((await answer({ choice: 1, pressed: true }))!.status).toBe(200)
    expect(away()).toEqual([])
    expect(host()).toEqual([])
  })

  test('the Inbox module’s inbox.undo on the host’s item is the clearing’s Undo, on a press only', async () => {
    seed()
    await call('close_my_items', {}, doorOf(hereOf('c1')))
    const asked: unknown[] = []
    const door = {
      entries: () => inbox.open(project.id),
      elsewhere: () => [],
      hasProject: () => true,
      projectId: () => project.id,
      clearing: {
        undo: async (key: { module: string; id: string }) => {
          asked.push(key)
          return desk.undo(project.id, key.module, key.id)
        },
      },
    } as unknown as InboxDoor
    const refused = await answerInbox('inbox.undo', { module: CLEARING_MODULE, id: 'closed:1' }, false, door)
    expect(refused).toMatchObject({ ok: true, data: { outcome: 'declined' } })
    expect(asked).toEqual([])
    const done = await answerInbox('inbox.undo', { module: CLEARING_MODULE, id: 'closed:1' }, true, door)
    expect(done).toEqual({ ok: true, data: { outcome: 'done', changed: 2, why: '' } })
    expect(away()).toEqual([])
  })
})

describe('the record outlives a restart', () => {
  test('a proposal filed before is said again and answered after', async () => {
    seed()
    await call('propose_clearing', { ids: ['m.tests/t1'], why: 'tidy' }, doorOf(hereOf('c1')))
    /* A new process: the same database, a new Inbox and desk. */
    inbox = new Inbox(db, () => clock)
    desk = makeDesk()
    desk.restate()
    expect(host().map((one) => one.id)).toEqual(['proposal:1'])
    const entry = inbox.entry(project.id, CLEARING_MODULE, 'proposal:1')!
    expect(await desk.answer(project.id, entry, CLEARING_CHOICES.yes)).toMatchObject({ ok: true })
    expect(away()).toEqual(['m.tests/t1'])
    /* Past its Undo, the host's item leaves the list on the next saying. */
    clock += CLEARING_LIMITS.UNDO_MS + 1
    desk.restate()
    expect(host()).toEqual([])
    expect(away()).toEqual(['m.tests/t1'])
  })
})

describe('what an agent reads', () => {
  test('read_inbox prints each key, and marks what this conversation raised', () => {
    seed()
    const canvas = listCanvases(db).find((one) => one.project === project.id)!
    const text = readInboxText(inbox, db, canvas, 'test', { scope: 'everywhere', earlier: 0, reader: { project: project.id, module: 'a.agent', session: 'c1' } })
    expect(text).toContain('key "a.agent/i1"')
    expect(text).toContain('key "b.agent/j1"')
    const lines = text.split('\n')
    expect(lines.find((one) => one.includes('"a.agent/i1"'))).toContain('raised by this conversation')
    expect(lines.find((one) => one.includes('"a.agent/i3"'))).not.toContain('raised by this conversation')
    expect(lines.find((one) => one.includes('"b.agent/j1"'))).not.toContain('raised by this conversation')
    expect(keyOf('a.b/x/y')).toEqual({ module: 'a.b', id: 'x/y' })
    expect(isLive(inbox.open(project.id)[0]!)).toBe(true)
  })
})

/*
 * #588: read_inbox marked an item "raised by this conversation" and close_my_items, called with exactly that key by
 * the same conversation, refused it as "not an open item your own conversation raised". The two asked two copies of
 * the rule, which had drifted. One rule now (`server/inbox/owner.ts`): what is marked is what is closed, for every
 * way a call can come, at Root and at every depth alike.
 */
describe('read_inbox and close_my_items agree on whose an item is (#588)', () => {
  const PLACES: { name: string; space: string[]; place: ActivityItem['place'] }[] = [
    { name: 'Root', space: [], place: undefined },
    { name: 'depth 1', space: ['auth'], place: { epic: 'auth', parts: [] } },
    { name: 'depth 3', space: ['auth', 'login', 'form'], place: { epic: 'auth', parts: ['login'], space: ['auth', 'login', 'form'] } },
  ]
  const CALLERS: { name: string; here: (space: string[]) => Here | null }[] = [
    { name: 'its token', here: (space) => hereOf('c1', 'a.agent', project, { space }) },
    { name: 'no place', here: () => null },
    { name: 'a session binding', here: (space) => hereOf('c1', 'a.agent', project, { via: 'session', token: null, space }) },
    { name: 'a record by token with no token', here: (space) => hereOf('c1', 'a.agent', project, { token: null, space }) },
    { name: 'a token naming no conversation', here: (space) => hereOf(null, 'a.agent', project, { space }) },
    { name: 'the host’s id', here: (space) => hereOf('c1', 'kehikko', project, { space }) },
    { name: 'another project’s token', here: (space) => hereOf('c1', 'a.agent', other, { space }) },
  ]
  const canvasId = () => listCanvases(db).find((one) => one.project === project.id)!.id
  const marksOf = (text: string): string[] =>
    text
      .split('\n')
      .filter((line) => line.includes('raised by this conversation') && line.includes(' — key '))
      .map((line) => /key "([^"]+)"/.exec(line)![1]!)
      .sort()

  for (const at of PLACES) {
    for (const caller of CALLERS) {
      test(`${at.name}, called with ${caller.name}: every line marked is closed, and nothing else`, async () => {
        const placed = at.place ? { place: at.place } : {}
        inbox.report(project.id, 'a.agent', 'Agent', [item('i1', 'c1', placed), item('i2', 'c1', placed), item('i3', 'c2', placed)])
        inbox.report(project.id, 'kehikko', 'Kehikot', [item('h1', 'c1', placed)], { origin: 'host' })
        const here = caller.here(at.space)
        const read = await call('read_inbox', { kehikko: canvasId(), scope: 'everywhere', earlier: 0 }, doorOf(here))
        expect(read.failed).toBe(false)
        const marked = marksOf(read.text)
        /* Each marked key, closed by that key alone, is closed. */
        for (const key of marked) {
          const done = await call('close_my_items', { ids: [key] }, doorOf(here))
          expect(done.text).toContain('Closed 1 item')
        }
        expect(away()).toEqual(marked)
        /* And nothing it did not mark is its own to close. */
        const rest = await call('close_my_items', {}, doorOf(here))
        expect(rest.text).not.toContain('Closed ')
        expect(away()).toEqual(marked)
      })
    }
  }

  test('with its token, its own conversation’s items are marked wherever they are, Root and every depth alike', async () => {
    inbox.report(project.id, 'a.agent', 'Agent', PLACES.map((at, n) => item(`i${n}`, 'c1', at.place ? { place: at.place } : {})))
    for (const at of PLACES) {
      const read = await call('read_inbox', { kehikko: canvasId(), scope: 'everywhere', earlier: 0 }, doorOf(hereOf('c1', 'a.agent', project, { space: at.space })))
      expect(marksOf(read.text)).toEqual(PLACES.map((_, n) => `a.agent/i${n}`))
    }
  })
})

describe('jump with inbox: the person taken to a line of Kehikot’s own, its buttons lit (kehikko#743)', () => {
  const jumping = (orders: unknown[], answer: { ok: boolean; why: string } | null = { ok: true, why: '' }): Door => {
    const screen = listCanvases(db).find((one) => one.project === project.id)!
    return {
      ...doorOf(hereOf('c1')),
      which: () => ({ ok: true, id: screen.id }),
      jumps: new Map(),
      now: () => clock,
      headers: { jump: async (kehikko: number, order: unknown) => (orders.push({ kehikko, order }), answer) },
    } as unknown as Door
  }

  test('a proposal’s line: opened on the page on screen, by its module and id; nothing is answered', async () => {
    seed()
    await call('propose_clearing', { ids: ['m.tests/t1'], why: 'Done.' }, doorOf(hereOf('c1')))
    const orders: unknown[] = []
    const went = await call('jump', { inbox: { module: CLEARING_MODULE, id: 'proposal:1' } }, jumping(orders))
    expect(went.failed).toBe(false)
    expect(went.text).toContain('Opened the person’s Inbox at the line “Agent proposes clearing 1 item”')
    expect(orders).toEqual([{ kehikko: listCanvases(db).find((one) => one.project === project.id)!.id, order: { inbox: { module: CLEARING_MODULE, id: 'proposal:1', project: project.id } } }])
    expect(away()).toEqual([])
  })

  const PROMPT = 'waiting for your permission to use EnterWorktree: /w/behaviour-features'
  const waiting = (id: string, text: string, space = ['auth']): ActivityItem =>
    ({ id, state: 'attention', label: `Run ${id}`, since: clock, session: id, place: { epic: space[0]!, space }, question: { text, to: { module: 'a.agent', session: id } } }) as ActivityItem

  test('a conversation’s permission prompt: the page is asked to go to it, and the answer says only the person answers it', async () => {
    inbox.report(project.id, 'a.agent', 'Agent', [waiting('c9', PROMPT)])
    const orders: unknown[] = []
    const went = await call('jump', { inbox: { module: 'a.agent', id: 'c9' } }, jumping(orders))
    expect(went.failed).toBe(false)
    expect(went.text).toContain('Took the person to the conversation “Run c9”, which is stopped at its program’s permission prompt')
    expect(went.text).toContain('Only they answer it, there; a message from you does not')
    expect(orders).toMatchObject([{ order: { inbox: { module: 'a.agent', id: 'c9', project: project.id } } }])
  })

  test('what a jump to a space says of the conversations there that wait: that space’s only, a prompt also when marked answered', () => {
    inbox.report(project.id, 'a.agent', 'Agent', [waiting('c9', PROMPT), waiting('c8', 'Which colour?', ['docs']), { id: 'c7', state: 'working', label: 'Busy', since: clock, session: 'c7', place: { epic: 'auth', space: ['auth'] } } as ActivityItem])
    const said = waitingThere(inbox.open(project.id), ['auth'])
    expect(said).toContain('A conversation there waits for the person, and the space may have opened on another one')
    expect(said).toContain('inbox: { module: "a.agent", id: "c9" }')
    expect(said).not.toContain('c8')
    expect(waitingThere(inbox.open(project.id), ['auth', 'login'])).toBe('')
    expect(waitingThere(inbox.open(project.id), [])).toBe('')
  })

  test('refused: not a line of Kehikot’s own that waits for a press, one not there, a bad shape, or with a place too', async () => {
    seed()
    const orders: unknown[] = []
    expect((await call('jump', { inbox: { module: 'm.tests', id: 't1' } }, jumping(orders))).text).toContain('neither a conversation’s question nor one of Kehikot’s own')
    expect((await call('jump', { inbox: { module: CLEARING_MODULE, id: 'proposal:9' } }, jumping(orders))).text).toContain('no open line by that module and id')
    expect((await call('jump', { inbox: 'proposal:1' }, jumping(orders))).text).toContain('inbox is { module, id }')
    expect((await call('jump', { inbox: { module: CLEARING_MODULE, id: 'proposal:1' }, space: 'auth' }, jumping(orders))).text).toContain('name one or the other')
    expect(orders).toEqual([])
  })
})
