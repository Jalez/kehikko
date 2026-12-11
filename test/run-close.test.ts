import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SpaceNode, StepRunState } from 'kehikot-module-protocol'

import { STARTING_MOST_MS } from '../server/agents/agentSession.ts'
import { AgentStarts, type StartRow } from '../server/agents/agentStarts.ts'
import { budgetOf } from '../server/agents/orchestrator/budget.ts'
import { CLOSE_SAYS } from '../server/agents/orchestrator/closeRun.ts'
import { Orchestration } from '../server/agents/orchestrator/orchestration.ts'
import { ParentStore } from '../server/agents/orchestrator/store.ts'
import { AgentMessages } from '../server/messages/agentMessages.ts'
import { ensureDoorPlaces, type Here } from '../server/messages/doorPlaces.ts'
import { ORCHESTRATOR_TOOLS } from '../server/mcp/orchestratorGuard.ts'
import { open } from '../server/projects/canvases.ts'
import { addProject, type Project } from '../server/projects/projects.ts'

/*
 * Jalez/kehikko#737. Root in innoviumai read "at work 19 of 6": most of its runs had finished or never started (#721),
 * and still counted, so every new start waited. A run that never started — no conversation known, its module said it
 * failed or never said it started — is no load, for the budget `read_orchestration` says and for the start guard alike
 * (`AgentStarts.underParents`, which both count from). And the parent that started a run may close it once it finished
 * or never started, and only then (`close_run`): it stops counting, even after a restart forgot what the watcher last
 * read; the person sees the close in their Inbox and takes it back. A scratch database, the real start record and
 * parent store.
 */

const AGENT = 'stand.one'
const TREE: SpaceNode[] = [{ id: 'auth', name: 'Auth', children: [{ id: 'login', name: 'Login', children: [] }, { id: 'store', name: 'Session store', children: [] }] }]
const TOKEN = 'token-0000000000000000000000auth'

let folder: string
let db: Database
let project: Project
let now: number
let starts: AgentStarts
let store: ParentStore
let states: Map<number, StepRunState>
let orchestration: Orchestration

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'run-close-')))
  db = open(join(folder, 'frame.sqlite'))
  ensureDoorPlaces(db)
  const added = addProject(db, mkdtempSync(join(folder, 'app-')), 'app')
  if (!added.ok) throw new Error(added.why)
  project = added.project
  now = Date.parse('2026-12-10T09:00:00Z')
  starts = new AgentStarts(db, () => now)
  store = new ParentStore(db, () => now)
  const messages = new AgentMessages(db, () => now)
  states = new Map()
  store.setSettings(project.id, { atWork: 6, startsAnHour: 30 })
  orchestration = new Orchestration({
    store,
    starts,
    calls: { parent: async () => ({ outcome: 'declined', why: 'not here' }), stopTree: async () => [], unstopTree: () => {} },
    projectById: (id) => (id === project.id ? project : null),
    rule: () => 'limits',
    tree: () => TREE,
    entries: () => [],
    nameOf: () => 'One',
    changed: () => {},
    held: { runState: (_project, start) => states.get(start), messages: (id) => messages.all(id) },
  })
})

afterEach(() => {
  db.close()
  rmSync(folder, { recursive: true, force: true })
})

/** The conversation of Auth, a parent, placed there by its token. */
const authHere = (): Here => ({ token: TOKEN, via: 'token', module: AGENT, conversation: 'c-auth', project, epic: 'auth', parts: [], key: 'wide', canvas: null, space: ['auth'] }) as Here

/** A start a parent made in Auth › Login, as the one start path claims it (the guard told every earlier run is idle). */
function started(parent: number, title: string, guard: { running: number; atWork: ReadonlyMap<number, boolean> } = { running: 30, atWork: new Map() }): StartRow {
  now += 1000
  const got = starts.byConversation(
    {
      project: project.id,
      module: AGENT,
      asker: { module: AGENT, session: `c-asker-${parent}` },
      agent: { module: AGENT, name: 'One' },
      title,
      brief: `brief of ${title}`,
      place: { epic: 'auth', parts: ['login'], kehikko: null, space: ['auth', 'login'] } as unknown as StartRow['place'],
      folder: project.path,
      step: null,
      making: false,
      parent: { id: parent, depth: 1 },
    },
    guard.atWork,
    { running: guard.running, hour: 30, top: [] },
  )
  if (!('row' in got)) throw new Error(got.why)
  return got.row
}

const counted = (): number[] => starts.underParents(project.id, []).map((row) => row.id)
const budget = async (): Promise<string> => {
  const read = await orchestration.readOrchestration(authHere(), orchestration.who(authHere()))
  expect(read.failed).toBe(false)
  return read.text.split('\n').find((line) => line.startsWith('Budget'))!
}
const close = (start: unknown) => orchestration.closeRun(authHere(), orchestration.who(authHere()), { start })

describe('a run that never started is no load (#737)', () => {
  test('of six runs, only the two that may be at work count — for the budget and the start guard alike', async () => {
    const auth = store.of(project.id, ['auth']).id
    /* Ran, and its conversation is known; the watcher read it working. */
    const working = started(auth, 'working')
    starts.answered(working.id, 'c-working', false)
    states.set(working.id, 'working')
    /* Ran, its conversation known, not looked at yet: counted, as the guard counts one it cannot ask. */
    const unread = started(auth, 'unread')
    starts.answered(unread.id, 'c-unread', false)
    /* Ran and finished. */
    const finished = started(auth, 'finished')
    starts.answered(finished.id, 'c-finished', false)
    states.set(finished.id, 'finished')
    /* Its module never answered the start (#721): "may not have started", and nothing of it is known. */
    const silent = started(auth, 'silent')
    starts.ended(silent.id, 'unknown', 'One may not have started it: it did not answer in time.')
    /* Accepted, then never said what became of it. */
    const accepted = started(auth, 'accepted')
    starts.answered(accepted.id, 'h-accepted', true)
    /* Accepted, then reported it could not start. */
    const refused = started(auth, 'refused')
    starts.answered(refused.id, 'h-refused', true)
    starts.reported(AGENT, { session: 'h-refused', conversation: null, outcome: 'failed', why: 'Claude Code is not installed.' })

    /* While the accepted one may still start, it counts. The guard asks each module about what may be at work (`underParents`); the budget reads the watcher's last look. */
    const budgetCounts = () => budgetOf(starts, { project: project.id, parent: auth, top: [], now }, (start) => states.get(start)).counted.map((row) => row.id).sort()
    expect(budgetCounts()).toEqual([working.id, unread.id, accepted.id].sort())
    now += STARTING_MOST_MS + 1
    expect(counted().sort()).toEqual([working.id, unread.id, finished.id].sort())
    expect(budgetCounts()).toEqual([working.id, unread.id].sort())
    expect(await budget()).toContain('2 at work of a limit of 6')
    /* The guard: with a limit of 3, the two at work leave room — the finished one's module says it is idle, and the three that never started are not asked about at all. */
    expect(started(auth, 'one more', { running: 3, atWork: new Map([[finished.id, false]]) }).title).toBe('one more')
  })
})

describe('close_run: the parent closes a run it started that is done', () => {
  test('a finished run is closed, stops counting even once the watcher forgot it, and the person takes it back', async () => {
    const auth = store.of(project.id, ['auth']).id
    const run = started(auth, 'Announcement cards')
    starts.answered(run.id, 'c-cards', false)
    states.set(run.id, 'working')
    expect(close(run.id)).toEqual({ text: CLOSE_SAYS.atWork(run.id, 'a turn of it runs'), failed: true })
    states.set(run.id, 'waits')
    expect(close(run.id).text).toContain('it waits for the person')

    states.set(run.id, 'finished')
    const done = close(run.id)
    expect(done.failed).toBe(false)
    expect(done.text).toContain(`Closed start ${run.id} “Announcement cards” in Auth › Login: it finished`)
    /* A restart forgets what the watcher read: unclosed, it would count again. Closed, it does not. */
    states.clear()
    expect(counted()).toEqual([])
    expect(close(run.id)).toEqual({ text: CLOSE_SAYS.closed(run.id), failed: false })

    /* Said in the person's Inbox as the parent's act, with Take back. */
    const act = store.logged(auth).find((line) => line.act === 'close')!
    expect(act.undo).toEqual({ close: run.id })
    const back = await orchestration.takeBack(project, act.id)
    expect(back).toEqual({ ok: true, said: 'The run counts again as whatever it is.' })
    expect(counted()).toEqual([run.id])
  })

  test('a run that never started is closed; another space’s run, a malformed start and a stopped parent are refused', async () => {
    const auth = store.of(project.id, ['auth']).id
    const silent = started(auth, 'silent')
    starts.ended(silent.id, 'unknown', 'One may not have started it.')
    const done = close(silent.id)
    expect(done.failed).toBe(false)
    expect(done.text).toContain('it never started')

    const root = store.of(project.id, []).id
    const theirs = started(root, 'theirs')
    starts.answered(theirs.id, 'c-theirs', false)
    states.set(theirs.id, 'finished')
    expect(close(theirs.id)).toEqual({ text: CLOSE_SAYS.notYours(theirs.id), failed: true })
    expect(close('3')).toEqual({ text: CLOSE_SAYS.start, failed: true })

    store.stop(auth)
    const mine = started(auth, 'mine')
    starts.answered(mine.id, 'c-mine', false)
    states.set(mine.id, 'finished')
    expect(close(mine.id).failed).toBe(true)
  })

  test('a run nothing says anything of — its state unknown, or stalled — is closed with Undo; one waiting for the person is not (#790)', async () => {
    const auth = store.of(project.id, ['auth']).id
    const unknown = started(auth, 'unknown')
    starts.answered(unknown.id, 'c-unknown', false)
    states.set(unknown.id, 'unknown')
    const closed = close(unknown.id)
    expect(closed.failed).toBe(false)
    expect(closed.text).toContain(`Closed start ${unknown.id} “unknown” in Auth › Login: its state is unknown, so it no longer counts toward the limit`)

    /* Its module's record still says a turn runs, and the watcher told the parent it stalled. */
    const stalled = started(auth, 'stalled')
    starts.answered(stalled.id, 'c-stalled', false)
    states.set(stalled.id, 'working')
    expect(close(stalled.id).failed).toBe(true)
    store.tell(auth, [`run-stalled:${stalled.id}`])
    expect(close(stalled.id).text).toContain('it stalled')
    expect(counted()).toEqual([])

    /* Stalled, and waiting for the person: theirs to answer, not closed. */
    const waits = started(auth, 'waits')
    starts.answered(waits.id, 'c-waits', false)
    states.set(waits.id, 'waits')
    store.tell(auth, [`run-stalled:${waits.id}`])
    expect(close(waits.id).text).toContain('it waits for the person')

    /* Each close is the parent's act, taken back one at a time. */
    const act = store.logged(auth).find((line) => line.act === 'close' && line.undo?.close === stalled.id)!
    expect(await orchestration.takeBack(project, act.id)).toEqual({ ok: true, said: 'The run counts again as whatever it is.' })
    expect(counted()).toEqual([stalled.id, waits.id])
  })

  test('held to the orchestrator guard as an act: a run of a tree may call it, and not while its parent is stopped', () => {
    expect(ORCHESTRATOR_TOOLS.close_run).toEqual({ kind: 'allowed', acts: true })
  })
})
