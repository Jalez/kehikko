import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inboxBatchResult } from 'kehikot-module-protocol'

import { adoptRoutes, ADOPT_ROUTES } from '../server/agents/adoptRoutes.ts'
import type { Adoption } from '../server/agents/adoption.ts'
import { PAGE_ONLY } from '../server/guard.ts'
import { Batches } from '../server/inbox/batches.ts'
import { Inbox } from '../server/inbox/inbox.ts'
import { TOOL_NAMES } from '../server/mcp/mcp.ts'
import { open } from '../server/projects/canvases.ts'
import { epicFile } from '../server/base/hostData.ts'
import { editEpicRef } from '../server/projects/holdings.ts'
import { epicRefHeld } from '../server/projects/epicRefHeld.ts'
import { addProject } from '../server/projects/projects.ts'
import { answerInbox, type InboxDoor } from '../src/host/inboxDoor.ts'
import { FramePresses, SpentPresses, SPENT_PRESS_MS } from '../src/host/gesture.ts'
import { BATCH_MODULE, BATCH_UNDO_MS } from '../src/shared/batches.ts'

/**
 * Several refs moved to a space, or no longer tracked, as ONE act with ONE Undo (protocol 2.172.0,
 * Jalez/kehikko#792): the store, its routes, the page's door, and the rule that one press backs one act.
 * Scratch folders and databases; nothing reaches a forge.
 */

const T0 = 1_800_000_000_000

describe('the store', () => {
  let root: string
  let db: Database
  let project: number
  let clock = T0
  let tracked: Map<string, boolean>
  const epics = () => join(root, '.kehikot', 'kehikko', 'epics')
  /* Before the project is added, the old folder; after, wherever the host keeps the epic (`epicFile`). */
  let added = false
  const fileOf = (slug: string) => (added ? epicFile(root, slug) : join(epics(), `${slug}.json`))
  const write = (slug: string, body: Record<string, unknown>) => writeFileSync(fileOf(slug), JSON.stringify(body, null, 2))
  const read = (slug: string) => JSON.parse(readFileSync(fileOf(slug), 'utf8')) as { refs?: string[]; partRefs?: Record<string, string[]> }
  const NOTICES: Record<string, string> = { '!1': 'n1', '!2': 'n2', '!3': 'n3' }

  const make = (more: Partial<ConstructorParameters<typeof Batches>[0]> = {}) =>
    new Batches({
      db,
      inbox: new Inbox(db, () => clock),
      pathOf: (id) => (id === project ? root : null),
      /* The plan of `billing` names !9 (not an adopted ref there). */
      epics: () => [
        { epic: 'auth', title: 'Auth', refs: read('auth').refs ?? [] },
        { epic: 'billing', title: 'Billing', refs: [...(read('billing').refs ?? []), '!9'] },
      ],
      held: (r, epic, ref) => epicRefHeld(r, epic, ref),
      editRef: (r, epic, ref, parts, add) => editEpicRef(r, epic, ref, parts, add),
      notices: {
        idsOfRefs: (_p, refs) => new Map(refs.filter((ref) => NOTICES[ref]).map((ref) => [ref, NOTICES[ref]!])),
        track: (_p, id, on) => {
          if (tracked.get(id) === on) return null
          tracked.set(id, on)
          return { rev: 1 }
        },
      },
      changed: () => {},
      inboxChanged: () => {},
      now: () => clock,
      ...more,
    })

  beforeEach(() => {
    clock = T0
    added = false
    root = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-batch-')))
    mkdirSync(epics(), { recursive: true })
    write('auth', { title: 'Auth', parts: [{ id: 'login', name: 'Login' }] })
    write('billing', { title: 'Billing', parts: [{ id: 'cards', name: 'Cards' }], refs: ['!2'], partRefs: { cards: ['!2'] } })
    db = open(':memory:')
    const got = addProject(db, root, 'a project')
    if (!got.ok) throw new Error(got.why)
    project = got.project.id
    added = true
    tracked = new Map(Object.values(NOTICES).map((id) => [id, true]))
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  test('a move files every ref, takes it out of the space that held it, and is one act whose Undo puts each back', () => {
    const batches = make()
    const got = batches.adoptMany(project, ['!1', '!2', '!9'], 'auth', ['login'])
    expect(inboxBatchResult.safeParse(got).success).toBe(true)
    expect(got).toMatchObject({ outcome: 'done', changed: 2, act: { module: BATCH_MODULE, id: 'batch:1' }, said: 'Moved 2 references to Auth' })
    expect(got.left).toEqual([{ ref: '!9', why: 'Billing names it in its own plan, so it is that space’s to let go.' }])
    expect(read('auth')).toMatchObject({ refs: ['!1', '!2'], partRefs: { login: ['!1', '!2'] } })
    expect(read('billing').refs).toEqual([])
    const undone = batches.undo(project, 'batch:1')
    expect(undone).toEqual({ outcome: 'done', changed: 2, why: '' })
    expect(read('auth')).toMatchObject({ refs: [] })
    expect(read('billing')).toMatchObject({ refs: ['!2'], partRefs: { cards: ['!2'] } })
    /* Once. */
    expect(batches.undo(project, 'batch:1').outcome).toBe('declined')
  })

  test('a ref already in the target is left as it is; a batch that changes nothing files no act', () => {
    write('auth', { title: 'Auth', refs: ['!1'] })
    const got = make().adoptMany(project, ['!1'], 'auth', [])
    expect(got).toMatchObject({ outcome: 'done', changed: 0, act: null })
    expect(got.left[0]!.why).toContain('in Auth already')
  })

  test('a space moved up from a part, with no epic record of its own, is found by the tree and keeps the part it holds', () => {
    /* `login` was a part of auth, moved up to the top: no epic file names it, and it holds auth's part login. */
    const tree = () => [
      { id: 'auth', name: 'Auth', children: [] },
      { id: 'billing', name: 'Billing', children: [{ id: 'cards', name: 'Cards', children: [] }] },
      { id: 'login', name: 'Login', held: { epic: 'auth', part: 'login' }, children: [] },
    ]
    const got = make({ tree }).adoptMany(project, ['!1'], 'login', [])
    expect(got).toMatchObject({ outcome: 'done', changed: 1, said: 'Moved 1 reference to Login' })
    expect(read('auth')).toMatchObject({ refs: ['!1'], partRefs: { login: ['!1'] } })
    /* Still no space the tree does not have. */
    expect(make({ tree }).adoptMany(project, ['!3'], 'nowhere', [])).toMatchObject({ outcome: 'declined', why: 'This project has no space nowhere.' })
  })

  test('a space that is not there declines it whole', () => {
    expect(make().adoptMany(project, ['!1'], 'nowhere', [])).toMatchObject({ outcome: 'declined', act: null })
    expect(read('auth').refs).toBeUndefined()
  })

  test('untracking several is one act; a ref with no item is left; Undo tracks each again', () => {
    const batches = make()
    const got = batches.untrackMany(project, ['!1', '!3', '!404'])
    expect(got).toMatchObject({ outcome: 'done', changed: 2, act: { module: BATCH_MODULE, id: 'batch:1' }, said: 'Stopped tracking 2 references' })
    expect(got.left.map((one) => one.ref)).toEqual(['!404'])
    expect([tracked.get('n1'), tracked.get('n3'), tracked.get('n2')]).toEqual([false, false, true])
    expect(batches.undo(project, 'batch:1').changed).toBe(2)
    expect([tracked.get('n1'), tracked.get('n3')]).toEqual([true, true])
  })

  test('the act is one item of the host’s own list, with its Undo, gone once undone or past its time', () => {
    const inbox = new Inbox(db, () => clock)
    const batches = make()
    batches.adoptMany(project, ['!1'], 'auth', [])
    const item = () => inbox.open(project).find((one) => one.module === BATCH_MODULE && one.closed === null)
    expect(item()).toMatchObject({ id: 'batch:1', origin: 'host' })
    batches.undo(project, 'batch:1')
    expect(item()).toBeUndefined()
    batches.untrackMany(project, ['!1'])
    clock += BATCH_UNDO_MS + 1
    batches.say(project)
    expect(item()).toBeUndefined()
    expect(batches.undo(project, 'batch:2').outcome).toBe('declined')
  })
})

describe('the page’s door', () => {
  const done = { outcome: 'done' as const, changed: 2, act: { module: BATCH_MODULE, id: 'batch:7' }, said: 'Moved 2 references to Auth', left: [], why: '' }
  const door = (ran: string[]): InboxDoor =>
    ({
      entries: () => [],
      elsewhere: () => [],
      muted: () => [],
      earlier: () => 0,
      rev: () => 1,
      next: () => null,
      at: () => [],
      names: () => ({ epic: () => null, part: () => null, kehikko: () => null }),
      projectName: () => 'p',
      log: async () => null,
      act: () => {},
      answer: async () => ({ ok: true }),
      open: () => {},
      use: () => {},
      hasProject: () => true,
      batches: {
        adoptMany: async () => (ran.push('adoptMany'), done),
        untrackMany: async () => (ran.push('untrackMany'), done),
        undo: async () => (ran.push('undo'), { outcome: 'done', changed: 2, why: '' }),
      },
    }) as unknown as InboxDoor

  test('with no fresh press both batch acts are declined and nothing runs', async () => {
    const ran: string[] = []
    for (const [method, params] of [
      ['inbox.adoptMany', { refs: ['!1', '!2'], epic: 'auth' }],
      ['inbox.untrackMany', { refs: ['!1'] }],
    ] as const) {
      const got = await answerInbox(method, params, false, door(ran))
      expect(got.ok && (got.data as { outcome: string }).outcome).toBe('declined')
    }
    expect(ran).toEqual([])
  })

  test('on a fresh press each runs, and inbox.undo of the act’s item is the batch’s Undo', async () => {
    const ran: string[] = []
    const d = door(ran)
    const moved = await answerInbox('inbox.adoptMany', { refs: Array.from({ length: 40 }, (_, i) => `!${i + 1}`), epic: 'auth' }, true, d)
    expect(moved.ok && moved.data).toMatchObject({ outcome: 'done', act: { id: 'batch:7' } })
    await answerInbox('inbox.untrackMany', { refs: ['!1'] }, true, d)
    const undone = await answerInbox('inbox.undo', { module: BATCH_MODULE, id: 'batch:7' }, true, d)
    expect(undone.ok && undone.data).toMatchObject({ outcome: 'done' })
    expect(ran).toEqual(['adoptMany', 'untrackMany', 'undo'])
  })
})

describe('one press backs one act', () => {
  test('a press spent on a batch act does not back a second; a new press does; other methods are as before', () => {
    const presses = new FramePresses()
    const spent = new SpentPresses()
    presses.saw('m', T0)
    expect(spent.take('m', 'inbox.adoptMany', true, presses, T0 + 10)).toBe(true)
    expect(spent.take('m', 'inbox.untrackMany', true, presses, T0 + 20)).toBe(false)
    expect(spent.take('m', 'inbox.untrack', true, presses, T0 + 30)).toBe(true)
    presses.saw('m', T0 + 40)
    expect(spent.take('m', 'inbox.untrackMany', true, presses, T0 + 50)).toBe(true)
    /* No press: never taken, whatever was spent. */
    expect(spent.take('m', 'inbox.adoptMany', false, presses, T0 + SPENT_PRESS_MS * 2)).toBe(false)
  })
})

describe('the person’s alone', () => {
  test('the routes are the page’s; no MCP tool moves or untracks several, and press_item reaches no Inbox method', () => {
    for (const path of ['/host/inbox/adopt-many', '/host/inbox/untrack-many', '/host/inbox/batch/undo']) {
      expect(ADOPT_ROUTES as readonly string[]).toContain(path)
      expect(PAGE_ONLY).toContain(path)
    }
    for (const name of TOOL_NAMES) expect(name).not.toMatch(/many|batch|untrack|undo/i)
  })

  test('a route asked without a store, or for no project of the person’s, is refused', async () => {
    const route = adoptRoutes({ adoption: {} as Adoption, untracked: () => [], hasProject: (p) => p === 1 })
    const post = async (path: string, body: unknown) => {
      const url = new URL(`http://127.0.0.1${path}`)
      return (await route(new Request(url, { method: 'POST', body: JSON.stringify(body) }), url))!
    }
    expect((await post('/host/inbox/untrack-many', { project: 2, refs: ['!1'] })).status).toBe(400)
    expect(((await (await post('/host/inbox/untrack-many', { project: 1, refs: ['!1'] })).json()) as { error: string }).error).toContain('several references')
  })
})
