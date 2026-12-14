import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chainOf, type ActivityItem, type SpaceEdge } from 'kehikot-module-protocol'

import { AgentStarts, type StartRow } from '../server/agents/agentStarts.ts'
import { chainToSay } from '../src/shared/nextUp.ts'
import { parentConversationOf } from '../server/agents/orchestrator/orchestration.ts'
import { ParentStore } from '../server/agents/orchestrator/store.ts'
import { OrchestratorWatcher, SUB_SPACES_NOTE, type RunLook, type ThreadNews } from '../server/agents/orchestrator/watch.ts'
import { threadNewsOf } from '../server/agents/orchestrator/wiring.ts'
import { epicsDir } from '../server/base/hostData.ts'
import { AgentMessages, type Sender } from '../server/messages/agentMessages.ts'
import { ensureDoorPlaces } from '../server/messages/doorPlaces.ts'
import { chainAt } from '../server/mcp/chainWords.ts'
import { open } from '../server/projects/canvases.ts'
import { addProject, type Project } from '../server/projects/projects.ts'
import { editSpaces, spaceTree } from '../server/projects/spaces.ts'
import { ensureSettings } from '../server/settings/agentSettings.ts'
import { nextUpId } from '../src/shared/orchestrator.ts'

/**
 * What a parent is told as it becomes one (#697, a live reproduction): its first wake listed 65 "things in your
 * sub-spaces" — hundreds of messages old, from a queue and a monitor, none from the sub-space it had just made — and
 * "Next up" named the sub-space start_in_space had just started a run in, and the first of nine unlinked areas.
 *
 * - A parent's first look tells it no history: the newest thread news is noted as told, and only what comes after is news.
 * - A tool module a conversation called sends with that conversation's token and place; its message is not news of the
 *   sub-space. Only a conversation's (a module that runs conversations) is.
 * - "Next up" only of a chain (some link among the sub-spaces), and never of a space a run or a conversation is live in.
 */

const AGENT = 'stand.one'
const RUNNER = 'stand.runner'
const TOOL = 'stand.queue'

let folder: string
let db: Database
let project: Project
let store: ParentStore
let starts: AgentStarts
let edges: SpaceEdge[]
let said: { to: { module: string; session: string }; body: string }[]
let inboxed: ActivityItem[][]
let live: Map<string, { module: string; session: string }[]>
let looks: Map<number, RunLook>
let news: ThreadNews[]
let asked: number[]
let now: number
let watcher: OrchestratorWatcher

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'new-parent-news-')))
  db = open(join(folder, 'frame.sqlite'))
  ensureDoorPlaces(db)
  ensureSettings(db)
  const dir = join(folder, 'thesis')
  mkdirSync(epicsDir(dir), { recursive: true })
  const added = addProject(db, dir, 'thesis')
  if (!added.ok) throw new Error(added.why)
  project = added.project
  now = Date.now()
  store = new ParentStore(db, () => now)
  starts = new AgentStarts(db, () => now)
  edges = []
  said = []
  inboxed = []
  live = new Map()
  looks = new Map()
  news = []
  asked = []
  const liveIn = (_p: number, space: readonly string[]) => live.get(space.join('/')) ?? []
  const reads = { spaceLinks: { links: () => ({ edges, off: null }) }, spaceStates: { states: async () => ({ states: [] }) as never } }
  watcher = new OrchestratorWatcher({
    quietMs: 0, // the quiet period (`wakeRules.ts`) has its own tests
    store,
    starts,
    orchestration: { drain: async () => 0, liveIn, conversationOf: (row) => parentConversationOf(row, liveIn(row.project, row.space)), of: () => null },
    projectById: (id) => (id === project.id ? project : null),
    tree: spaceTree,
    entries: () => [],
    nameOf: () => 'One',
    runs: async () => looks,
    spaces: async () => ({ state: new Map(), blockers: new Map() }),
    step: async () => null,
    links: () => [],
    threadNews: (_p, _self, _space, after) => {
      asked.push(after)
      return news.filter((one) => one.id > after)
    },
    reports: () => [],
    say: (_p, to, body) => {
      said.push({ to, body })
      return { ok: true, id: said.length }
    },
    moduleUp: () => true,
    wakeModule: async () => true,
    inbox: (_p, items) => void inboxed.push(items),
    chain: (one, space) => chainAt(reads, one.path, space),
    rule: () => 'limits',
    changed: () => {},
    now: () => now,
    timers: { set: () => 0, clear: () => {} },
  })
})

afterEach(() => {
  watcher.close()
  db.close()
  rmSync(folder, { recursive: true, force: true })
})

/** Sub-spaces under `dev`, linked as given (`a>b`). */
function subSpaces(ids: string[], links: string[] = []): void {
  if (editSpaces(project.path, { create: { parent: [], name: 'Dev', id: 'dev' } }).outcome !== 'changed') throw new Error('dev')
  for (const id of ids) if (editSpaces(project.path, { create: { parent: ['dev'], name: id.toUpperCase(), id } }).outcome !== 'changed') throw new Error(id)
  for (const link of links) {
    const [from, to] = link.split('>') as [string, string]
    edges.push({ key: link, from: ['dev', from], to: ['dev', to], kind: 'blocks', source: 'link', at: null, by: null, session: null, why: null, stacked: false, plan: null })
  }
}

/** Dev's live conversation, claiming it. */
function parent(): number {
  live.set('dev', [{ module: AGENT, session: 'c-dev' }])
  const row = store.of(project.id, ['dev'])
  store.seen(row.id, AGENT, 'c-dev', 'tok')
  return row.id
}

const nextItem = (): ActivityItem | undefined => (inboxed.at(-1) ?? []).find((one) => one.id === nextUpId(['dev']))
const nextSaid = (): string[] => said.filter((one) => one.body.startsWith(SUB_SPACES_NOTE) && one.body.includes('Next up')).map((one) => one.body)

describe('a conversation new to being a parent hears no history (#697)', () => {
  test('its first look notes the newest thread news as told and counts none; what comes after is news', async () => {
    subSpaces(['intake'])
    const row = parent()
    news = [500, 492, 1600].map((id) => ({ id, thread: id, from: 'Queue' }))
    await watcher.look(project.id)
    expect(store.toldKeys(row, 'thread-reply:')).toEqual(['thread-reply:1600'])
    /* The next look asks only after it: 1610 is news, the history never is. (A thread reply is told with a wake, never alone.) */
    news.push({ id: 1610, thread: 1610, from: 'Intake' })
    await watcher.look(project.id)
    expect(asked).toEqual([0, 1600])
    expect(store.toldKeys(row, 'thread-reply:')).toEqual(['thread-reply:1600'])
  })

  test('a parent that was told thread news before keeps counting from it: nothing is swallowed', async () => {
    subSpaces(['intake'])
    const row = parent()
    store.tell(row, ['thread-reply:40'])
    news = [{ id: 41, thread: 41, from: 'Intake' }]
    await watcher.look(project.id)
    expect(asked[0]).toBe(40)
    /* 41 was not noted as told: it stays news for the next wake. */
    expect(store.toldKeys(row, 'thread-reply:')).toEqual(['thread-reply:40'])
    await watcher.look(project.id)
    expect(asked[1]).toBe(40)
  })
})

describe('a tool module’s message is not news of a sub-space (#697)', () => {
  test('sent with a sub-space conversation’s token and place, a queue’s and a monitor’s are not news; the conversation’s is', () => {
    const messages = new AgentMessages(db, () => now)
    const self = { module: AGENT, session: 'c-dev' }
    const from = (module: string, name: string): Sender => ({ module, session: 'c-intake', name, epic: 'dev', parts: ['intake'], kehikko: null, space: ['dev', 'intake'] })
    const send = (sender: Sender): number => {
      now += 1000
      const sent = messages.send(project.id, sender, 'words', { session: self }, null, {})
      if (!sent.ok) throw new Error(sent.why)
      return sent.id
    }
    send(from(TOOL, 'Queue'))
    send(from('stand.monitor', 'Monitor'))
    const mine = send(from(RUNNER, 'Intake'))
    const runsAgents = (module: string) => module === RUNNER || module === AGENT
    expect(threadNewsOf(messages.all(project.id), self, ['dev'], 0, 0, () => false, runsAgents).map((one) => one.id)).toEqual([mine])
  })
})

describe('"Next up" only of a chain, never of a space at work (#697)', () => {
  test('unlinked sibling areas: no next up, in the Inbox, the note or my_place', async () => {
    subSpaces(['host', 'protocol', 'desktop'])
    parent()
    await watcher.look(project.id)
    expect(nextItem()).toBeUndefined()
    expect(nextSaid()).toEqual([])
    const chain = chainOf(spaceTree(project.path), edges, ['dev'], () => false)
    expect(chain?.next).toEqual(['dev', 'host'])
    expect(chainToSay(chain)?.next).toBeNull()
  })

  test('linked: next up is said; with a run live in it, it is not — and it is again once that run is done', async () => {
    subSpaces(['a', 'b'], ['a>b'])
    const row = parent()
    await watcher.look(project.id)
    expect(nextItem()?.place?.space).toEqual(['dev', 'a'])

    const got = starts.byConversation(
      {
        project: project.id,
        module: AGENT,
        asker: { module: AGENT, session: 'c-dev' },
        agent: { module: AGENT, name: 'One' },
        title: 'a',
        brief: 'brief of a',
        place: { epic: 'dev', parts: ['a'], kehikko: null, space: ['dev', 'a'] } as unknown as StartRow['place'],
        folder: project.path,
        step: null,
        making: false,
        parent: { id: row, depth: 1 },
      },
      new Map(),
      { running: 3, hour: 20, top: [] },
    )
    if (!('row' in got)) throw new Error(got.why)
    looks.set(got.row.id, { state: 'working' })
    await watcher.look(project.id)
    expect(nextItem()).toBeUndefined()
    /* Waiting for the person is still handed out. */
    looks.set(got.row.id, { state: 'waits', waits: 'decision' })
    await watcher.look(project.id)
    expect(nextItem()).toBeUndefined()
    looks.set(got.row.id, { state: 'finished' })
    await watcher.look(project.id)
    expect(nextItem()?.place?.space).toEqual(['dev', 'a'])
  })

  test('a conversation live in the next space: not next up', async () => {
    subSpaces(['a', 'b'], ['a>b'])
    parent()
    live.set('dev/a', [{ module: AGENT, session: 'c-a' }])
    await watcher.look(project.id)
    expect(nextItem()).toBeUndefined()
  })
})
