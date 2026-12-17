import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { INBOX_ANSWERED_THERE, LANDED_WAIT_MS, LAND_WITHIN_MS, landedWaitFor, inboxReadResult, type ActivityItem } from 'kehikot-module-protocol'

import { Inbox } from '../server/inbox/inbox.ts'
import { inboxDesk } from '../server/inbox/inboxRoutes.ts'
import { BY, RETIRED_INBOX_MODULE, RETIRED_ITEM, retiredItem } from '../server/modules/retired.ts'
import { open } from '../server/projects/canvases.ts'
import { addProject } from '../server/projects/projects.ts'
import { needing, needsPerson, tally, threadOf, type Entry } from '../src/shared/inbox.ts'
import { answerInbox, itemOf, readOf, type InboxDoor } from '../src/host/inboxDoor.ts'
import { needingCount } from '../src/host/inboxBar.ts'
import { captured, focusWhenReleased, goToken, goesToConversation, missedSaid, releaseAll, waitForLanding, type GoneTo } from '../src/host/goToIt.ts'
import { NOTICES_MODULE, NOTICES_BY, proposalItem } from '../src/shared/noticeBoard.ts'
import { readFileSync } from 'node:fs'

/*
 * Protocol 2.120.0: the Inbox notifies; a module's question is answered in its conversation. The host
 * answers only its own questions, groups one conversation's into one row and one count, and Go to it
 * clears what it captured once the page landed — never a newer question, never after `none`.
 */

const M = 'kehikot.agent'
const O = 'kehikot.other'
const names = { epic: () => null, part: () => null, kehikko: () => null }
const HERE = { space: null }

const ask = (id: string, more: Partial<ActivityItem> & Record<string, unknown> = {}): ActivityItem =>
  ({
    id,
    state: 'attention',
    label: `asks ${id}`,
    question: { text: `Question ${id}?`, choices: ['Yes', 'No'], to: { module: M, session: 's1' } },
    ...more,
  }) as ActivityItem

describe('the record', () => {
  let db: Database
  let folder: string
  let project: number
  let clock: number
  let inbox: Inbox
  let sent: string[]
  let acted: string[]
  let desk: ReturnType<typeof inboxDesk>

  beforeEach(() => {
    db = open(':memory:')
    folder = mkdtempSync(join(tmpdir(), 'kehikko-notify-'))
    const one = addProject(db, folder, 'one')
    if (!one.ok) throw new Error('no project')
    project = one.project.id
    clock = 1_000_000
    inbox = new Inbox(db, () => clock)
    sent = []
    acted = []
    desk = inboxDesk({
      inbox,
      pathOf: () => folder,
      changed: () => undefined,
      relays: () => true,
      messages: { send: (_p: number, _f: unknown, body: string) => (sent.push(body), { ok: true, id: 1 }) } as never,
      hostAnswer: (_p, entry, text) => (acted.push(`${entry.module}/${entry.id}: ${text}`), Promise.resolve({ ok: true as const, said: 'done' })),
    })
  })
  afterEach(() => {
    db.close()
    rmSync(folder, { recursive: true, force: true })
  })

  const send = async (path: string, body: Record<string, unknown>) => {
    const request = new Request(`http://127.0.0.1:4181${path}`, { method: 'POST', body: JSON.stringify(body) })
    const response = await desk.route(request, new URL(request.url))
    return { status: response!.status, body: (await response!.json()) as Record<string, any> }
  }
  const report = (items: ActivityItem[], module = M) => inbox.report(project, module, 'Agent', items)
  const press = (module: string, item: string, more: Record<string, unknown> = { choice: 0 }) =>
    send('/host/inbox/answer', { project, module, item, pressed: true, ...more })
  const door = (): InboxDoor =>
    ({
      entries: () => inbox.open(project), elsewhere: () => [], muted: () => [], earlier: () => 0, rev: () => 1, next: () => null, at: () => HERE, names: () => names,
      projectName: () => null, hasProject: () => true,
      answer: async () => (sent.push('door answer'), { ok: true }),
    }) as unknown as InboxDoor

  test('every kind of module question reads as text, with no question to answer, and is refused with the sentence; nothing is sent', async () => {
    report([
      ask('decision'),
      ask('relay', { question: { text: 'Relay?', to: { module: O, session: 'theirs' }, replyTo: 3 } as never }),
      ask('refused', { label: 'Allow Bash: rm?', question: { text: 'Allow Bash: rm?', choices: ['Yes, allow it', 'No, do it another way'], to: { module: M, session: 's1' } } as never }),
    ])
    const read = inboxReadResult.parse(readOf(door()))
    for (const item of read.items) {
      expect(item.question).toBeUndefined()
      expect(item.asks?.text).toBeTruthy()
    }
    for (const id of ['decision', 'relay', 'refused']) {
      const out = await press(M, id)
      expect([id, out.status, out.body.why]).toEqual([id, 409, INBOX_ANSWERED_THERE])
      expect(await answerInbox('inbox.answer', { module: M, id, choice: 'Yes' }, true, door())).toMatchObject({ data: { outcome: 'declined', why: INBOX_ANSWERED_THERE } })
      expect(await answerInbox('inbox.answer', { module: M, id, answer: 'my words' }, true, door())).toMatchObject({ data: { outcome: 'declined', why: INBOX_ANSWERED_THERE } })
    }
    expect(sent).toEqual([])
    expect(db.query('select count(*) as n from inbox_moves where act is not null').get()).toEqual({ n: 0 })
  })

  test('the host’s own question still answers, and only on a press', async () => {
    inbox.report(project, RETIRED_INBOX_MODULE, BY.name, [retiredItem(['Atlas'])], { origin: 'host' })
    expect((await send('/host/inbox/answer', { project, module: RETIRED_INBOX_MODULE, item: RETIRED_ITEM, choice: 0 })).status).toBe(403)
    const out = await press(RETIRED_INBOX_MODULE, RETIRED_ITEM)
    expect(out.status).toBe(200)
    expect(acted).toHaveLength(1)
    expect(itemOf(inbox.entry(project, RETIRED_INBOX_MODULE, RETIRED_ITEM)!, names, HERE, null).question).toBeDefined()
    expect(sent).toEqual([])
  })

  test('a relay’s question to another module’s session is neither merged into that conversation nor redirected', () => {
    report([ask('relay', { question: { text: 'Relay?', to: { module: O, session: 's1' } } as never })])
    report([ask('mine', { session: 's1' } as never)], O)
    const relay = inbox.entry(project, M, 'relay')!
    expect(relay.question).toEqual({ text: 'Relay?', choices: [] })
    expect(relay.session).toBeUndefined()
    expect(threadOf(relay)).toBeNull()
    expect(threadOf(inbox.entry(project, O, 'mine')!)).not.toBe(threadOf(inbox.entry(project, M, 'relay')!))
  })

  test('`session` is the reporter’s own: the same session id under two modules is two conversations', () => {
    report([ask('a', { session: 'shared' } as never)])
    report([ask('b', { session: 'shared', question: { text: 'B?', to: { module: O, session: 'shared' } } } as never)], O)
    const [a, b] = [inbox.entry(project, M, 'a')!, inbox.entry(project, O, 'b')!]
    expect(threadOf(a)).not.toBe(threadOf(b))
    expect(needing(inbox.open(project))).toHaveLength(2)
  })

  test('six choices, markup and URLs: text kept, choices gone, nothing else', () => {
    report([ask('m', { question: { text: '<b>Merge</b> https://x.example?', choices: ['1', '2', '3', '4', '5', '6'], to: { module: M, session: 's1' } } as never })])
    const item = itemOf(inbox.entry(project, M, 'm')!, names, HERE, null)
    expect(item.asks?.text).toBe('<b>Merge</b> https://x.example?')
    expect(JSON.stringify(item)).not.toContain('"choices"')
  })

  test('one conversation is one count and one row key, however many; 500 of them too', () => {
    report(Array.from({ length: 60 }, (_, i) => ask(`q${i}`, { since: 1_000 + i })))
    const open = inbox.open(project)
    expect(needing(open)).toHaveLength(1)
    expect(needingCount(open)).toBe(1)
    expect(tally(open, HERE).needHere).toBe(1)
    const read = readOf(door())
    expect(new Set(read.items.map((one) => one.asks?.thread)).size).toBe(1)
    expect(read.items[0]!.asks?.count).toBe(60)
    const many: Entry[] = Array.from({ length: 500 }, (_, i) => ({ ...open[0]!, id: `x${i}` }))
    expect(needing(many)).toHaveLength(1)
  })

  test('notices, offers and research never need the person; an answered question no longer counts', () => {
    inbox.report(project, NOTICES_MODULE, NOTICES_BY, [proposalItem({ id: 1, rev: 1, text: 'keep?', at: new Date(0).toISOString(), from: { module: M, name: 'A', session: 's', place: { epic: null, parts: [], kehikko: null }, person: false } } as never)], { origin: 'host' })
    report([{ id: 'r', state: 'done', label: 'Research', event: 'research-complete' } as ActivityItem])
    expect(needing(inbox.open(project))).toEqual([])
    /* An answer sent from the Inbox before the update: the row says so and does not count again. */
    report([ask('old', { question: { text: 'Old?', choices: ['Yes'], to: { module: M, session: 's1' } } as never })])
    const was = inbox.entry(project, M, 'old')!
    db.query('update inbox_items set answered = ? where project = ? and module = ? and id = ?').run(JSON.stringify({ entered: was.entered, at: 1, text: 'Yes' }), project, M, 'old')
    report([ask('old', { question: { text: 'Old?', to: { module: M, session: 's1' } } as never })])
    const now = inbox.entry(project, M, 'old')!
    expect(needsPerson(now)).toBe(false)
    expect(itemOf(now, names, HERE, null).asks?.answered).toBe('Yes')
    expect(needing(inbox.open(project))).toEqual([])
  })

  test('went clears what was captured at the press, once; a newer question and the host’s own stay', async () => {
    report([ask('a', { since: 10 }), ask('b', { since: 20 })])
    const keys = captured(inbox.open(project), inbox.entry(project, M, 'b')!)
    expect(keys.map((one) => one.id).sort()).toEqual(['a', 'b'])
    /* A newer question of the same conversation arrives during Go: `b` moves on, `c` is new. */
    report([ask('a', { since: 10 }), ask('b', { since: 30 }), ask('c', { since: 40 })])
    inbox.report(project, RETIRED_INBOX_MODULE, BY.name, [retiredItem(['Atlas'])], { origin: 'host' })
    const hostKey = { module: RETIRED_INBOX_MODULE, id: RETIRED_ITEM, entered: inbox.entry(project, RETIRED_INBOX_MODULE, RETIRED_ITEM)!.entered }
    const out = await send('/host/inbox/act', { project, do: 'went', keys: [...keys, hostKey] })
    expect(out.body.changed).toBe(1)
    expect(needing(inbox.open(project)).map((one) => one.id).sort()).toEqual(['b', RETIRED_ITEM].sort())
    expect((await send('/host/inbox/act', { project, do: 'went', keys })).body.changed).toBe(0)
    expect(db.query("select count(*) as n from inbox_moves where act = 'went'").get()).toEqual({ n: 1 })
    expect((await send('/host/inbox/act', { project, do: 'went', keys: [{ module: M, id: 'a' }] })).status).toBe(400)
  })

  test('restart: a kept question reappears once, a cleared one stays cleared, the conversation stays one', async () => {
    report([ask('a', { since: 10 }), ask('b', { since: 20 })])
    await send('/host/inbox/act', { project, do: 'went', keys: [{ module: M, id: 'a', entered: 10 }] })
    /* The host restarts: the same database, a new store; the module reports its kept list again. */
    inbox = new Inbox(db, () => clock)
    report([ask('a', { since: 10 }), ask('b', { since: 20 })])
    const open = inbox.open(project)
    expect(needing(open).map((one) => one.id)).toEqual(['b'])
    expect(open.find((one) => one.id === 'b')!.session).toBe('s1')
    /* The module is quiet (not answering): its entries stay, and are not cleared by that. */
    report([ask('a', { since: 10 }), ask('b', { since: 20 }), ask('c', { since: 50 })])
    expect(needingCount(inbox.open(project))).toBe(1)
  })
})

describe('Go to it', () => {
  const entry = (id: string, more: Partial<Entry> = {}): Entry => ({
    module: M, id, name: 'Agent', state: 'attention', label: id, priority: 'normal', refs: [], entered: 1, opened: 1, closed: null, how: null,
    seen: null, dismissed: null, origin: 'activity', session: 's1', question: { text: `${id}?`, choices: [], to: { module: M, session: 's1' } }, ...more,
  })
  const timers = () => {
    const pending: Array<() => void> = []
    return { pending, set: (run: () => void) => (pending.push(run), pending.length - 1), cancel: (at: unknown) => void (pending[at as number] = () => undefined) }
  }

  test('only a module’s question in a conversation goes to it; not the host’s, not an offer, not one of no session', () => {
    expect(goesToConversation(entry('a'))).toBe(true)
    expect(goesToConversation(entry('a', { session: undefined }))).toBe(false)
    expect(goesToConversation(entry('a', { origin: 'host', module: RETIRED_INBOX_MODULE }))).toBe(false)
    expect(goesToConversation(entry('a', { question: undefined }))).toBe(false)
    expect(goesToConversation(entry('a', { state: 'done' }))).toBe(false)
  })

  test('landed on the question or in the conversation clears what was captured; none clears nothing; once only', () => {
    for (const [landed, clears] of [['question', true], ['conversation', true], ['none', false]] as const) {
      const cleared: unknown[] = []
      const gone: GoneTo[] = []
      const t = timers()
      const landing = waitForLanding([{ module: M, id: 'a', entered: 1 }], (keys) => cleared.push(keys), (one) => gone.push(one), t, 'go_abcdefghijkl')
      landing.heard(landed, 'why')
      landing.heard('question', '')
      t.pending.forEach((run) => run())
      expect([landed, cleared.length]).toEqual([landed, clears ? 1 : 0])
      expect(gone).toHaveLength(1)
    }
  })

  test('a page that says nothing in time (an older module) is taken as opened; a go that never reached it clears nothing', () => {
    const cleared: unknown[] = []
    const t = timers()
    waitForLanding([{ module: M, id: 'a', entered: 1 }], (keys) => cleared.push(keys), undefined, t)
    t.pending.forEach((run) => run())
    expect(cleared).toHaveLength(1)
    const t2 = timers()
    const never = waitForLanding([{ module: M, id: 'a', entered: 1 }], (keys) => cleared.push(keys), undefined, t2)
    never.cancel()
    t2.pending.forEach((run) => run())
    never.heard('question', '')
    expect(cleared).toHaveLength(1)
    expect(LANDED_WAIT_MS).toBe(LAND_WITHIN_MS + 1000)
  })

  /** A clock moved by hand: each timer runs once the time reaches what it was set for. */
  const clock = () => {
    let now = 0
    const timers: { at: number; run: () => void; off: boolean }[] = []
    return {
      set: (run: () => void, ms: number) => (timers.push({ at: now + ms, run, off: false }), timers.length - 1),
      cancel: (at: unknown) => void (timers[at as number]!.off = true),
      to: (ms: number) => {
        now = ms
        for (const one of timers) if (!one.off && one.at <= now) (one.off = true), one.run()
      },
    }
  }

  test('a page on 2.120+ is waited for past the kit’s 4 s: one answering at 3.9 s lands and clears', () => {
    expect(LANDED_WAIT_MS).toBeGreaterThan(4000)
    const cleared: unknown[] = []
    const gone: GoneTo[] = []
    const c = clock()
    const landing = waitForLanding([{ module: M, id: 'a', entered: 1 }], (keys) => cleared.push(keys), (one) => gone.push(one), c, 'go_abcdefghijkl', '2.122.1')
    c.to(3900)
    expect(cleared).toHaveLength(0)
    landing.heard('question', '')
    expect(cleared).toHaveLength(1)
    expect(gone).toEqual([{ landed: 'question', why: '', cleared: true }])
  })

  test('silence from a 2.120+ page clears nothing; silence from an older (or unreadable) page counts as landed after the same wait', () => {
    const cleared: unknown[] = []
    const gone: GoneTo[] = []
    const c = clock()
    const landing = waitForLanding([{ module: M, id: 'a', entered: 1 }], (keys) => cleared.push(keys), (one) => gone.push(one), c, 'go_abcdefghijkl', '2.122.1')
    c.to(LANDED_WAIT_MS)
    expect(gone).toEqual([{ landed: 'silent', why: '', cleared: false }])
    landing.heard('question', '')
    expect(cleared).toHaveLength(0)
    const old = clock()
    waitForLanding([{ module: M, id: 'a', entered: 1 }], (keys) => cleared.push(keys), undefined, old, 'go_abcdefghijkl', '2.119.9')
    old.to(LANDED_WAIT_MS)
    expect(cleared).toHaveLength(1)
  })

  test('the host takes the wait and what silence means from the protocol, for every version', () => {
    for (const version of ['2.120.0', '2.121.0', '3.0.0']) expect(landedWaitFor(version)).toEqual({ waitMs: LANDED_WAIT_MS, silenceIsLanded: false })
    for (const version of ['2.119.9', '2.115.1', '', 'next']) expect(landedWaitFor(version)).toEqual({ waitMs: LANDED_WAIT_MS, silenceIsLanded: true })
    const cleared: unknown[] = []
    const unknown = clock()
    waitForLanding([{ module: M, id: 'a', entered: 1 }], (keys) => cleared.push(keys), undefined, unknown, 'go_abcdefghijkl', undefined)
    unknown.to(LANDED_WAIT_MS)
    expect(cleared).toHaveLength(1)
  })

  test('no other landing-wait number or version check remains in src/', async () => {
    const { Glob } = await import('bun')
    const found: string[] = []
    for await (const file of new Glob('src/**/*.{ts,tsx}').scan({ cwd: join(import.meta.dir, '..') })) {
      const text = readFileSync(join(import.meta.dir, '..', file), 'utf8')
      if (/SPOKEN_LANDING|LANDING_PROTOCOL|speaksLanding|LAND_WITHIN_MS|LANDED_WAIT_MS|['"]2\.120\.0['"]/.test(text)) found.push(file)
      for (const line of text.split('\n')) if (/land/i.test(line) && /\b(1500|1_500|4000|4_000|5000|5_000)\b/.test(line) && !line.trim().startsWith('*') && !line.trim().startsWith('/*')) found.push(`${file}: ${line.trim()}`)
    }
    expect(found).toEqual([])
    const wiring = readFileSync(join(import.meta.dir, '..', 'src/host/goToIt.ts'), 'utf8')
    expect(wiring.match(/landedWaitFor\(/g)).toHaveLength(1)
  })

  test('a go that missed its question is said, with the module’s own reason; one that landed, or may have, is not', () => {
    const missed = (landed: 'question' | 'conversation' | 'none' | 'silent', why = '', cleared = false) => missedSaid({ landed, why, cleared }, 'Alpha')
    expect(missed('none', 'The conversation could not be opened here.')).toBe('The conversation could not be opened here. What it asks still waits for you.')
    expect(missed('none')).toBe('Alpha could not open the conversation. What it asks still waits for you.')
    expect(missed('silent')).toBe('Alpha did not say whether it opened the conversation. What it asks still waits for you.')
    expect(missed('silent', '', true)).toBeNull()
    expect(missed('question', '', true)).toBeNull()
    expect(missed('conversation', 'The question is further up.', true)).toBeNull()
  })

  test('a token is fresh, and of the characters the protocol takes', () => {
    const one = goToken()
    expect(one).toMatch(/^[A-Za-z0-9_-]{8,64}$/)
    expect(goToken()).not.toBe(one)
  })

  test('the keyboard is handed over only once the key that pressed is let go; nothing is typed', () => {
    releaseAll()
    const listeners = new Map<string, Array<(event: unknown) => void>>()
    const target = {
      addEventListener: (type: string, run: (event: unknown) => void) => void listeners.set(type, [...(listeners.get(type) ?? []), run]),
      removeEventListener: (type: string, run: (event: unknown) => void) => void listeners.set(type, (listeners.get(type) ?? []).filter((one) => one !== run)),
    }
    const fire = (type: string, code: string) => (listeners.get(type) ?? []).forEach((run) => run({ code }))
    let focused = 0
    focusWhenReleased(() => (focused += 1), target as never)
    expect(focused).toBe(1)
    fire('keydown', 'Enter')
    focusWhenReleased(() => (focused += 1), target as never)
    expect(focused).toBe(1)
    fire('keydown', 'Enter')
    expect(focused).toBe(1)
    fire('keyup', 'Enter')
    expect(focused).toBe(2)
  })
})

describe('the words', () => {
  test('read_inbox and read_canvas offer no choices and do not send the person to answer in the Inbox', () => {
    for (const file of ['server/mcp/canvasText.ts', 'server/inbox/inboxText.ts', 'src/canvas/Intro.tsx', 'src/host/tour.ts']) {
      const text = readFileSync(join(import.meta.dir, '..', file), 'utf8')
      expect([file, /answer it in their Inbox|answer an agent with a choice|choices: \$\{/.test(text)]).toEqual([file, false])
    }
  })
})
