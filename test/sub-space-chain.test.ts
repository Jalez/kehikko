import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { LIMITS, type SessionFacts, type SpaceEdge, type SpacesLinkResult } from 'kehikot-module-protocol'
import type { SpaceHoldings } from 'kehikot-module-protocol/serve'

import type { EditWho } from '../server/answers/spaceMap.ts'
import { SUB_SPACE_DRIVEN, DELEGATE_SAYS } from '../server/agents/orchestrator/orchestration.ts'
import { Steer, touchedChildren } from '../server/agents/orchestrator/steer.ts'
import { epicsDir } from '../server/base/hostData.ts'
import { chainAskIn, chainWords } from '../server/mcp/chainWords.ts'
import { call, mcp, type Door } from '../server/mcp/mcp.ts'
import { editSpace } from '../server/mcp/tools/editSpace.ts'
import { Openness } from '../server/page/open.ts'
import { createCanvas, open } from '../server/projects/canvases.ts'
import { addProject } from '../server/projects/projects.ts'
import { editSpaces, spaceTree, type SpaceEdit } from '../server/projects/spaces.ts'

/**
 * Sub-space-driven work (Jalez/kehikko#579): one rule at Root (`[]`) and at every depth. A space's sub-spaces are an
 * ordered chain to done, read from the ONE "after" relation (`spaces.links`' blocks edges) by the protocol's `chainOf`;
 * my_place says what is next up and what is linked to no sibling; edit_space's follows/precedes write the link through
 * the links' one writer as the agent's; a module's `spaces.create` is the same create as edit_space's.
 */

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-sub-space-chain-')))
afterAll(() => rmSync(ROOT, { recursive: true, force: true }))
let made = 0

/** The three depths every rule here is checked at: Root, a top-level space, and a space three deep. */
const DEPTHS: { name: string; at: string[] }[] = [
  { name: 'Root', at: [] },
  { name: 'depth 1', at: ['app'] },
  { name: 'depth 3', at: ['app', 'auth', 'login'] },
]

/** A project whose space `at` (and every space above it) exists, with no sub-spaces under `at` yet. */
function project(at: readonly string[]): string {
  const dir = join(ROOT, `p${made++}`)
  mkdirSync(epicsDir(dir), { recursive: true })
  for (let depth = 0; depth < at.length; depth++) {
    const done = editSpaces(dir, { create: { parent: at.slice(0, depth), name: at[depth]!, id: at[depth]! } } satisfies SpaceEdit)
    if (done.outcome !== 'changed') throw new Error(done.why)
  }
  return dir
}

function sub(dir: string, at: readonly string[], ...names: string[]): void {
  for (const name of names) {
    const done = editSpaces(dir, { create: { parent: [...at], name } })
    if (done.outcome !== 'changed') throw new Error(done.why)
  }
}

/** The links' one writer, stood in for: blocks edges kept in a list, each add said with whose it is. */
function links() {
  const edges: SpaceEdge[] = []
  const edits: { raw: unknown; who: EditWho }[] = []
  const done = new Set<string>()
  /* Finished (`finish_space`), whatever its state still reads: a conversation in it ended its turn (#866). */
  const finished = new Set<string>()
  return {
    edges,
    edits,
    done,
    finished,
    door: {
      spaceLinks: {
        links: () => ({ edges, off: null }),
        edit: (_project: unknown, raw: unknown, who: EditWho): SpacesLinkResult => {
          edits.push({ raw, who })
          const { from, to } = raw as { from: string[]; to: string[] }
          const key = `${from.join('/')}>${to.join('/')}`
          edges.push({ key, from, to, kind: 'blocks', source: 'link', at: null, by: null, session: null, why: null, stacked: false, plan: null })
          return { outcome: 'changed', key, why: '' } as SpacesLinkResult
        },
      },
      spaceStates: {
        states: async () => ({ states: [...[...done].map((key) => ({ space: key.split('/'), state: 'done', finished: false })), ...[...finished].map((key) => ({ space: key.split('/'), state: 'you', finished: true }))] }) as never,
      },
    },
  }
}

const blocks = (from: string[], to: string[]): SpaceEdge => ({ key: `${from.join('/')}>${to.join('/')}`, from, to, kind: 'blocks', source: 'link', at: null, by: null, session: null, why: null, stacked: false, plan: null })

describe('the rule is said once, and links to the skill', () => {
  test('my_place under the sub-spaces and the door’s instructions say the same words, the same at Root and every depth', async () => {
    expect(DELEGATE_SAYS.startsWith(SUB_SPACE_DRIVEN)).toBe(true)
    for (const said of ['Root and at every depth', 'plans, splits, hands out, reviews and integrates', 'ordered chain', 'kehikko-spaces skill']) expect(SUB_SPACE_DRIVEN).toContain(said)
    const db = open(':memory:')
    const openness = new Openness()
    const bare: Door = { db, which: () => openness.open(), wake: () => {}, epicsChanged: () => {}, dispositionsChanged: () => {}, seen: async () => [] }
    const hello = await mcp({ id: 1, method: 'initialize' }, bare, { name: 'kehikko', version: '0' })
    expect((hello.body as { result: { instructions: string } }).result.instructions).toContain(SUB_SPACE_DRIVEN)
  })
  test('edit_space says follows and precedes, on create and on move', () => {
    const schema = editSpace.schema.inputSchema as { properties: Record<string, { properties: Record<string, unknown> }> }
    for (const kind of ['create', 'move']) {
      expect(Object.keys(schema.properties[kind]!.properties)).toContain('follows')
      expect(Object.keys(schema.properties[kind]!.properties)).toContain('precedes')
    }
    expect(editSpace.schema.description).toContain('ordered chain to done')
  })
  test('follows and precedes are sibling ids, and nothing else', () => {
    expect(chainAskIn({ name: 'X' })).toBeNull()
    expect(chainAskIn({ follows: 'login' })).toEqual({ follows: 'login' })
    expect(chainAskIn({ precedes: ' login ' })).toEqual({ precedes: 'login' })
    expect(typeof chainAskIn({ follows: ['login'] })).toBe('string')
    expect(typeof chainAskIn({ follows: '' })).toBe('string')
  })
  test('why is one line said with follows or precedes, the same as link_spaces takes it (Jalez/kehikko-map#10)', () => {
    for (const kind of ['create', 'move']) {
      const schema = editSpace.schema.inputSchema as { properties: Record<string, { properties: Record<string, unknown> }> }
      expect(Object.keys(schema.properties[kind]!.properties)).toContain('why')
    }
    expect(chainAskIn({ follows: 'login', why: '  Needs the  sign-in form ' })).toEqual({ follows: 'login', why: 'Needs the sign-in form' })
    expect(chainAskIn({ follows: 'login', why: '' })).toEqual({ follows: 'login' })
    expect(typeof chainAskIn({ follows: 'login', why: 3 })).toBe('string')
    expect(typeof chainAskIn({ follows: 'login', why: 'x'.repeat(LIMITS.SPACE_LINK_WHY + 1) })).toBe('string')
    /* A why with no link to say it of is refused, never dropped. */
    expect(chainAskIn({ name: 'X', why: 'Needs it' })).toContain('follows or precedes')
  })
})

describe('my_place says next up and what is linked to no sibling', () => {
  for (const { name, at } of DEPTHS) {
    test(`${name}: next up follows the chain, and moves on when a link is done`, async () => {
      const dir = project(at)
      sub(dir, at, 'Design', 'Build', 'Ship')
      const chain = links()
      chain.edges.push(blocks([...at, 'design'], [...at, 'build']), blocks([...at, 'build'], [...at, 'ship']))
      const first = await chainWords(chain.door, dir, at)
      expect(first).toContain(`Next up: `)
      expect(first).toContain(`(${[...at, 'design'].join('/')})`)
      expect(first).not.toContain('not linked to any sibling')
      chain.done.add([...at, 'design'].join('/'))
      expect(await chainWords(chain.door, dir, at)).toContain(`(${[...at, 'build'].join('/')}) — the first sub-space not done`)
      chain.done.add([...at, 'build'].join('/'))
      chain.done.add([...at, 'ship'].join('/'))
      expect(await chainWords(chain.door, dir, at)).toContain('Its chain of sub-spaces is done')
    })

    test(`${name}: a finished sub-space is done for the chain though its state is not (#866)`, async () => {
      const dir = project(at)
      sub(dir, at, 'Quick wins', 'News feed')
      const chain = links()
      chain.edges.push(blocks([...at, 'quick-wins'], [...at, 'news-feed']))
      expect(await chainWords(chain.door, dir, at)).toContain(`(${[...at, 'quick-wins'].join('/')})`)
      chain.finished.add([...at, 'quick-wins'].join('/'))
      const said = await chainWords(chain.door, dir, at)
      expect(said).not.toContain(`(${[...at, 'quick-wins'].join('/')})`)
      expect(said).toContain(`(${[...at, 'news-feed'].join('/')}) — the first sub-space not done`)
      chain.finished.add([...at, 'news-feed'].join('/'))
      expect(await chainWords(chain.door, dir, at)).toContain('Its chain of sub-spaces is done')
    })

    test(`${name}: a sub-space linked to no sibling is said, with where it would fit — never forced`, async () => {
      const dir = project(at)
      sub(dir, at, 'Design', 'Build', 'Docs')
      const chain = links()
      chain.edges.push(blocks([...at, 'design'], [...at, 'build']))
      const said = await chainWords(chain.door, dir, at)
      expect(said).toContain('Sub-spaces not linked to any sibling')
      expect(said).toContain(`(${[...at, 'docs'].join('/')}) — after `)
      expect(said).toContain(`(${[...at, 'build'].join('/')})?`)
    })
  }

  test('a leaf, or a host with no links to read, says nothing of a chain', async () => {
    const dir = project(['app'])
    expect(await chainWords(links().door, dir, ['app'])).toBe('')
    sub(dir, ['app'], 'One', 'Two')
    expect(await chainWords({}, dir, ['app'])).toBe('')
  })
})

describe('edit_space’s follows and precedes', () => {
  function standing(dir: string) {
    const db = open(':memory:')
    const added = addProject(db, dir, 'Chain')
    if (!added.ok) throw new Error(added.why)
    const canvas = createCanvas(db, 'writing', added.project.id)
    const openness = new Openness()
    const chain = links()
    const door: Door = {
      db,
      which: () => openness.open(),
      wake: () => {},
      epicsChanged: () => {},
      dispositionsChanged: () => {},
      seen: async () => [],
      ...chain.door,
    }
    return { door, kehikko: canvas.id, chain }
  }

  for (const { name, at } of DEPTHS) {
    test(`${name}: create with follows is placed beside it and linked after it, as an agent’s link`, async () => {
      const dir = project(at)
      sub(dir, at, 'Design', 'Ship')
      const { door, kehikko, chain } = standing(dir)
      const done = await call('edit_space', { kehikko, create: { parent: at, name: 'Build', summary: 'Compiles and packages it',follows: 'design' } }, door)
      expect(done.failed).toBe(false)
      const ids = nodeAt(spaceTree(dir), at)!.map((one) => one.id)
      expect(ids).toEqual(['design', 'build', 'ship'])
      expect(chain.edits).toHaveLength(1)
      expect(chain.edits[0]!.raw).toMatchObject({ act: 'add', kind: 'blocks', from: [...at, 'design'], to: [...at, 'build'] })
      expect(chain.edits[0]!.who.kind).toBe('agent')
      /* No why was given: none is made up (a sentence about the tool says nothing of why one waits for the other). */
      expect(chain.edits[0]!.raw).not.toHaveProperty('why')
      expect(done.text).toContain('comes after')
      expect(done.text).toContain('takes it back')
    })

    test(`${name}: the why given with follows is kept on the link it makes`, async () => {
      const dir = project(at)
      sub(dir, at, 'Design', 'Ship')
      const { door, kehikko, chain } = standing(dir)
      const done = await call('edit_space', { kehikko, create: { parent: at, name: 'Build', summary: 'Compiles and packages it',follows: 'design', why: 'Needs the approved design' } }, door)
      expect(done.failed).toBe(false)
      expect(chain.edits[0]!.raw).toMatchObject({ act: 'add', kind: 'blocks', from: [...at, 'design'], to: [...at, 'build'], why: 'Needs the approved design' })
    })

    test(`${name}: a why with no follows or precedes changes nothing`, async () => {
      const dir = project(at)
      sub(dir, at, 'Design')
      const { door, kehikko, chain } = standing(dir)
      const done = await call('edit_space', { kehikko, create: { parent: at, name: 'Build', summary: 'Compiles and packages it',why: 'Needs the design' } }, door)
      expect(done.failed).toBe(true)
      expect(done.text).toContain('nothing was changed')
      expect(nodeAt(spaceTree(dir), at)!.map((one) => one.id)).toEqual(['design'])
      expect(chain.edits).toEqual([])
    })

    test(`${name}: create with precedes links it before that sibling; with neither, it is said to be linked to no sibling`, async () => {
      const dir = project(at)
      sub(dir, at, 'Design', 'Ship')
      const { door, kehikko, chain } = standing(dir)
      chain.edges.push(blocks([...at, 'design'], [...at, 'ship']))
      const before = await call('edit_space', { kehikko, create: { parent: at, name: 'Test', summary: 'Checks it works', precedes: 'ship' } }, door)
      expect(before.failed).toBe(false)
      expect(chain.edits[0]!.raw).toMatchObject({ from: [...at, 'test'], to: [...at, 'ship'] })
      expect(before.text).not.toContain('not linked to any sibling')
      const alone = await call('edit_space', { kehikko, create: { parent: at, name: 'Docs', summary: 'Guides for people using it' } }, door)
      expect(alone.failed).toBe(false)
      expect(chain.edits).toHaveLength(1)
      expect(alone.text).toContain('Sub-spaces not linked to any sibling')
      expect(alone.text).toContain(`(${[...at, 'docs'].join('/')})`)
    })

    test(`${name}: a sibling that is not there is refused before anything is made`, async () => {
      const dir = project(at)
      sub(dir, at, 'Design')
      const { door, kehikko, chain } = standing(dir)
      const done = await call('edit_space', { kehikko, create: { parent: at, name: 'Build', summary: 'Compiles and packages it',follows: 'nope' } }, door)
      expect(done.failed).toBe(true)
      expect(done.text).toContain('nothing was changed')
      expect(nodeAt(spaceTree(dir), at)!.map((one) => one.id)).toEqual(['design'])
      expect(chain.edits).toEqual([])
    })
  }

  test('move with follows links the moved space after its new sibling', async () => {
    const dir = project(['app'])
    sub(dir, ['app'], 'Design', 'Ship', 'Build')
    const { door, kehikko, chain } = standing(dir)
    const done = await call('edit_space', { kehikko, move: { path: ['app', 'build'], follows: 'design' } }, door)
    expect(done.failed).toBe(false)
    expect(nodeAt(spaceTree(dir), ['app'])!.map((one) => one.id)).toEqual(['design', 'build', 'ship'])
    expect(chain.edits[0]!.raw).toMatchObject({ from: ['app', 'design'], to: ['app', 'build'] })
  })
})

/** The children of the space at `path`. */
function nodeAt(tree: ReturnType<typeof spaceTree>, path: readonly string[]) {
  let level = tree
  for (const id of path) {
    const next = level.find((one) => one.id === id)
    if (!next) return null
    level = next.children
  }
  return level
}

describe('the steer: a turn that touched what a sub-space holds is told so, once, never blocked', () => {
  const holding = (ids: string[], documents: string[], refs: string[] = []): SpaceHoldings => ({ ids, folder: 'kehikot.paper', holdings: { documents, refs } as SpaceHoldings['holdings'] })

  for (const { name, at } of DEPTHS) {
    test(`${name}: a changed file a sub-space (or a space under it) holds names that sub-space, once per turn and only what is new`, async () => {
      const dir = project(at)
      sub(dir, at, 'Signin', 'Billing')
      sub(dir, [...at, 'signin'], 'Form')
      const said: { to: { module: string; session: string }; body: string }[] = []
      let facts: SessionFacts = { work: [{ folder: dir, changed: ['src/login/form.tsx', 'README.md'] }] }
      const held = [holding([...at, 'signin', 'form'], ['src/login']), holding([...at, 'billing'], ['src/billing.ts'])]
      const steer = new Steer({
        projectById: (id) => ({ id, path: dir, name: 'p', uid: 'u', missing: false }) as never,
        find: async () => ({ here: { space: at, epic: null, parts: [] } as never, facts }),
        say: (_project, to, body) => said.push({ to, body }),
        refsOf: () => [],
        holdings: (_root, from) => held.filter((one) => from.every((id, i) => one.ids[i] === id)),
      })
      const first = await steer.turnEnded(1, 'kehikot.claude', 's1')
      expect(first).toContain(`(${[...at, 'signin'].join('/')}) holds src/login/form.tsx`)
      expect(first).toContain('hand it out with start_in_space')
      expect(first).toContain('Nothing was stopped')
      expect(first).not.toContain(`(${[...at, 'billing'].join('/')})`)
      expect(said).toHaveLength(1)
      expect(said[0]!.to).toEqual({ module: 'kehikot.claude', session: 's1' })
      /* The same file next turn is not said again; a new one, under another sub-space, is. */
      expect(await steer.turnEnded(1, 'kehikot.claude', 's1')).toBeNull()
      facts = { work: [{ folder: dir, changed: ['src/login/form.tsx', 'src/billing.ts'] }] }
      const second = await steer.turnEnded(1, 'kehikot.claude', 's1')
      expect(second).toContain(`(${[...at, 'billing'].join('/')}) holds src/billing.ts`)
      expect(second).not.toContain(`(${[...at, 'signin'].join('/')})`)
      expect(said).toHaveLength(2)
    })
  }

  test('a tracker item a sub-space holds names it; a leaf, no facts, or nothing held says nothing', () => {
    const dir = project(['app'])
    sub(dir, ['app'], 'Auth', 'Docs')
    const tree = spaceTree(dir)
    const refs = (ids: readonly string[]) => (ids.join('/') === 'app/auth' ? ['gh#12'] : [])
    expect(touchedChildren(tree, ['app'], [], refs, { refs: ['gh#12', 'gh#99'] })).toEqual([{ child: ['app', 'auth'], files: [], refs: ['gh#12'] }])
    expect(touchedChildren(tree, ['app', 'auth'], [], refs, { refs: ['gh#12'] })).toEqual([])
    expect(touchedChildren(tree, ['app'], [], refs, null)).toEqual([])
    expect(touchedChildren(tree, ['app'], [holding(['app', 'docs'], ['docs'])], refs, { work: [{ folder: dir, changed: ['src/x.ts'] }] })).toEqual([])
    expect(touchedChildren(tree, [], [holding(['app', 'docs'], ['docs'])], refs, { work: [{ folder: dir, changed: ['docs/a.md'] }] })).toEqual([{ child: ['app'], files: ['docs/a.md'], refs: [] }])
  })
})
