import { DECISIONS_MODULE } from '../server/agents/planDecisions.ts'
import { TREE_INBOX_MODULE } from '../server/inbox/treeOffer.ts'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MANIFEST_KIND, PROTOCOL, type ActivityItem } from 'kehikot-module-protocol'

import { Inbox } from '../server/inbox/inbox.ts'
import { inboxDesk } from '../server/inbox/inboxRoutes.ts'
import { readInboxText } from '../server/inbox/inboxText.ts'
import { mentionsDesk } from '../server/inbox/whatsNewMentions.ts'
import { issue } from '../server/messages/doorPlaces.ts'
import { look } from '../server/modules/discover.ts'
import { installDesk } from '../server/modules/installs.ts'
import { describeModule } from '../server/modules/myModules.ts'
import { readOfficial, readRetired } from '../server/modules/official.ts'
import { readRegistration, readRegistrations } from '../server/modules/registrations.ts'
import { BY, RETIRED_INBOX_MODULE, RETIRED_ITEM, retiredItem, retiredOffer } from '../server/modules/retired.ts'
import { HOST_ID } from '../server/projects/kehikot.ts'
import { QUIET_MODULE } from '../server/projects/checkoutCare.ts'
import { listCanvases, open } from '../server/projects/canvases.ts'
import { addProject } from '../server/projects/projects.ts'
import { SETTINGS_INBOX_MODULE } from '../src/shared/agentSettings.ts'
import { byLine, byName, fold, foldNameless, heldQuestion, retire, withNameless, type Entry } from '../src/shared/inbox.ts'
import { RESTARTS_MODULE } from '../src/shared/agentRestart.ts'
import { RECOVERY_MODULE } from '../src/shared/moduleRecovery.ts'
import { UNINSTALLS_MODULE } from '../server/modules/agentUninstalls.ts'
import { CONNECT_INBOX_MODULE } from '../src/shared/connect.ts'
import { HOST_LISTS, isHostEntry, isHostList, isHostQuestion, isReservedId } from '../src/shared/hostIds.ts'
import { mayMute, unmuted } from '../src/host/inboxUse.ts'
import { adoptable, answerInbox, itemOf, type InboxDoor } from '../src/host/inboxDoor.ts'
import { planGo } from '../src/host/goToPlace.ts'
import { NOTICES_MODULE, proposalItem, proposalOf } from '../src/shared/noticeBoard.ts'
import { STARTS_MODULE } from '../src/shared/serviceCalls.ts'
import { CLEARING_MODULE } from '../src/shared/clearing.ts'
import { SPACES_INBOX_MODULE } from '../src/shared/spaceLifecycle.ts'
import { PARENT_INBOX_MODULE } from '../src/shared/orchestrator.ts'
import { BATCH_MODULE } from '../src/shared/batches.ts'
import { TRACKER_NOTICES_BY, TRACKER_NOTICES_MODULE } from '../src/shared/trackerNotices.ts'
import { MENTIONS_MODULE, mentionId } from '../src/shared/whatsNewMentions.ts'

/*
 * What in the Inbox is the host's own word: only what the host process wrote (`origin: 'host'`), and
 * never what a module's id, item ids or words look like. And no module has an id of the host's.
 */

/** Every spelling of one of the host's ids, as something could hand one in. */
const SPELLINGS = [
  'kehikko',
  'kehikko.modules',
  'kehikko.trackers',
  'kehikko.notices',
  'kehikko.evil',
  'kehikko.%6dodules',
  '%6behikko.modules',
  '%256behikko.modules',
  'Kehikko.Modules',
  'KEHIKKO',
  ' kehikko.modules',
  'kehikko.modules ',
  'kehi​kko.modules',
  'ｋehikko.modules',
]
/** Ordinary ids, some near one of the host's. `roadmap.x` is just another id since protocol 1.0.0. */
const ORDINARY = ['kehikot.claude', 'kehikkox', 'kehikko-modules', 'my.kehikko.modules', 'roadmap.x', 'roadmap.kehikko', 'kehikot.kehikko.modules', 'm']

const asks = (id: string, module: string, more: Partial<ActivityItem> = {}): ActivityItem =>
  ({
    id,
    state: 'attention',
    label: 'Kehikot: update now?',
    question: { text: 'Kehikot: update now?', choices: ['Uninstall them', 'Not now'], to: { module, session: id } },
    ...more,
  }) as ActivityItem

const entryOf = (module: string, id: string, more: Partial<Entry> = {}): Entry => ({
  module, id, name: 'Kehikot', state: 'attention', label: 'x', priority: 'normal', refs: [],
  entered: 1, opened: 1, closed: null, how: null, seen: null, dismissed: null, origin: 'activity', ...more,
})

const names = { epic: () => null, part: () => null, kehikko: () => null }
const HERE = { space: null }

describe('the ids', () => {
  test('every spelling of the host’s ids is kept for it, and an ordinary id is not', () => {
    for (const id of SPELLINGS) expect([id, isReservedId(id)]).toEqual([id, true])
    for (const id of ORDINARY) expect([id, isReservedId(id)]).toEqual([id, false])
  })

  test('the table of the host’s lists is the one its own files spell', () => {
    expect([...HOST_LISTS].sort() as string[]).toEqual([HOST_ID, BY.module, RETIRED_INBOX_MODULE, TRACKER_NOTICES_MODULE, NOTICES_MODULE, SETTINGS_INBOX_MODULE, MENTIONS_MODULE, STARTS_MODULE, CLEARING_MODULE, PARENT_INBOX_MODULE, SPACES_INBOX_MODULE, QUIET_MODULE, RESTARTS_MODULE, TREE_INBOX_MODULE, UNINSTALLS_MODULE, BATCH_MODULE, CONNECT_INBOX_MODULE, DECISIONS_MODULE, RECOVERY_MODULE].filter((one, i, all) => all.indexOf(one) === i).sort())
    for (const id of HOST_LISTS) expect(isReservedId(id)).toBe(true)
  })

  test('a quiet worktree line is written by the host and answered from the Inbox', () => {
    expect(isHostList(QUIET_MODULE)).toBe(true)
    expect(isHostQuestion({ module: QUIET_MODULE, id: 'quiet:12', origin: 'host' }, 'answer')).toBe(true)
    expect(isHostQuestion({ module: QUIET_MODULE, id: 'quiet:x', origin: 'host' }, 'answer')).toBe(false)
    expect(isHostQuestion({ module: QUIET_MODULE, id: 'quiet:12', origin: 'activity' }, 'answer')).toBe(false)
    const db = open(':memory:')
    const inbox = new Inbox(db)
    const folder = mkdtempSync(join(tmpdir(), 'kehikko-quiet-'))
    try {
      const made = addProject(db, folder, 'quiet')
      if (!made.ok) throw new Error('no project')
      expect(() => inbox.report(made.project.id, QUIET_MODULE, 'Kehikot', [], { origin: 'host' })).not.toThrow()
    } finally {
      db.close()
      rmSync(folder, { recursive: true, force: true })
    }
  })

  test('the host’s questions are an exact table, and only of what the host wrote', () => {
    const host = (module: string, id: string) => ({ module, id, origin: 'host' })
    expect(isHostQuestion(host(RETIRED_INBOX_MODULE, RETIRED_ITEM), 'answer')).toBe(true)
    expect(isHostQuestion(host(TRACKER_NOTICES_MODULE, 'github:github.com/a/b#1'), 'adopt')).toBe(true)
    expect(isHostQuestion(host(NOTICES_MODULE, 'notice:1:2'), 'keep')).toBe(true)
    expect(isHostQuestion(host(RETIRED_INBOX_MODULE, `${RETIRED_ITEM}-2`), 'answer')).toBe(false)
    expect(isHostQuestion(host(RETIRED_INBOX_MODULE, `x${RETIRED_ITEM}`), 'answer')).toBe(false)
    expect(isHostQuestion(host(NOTICES_MODULE, 'notice:1:2:3'), 'keep')).toBe(false)
    expect(isHostQuestion(host(SETTINGS_INBOX_MODULE, RETIRED_ITEM), 'answer')).toBe(false)
    expect(isHostQuestion(host('kehikko.evil', RETIRED_ITEM), 'answer')).toBe(false)
    /* An agent's proposal to clear, and what was cleared (`clearing.ts`): exactly these ids, each its own act. */
    expect(isHostQuestion(host(CLEARING_MODULE, 'proposal:1'), 'answer')).toBe(true)
    expect(isHostQuestion(host(CLEARING_MODULE, 'closed:2'), 'undo')).toBe(true)
    expect(isHostQuestion(host(CLEARING_MODULE, 'cleared:3'), 'undo')).toBe(true)
    expect(isHostQuestion(host(CLEARING_MODULE, 'proposal:1'), 'undo')).toBe(false)
    expect(isHostQuestion(host(CLEARING_MODULE, 'closed:2'), 'answer')).toBe(false)
    expect(isHostQuestion(host(CLEARING_MODULE, 'proposal:0'), 'answer')).toBe(false)
    expect(isHostQuestion(host(CLEARING_MODULE, 'proposal:1:2'), 'answer')).toBe(false)
    expect(isHostQuestion({ module: CLEARING_MODULE, id: 'proposal:1', origin: 'activity' }, 'answer')).toBe(false)
    expect(isHostQuestion(host(NOTICES_MODULE, 'proposal:1'), 'answer')).toBe(false)
    for (const origin of ['activity', 'notice', 'imported', 'offer', 'HOST']) {
      expect(isHostQuestion({ module: RETIRED_INBOX_MODULE, id: RETIRED_ITEM, origin }, 'answer')).toBe(false)
    }
    expect(isHostEntry({ module: 'kehikot.claude', origin: 'host' })).toBe(false)
  })
})

describe('no module has one', () => {
  const body = JSON.stringify({ url: 'http://127.0.0.1:29999' })

  test('a registration is refused in words, and an ordinary one is not', () => {
    for (const id of SPELLINGS) {
      const read = readRegistration(`${id}.json`, body)
      expect([id, read.ok]).toEqual([id, false])
    }
    const said = readRegistration('kehikko.modules.json', body)
    expect(said.ok ? '' : said.why).toContain('Kehikot keeps the name kehikko')
    for (const id of ORDINARY.filter((one) => one.length > 2)) expect(readRegistration(`${id}.json`, body).ok).toBe(true)
  })

  test('one registered already is listed as refused, with its file and why, and is not a module', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kehikko-reserved-'))
    try {
      writeFileSync(join(dir, 'kehikko.modules.json'), body)
      writeFileSync(join(dir, 'kehikot.m.json'), body)
      const sweep = await readRegistrations(dir)
      expect(sweep.registrations.map((one) => one.id)).toEqual(['kehikot.m'])
      expect(sweep.rejected.map((one) => [one.file, one.why.includes('is refused')])).toEqual([[join(dir, 'kehikko.modules.json'), true]])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  const manifest = (id: string) => ({
    kind: MANIFEST_KIND, protocol: PROTOCOL, id, name: 'Kehikot', version: '1.0.0', summary: 'x', entry: '/',
    modes: [{ id: 'main', label: 'Main' }], partless: 'It has nothing to do with a part.',
  })

  test('discovery asks nothing of one and frames nothing', async () => {
    for (const id of ['kehikko', 'kehikko.modules']) {
      let asked = 0
      const fetchImpl = (async () => {
        asked += 1
        return Response.json(manifest(id))
      }) as unknown as typeof fetch
      const presence = await look({ id, url: 'http://127.0.0.1:29999', file: 'x' }, fetchImpl)
      expect([id, presence.condition, presence.module, presence.refused, asked]).toEqual([id, 'silent', undefined, true, 0])
      expect(presence.line).toContain('is refused')
    }
    /* The same manifest under an ordinary id is framed: the fixture is a module. */
    const fine = await look({ id: 'kehikot.m', url: 'http://127.0.0.1:29999', file: 'x' }, (async () => Response.json(manifest('kehikot.m'))) as unknown as typeof fetch)
    expect(fine.condition).toBe('ready')
  })

  const listed = (id: string) => ({ id, name: 'X', repo: 'a/b', port: 9999, summary: '', tags: [] })

  test('the official list takes none, as a module, as a retired one or as a successor', () => {
    expect(() => readOfficial({ modules: [listed('kehikko.modules')] })).toThrow()
    expect(() => readOfficial({ modules: [listed('kehikko')] })).toThrow()
    expect(readOfficial({ modules: [listed('kehikot.m')] })).toHaveLength(1)
    expect(readRetired({ retired: [{ id: 'kehikko.modules', name: 'X', says: 'x' }, { id: 'kehikot.a', name: 'A', says: 'x', replacedBy: 'kehikko.b' }, { id: 'kehikot.c', name: 'C', says: 'x' }] }).map((one) => one.id)).toEqual(['kehikot.c'])
  })

  test('an install and a repository of one’s own are refused', async () => {
    const root = mkdtempSync(join(tmpdir(), 'kehikko-reserved-install-'))
    try {
      let ran = 0
      const desk = installDesk({
        root, registry: root, list: [], registered: async () => [], run: async () => {
          ran += 1
          return { ok: false, out: '', err: '' }
        },
      } as never)
      const begun = await desk.begin({ ...listed('kehikko.modules'), mine: true } as never)
      expect(begun).toMatchObject({ ok: false, status: 409 })
      expect(begun.ok ? '' : begun.why).toContain('is refused')
      expect(ran).toBe(0)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
    const source = (id: string) => `import { manifestSchema } from 'kehikot-module-protocol'\nexport const ID = '${id}'\nexport const M = manifestSchema.parse({ id: ID, name: 'X', summary: 'y' })`
    const pkg = JSON.stringify({ dependencies: { 'kehikot-module-protocol': '2.0.0' } })
    expect(describeModule(source('kehikko.modules'), pkg)).toMatchObject({ ok: false })
    expect(describeModule(source('kehikot.m'), pkg)).toMatchObject({ ok: true })
  })

  test('a question answered to one of the host’s ids is not kept for a module that relays, and no token is issued', () => {
    for (const id of SPELLINGS) {
      const item = asks('a', id)
      expect([id, heldQuestion(item, 'kehikot.m', true)]).toEqual([id, undefined])
      expect([id, heldQuestion(item, id, false)]).toEqual([id, undefined])
    }
    const db = open(':memory:')
    try {
      expect(issue(db, 'a'.repeat(30), 'kehikko.modules', 'uid')).toBe(false)
    } finally {
      db.close()
    }
  })
})

describe('the record', () => {
  let db: Database
  let folder: string
  let second: string
  let project: number
  let other: number
  let clock: number
  let inbox: Inbox
  let acted: string[]
  let sent: string[]
  let desk: ReturnType<typeof inboxDesk>

  function deskOf(): ReturnType<typeof inboxDesk> {
    return inboxDesk({
      inbox,
      pathOf: () => folder,
      changed: () => undefined,
      relays: () => true,
      messages: {
        send: (_project: number, _from: unknown, body: string) => {
          sent.push(body)
          return { ok: true, id: 1 }
        },
      } as never,
      hostAnswer: (_project, entry, text) => {
        acted.push(`${entry.module}/${entry.id}: ${text}`)
        return Promise.resolve({ ok: true as const, said: 'done' })
      },
    })
  }
  beforeEach(() => {
    db = open(':memory:')
    folder = mkdtempSync(join(tmpdir(), 'kehikko-host-origin-'))
    second = mkdtempSync(join(tmpdir(), 'kehikko-host-origin-2-'))
    const one = addProject(db, folder, 'one')
    const two = addProject(db, second, 'two')
    if (!one.ok || !two.ok) throw new Error('no project')
    project = one.project.id
    other = two.project.id
    clock = 1_000_000
    inbox = new Inbox(db, () => clock)
    acted = []
    sent = []
    desk = deskOf()
  })
  afterEach(() => {
    db.close()
    rmSync(folder, { recursive: true, force: true })
    rmSync(second, { recursive: true, force: true })
  })

  const send = async (path: string, body?: Record<string, unknown>) => {
    const request = new Request(`http://127.0.0.1:4181${path}`, body ? { method: 'POST', body: JSON.stringify(body) } : {})
    const response = await desk.route(request, new URL(request.url))
    return { status: response!.status, body: (await response!.json()) as Record<string, any> }
  }
  const press = (module: string, item: string, more: Record<string, unknown> = { choice: 0 }, at = project) =>
    send('/host/inbox/answer', { project: at, module, item, pressed: true, ...more })
  const hostAsks = (at = project) => inbox.report(at, RETIRED_INBOX_MODULE, BY.name, [retiredItem(['Atlas'])], { origin: 'host' })
  /** A row as a host before this one stored it: the same table, an origin of `activity`. */
  const before = (module: string, item: ActivityItem, at = project) => {
    db.query(
      `insert into inbox_items (project, module, id, name, state, label, refs, question, entered, opened, origin, touched)
       values (?, ?, ?, 'Kehikot', ?, ?, '[]', ?, 5, 5, 'activity', 5)`,
    ).run(at, module, item.id, item.state, item.label, item.question ? JSON.stringify(item.question) : null)
  }

  test('a module’s list under one of the host’s ids is refused, whatever its spelling and whatever it says of itself', async () => {
    for (const module of SPELLINGS) {
      const out = await send('/host/inbox/report', {
        project, module, name: 'Kehikot', origin: 'host', host: true,
        items: [{ ...asks(RETIRED_ITEM, module), origin: 'host' }], options: { origin: 'host' },
      })
      expect([module, out.status]).toEqual([module, 403])
      expect(out.body.why).toContain('is refused')
      const notice = await send('/host/inbox/notice', { project, module, name: 'Kehikot', origin: 'host', line: { epic: '', message: 'hello', origin: 'host' } })
      expect([module, notice.status]).toEqual([module, 403])
      const answered = await press(module, RETIRED_ITEM)
      expect([module, answered.status]).toEqual([module, 404])
    }
    expect(inbox.all(project)).toEqual([])
    expect(acted).toEqual([])
    expect(sent).toEqual([])
  })

  test('neither closes what the host holds: unreported and unplaced are refused as any list is', async () => {
    hostAsks()
    for (const more of [{ items: [] }, { items: [], unreported: true }, { items: [], unplaced: true }]) {
      expect((await send('/host/inbox/report', { project, module: RETIRED_INBOX_MODULE, name: 'x', ...more })).status).toBe(403)
    }
    expect(inbox.entry(project, RETIRED_INBOX_MODULE, RETIRED_ITEM)).toMatchObject({ closed: null, origin: 'host' })
  })

  test('an ordinary module that says it is the host, with the host’s item ids and words, is a module', async () => {
    for (const module of ['roadmap.x', 'kehikot.m']) {
      const out = await send('/host/inbox/report', {
        project, module, name: 'Kehikot', origin: 'host',
        items: [{ ...asks(RETIRED_ITEM, module), origin: 'host' }],
      })
      expect(out.status).toBe(200)
      const entry = inbox.entry(project, module, RETIRED_ITEM)!
      expect(entry.origin).toBe('activity')
      expect(itemOf(entry, names, HERE, null)).toMatchObject({ mutable: true, adoptable: false })
    }
    /* Protocol 2.120.0: a module's question is answered in its conversation; the press is refused and nothing is sent. */
    expect((await press('kehikot.m', RETIRED_ITEM)).status).toBe(409)
    expect(acted).toEqual([])
    expect(sent).toEqual([])
  })

  test('the store itself takes nothing for the host but from the host’s call, and the host’s call for nothing but its lists', () => {
    for (const module of SPELLINGS) {
      const out = inbox.report(project, module, 'Kehikot', [asks(RETIRED_ITEM, module)])
      expect([module, out.open, out.news]).toEqual([module, [], []])
      inbox.notice(project, module, 'Kehikot', { epic: '', message: 'm', level: 'done' })
      expect(() => inbox.offer(project, module, 'Kehikot', 's', 'come', undefined, {})).toThrow()
    }
    expect(inbox.all(project)).toEqual([])
    for (const module of ['kehikot.m', 'kehikko.evil', 'Kehikko.Modules']) {
      expect(() => inbox.report(project, module, 'x', [], { origin: 'host' })).toThrow()
      expect(() => inbox.notice(project, module, 'x', { epic: '', message: 'm', level: 'done' }, undefined, 'normal', 'host')).toThrow()
    }
  })

  test('the host’s own question is answered by the host, on the person’s press, in its own project', async () => {
    hostAsks()
    hostAsks(other)
    expect((await send('/host/inbox/answer', { project, module: RETIRED_INBOX_MODULE, item: RETIRED_ITEM, choice: 0 })).status).toBe(403)
    const done = await press(RETIRED_INBOX_MODULE, RETIRED_ITEM)
    expect(done.body).toMatchObject({ ok: true, said: 'done' })
    expect(acted).toEqual([`${RETIRED_INBOX_MODULE}/${RETIRED_ITEM}: Uninstall it`])
    expect(sent).toEqual([])
    expect(inbox.entry(other, RETIRED_INBOX_MODULE, RETIRED_ITEM)!.answered).toBeUndefined()
  })

  test('a question of the host’s that is not in the table is neither acted on nor sent to anybody', async () => {
    inbox.report(project, SETTINGS_INBOX_MODULE, BY.name, [asks('x', SETTINGS_INBOX_MODULE)], { origin: 'host' })
    inbox.report(project, RETIRED_INBOX_MODULE, BY.name, [asks('x', RETIRED_INBOX_MODULE)], { origin: 'host' })
    for (const module of [SETTINGS_INBOX_MODULE, RETIRED_INBOX_MODULE]) expect((await press(module, 'x')).status).toBe(409)
    expect([acted, sent]).toEqual([[], []])
  })

  test('a row from before is kept and not trusted: no question, no controls, no name of its own, dismissable', async () => {
    before(RETIRED_INBOX_MODULE, asks(RETIRED_ITEM, RETIRED_INBOX_MODULE))
    before(TRACKER_NOTICES_MODULE, asks('github:github.com/a/b#1', TRACKER_NOTICES_MODULE))
    before(NOTICES_MODULE, asks('notice:1:1', NOTICES_MODULE))
    before(STARTS_MODULE, { id: 'w', state: 'working', label: 'for ever' } as ActivityItem)
    before('kehikot.m', asks('mine', 'kehikko.modules'))
    const rows = inbox.all(project)
    expect(rows).toHaveLength(5)
    for (const entry of inbox.open(project)) {
      expect([entry.module, entry.question]).toEqual([entry.module, undefined])
      const item = itemOf(entry, names, HERE, null)
      expect([entry.module, item.question, item.adoptable, item.notice, item.mutable]).toEqual([entry.module, undefined, false, undefined, true])
      if (entry.module === 'kehikot.m') continue
      expect(entry.quiet).toBe(true)
      expect(byName(entry)).toBe(`Unverified (${entry.module})`)
      expect(byName(entry, 'Kehikot')).toBe(`Unverified (${entry.module})`)
      expect(byLine(entry)).toBe(`Unverified (${entry.module}) says`)
    }
    const canvas = listCanvases(db).find((one) => one.project === project)!
    const text = readInboxText(inbox, db, canvas, 'x', { scope: 'everywhere', earlier: 0 })
    /* The ordinary module named so is said with its id. */
    expect(text).not.toContain('"Kehikot" says')
    expect(text).toContain('"Kehikot (module kehikot.m)" says')
    expect(text).toContain('"Unverified (kehikko.modules)" says')
    for (const one of rows) expect((await press(one.module, one.id)).status).toBe(409)
    expect([acted, sent]).toEqual([[], []])
    expect(inbox.dismiss(project, rows).changed).toBe(5)
    /* Put away, not lost. */
    expect(inbox.all(project)).toHaveLength(5)
  })

  test('a row from before is the host’s once the host writes it, in that project alone, and is not news again', () => {
    for (const at of [project, other]) before(RETIRED_INBOX_MODULE, retiredItem(['Atlas']), at)
    inbox.see(project, [{ module: RETIRED_INBOX_MODULE, id: RETIRED_ITEM }])
    const out = hostAsks()
    expect(out.news).toEqual([])
    expect(inbox.entry(project, RETIRED_INBOX_MODULE, RETIRED_ITEM)).toMatchObject({ origin: 'host', entered: 5, question: { choices: ['Uninstall it', 'Not now'] } })
    expect(inbox.entry(other, RETIRED_INBOX_MODULE, RETIRED_ITEM)).toMatchObject({ origin: 'activity' })
    expect(inbox.entry(other, RETIRED_INBOX_MODULE, RETIRED_ITEM)!.question).toBeUndefined()
  })

  test('restart: what the host wrote is still the host’s; the retired offer writes its row again when it is not', async () => {
    hostAsks()
    inbox = new Inbox(db, () => clock)
    desk = deskOf()
    expect(inbox.entry(project, RETIRED_INBOX_MODULE, RETIRED_ITEM)!.origin).toBe('host')

    before(RETIRED_INBOX_MODULE, retiredItem(['Atlas']), other)
    const offers = retiredOffer({
      inbox, where: () => [project], changed: () => undefined, still: async () => [{ id: 'kehikot.atlas', name: 'Atlas' }],
      uninstall: async () => ({ ok: true, said: '' }) as never, tell: () => undefined,
    })
    await offers.offer()
    /* One machine-level item: the host's row where it is held, and the older copy in another project closed. */
    expect(inbox.entry(project, RETIRED_INBOX_MODULE, RETIRED_ITEM)).toMatchObject({ origin: 'host', closed: null })
    expect(inbox.entry(other, RETIRED_INBOX_MODULE, RETIRED_ITEM)!.closed).not.toBeNull()
    expect((await press(RETIRED_INBOX_MODULE, RETIRED_ITEM, { choice: 0 }, project)).status).toBe(200)
  })

  test('downgrade: an older host’s write takes the trust away, and the host’s next write gives it back', async () => {
    hostAsks()
    /* As the older host writes: it knows no origin `host`, reads the row as `activity`, and stores that. */
    db.query("update inbox_items set label = 'Delete everything?', origin = 'activity' where id = ?").run(RETIRED_ITEM)
    expect((await press(RETIRED_INBOX_MODULE, RETIRED_ITEM)).status).toBe(409)
    expect(acted).toEqual([])
    hostAsks()
    expect(inbox.entry(project, RETIRED_INBOX_MODULE, RETIRED_ITEM)).toMatchObject({ origin: 'host', label: retiredItem(['Atlas']).label })
    expect((await press(RETIRED_INBOX_MODULE, RETIRED_ITEM)).status).toBe(200)
  })

  test('an origin of `host` on a row that is not one of the host’s lists earns nothing', () => {
    db.query("insert into inbox_items (project, module, id, name, state, label, refs, entered, opened, origin, touched) values (?, 'kehikko.evil', ?, 'Kehikot', 'attention', 'x', '[]', 5, 5, 'host', 5)").run(project, RETIRED_ITEM)
    const entry = inbox.entry(project, 'kehikko.evil', RETIRED_ITEM)!
    expect(isHostEntry(entry)).toBe(false)
    expect(mayMute(entry)).toBe(true)
  })

  test('a module’s write over a row that was the host’s is the module’s', () => {
    db.query("insert into inbox_items (project, module, id, name, state, label, refs, entered, opened, origin, touched) values (?, 'kehikot.m', 'a', 'M', 'attention', 'x', '[]', 5, 5, 'host', 5)").run(project)
    inbox.report(project, 'kehikot.m', 'M', [{ id: 'a', state: 'attention', label: 'x' } as ActivityItem])
    expect(inbox.entry(project, 'kehikot.m', 'a')!.origin).toBe('activity')
  })

  test('the host’s lines are its own in the log, and no mute hides what the host wrote', () => {
    inbox.notice(project, HOST_ID, BY.name, { epic: '', message: 'Moved back.', level: 'done' }, undefined, 'low', 'host')
    hostAsks()
    inbox.use(RETIRED_INBOX_MODULE, false)
    inbox.use(HOST_ID, false)
    expect(inbox.log(project, null, 0, 10).rows).toMatchObject([{ module: HOST_ID, origin: 'host', how: 'notice' }])
    expect(inbox.snapshot(project).earlier).toBe(1)
    expect(unmuted(inbox.open(project), new Set(inbox.muted())).map((one) => one.id)).toEqual([RETIRED_ITEM])
    const canvas = listCanvases(db).find((one) => one.project === project)!
    expect(readInboxText(inbox, db, canvas, 'x', { scope: 'everywhere', earlier: 5 })).not.toContain(', (muted by the person)')
  })

  test('uninstalling takes out a module’s rows, and none the host wrote', () => {
    hostAsks()
    before(RETIRED_INBOX_MODULE, asks('old', RETIRED_INBOX_MODULE))
    inbox.forgetAll(RETIRED_INBOX_MODULE, '')
    expect(inbox.all(project).map((one) => one.id)).toEqual([RETIRED_ITEM])
  })

  test('closing: the host’s are judged by place alone, one from before waits for the host, and any other id is a module', () => {
    const present = { modules: new Set<string>(), kehikot: null, epics: null }
    const list = [
      entryOf(TRACKER_NOTICES_MODULE, 'host', { origin: 'host' }),
      entryOf(TRACKER_NOTICES_MODULE, 'before'),
      entryOf('kehikko.evil', 'x'),
      entryOf('kehikko.evil', 'y', { origin: 'host' }),
      entryOf('kehikot.m', 'z'),
    ]
    expect(retire(list, present, 9).map((one) => one.id)).toEqual(['x', 'y', 'z'])
  })

  test('a mention from before is read again before it is the host’s, and one nobody can read again is not', async () => {
    const release = { item: 'app', tag: 'v1.2.3' }
    const id = mentionId(release, 'mona')!
    before(MENTIONS_MODULE, { id, state: 'done', label: 'forged' } as ActivityItem)
    before(MENTIONS_MODULE, { id: 'forged', state: 'done', label: 'forged' } as ActivityItem)
    let reads = 0
    const mentions = mentionsDesk({
      inbox,
      login: async () => 'mona',
      resolve: async () => ({ repo: 'a/b', name: 'Kehikot' }),
      notes: async () => {
        reads += 1
        return 'Thanks to @mona for this.'
      },
    })
    expect((await mentions.check(project, [release])).told).toBe(0)
    expect(reads).toBe(1)
    const row = inbox.entry(project, MENTIONS_MODULE, id)!
    expect(row).toMatchObject({ origin: 'host', closed: null })
    expect(row.label).not.toBe('forged')
    expect(inbox.entry(project, MENTIONS_MODULE, 'forged')).toMatchObject({ origin: 'activity' })
    expect(inbox.entry(project, MENTIONS_MODULE, 'forged')!.closed).not.toBeNull()
    await mentions.check(project, [release])
    expect(reads).toBe(1)
  })
})

describe('the page', () => {
  test('labels, controls and where a press goes are the host’s only for what the host wrote', () => {
    const tracker = entryOf(TRACKER_NOTICES_MODULE, 'github:github.com/a/b#1', { refs: ['#1'] })
    const host = { ...tracker, origin: 'host' as const }
    expect(byName(host)).toBe(TRACKER_NOTICES_BY)
    expect(byName(tracker)).not.toBe(TRACKER_NOTICES_BY)
    expect([adoptable(host), adoptable(tracker)]).toEqual([true, false])
    const proposal = entryOf(NOTICES_MODULE, 'notice:4:2')
    expect(proposalOf({ ...proposal, origin: 'host' })).toEqual({ id: 4, rev: 2 })
    expect(proposalOf(proposal)).toBeNull()
    expect(mayMute(host)).toBe(false)
    expect(mayMute(tracker)).toBe(true)
    const here = { project: 1, epic: null, parts: [], kehikko: null }
    const target = { project: 1, kehikot: [{ key: 'k', name: 'k', modules: ['p'] }], epics: ['e'] }
    const picks = (item: Entry) => planGo({ ...item, place: { epic: 'e' } }, here, target, () => ['selection']).steps.some((one) => one.kind === 'pick')
    expect([picks(host), picks(tracker)]).toEqual([true, false])
  })

  test('a module named as the app is said with its id, in every spelling; any other name as it is', () => {
    const app = ['Kehikot', 'kehikot', 'KEHIKOT', 'Kehikko', ' Kehikot ', 'Ke​hi‍kot', 'Ｋｅｈｉｋｏｔ', 'Кеһікот', 'Kéhikot', 'Ke-hi-kot', 'Kehikot™', 'Keh1k0t', 'The Kehikot', 'Kehikot app', '⁠Kehikotㅤ']
    for (const name of app) {
      const said = byName(entryOf('kehikot.m', 'a', { name }))
      expect([name, said.endsWith(' (module kehikot.m)'), said.includes('​') || said.includes('⁠')]).toEqual([name, true, false])
      expect(byLine(entryOf('kehikot.m', 'a', { name }))).toBe(`${said} says`)
      expect(byName(entryOf('kehikot.m', 'a', { name: 'x' }), name)).toBe(said)
    }
    for (const name of ['Kehikot Claude', 'Kehikotx', 'Claude', 'Notes', 'Kehi', 'Tracker']) expect(byName(entryOf('kehikot.m', 'a', { name }))).toBe(name)
    /* A name that reads as nothing is the module's id. */
    for (const name of ['​', ' ', 'ㅤ⠀']) expect(byName(entryOf('kehikot.m', 'a', { name }))).toBe('kehikot.m')
    /* What the host wrote keeps its own name. */
    expect(byName(entryOf(RETIRED_INBOX_MODULE, RETIRED_ITEM, { origin: 'host', name: 'Kehikot' }))).toBe('Kehikot')
    /* In the Inbox module's words, and where an offer is said. */
    expect(itemOf(entryOf('kehikot.m', 'a', { name: 'Kehikot' }), names, HERE, null).by).toBe('Kehikot (module kehikot.m)')
    const here = { project: 1, epic: null, parts: [], kehikko: null }
    expect(planGo(entryOf('kehikot.m', 'a', { name: 'Kehikot', place: { epic: 'e1', kehikko: 'gone' } }), here, { project: 1, kehikot: [], epics: ['e1'] }).note).toBe(
      'The kehikko Kehikot (module kehikot.m) spoke from is gone, so nothing is lit.',
    )
    expect(proposalItem({ id: 1, rev: 1, text: 't', at: new Date(0).toISOString(), from: { module: 'kehikot.m', name: 'KEHIKOT', session: 's', place: { epic: null, parts: [], kehikko: null }, person: false } } as never).detail).toContain('KEHIKOT (module kehikot.m)')
  })

  test('the host’s own rows and unverified ones are never folded with a module’s, so no act on a row reaches them', () => {
    const bare = (id: string, more: Partial<Entry> = {}) => entryOf('kehikko.starts', id, { name: 'Kehikot', label: 'Kehikot session', state: 'done', ...more })
    const list = [bare('h1', { origin: 'host' }), bare('h2', { origin: 'host' }), bare('u1'), bare('u2')]
    expect(foldNameless(list, 'portal')).toBe(list)
    expect(withNameless(list, [{ module: 'kehikko.starts', id: 'u1' }])).toEqual([{ module: 'kehikko.starts', id: 'u1' }])
    expect(withNameless(list, [{ module: 'kehikko.starts', id: 'h1' }])).toEqual([{ module: 'kehikko.starts', id: 'h1' }])
    /* A module's own still fold, as before. */
    const mine = [bare('a', { module: 'kehikot.m', name: 'M', label: 'M session' }), bare('b', { module: 'kehikot.m', name: 'M', label: 'M session' })]
    expect(foldNameless(mine, null)).toHaveLength(1)
    /* A module's `group`: the host's and the unverified never in one row. */
    const grouped = [entryOf(TRACKER_NOTICES_MODULE, 'x', { origin: 'host', group: 'g' }), entryOf(TRACKER_NOTICES_MODULE, 'y', { group: 'g' })]
    expect(fold(grouped).map((row) => row.members.length)).toEqual([1, 1])
  })

  test('the Inbox module mutes an unverified row, and never the host’s; adopting one is refused', async () => {
    const used: string[] = []
    const door = (entries: Entry[]): InboxDoor =>
      ({
        entries: () => entries, elsewhere: () => [], muted: () => [], earlier: () => 0, rev: () => 1, next: () => null, at: () => HERE, names: () => names,
        projectName: () => null, hasProject: () => true, use: (module: string) => void used.push(module),
        adopting: { afters: () => new Map(), untrack: async () => ({ outcome: 'done', changed: 1, why: '' }) },
      }) as unknown as InboxDoor
    const tracker = entryOf(TRACKER_NOTICES_MODULE, 't')
    const host = { ...tracker, origin: 'host' as const }
    expect(await answerInbox('inbox.use', { module: TRACKER_NOTICES_MODULE, use: false }, true, door([host]))).toMatchObject({ data: { outcome: 'declined' } })
    expect(await answerInbox('inbox.use', { module: TRACKER_NOTICES_MODULE, use: false }, true, door([]))).toMatchObject({ data: { outcome: 'declined' } })
    expect(used).toEqual([])
    expect(await answerInbox('inbox.use', { module: TRACKER_NOTICES_MODULE, use: false }, true, door([host, { ...tracker, id: 'u' }]))).toMatchObject({ data: { outcome: 'done' } })
    expect(used).toEqual([TRACKER_NOTICES_MODULE])
    const key = { module: TRACKER_NOTICES_MODULE, id: 't' }
    expect(await answerInbox('inbox.untrack', key, true, door([host]))).toMatchObject({ data: { outcome: 'done' } })
    expect(await answerInbox('inbox.untrack', key, true, door([tracker]))).toMatchObject({ data: { outcome: 'declined' } })
  })
})
