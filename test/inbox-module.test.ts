import { describe, expect, test } from 'bun:test'
import { INBOX_ANSWERED_THERE, INBOX_NEXT_MS, PERSON_METHODS, SERVER_METHODS, serverAskSchema } from 'kehikot-module-protocol'

import { answeredFor, ANSWERED_BY_THE_SERVER, ANSWERED_BY_THE_VIEW } from '../src/shared/division.ts'
import { makeAsk, type CanvasControls } from '../src/host/ask.ts'
import { DOOR_SAYS, answerInbox, readOf, type InboxDoor } from '../src/host/inboxDoor.ts'
import { addWords, chordGoes, countLook, inboxModuleOf, needingCount, pressGoes, topItems } from '../src/host/inboxBar.ts'
import { PAGE_ONLY } from '../server/guard.ts'
import { inboxColourChange, readInboxColour, writeInboxColour, INBOX_COLOUR_DEFAULT } from '../server/inbox/inboxCount.ts'
import { Database } from 'bun:sqlite'
import { foundKey, type Entry } from '../src/shared/inbox.ts'
import { namerOf } from '../src/host/inboxNames.ts'

/**
 * The Inbox moved into a module (protocol 2.79.0): the host keeps the record and the bar's small
 * count, answers a module's page that declares `inbox:person`, and nothing else may act for the
 * person.
 */

const entry = (id: string, state: Entry['state'], more: Partial<Entry> = {}): Entry => ({
  module: 'kehikot.asker',
  name: 'Asker',
  id,
  state,
  label: id,
  priority: 'normal',
  refs: [],
  entered: 1_000,
  opened: 1_000,
  closed: null,
  how: null,
  seen: null,
  dismissed: null,
  origin: 'activity',
  ...more,
})

describe('the bar’s count', () => {
  test('counts live attention here and in other projects, nothing else', () => {
    const here = [entry('a', 'attention'), entry('w', 'working'), entry('d', 'done'), entry('x', 'attention', { dismissed: 1_000 })]
    expect(needingCount(here)).toBe(1)
    expect(needingCount(here, [{ entries: [entry('b', 'attention')] }])).toBe(2)
  })

  test('with colour and number on: the number in the attention colour, and the count in words', () => {
    const look = countLook(3, true, 'Alt+Shift+N')
    expect(look).toEqual({ number: '3', attention: true, label: expect.stringContaining('3 need you') })
    expect(countLook(1, true, 'Alt+Shift+N').label).toContain('1 needs you')
    expect(countLook(120, true, 'Alt+Shift+N').number).toBe('99+')
  })

  test('off: the plain icon, no number and no colour, and still the count in words', () => {
    const look = countLook(3, false, 'Alt+Shift+N')
    expect(look.number).toBeNull()
    expect(look.attention).toBe(false)
    expect(look.label).toContain('3 need you')
  })

  test('the colour never comes without the number, and nothing needing is plain', () => {
    for (const [n, on] of [[0, true], [0, false], [5, true], [5, false]] as const) {
      const look = countLook(n, on, 'Alt+Shift+N')
      if (look.attention) expect(look.number).not.toBeNull()
    }
    expect(countLook(0, true, '⌥⇧N').label).toContain('(⌥⇧N for the next that needs you)')
    expect(countLook(0, true, 'Alt+Shift+N')).toMatchObject({ number: null, attention: false, label: expect.stringContaining('nothing needs you') })
  })

  test('a press focuses the Inbox placed here, else opens the popover; the chord tells it, else the popover', () => {
    expect(pressGoes(true)).toBe('focus')
    expect(pressGoes(false)).toBe('popover')
    expect(chordGoes(true)).toBe('tell')
    expect(chordGoes(false)).toBe('popover')
  })

  test('the popover lists three as text: what needs you first, urgent before the rest', () => {
    const items = topItems([
      entry('w', 'working', { label: 'Building' }),
      entry('n', 'attention', { label: 'Normal', entered: 500 }),
      entry('u', 'attention', { label: 'Urgent', priority: 'urgent', entered: 900 }),
      entry('d', 'done', { label: 'Done' }),
    ])
    expect(items.map((one) => one.text)).toEqual(['Asker says · needs you: Urgent', 'Asker says · needs you: Normal', 'Asker says · working: Building'])
  })

  test('the module that shows the Inbox: a registered one by its capability, else the list’s by role, never by name', () => {
    const registered = [{ id: 'kehikot.other', name: 'Other', uses: ['activity:report'] }, { id: 'kehikot.shows', name: 'Shows', icon: 'lucide:inbox', uses: ['inbox:person'] }]
    expect(inboxModuleOf(registered)).toEqual({ id: 'kehikot.shows', name: 'Shows', icon: 'lucide:inbox', registered: true })
    const listed = [{ id: 'kehikot.listed', name: 'Listed', icon: 'lucide:inbox', role: 'inbox' }]
    expect(inboxModuleOf([registered[0]!], listed)).toEqual({ id: 'kehikot.listed', name: 'Listed', icon: 'lucide:inbox', registered: false })
    expect(inboxModuleOf([registered[0]!], [{ id: 'kehikot.x', name: 'X' }])).toBeNull()
    expect(addWords('Shows')).toBe('Add Shows to this kehikko')
  })

  test('the checkbox is kept on this machine, on by default, and the route takes only a boolean', () => {
    const db = new Database(':memory:')
    db.exec('create table settings (key text primary key, value text not null)')
    expect(readInboxColour(db)).toBe(INBOX_COLOUR_DEFAULT)
    expect(INBOX_COLOUR_DEFAULT).toBe(true)
    writeInboxColour(db, false)
    expect(readInboxColour(db)).toBe(false)
    expect(inboxColourChange({ colour: true })).toBe(true)
    expect(inboxColourChange({ colour: 'yes' })).toBeNull()
    expect(PAGE_ONLY).toContain('/host/settings')
  })
})

function door(more: Partial<InboxDoor> = {}): InboxDoor & { did: string[] } {
  const did: string[] = []
  const entries = [entry('q', 'attention', { question: { text: 'Merge?', choices: ['Yes', 'No'], to: { module: 'kehikot.asker', session: 's' } } }), entry('d', 'done')]
  return {
    did,
    entries: () => entries,
    elsewhere: () => [],
    muted: () => [{ id: 'kehikot.quiet', name: 'Quiet' }],
    earlier: () => 2,
    rev: () => 7,
    next: () => ({ project: 1, entry: entries[0]! }),
    projectId: () => 1,
    at: () => ({ epic: null, kehikko: null }),
    names: () => ({ epic: () => null, part: () => null, kehikko: () => null }),
    projectName: () => 'Thesis',
    log: async () => ({ rows: [], more: false, total: 0 }),
    act: (what, keys) => void did.push(`act ${what} ${keys?.length ?? 0}`),
    answer: async (one, said) => {
      did.push(`answer ${one.id} ${JSON.stringify(said)}`)
      return { ok: true }
    },
    open: (one) => void did.push(`open ${one.id}`),
    use: (module, on) => void did.push(`use ${module} ${on}`),
    hasProject: (id) => id === 1,
    ...more,
  }
}

describe('the page methods', () => {
  test('are the view’s, never the server’s, and none is a server method; a server ask is refused', () => {
    for (const method of PERSON_METHODS) {
      expect((ANSWERED_BY_THE_VIEW as readonly string[]).includes(method)).toBe(true)
      expect((ANSWERED_BY_THE_SERVER as readonly string[]).includes(method)).toBe(false)
      expect((SERVER_METHODS as readonly string[]).includes(method)).toBe(false)
      expect(serverAskSchema.safeParse({ module: 'kehikot.shows', pass: 'p'.repeat(40), project: '/p', method, params: {} }).success).toBe(false)
    }
  })

  test('the greeting offers them only to a module that declares inbox:person', () => {
    expect(answeredFor(['inbox:person'])).toEqual(expect.arrayContaining([...PERSON_METHODS]))
    expect(answeredFor(['activity:report']).some((one) => one.startsWith('inbox.'))).toBe(false)
  })

  test('a module that did not declare it is refused at the canvas, and the canvas is never asked', async () => {
    let asked = 0
    const canvas = { inbox: async () => ((asked += 1), { ok: true, data: {} }) } as unknown as CanvasControls
    const ask = makeAsk('kehikot.other', canvas, (capability) => capability === 'activity:report')
    const answer = await ask('inbox.read', {}, { pressed: true })
    expect(asked).toBe(0)
    expect(answer.ok).toBe(false)
    const declared = makeAsk('kehikot.shows', canvas, (capability) => capability === 'inbox:person')
    expect((await declared('inbox.read', {}, { pressed: false })).ok).toBe(true)
    expect(asked).toBe(1)
  })

  test('read is the record in the protocol’s words, without where an answer goes', async () => {
    const answer = await answerInbox('inbox.read', {}, false, door())
    expect(answer.ok).toBe(true)
    const data = (answer as { data: ReturnType<typeof readOf> }).data
    expect(data.rev).toBe(7)
    expect(data.items.map((one) => one.id)).toEqual(['q', 'd'])
    /* Protocol 2.120.0: a module's question is text, answered in its conversation. */
    expect(data.items[0]!.question).toBeUndefined()
    expect(data.items[0]!.asks).toEqual({ text: 'Merge?', count: 1 })
    expect(JSON.stringify(data)).not.toContain('"session"')
    expect(data.next).toEqual({ module: 'kehikot.asker', id: 'q' })
    expect(data.muted).toEqual([{ id: 'kehikot.quiet', name: 'Quiet' }])
    expect(data.items[0]!.mutable).toBe(true)
  })

  test('seen needs no press; dismiss, forget, answer, open and use are declined without one and nothing is done', async () => {
    const d = door()
    expect(await answerInbox('inbox.act', { do: 'seen', keys: [{ module: 'kehikot.asker', id: 'd' }] }, false, d)).toMatchObject({ ok: true, data: { outcome: 'done' } })
    for (const [method, params] of [
      ['inbox.act', { do: 'dismiss', keys: [{ module: 'kehikot.asker', id: 'q' }] }],
      ['inbox.act', { do: 'forget' }],
      ['inbox.act', { do: 'seen-all' }],
      ['inbox.answer', { module: 'kehikot.asker', id: 'q', choice: 'Yes' }],
      ['inbox.open', { module: 'kehikot.asker', id: 'q' }],
      ['inbox.use', { module: 'kehikot.asker', use: false }],
    ] as const) {
      const answer = await answerInbox(method, params, false, d)
      expect(answer).toMatchObject({ ok: true, data: { outcome: 'declined', why: DOOR_SAYS.noPress } })
    }
    expect(d.did).toEqual(['act seen 1'])
  })

  test('on the person’s press each is done: the choice by its index, the place gone to, the module muted', async () => {
    const d = door()
    await answerInbox('inbox.act', { do: 'dismiss', keys: [{ module: 'kehikot.asker', id: 'q' }] }, true, d)
    expect(await answerInbox('inbox.answer', { module: 'kehikot.asker', id: 'q', choice: 'No' }, true, d)).toMatchObject({ data: { outcome: 'declined', why: INBOX_ANSWERED_THERE } })
    expect(await answerInbox('inbox.answer', { module: 'kehikot.asker', id: 'q', choice: 'Maybe' }, true, d)).toMatchObject({ data: { outcome: 'declined' } })
    expect(await answerInbox('inbox.open', { module: 'kehikot.asker', id: 'q' }, true, d)).toMatchObject({ data: { outcome: 'opened' } })
    expect(await answerInbox('inbox.open', { module: 'kehikot.asker', id: 'gone' }, true, d)).toMatchObject({ data: { outcome: 'no-such-item' } })
    await answerInbox('inbox.use', { module: 'kehikot.asker', use: false }, true, d)
    expect(await answerInbox('inbox.use', { module: 'kehikko', use: false }, true, d)).toMatchObject({ data: { outcome: 'declined', why: DOOR_SAYS.muteHost } })
    expect(d.did).toEqual(['act dismiss 1', 'open q', 'use kehikot.asker false'])
  })

  test('the host’s Next stands for a press: open of the item it named, for a while, and nothing else', async () => {
    const d = door()
    const told = { module: 'kehikot.shows', key: foundKey({ project: 1, entry: { module: 'kehikot.asker', id: 'q' } }), at: 10_000 }
    expect(await answerInbox('inbox.open', { module: 'kehikot.asker', id: 'q' }, false, d, told, 10_000 + INBOX_NEXT_MS)).toMatchObject({ data: { outcome: 'opened' } })
    expect(await answerInbox('inbox.open', { module: 'kehikot.asker', id: 'q' }, false, d, told, 10_001 + INBOX_NEXT_MS)).toMatchObject({ data: { outcome: 'declined' } })
    expect(await answerInbox('inbox.open', { module: 'kehikot.asker', id: 'd' }, false, d, told, 10_000)).toMatchObject({ data: { outcome: 'declined' } })
    expect(await answerInbox('inbox.act', { do: 'dismiss', keys: [{ module: 'kehikot.asker', id: 'q' }] }, false, d, told, 10_000)).toMatchObject({ data: { outcome: 'declined' } })
    expect(d.did).toEqual(['open q'])
  })

  describe('an item of another project', () => {
    const OTHER = { id: 2, name: 'Portal', path: '/w/portal' }
    const theirs = entry('q', 'attention', { label: 'theirs' })
    const both = (more: Partial<InboxDoor> = {}) => {
      const opened: string[] = []
      const d = door({
        elsewhere: () => [{ project: OTHER, entries: [theirs] }],
        hasProject: (id) => id === 1 || id === 2,
        open: (one, project) => void opened.push(`${project ?? 'here'} ${one.label}`),
        ...more,
      })
      return { d, opened }
    }
    const toldOf = (project: number) => ({ module: 'kehikot.shows', key: foundKey({ project, entry: theirs }), at: 10_000 })
    const key = { module: 'kehikot.asker', id: 'q' }

    test('the host’s Next there opens that one, with its project, and not this project’s of the same key', async () => {
      const { d, opened } = both()
      expect(await answerInbox('inbox.open', key, false, d, toldOf(2), 10_000)).toMatchObject({ data: { outcome: 'declined', why: DOOR_SAYS.noPress } })
      expect(await answerInbox('inbox.open', { ...key, project: 2 }, false, d, toldOf(2), 10_000)).toMatchObject({ data: { outcome: 'opened' } })
      expect(opened).toEqual(['2 theirs'])
    })

    test('the host’s Next here does not open the other project’s of the same key', async () => {
      const { d, opened } = both()
      expect(await answerInbox('inbox.open', { ...key, project: 2 }, false, d, toldOf(1), 10_000)).toMatchObject({ data: { outcome: 'declined', why: DOOR_SAYS.noPress } })
      expect(await answerInbox('inbox.open', key, false, d, toldOf(1), 10_000)).toMatchObject({ data: { outcome: 'opened' } })
      expect(opened).toEqual(['here q'])
    })

    test('a Next told in a project that is no longer the open one is not this project’s item of the same key', async () => {
      const { d, opened } = both({ projectId: () => 3 })
      expect(await answerInbox('inbox.open', key, false, d, toldOf(1), 10_000)).toMatchObject({ data: { outcome: 'declined' } })
      expect(opened).toEqual([])
    })

    test('the open project named by its id is the open project', async () => {
      const { d, opened } = both()
      expect(await answerInbox('inbox.open', { ...key, project: 1 }, true, d)).toMatchObject({ data: { outcome: 'opened' } })
      expect(opened).toEqual(['here q'])
    })

    test('next says the project when it is another, and only then', () => {
      expect(readOf(both({ next: () => ({ project: 2, entry: theirs }) }).d).next).toEqual({ ...key, project: 2 })
      expect(readOf(both().d).next).toEqual(key)
    })

    test('its line after an adopt is its project’s, never this one’s of the same key', () => {
      const adopting = { afters: (project?: number) => new Map(project === 2 ? [['kehikot.asker\u0000q', { said: 'Added there', undo: true }]] : []) } as unknown as NonNullable<InboxDoor['adopting']>
      const read = readOf(both({ adopting }).d)
      expect(read.elsewhere[0]!.items[0]!.after).toEqual({ said: 'Added there', undo: true })
      expect(read.items.find((one) => one.id === 'q')!.after).toBeUndefined()
    })
  })

  describe('where an item is, and who says it', () => {
    const held = {
      holds: true,
      epics: [{ slug: 'auth', title: 'Sign-in', parts: [{ id: 'p1', heading: 'Errors' }, { id: 'p2', heading: 'Retries' }] }],
      spaces: [{ id: 'auth', name: 'Sign-in', children: [{ id: 'p1', name: 'Errors', children: [{ id: 'deep', name: 'Timeouts', children: [] }] }, { id: 'p2', name: 'Retries', children: [] }] }],
    } as unknown as Parameters<typeof namerOf>[0]
    const names = namerOf(held, [{ key: 'k1', name: 'Wide' }])
    const said = (place: Entry['place'], more: Partial<InboxDoor> = {}) =>
      readOf(door({ entries: () => [entry('x', 'attention', place ? { place } : {})], names: () => names, ...more })).items[0]!

    test('the space’s path by name, as deep as it goes, and the kehikko’s name', () => {
      expect(said({ epic: 'auth', parts: ['p1'], kehikko: 'k1' })).toMatchObject({
        where: 'Errors · Wide · Sign-in',
        place: { space: [{ id: 'auth', name: 'Sign-in' }, { id: 'p1', name: 'Errors' }], kehikko: 'Wide' },
      })
      expect(said({ epic: 'auth', space: ['auth', 'p1', 'deep'] }).place).toEqual({
        space: [{ id: 'auth', name: 'Sign-in' }, { id: 'p1', name: 'Errors' }, { id: 'deep', name: 'Timeouts' }],
      })
      /* Several parts: the space they are in. */
      expect(said({ epic: 'auth', parts: ['p1', 'p2'] })).toMatchObject({ where: 'Errors, Retries · Sign-in', place: { space: [{ id: 'auth', name: 'Sign-in' }] } })
      expect(said(undefined).place).toBeUndefined()
    })

    test('what has no name is never said by its id', () => {
      const one = said({ epic: 'gone-epic', parts: ['gone-part'], kehikko: 'gone-kehikko' })
      expect(one.where).toBe('Thesis')
      expect(one.place).toBeUndefined()
      const deep = said({ epic: 'auth', space: ['auth', 'p1', 'gone-space'] })
      expect(deep.place).toEqual({ space: [{ id: 'auth', name: 'Sign-in' }, { id: 'p1', name: 'Errors' }] })
      const elsewhere = { project: { id: 2, name: 'Portal' }, entries: [entry('y', 'attention', { place: { epic: 'raw-epic', parts: ['raw-part'], kehikko: 'raw-key' } })] }
      const read = readOf(door({ elsewhere: () => [elsewhere], names: () => names }))
      expect(read.elsewhere[0]!.items[0]!.where).toBe('Portal')
      expect(JSON.stringify(read.elsewhere)).not.toContain('raw-')
    })

    test('a step of the path without a name ends it: drawn, it would be its id', () => {
      const nameless = { ...names, space: () => [{ id: 'auth', name: 'Sign-in' }, { id: 'raw', name: ' ' }, { id: 'p', name: 'P' }] }
      expect(said({ epic: 'auth', space: ['auth', 'raw', 'p'] }, { names: () => nameless }).place).toEqual({ space: [{ id: 'auth', name: 'Sign-in' }] })
    })

    test('each project’s items are named by that project: the same epic, part and kehikko key in two', () => {
      const place = { epic: 'auth', parts: ['p1'], kehikko: 'k1' }
      const other = namerOf({ holds: true, epics: [{ slug: 'auth', title: 'Doors', parts: [{ id: 'p1', heading: 'Locks' }] }] } as unknown as Parameters<typeof namerOf>[0], [{ key: 'k1', name: 'Tall' }])
      const read = readOf(
        door({
          entries: () => [entry('x', 'attention', { place })],
          elsewhere: () => [{ project: { id: 2, name: 'Portal' }, entries: [entry('x', 'attention', { place })] }],
          names: () => names,
          namesOf: (project) => (project === 2 ? other : names),
        }),
      )
      expect(read.items[0]!.where).toBe('Errors · Wide · Sign-in')
      expect(read.elsewhere[0]!.items[0]).toMatchObject({
        where: 'Locks · Tall · Doors',
        place: { space: [{ id: 'auth', name: 'Doors' }, { id: 'p1', name: 'Locks' }], kehikko: 'Tall' },
        here: false,
      })
    })

    test('the project is not said twice: a space or kehikko called as it is, is left out of the words', () => {
      const twice = namerOf({ holds: true, epics: [{ slug: 'auth', title: 'Thesis', parts: [] }] } as unknown as Parameters<typeof namerOf>[0], [{ key: 'k1', name: 'thesis' }, { key: 'k2', name: 'Wide' }])
      expect(said({ epic: 'auth', kehikko: 'k2' }, { names: () => twice }).where).toBe('Wide')
      expect(said({ epic: 'auth', kehikko: 'k1' }, { names: () => twice }).where).toBe('Thesis')
    })

    test('by is the registered name alone, and the icon is a key or nothing', () => {
      const registered = (icon: string | null) => said(undefined, { moduleOf: () => ({ name: 'Asks', icon }) })
      expect(registered('lucide:inbox')).toMatchObject({ by: 'Asks', icon: 'lucide:inbox' })
      for (const icon of ['https://example.org/x.svg', '../x.svg', 'nothing:like-this', null]) expect('icon' in registered(icon)).toBe(false)
      /* Not registered any more: the name it had. */
      expect(said(undefined, { moduleOf: () => null }).by).toBe('Asker')
      expect(said(undefined).by).toBe('Asker')
    })
  })

  test('another project must be one of the person’s; malformed params are refused', async () => {
    expect(await answerInbox('inbox.act', { do: 'dismiss', keys: [{ module: 'a', id: 'b' }], project: 9 }, true, door())).toMatchObject({ data: { outcome: 'declined', why: DOOR_SAYS.noProject } })
    expect((await answerInbox('inbox.act', { do: 'hide' }, true, door())).ok).toBe(false)
  })
})

describe('agents', () => {
  test('no MCP tool sees, dismisses, forgets, answers or opens for the person: the door reads the Inbox only', async () => {
    const { TOOL_NAMES } = await import('../server/mcp/mcp.ts')
    const inboxTools = TOOL_NAMES.filter((one) => /inbox|seen|dismiss|forget|answer/.test(one))
    expect(inboxTools).toEqual(['read_inbox'])
  })
})

describe('the notice board in the Inbox (protocol 2.114.0)', () => {
  const notice = (id: number, more: Record<string, unknown> = {}) => ({
    id, rev: 2, at: '2026-11-30T08:00:00.000Z', until: '2026-11-30T16:00:00.000Z', text: 'main is frozen', about: {}, to: { project: true as const }, permanent: false,
    from: { module: 'kehikot.asker', name: 'Asker', session: 's1', person: false, place: { epic: 'auth', parts: [], kehikko: 'wide' } },
    replies: true, ...more,
  })
  const boardDoor = (did: unknown[], more: Partial<InboxDoor> = {}) =>
    door({
      at: () => ({ epic: 'auth', kehikko: 'wide' }),
      names: () => ({ epic: () => null, part: () => null, kehikko: (key) => (key === 'wide' ? 'Wide' : null), space: (ids) => ids.map((id) => ({ id, name: id.toUpperCase() })) }),
      moduleOf: (id) => (id === 'kehikot.asker' ? { name: 'Asker', icon: 'lucide:inbox' } : null),
      hasProject: (id) => id === 1 || id === 2,
      notices: {
        read: async (project) => ({ rev: 9, notices: [notice(1), notice(2, { to: { place: { kehikko: 'narrow' } } }), notice(3, { text: '' })] as never, overlaps: [], off: ['kehikot.quiet'], ended: project === 2 ? 5 : 1 }),
        act: async (params, project) => (did.push(['act', params, project]), { ok: true, data: { outcome: 'done', why: '' } }),
        write: async (params, project) => (did.push(['write', params, project]), { ok: true, data: { outcome: 'posted', id: 4, why: '' } }),
        reply: async (params, project) => (did.push(['reply', params, project]), { ok: false, why: 'Too many.' }),
        use: async (params) => (did.push(['use', params]), { ok: true, data: { outcome: 'done', changed: 1, why: '' } }),
      },
      ...more,
    })

  test('the board is a read, in the host’s words, every notice held to the schema', async () => {
    const answer = (await answerInbox('inbox.notices', {}, false, boardDoor([]))) as { ok: true; data: any }
    expect(answer.ok).toBe(true)
    expect(answer.data).toMatchObject({ rev: 9, ended: 1, off: [{ id: 'kehikot.quiet', name: 'kehikot.quiet' }] })
    expect(answer.data.notices.map((one: any) => [one.id, one.here, one.replies])).toEqual([[1, true, true], [2, false, true]])
    expect(answer.data.notices[0]).toMatchObject({ icon: 'lucide:inbox', place: { space: [{ id: 'auth', name: 'AUTH' }], kehikko: 'Wide' } })
    const far = (await answerInbox('inbox.notices', { project: 2 }, false, boardDoor([]))) as { ok: true; data: any }
    expect(far.data.notices.map((one: any) => one.here)).toEqual([false, false])
    expect(far.data.ended).toBe(5)
    expect(await answerInbox('inbox.notices', { project: 3 }, false, boardDoor([]))).toMatchObject({ ok: false })
    expect(await answerInbox('inbox.notices', {}, false, door())).toMatchObject({ ok: false, error: DOOR_SAYS.noNotices })
  })

  test('every act needs the person’s press, and is declined in its own shape', async () => {
    const did: unknown[] = []
    for (const [method, params] of [
      ['inbox.noticeAct', { do: 'keep', id: 1, rev: 2 }],
      ['inbox.noticeAct', { do: 'end', id: 1 }],
      ['inbox.noticeWrite', { text: 'mine' }],
      ['inbox.noticeReply', { id: 1, body: 'hi' }],
      ['inbox.noticeUse', { module: 'kehikot.asker', use: false }],
    ] as const) {
      expect(await answerInbox(method, params, false, boardDoor(did))).toMatchObject({ ok: true, data: { outcome: 'declined', why: DOOR_SAYS.noPress } })
      expect(await answerInbox(method, params, true, door())).toMatchObject({ ok: true, data: { outcome: 'declined', why: DOOR_SAYS.noNotices } })
    }
    expect(did).toEqual([])
  })

  test('on a press each is the page’s own route, in the project named', async () => {
    const did: unknown[] = []
    expect(await answerInbox('inbox.noticeAct', { do: 'keep', id: 1, rev: 2 }, true, boardDoor(did))).toMatchObject({ data: { outcome: 'done' } })
    expect(await answerInbox('inbox.noticeWrite', { text: 'mine', project: 2 }, true, boardDoor(did))).toMatchObject({ data: { outcome: 'posted', id: 4 } })
    expect(await answerInbox('inbox.noticeReply', { id: 1, body: 'hi' }, true, boardDoor(did))).toMatchObject({ data: { outcome: 'declined', why: 'Too many.' } })
    expect(await answerInbox('inbox.noticeUse', { module: 'kehikot.asker', use: false }, true, boardDoor(did))).toMatchObject({ data: { outcome: 'done', changed: 1 } })
    expect(did).toEqual([['act', { do: 'keep', id: 1, rev: 2 }, undefined], ['write', { text: 'mine', permanent: false }, 2], ['reply', { id: 1, body: 'hi' }, undefined], ['use', { module: 'kehikot.asker', use: false }]])
    expect(await answerInbox('inbox.noticeWrite', { text: 'mine', project: 3 }, true, boardDoor(did))).toMatchObject({ data: { outcome: 'declined', why: DOOR_SAYS.noProject } })
    expect((await answerInbox('inbox.noticeAct', { do: 'keep', id: 1 }, true, boardDoor(did))).ok).toBe(false)
    expect(did).toHaveLength(4)
  })

  test('a proposal is an item with its notice and rev, not mutable, counted; any other item has none', async () => {
    const proposal = entry('notice:7:3', 'attention', { module: 'kehikko.notices', origin: 'host', name: 'Notice board', priority: 'low', label: 'Keep this notice? x' })
    const data = (await answerInbox('inbox.read', {}, false, door({ entries: () => [proposal, entry('notice:7:3', 'attention')] }))) as { data: any }
    expect(data.data.items[0]).toMatchObject({ by: 'Notice board', notice: { id: 7, rev: 3 }, mutable: false, adoptable: false, priority: 'low' })
    expect(data.data.items[1].notice).toBeUndefined()
    expect(needingCount([proposal])).toBe(1)
    expect(topItems([proposal])[0]!.text).toBe('Notice board · needs you: Keep this notice? x')
  })
})
