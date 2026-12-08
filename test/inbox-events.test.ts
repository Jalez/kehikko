import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ActivityItem, InboxEvent } from 'kehikot-module-protocol'

import { createCanvas, open } from '../server/projects/canvases.ts'
import { Inbox } from '../server/inbox/inbox.ts'
import { inboxDesk } from '../server/inbox/inboxRoutes.ts'
import { readInboxText } from '../server/inbox/inboxText.ts'
import { addProject } from '../server/projects/projects.ts'
import { applyList, type Entry } from '../src/shared/inbox.ts'

/*
 * Named Inbox events (protocol 2.31.0): an item a module names as one of its
 * declared events — "Research complete", a `done` — keeps its state, carries the
 * event's words, can have a sound of its own, and is said by name
 * to an agent.
 */

const RESEARCH: InboxEvent = { id: 'research-complete', says: 'Research complete', state: 'done' }
const item = (id: string, state: ActivityItem['state'], more: Partial<ActivityItem> = {}): ActivityItem => ({ id, state, label: `Label ${id}`, ...more })

describe('an item’s event is held to the manifest', () => {
  test('a declared event for the item’s state is carried by name', () => {
    const out = applyList([], 'kehikot.claude', 'Claude', [item('s', 'done', { event: 'research-complete' })], { now: 1, events: [RESEARCH] })
    expect(out.puts[0]!.named).toEqual({ id: 'research-complete', says: 'Research complete' })
    expect(out.puts[0]!.state).toBe('done')
  })

  test('an undeclared event is ignored, and the item is an ordinary item', () => {
    const undeclared = applyList([], 'kehikot.claude', 'Claude', [item('s', 'done', { event: 'build-green' })], { now: 1, events: [RESEARCH] })
    expect(undeclared.puts[0]!.named).toBeUndefined()
    const none = applyList([], 'kehikot.claude', 'Claude', [item('s', 'done', { event: 'research-complete' })], { now: 1 })
    expect(none.puts[0]!.named).toBeUndefined()
    const wrongState = applyList([], 'kehikot.claude', 'Claude', [item('s', 'attention', { event: 'research-complete' })], { now: 1, events: [RESEARCH] })
    expect(wrongState.puts[0]!.named).toBeUndefined()
  })

  test('a list that adds the event to a held item writes it again', () => {
    const first = applyList([], 'm', 'M', [item('s', 'done', { since: 5 })], { now: 1, events: [RESEARCH] })
    const again = applyList(first.puts, 'm', 'M', [item('s', 'done', { since: 5, event: 'research-complete' })], { now: 2, events: [RESEARCH] })
    expect(again.puts.map((one) => one.named?.says)).toEqual(['Research complete'])
    expect(again.moves).toEqual([])
  })
})

describe('the store and the routes', () => {
  let db: Database
  let folder: string
  let project: number
  beforeEach(() => {
    db = open(':memory:')
    folder = mkdtempSync(join(tmpdir(), 'kehikko-inbox-events-'))
    const added = addProject(db, folder, 'a project')
    if (!added.ok) throw new Error(added.why)
    project = added.project.id
  })
  afterEach(() => {
    db.close()
    rmSync(folder, { recursive: true, force: true })
  })

  test('the event is kept and read back', () => {
    const inbox = new Inbox(db)
    inbox.report(project, 'kehikot.claude', 'Claude', [item('s', 'done', { event: 'research-complete' })], { events: [RESEARCH] })
    expect(new Inbox(db).open(project)[0]!.named).toEqual({ id: 'research-complete', says: 'Research complete' })
  })

  test('a report is held to the events of the module that sent it', async () => {
    const inbox = new Inbox(db)
    const desk = inboxDesk({
      inbox,
      pathOf: (id) => (id === project ? folder : undefined),
      eventsOf: (module) => (module === 'kehikot.claude' ? [RESEARCH] : undefined),
      changed: () => undefined,
    })
    const send = async (body: unknown) => {
      const url = new URL('http://127.0.0.1:4180/host/inbox/report')
      const response = await desk.route(new Request(url, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }), url)
      return (await response!.json()) as { open: Entry[] }
    }
    const claude = await send({ project, module: 'kehikot.claude', name: 'Claude', items: [item('a', 'done', { event: 'research-complete' })] })
    expect(claude.open[0]!.named?.says).toBe('Research complete')
    /* Another module naming the same id has not declared it. */
    const other = await send({ project, module: 'kehikot.other', name: 'Other', items: [item('b', 'done', { event: 'research-complete' })] })
    expect(other.open.find((one) => one.module === 'kehikot.other')!.named).toBeUndefined()
  })

  test('read_inbox says the event', () => {
    const inbox = new Inbox(db)
    inbox.report(project, 'kehikot.claude', 'Claude', [item('s', 'done', { label: 'Protocol audit', event: 'research-complete' })], { events: [RESEARCH] })
    const canvas = createCanvas(db, 'the wire', project)
    const text = readInboxText(inbox, db, canvas, 'open', { scope: 'everywhere', earlier: 0 })
    expect(text).toContain('"Claude" says "Protocol audit" — finished (event research-complete: "Research complete")')
  })
})
