import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DECISION_EVENT, TURN_EVENTS, type ActivityItem } from 'kehikot-module-protocol'

import { epicsDir } from '../server/base/hostData.ts'
import { Inbox } from '../server/inbox/inbox.ts'
import { inboxDesk } from '../server/inbox/inboxRoutes.ts'
import { answeredByTurn } from '../server/inbox/wentOn.ts'
import { open } from '../server/projects/canvases.ts'
import { addProject, type Project } from '../server/projects/projects.ts'
import { CLEARING_ACTS, clearedWords } from '../src/shared/clearing.ts'
import { isDismissed, needing, sections } from '../src/shared/inbox.ts'

/*
 * Jalez/kehikko#746: a conversation's needs-decision item is answered once that conversation starts a new turn.
 * The module keeps reporting the question; the host puts it away, records the act, and a new question comes back.
 */

let db: Database
let folder: string
let project: Project
let inbox: Inbox
let clock: number
let told: number[]

beforeEach(() => {
  db = open(':memory:')
  folder = mkdtempSync(join(tmpdir(), 'kehikko-went-on-'))
  mkdirSync(epicsDir(join(folder, 'p')), { recursive: true })
  const added = addProject(db, join(folder, 'p'), 'p')
  if (!added.ok) throw new Error(added.why)
  project = added.project
  clock = 1_000_000
  inbox = new Inbox(db, () => clock)
  told = []
})
afterEach(() => {
  db.close()
  rmSync(folder, { recursive: true, force: true })
})

const desk = () => inboxDesk({ inbox, pathOf: () => '/x', changed: (_, rev) => void told.push(rev), eventsOf: () => TURN_EVENTS })

async function report(items: ActivityItem[], module = 'a.agent'): Promise<{ news: { id: string }[] }> {
  const url = new URL('http://h/host/inbox/report')
  const got = await desk().route(new Request(url, { method: 'POST', body: JSON.stringify({ project: project.id, module, name: 'Agent', items }) }), url)
  expect(got!.status).toBe(200)
  return (await got!.json()) as { news: { id: string }[] }
}

const decision = (since: number, session = 's1'): ActivityItem =>
  ({ id: `${session}:decision`, state: 'attention', label: 'Force-push?', event: DECISION_EVENT, session, since, question: { text: 'Force-push?', to: { module: 'a.agent', session } } }) as ActivityItem
const turn = (state: ActivityItem['state'], since: number, session = 's1'): ActivityItem => ({ id: session, state, label: 'A session', session, since }) as ActivityItem
const acts = (): { id: string; act: string }[] =>
  db.query<{ id: string; act: string }, [number]>('select id, act from inbox_moves where project = ? and act is not null order by seq').all(project.id)

describe('a needs-decision item and its conversation’s next turn', () => {
  test('stays while the turn that asked it is still the last; is put away when a new turn starts, with the act recorded', async () => {
    await report([decision(1000)])
    /* Still on the turn that asked it: working since before the question. */
    await report([decision(1000), turn('working', 500)])
    expect(needing(inbox.open(project.id)).map((one) => one.id)).toEqual(['s1:decision'])

    await report([decision(1000), turn('working', 2000)])
    const entry = inbox.entry(project.id, 'a.agent', 's1:decision')!
    expect(isDismissed(entry)).toBe(true)
    expect(needing(inbox.open(project.id))).toEqual([])
    expect(sections(inbox.open(project.id)).needs).toEqual([])
    expect(acts()).toEqual([{ id: 's1:decision', act: CLEARING_ACTS.wentOn }])
    expect(told.length).toBeGreaterThan(0)
    /* Earlier says why. */
    const row = inbox.log(project.id, null, 0, 50).rows.find((one) => one.id === 's1:decision')!
    expect(row.kind).toBe('cleared')
    expect(clearedWords(row.act, row.by)).toBe('answered: its conversation started a new turn')

    /* The module keeps saying the same question, the turn ends: it stays put away, and nothing is recorded again. */
    await report([decision(1000), turn('done', 3000)])
    await report([decision(1000)])
    expect(isDismissed(inbox.entry(project.id, 'a.agent', 's1:decision')!)).toBe(true)
    expect(acts()).toHaveLength(1)

    /* A NEW question needs the person again. */
    await report([decision(4000)])
    expect(needing(inbox.open(project.id)).map((one) => one.id)).toEqual(['s1:decision'])
  })

  test('only its own conversation’s turn, only a decision, and nothing the person already put away', async () => {
    const stall = { id: 's2:stall', state: 'attention', label: 'Stopped', event: 'stalled', session: 's2', since: 1000 } as ActivityItem
    await report([decision(1000), stall, turn('working', 2000, 's3')])
    expect(needing(inbox.open(project.id)).map((one) => one.id).sort()).toEqual(['s1:decision', 's2:stall'])
    /* Another module's working conversation of the same id is not this one. */
    await report([turn('working', 2000)], 'b.agent')
    expect(needing(inbox.open(project.id)).map((one) => one.id).sort()).toEqual(['s1:decision', 's2:stall'])
    /* Pure: a stall is not a question answered by a turn. */
    const open = inbox.open(project.id)
    expect(answeredByTurn(open, 'a.agent')).toEqual([])
  })

  test('a list that brings the question and the new turn at once is put away, and is not news', async () => {
    const got = await report([decision(1000), turn('working', 2000)])
    expect(got.news.map((one) => one.id)).not.toContain('s1:decision')
    expect(isDismissed(inbox.entry(project.id, 'a.agent', 's1:decision')!)).toBe(true)
  })

  test('a conversation row that carries no session of its own is the conversation its id names', async () => {
    await report([decision(1000), { id: 's1', state: 'working', label: 'A session', since: 2000 } as ActivityItem])
    expect(isDismissed(inbox.entry(project.id, 'a.agent', 's1:decision')!)).toBe(true)
  })
})
