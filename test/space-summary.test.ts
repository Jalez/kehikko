import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, describe, expect, test } from 'bun:test'
import { METHODS, nodeAt, spacesDescribeResult, spacesTreeResult, type SpacesDescribeResult } from 'kehikot-module-protocol'

import { answer } from '../server/answers/answers.ts'
import { SpaceMap, type SpaceMapDeps } from '../server/answers/spaceMap.ts'
import { epicsDir, hostPath } from '../server/base/hostData.ts'
import { SPACE_FILE, hostIn, spaceFolderIn, treeSwitched } from '../server/base/hostTree.ts'
import { spaceStore } from '../server/base/spaceStore.ts'
import { call, type Door } from '../server/mcp/mcp.ts'
import { editSpace } from '../server/mcp/tools/editSpace.ts'
import { missingSummaryWords } from '../server/mcp/tools/describeSpace.ts'
import { Openness } from '../server/page/open.ts'
import { createCanvas, open } from '../server/projects/canvases.ts'
import { addProject } from '../server/projects/projects.ts'
import { spaceDesk } from '../server/projects/spaceRoutes.ts'
import { spacesDescribeAt } from '../server/projects/spaceSummary.ts'
import { SPACES_FILE, editSpaces, spaceTree } from '../server/projects/spaces.ts'
import { migrateTree } from '../server/projects/treeMigration.ts'
import type { HeldNode } from '../src/shared/spaceHeld.ts'
import { ANSWERED_BY_THE_SERVER, unanswered } from '../src/shared/division.ts'

/**
 * A space's summary (protocol 2.159.0): what it provides, in at most 10 words, kept by the tree's one writer at every
 * depth — Root's children, depth 1, depth 3 — in both layouts a project can be in. Every way a space is made by a
 * person, an agent or a module requires one; anyone may change one; the map's answer carries it; a space made before
 * summaries is still read, without one.
 */

const SCRATCH = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-space-summary-')))
afterAll(() => rmSync(SCRATCH, { recursive: true, force: true }))
afterEach(() => spaceStore.clear())
let made = 0

const DEPTHS: { name: string; at: string[] }[] = [
  { name: 'Root', at: [] },
  { name: 'depth 1', at: ['app'] },
  { name: 'depth 3', at: ['app', 'auth', 'login'] },
]
const LAYOUTS = ['flat', 'tree'] as const
const TEN = 'one two three four five six seven eight nine ten'
const ELEVEN = `${TEN} eleven`

/** A scratch project with `at` made (with no summaries: as spaces made before them) and a child `a` in it. */
function project(at: readonly string[], layout: (typeof LAYOUTS)[number]): string {
  const dir = join(SCRATCH, `p${made++}`)
  mkdirSync(epicsDir(dir), { recursive: true })
  const make = (parent: readonly string[], id: string) => {
    const done = editSpaces(dir, { create: { parent: [...parent], name: id, id } })
    if (done.outcome !== 'changed') throw new Error(done.why)
  }
  for (let depth = 0; depth < at.length; depth++) make(at.slice(0, depth), at[depth]!)
  make(at, 'a')
  if (layout === 'tree') {
    expect(migrateTree(dir, () => {}, '2026-12-10', `s${made}`).outcome).toBe('moved')
    expect(treeSwitched(dir)).toBe(true)
  }
  return dir
}

const summaryAt = (dir: string, path: readonly string[]) => (nodeAt(spaceTree(dir), path) as HeldNode | null)?.summary ?? null

/** An agent's door standing in the project, as the MCP server gives it. */
function agentDoor(dir: string): { door: Door; kehikko: number } {
  const db = open(':memory:')
  const added = addProject(db, dir, 'Summaries')
  if (!added.ok) throw new Error(added.why)
  const canvas = createCanvas(db, 'writing', added.project.id)
  const openness = new Openness()
  const door: Door = { db, which: () => openness.open(), wake: () => {}, epicsChanged: () => {}, dispositionsChanged: () => {}, seen: async () => [] }
  return { door, kehikko: canvas.id }
}

/** The page's `POST /host/spaces`, by the one writer. */
function page(dir: string) {
  const db = open(':memory:')
  const added = addProject(db, dir, 'Summaries')
  if (!added.ok) throw new Error(added.why)
  const desk = spaceDesk({ db, wakes: { epicsChanged: () => {}, spaceKehikotChanged: () => {} }, listEpics: () => [], spacesEdited: (at, edit) => editSpaces(at.path, edit) })
  return async (body: Record<string, unknown>) => {
    const response = await desk.route(new Request('http://127.0.0.1/host/spaces', { method: 'POST', body: JSON.stringify({ project: added.project.id, ...body }) }), new URL('http://127.0.0.1/host/spaces'))
    return (await response!.json()) as { outcome: string; why: string; path: string[] | null }
  }
}

const ME = 'kehikot.map'
/** A module's `spaces.describe`, as server.ts wires it: the one writer, for a page and a server alike. */
const describeAsked = (dir: string | null, params: unknown): SpacesDescribeResult | { ok: false } => {
  const out = answer(ME, 'spaces.describe', params, {
    knownModule: (id) => id === ME,
    keep: () => {},
    root: dir,
    grants: { may: (m, capability) => m === ME && capability === METHODS['spaces.describe'] },
    spaces: { tree: () => null, links: () => null, states: async () => null, describe: spacesDescribeAt((root) => ({ path: root }), (p, edit) => editSpaces(p.path, edit)) },
  })
  return out.ok ? spacesDescribeResult.parse(out.data) : { ok: false }
}

describe('a new space says what it provides', () => {
  test('the server answers spaces.describe, and every method the protocol names is answered', () => {
    expect(unanswered()).toEqual([])
    expect(ANSWERED_BY_THE_SERVER as readonly string[]).toContain('spaces.describe')
  })

  for (const { name, at } of DEPTHS) {
    test(`${name}: edit_space create without a summary is refused with words, and nothing is made`, async () => {
      const dir = project(at, 'tree')
      const { door, kehikko } = agentDoor(dir)
      const done = await call('edit_space', { kehikko, create: { parent: at, name: 'Build' } }, door)
      expect(done.failed).toBe(true)
      expect(done.text).toContain('A space needs a summary')
      expect(done.text).toContain('at most 10 words')
      expect(nodeAt(spaceTree(dir), [...at, 'build'])).toBeNull()
    })

    test(`${name}: over 10 words is refused, saying the limit and the count`, async () => {
      const dir = project(at, 'tree')
      const { door, kehikko } = agentDoor(dir)
      const done = await call('edit_space', { kehikko, create: { parent: at, name: 'Build', summary: ELEVEN } }, door)
      expect(done.failed).toBe(true)
      expect(done.text).toContain('at most 10 words; this one has 11')
      expect(nodeAt(spaceTree(dir), [...at, 'build'])).toBeNull()
    })

    test(`${name}: made with one, kept as said`, async () => {
      const dir = project(at, 'tree')
      const { door, kehikko } = agentDoor(dir)
      const done = await call('edit_space', { kehikko, create: { parent: at, name: 'Build', summary: `  ${TEN} ` } }, door)
      expect(done.failed).toBe(false)
      expect(summaryAt(dir, [...at, 'build'])).toBe(TEN)
    })
  }

  test('create_epic and set_parts take a summary too, and refuse a new space without one', async () => {
    const dir = project(['app'], 'tree')
    const { door, kehikko } = agentDoor(dir)
    expect((await call('create_epic', { kehikko, title: 'Docs' }, door)).text).toContain('A space needs a summary')
    expect((await call('create_epic', { kehikko, title: 'Docs', summary: 'Guides for people using it' }, door)).failed).toBe(false)
    expect(summaryAt(dir, ['docs'])).toBe('Guides for people using it')
    expect((await call('set_parts', { kehikko, epic: 'app', add: { name: 'Billing' } }, door)).text).toContain('A space needs a summary')
    expect((await call('set_parts', { kehikko, epic: 'app', add: { name: 'Billing', summary: 'Invoices and payments' } }, door)).failed).toBe(false)
    expect(summaryAt(dir, ['app', 'billing'])).toBe('Invoices and payments')
  })

  test('the page: a create without a summary, or over 10 words, is declined with words; with one it is made', async () => {
    const dir = project(['app'], 'flat')
    const post = page(dir)
    expect(await post({ create: { parent: ['app'], name: 'Build' } })).toMatchObject({ outcome: 'declined', why: expect.stringContaining('A space needs a summary') })
    expect(await post({ create: { parent: ['app'], name: 'Build', summary: ELEVEN } })).toMatchObject({ outcome: 'declined', why: expect.stringContaining('this one has 11') })
    expect(nodeAt(spaceTree(dir), ['app', 'build'])).toBeNull()
    expect(await post({ create: { parent: ['app'], name: 'Build', summary: 'Compiles and packages it' } })).toMatchObject({ outcome: 'changed', path: ['app', 'build'] })
    expect(summaryAt(dir, ['app', 'build'])).toBe('Compiles and packages it')
  })

  test('the agent tools say a summary is required and how to describe a space', () => {
    const schema = editSpace.schema.inputSchema as { properties: Record<string, { required?: string[] }> }
    expect(schema.properties.create!.required).toContain('summary')
    expect(schema.properties.describe!.required).toEqual(['path', 'summary'])
    expect(editSpace.schema.description).toContain('create requires summary')
    expect(editSpace.schema.description).toContain('describe: { path, summary }')
  })
})

describe('anyone may change a summary', () => {
  for (const layout of LAYOUTS) {
    for (const { name, at } of DEPTHS) {
      const child = [...at, 'a']
      test(`${layout}, ${name}: a module, the page and an agent describe the same space, by the one writer`, async () => {
        const dir = project(at, layout)
        expect(summaryAt(dir, child)).toBeNull()
        expect(describeAsked(dir, { space: child, summary: 'Signs people in' })).toEqual({ outcome: 'changed', why: '', summary: 'Signs people in' })
        expect(summaryAt(dir, child)).toBe('Signs people in')
        expect(describeAsked(dir, { space: child, summary: 'Signs people in' })).toMatchObject({ outcome: 'unchanged' })
        expect(await page(dir)({ describe: { path: child, summary: 'Sign-in and sessions' } })).toMatchObject({ outcome: 'changed' })
        expect(summaryAt(dir, child)).toBe('Sign-in and sessions')
        const { door, kehikko } = agentDoor(dir)
        expect((await call('edit_space', { kehikko, describe: { path: child, summary: 'Sign-in, sessions and resets' } }, door)).failed).toBe(false)
        expect(summaryAt(dir, child)).toBe('Sign-in, sessions and resets')

        /* Another edit of the tree keeps it: the writer carries what it read. */
        expect(editSpaces(dir, { rename: { path: child, name: 'Access' } }).outcome).toBe('changed')
        expect(summaryAt(dir, child)).toBe('Sign-in, sessions and resets')
      })
    }

    test(`${layout}: written where the layout keeps a space's own marks`, () => {
      const dir = project(['app'], layout)
      expect(editSpaces(dir, { describe: { path: ['app', 'a'], summary: 'Signs people in' } }).outcome).toBe('changed')
      if (layout === 'tree') {
        const record = JSON.parse(readFileSync(join(hostIn(spaceFolderIn(join(dir, '.kehikot'), ['app', 'a'])), SPACE_FILE), 'utf8'))
        expect(record.summary).toBe('Signs people in')
      } else {
        expect(JSON.parse(readFileSync(hostPath(dir, SPACES_FILE)!, 'utf8')).spaces[0].children[0].summary).toBe('Signs people in')
      }
    })
  }

  test('refused with words: over 10 words, none, Root, no such space, no project', async () => {
    const dir = project(['app'], 'tree')
    expect(describeAsked(dir, { space: ['app'], summary: ELEVEN })).toEqual({ ok: false })
    expect(editSpaces(dir, { describe: { path: ['app'], summary: ELEVEN } })).toMatchObject({ outcome: 'declined', why: expect.stringContaining('this one has 11') })
    expect(editSpaces(dir, { describe: { path: ['app'], summary: '  ' } })).toMatchObject({ outcome: 'declined', why: expect.stringContaining('A space needs a summary') })
    expect(editSpaces(dir, { describe: { path: [], summary: 'The project' } })).toMatchObject({ outcome: 'declined', why: expect.stringContaining('Root is the project itself') })
    expect(describeAsked(dir, { space: ['nope'], summary: 'Nothing' })).toMatchObject({ outcome: 'declined' })
    expect(describeAsked(null, { space: ['app'], summary: 'Nothing' })).toMatchObject({ outcome: 'declined' })
    const { door, kehikko } = agentDoor(dir)
    const over = await call('edit_space', { kehikko, describe: { path: ['app'], summary: ELEVEN } }, door)
    expect(over.failed).toBe(true)
    expect(over.text).toContain('at most 10 words')
    expect(summaryAt(dir, ['app'])).toBeNull()
  })
})

describe('the map answer, and spaces without one', () => {
  function map(dir: string) {
    const db = open(':memory:')
    const added = addProject(db, dir, 'Summaries', true)
    if (!added.ok) throw new Error(added.why)
    const deps: SpaceMapDeps = {
      db,
      entries: () => [],
      nameOf: (module) => module,
      mapChanged: () => {},
      paces: new Map(),
      parents: () => new Map(),
      rootParent: () => 'on',
      setOff: () => ({ ok: true }),
      resolve: async () => ({ here: null }),
    }
    return new SpaceMap(deps)
  }

  for (const layout of LAYOUTS) {
    test(`${layout}: spaces.tree carries each node's summary at every depth, null for a space with none`, () => {
      const dir = project(['app', 'auth', 'login'], layout)
      editSpaces(dir, { describe: { path: ['app', 'auth', 'login', 'a'], summary: 'Signs people in' } })
      const tree = spacesTreeResult.parse(map(dir).tree(dir)).tree
      expect(tree[0]!.summary).toBeNull()
      const deep = tree[0]!.children[0]!.children[0]!.children[0]!
      expect(deep).toMatchObject({ id: 'a', summary: 'Signs people in' })
    })
  }

  test('a space record written before summaries is still read, without one', () => {
    const dir = project(['app'], 'tree')
    const file = join(hostIn(spaceFolderIn(join(dir, '.kehikot'), ['app', 'a'])), SPACE_FILE)
    const record = JSON.parse(readFileSync(file, 'utf8'))
    expect(record.summary).toBeUndefined()
    writeFileSync(file, `${JSON.stringify({ ...record, summary: 42 }, null, 2)}\n`)
    spaceStore.clear()
    expect(nodeAt(spaceTree(dir), ['app', 'a'])).toMatchObject({ id: 'a', name: 'a' })
    expect(summaryAt(dir, ['app', 'a'])).toBeNull()
    expect(spacesTreeResult.parse(map(dir).tree(dir)).tree[0]!.children[0]!.summary).toBeNull()
  })

  for (const { name, at } of DEPTHS) {
    test(`${name}: my_place names the sub-spaces with no summary, and says nothing once each has one`, () => {
      const dir = project(at, 'tree')
      const said = missingSummaryWords(dir, at)
      expect(said).toContain('a (a)')
      expect(said).toContain('edit_space describe')
      for (const child of at.length ? ['a'] : spaceTree(dir).map((one) => one.id)) editSpaces(dir, { describe: { path: [...at, child], summary: 'Does its part' } })
      expect(missingSummaryWords(dir, at)).toBe('')
    })
  }
})
