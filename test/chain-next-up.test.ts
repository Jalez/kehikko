import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ActivityItem, SpaceEdge } from 'kehikot-module-protocol'

import { AgentStarts } from '../server/agents/agentStarts.ts'
import { Orchestration, parentConversationOf } from '../server/agents/orchestrator/orchestration.ts'
import { ParentStore } from '../server/agents/orchestrator/store.ts'
import { OrchestratorWatcher, SUB_SPACES_NOTE } from '../server/agents/orchestrator/watch.ts'
import { epicsDir } from '../server/base/hostData.ts'
import { ensureDoorPlaces } from '../server/messages/doorPlaces.ts'
import { chainAt } from '../server/mcp/chainWords.ts'
import { open } from '../server/projects/canvases.ts'
import { addProject, type Project } from '../server/projects/projects.ts'
import { editSpaces, spaceTree } from '../server/projects/spaces.ts'
import { ensureSettings } from '../server/settings/agentSettings.ts'
import { nextUpId, nextUpOf, parentItemInSpace } from '../src/shared/orchestrator.ts'

/**
 * A parent's next up (Jalez/kehikko#579), the same at Root (`[]`) and at every depth: one item per parent in the
 * parents' Inbox list, keyed by the parent's path, replaced as its chain moves and gone once it is done; its
 * conversation told `nextUpLine` when a child is done and after the person's Start sub-spaces, never on the first look,
 * and nothing started. The chain is read by the same `chainAt` my_place uses, over a real tree of spaces on disk.
 */

const AGENT = 'stand.one'
/** The three depths every rule here is checked at: Root, a top-level space, and a space three deep. */
const DEPTHS: { name: string; at: string[] }[] = [
  { name: 'Root', at: [] },
  { name: 'depth 1', at: ['app'] },
  { name: 'depth 3', at: ['app', 'auth', 'login'] },
]

let folder: string
let db: Database
let project: Project
let store: ParentStore
let starts: AgentStarts
let edges: SpaceEdge[]
let done: Set<string>
let said: { to: { module: string; session: string }; body: string }[]
let inboxed: ActivityItem[][]
let live: Map<string, { module: string; session: string }[]>
let now: number
let watcher: OrchestratorWatcher

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'chain-next-up-')))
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
  done = new Set()
  said = []
  inboxed = []
  live = new Map()
  const liveIn = (_p: number, space: readonly string[]) => live.get(space.join('/')) ?? []
  const reads = {
    spaceLinks: { links: () => ({ edges, off: null }) },
    spaceStates: { states: async () => ({ states: [...done].map((key) => ({ space: key.split('/'), state: 'done' })) }) as never },
  }
  watcher = new OrchestratorWatcher({
    quietMs: 0, // the quiet period (`wakeRules.ts`) has its own tests
    store,
    starts,
    orchestration: { drain: async () => 0, liveIn, conversationOf: (row) => parentConversationOf(row, liveIn(row.project, row.space)), of: () => null },
    projectById: (id) => (id === project.id ? project : null),
    tree: spaceTree,
    entries: () => [],
    nameOf: () => 'One',
    runs: async () => new Map(),
    spaces: async () => ({ state: new Map(), blockers: new Map() }),
    step: async () => null,
    links: () => [],
    threadNews: () => [],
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

/** The space `at` (and every space above it) with sub-spaces A, B, C under it, linked a → b → c. */
function chain(at: readonly string[]): void {
  for (let depth = 0; depth < at.length; depth++) {
    const made = editSpaces(project.path, { create: { parent: at.slice(0, depth), name: at[depth]!, id: at[depth]! } })
    if (made.outcome !== 'changed') throw new Error(made.why)
  }
  for (const id of ['a', 'b', 'c']) {
    const made = editSpaces(project.path, { create: { parent: [...at], name: id.toUpperCase(), id } })
    if (made.outcome !== 'changed') throw new Error(made.why)
  }
  const link = (from: string, to: string): void =>
    void edges.push({ key: `${from}>${to}`, from: [...at, from], to: [...at, to], kind: 'blocks', source: 'link', at: null, by: null, session: null, why: null, stacked: false, plan: null })
  link('a', 'b')
  link('b', 'c')
}

/** The parent's live conversation, placed there and claiming it. */
function parentAt(at: readonly string[]): number {
  live.set(at.join('/'), [{ module: AGENT, session: 'c-parent' }])
  const row = store.of(project.id, at)
  store.seen(row.id, AGENT, 'c-parent', 'tok')
  return row.id
}

const lastList = (): ActivityItem[] => inboxed.at(-1) ?? []
const nextItem = (at: readonly string[]): ActivityItem | undefined => lastList().find((one) => one.id === nextUpId(at))
const nextSaid = (): string[] => said.filter((one) => one.body.startsWith(SUB_SPACES_NOTE)).map((one) => one.body)

describe('a parent’s next up, the same at Root and at every depth', () => {
  for (const { name, at } of DEPTHS) {
    const path = (id: string): string => [...at, id].join('/')

    test(`${name}: one Inbox item, keyed by the parent, replaced as the chain moves and gone once it is done`, async () => {
      chain(at)
      parentAt(at)
      await watcher.look(project.id)
      const first = nextItem(at)!
      expect(first.label).toBe(`Next up: ${[...at, 'A'].join(' › ')}`)
      expect(first.place?.space).toEqual([...at, 'a'])
      expect(first.state).toBe('working')
      expect(lastList().filter((one) => one.id.startsWith('next:'))).toHaveLength(1)

      /* Nothing moved: the list is not said again. */
      const reported = inboxed.length
      await watcher.look(project.id)
      expect(inboxed.length).toBe(reported)

      /* A done: the same item, now B, since when B became next. */
      done.add(path('a'))
      now += 5_000
      await watcher.look(project.id)
      const second = nextItem(at)!
      expect(second.place?.space).toEqual([...at, 'b'])
      expect(second.since).toBe(now)

      /* All done: the chain is done, and the item is gone. */
      done.add(path('b'))
      done.add(path('c'))
      await watcher.look(project.id)
      expect(nextItem(at)).toBeUndefined()
    })

    test(`${name}: its conversation is told next up when a child is done, once, never on the first look`, async () => {
      chain(at)
      parentAt(at)
      await watcher.look(project.id)
      expect(nextSaid()).toEqual([])

      done.add(path('a'))
      await watcher.look(project.id)
      expect(nextSaid()).toHaveLength(1)
      expect(nextSaid()[0]).toContain(`Next up: `)
      expect(nextSaid()[0]).toContain(`(${path('b')})`)
      expect(said.at(-1)!.to).toEqual({ module: AGENT, session: 'c-parent' })

      /* Looked at again: told once. */
      await watcher.look(project.id)
      expect(nextSaid()).toHaveLength(1)

      done.add(path('b'))
      done.add(path('c'))
      await watcher.look(project.id)
      expect(nextSaid().at(-1)).toContain('Its chain of sub-spaces is done')
      /* Nothing is started by any of it. */
      expect(starts.treeRows(project.id, store.find(project.id, at)!.id, 0)).toEqual([])
    })

    test(`${name}: the person’s Start sub-spaces lets its next up be told again`, async () => {
      chain(at)
      const row = parentAt(at)
      await watcher.look(project.id)
      expect(nextSaid()).toEqual([])
      const orchestration = new Orchestration({
        store,
        starts,
        calls: { parent: () => null, stopTree: async () => [], unstopTree: () => {} } as never,
        projectById: (id) => (id === project.id ? project : null),
        rule: () => 'limits',
        tree: spaceTree,
        entries: () => [],
        nameOf: () => 'One',
        changed: () => {},
      })
      expect(orchestration.start(project, at).ok).toBe(true)
      expect(store.find(project.id, at)!.id).toBe(row)
      await watcher.look(project.id)
      expect(nextSaid()).toHaveLength(1)
      expect(nextSaid()[0]).toContain(`(${path('a')})`)
    })

    test(`${name}: no live conversation — the item is shown, nobody is told`, async () => {
      chain(at)
      const row = store.of(project.id, at).id
      await watcher.look(project.id)
      done.add(path('a'))
      await watcher.look(project.id)
      expect(store.get(row)).not.toBeNull()
      expect(nextItem(at)?.place?.space).toEqual([...at, 'b'])
      expect(said).toEqual([])
    })
  }

  test('the item’s id names its parent, and it goes to its space when pressed (never Settings)', () => {
    for (const { at } of DEPTHS) {
      expect(nextUpOf(nextUpId(at))).toEqual(at)
      expect(parentItemInSpace(nextUpId(at))).toBe(true)
    }
    expect(parentItemInSpace('parent:3:capped')).toBe(false)
    expect(parentItemInSpace('act:4')).toBe(true)
  })
})
