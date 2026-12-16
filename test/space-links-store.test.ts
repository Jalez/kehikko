import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { linkKey, type SpaceLink } from 'kehikot-module-protocol'

import { open as openDb, createCanvas } from '../server/projects/canvases.ts'
import { LinkMarks } from '../server/projects/linkMarks.ts'
import { addProject } from '../server/projects/projects.ts'
import { SPACE_LINKS_FILE, UNREADABLE_SAID, editSpaceLinks, followSpaceLinks, readSpaceLinks } from '../server/projects/spaceLinks.ts'
import { editSpaces } from '../server/projects/spaces.ts'
import { setSpaceChanges } from '../server/projects/spaceChanges.ts'

/**
 * The links between spaces (protocol 2.121.0): `.kehikot/host/space-links.json`, its one writer, how it follows a
 * space's move and removal, a file that will not read left alone, the states worked out from it and the plans, what
 * `read_canvas` says of a space's links, and the source guard that only the host writes the file. An agent's links
 * reach it through a module's server (`spaces.link`, `test/space-map.test.ts`) or the door's `link_spaces` (`test/link-spaces.test.ts`), one edit.
 */

const root = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-links-')))
afterAll(() => {
  setSpaceChanges(null)
  rmSync(root, { recursive: true, force: true })
})

let made = 0
const AUTH = { slug: 'auth', title: 'Auth', parts: [{ id: 'login', name: 'Login' }, { id: 'store', name: 'Session store' }, { id: 'docs', name: 'Docs' }] }
const CI = { slug: 'ci', title: 'CI', parts: [{ id: 'release', name: 'Release' }] }
function project(epics: Record<string, unknown> = { auth: AUTH, ci: CI }): string {
  const dir = join(root, `p${(made += 1)}`)
  mkdirSync(join(dir, '.kehikot', 'host', 'epics'), { recursive: true })
  for (const [slug, body] of Object.entries(epics)) writeFileSync(join(dir, '.kehikot', 'host', 'epics', `${slug}.json`), `${JSON.stringify(body, null, 2)}\n`)
  return dir
}
const file = (dir: string) => join(dir, '.kehikot', 'host', SPACE_LINKS_FILE)
const AT = '2026-12-04T10:00:00.000Z'
const link = (from: string[], to: string[], kind: SpaceLink['kind'] = 'blocks', by?: SpaceLink['by']): SpaceLink => ({ from, to, kind, at: AT, ...(by ? { by } : {}) })

describe('the store', () => {
  test('round trip: no file is no links; an edit writes it, a read gives it back, other keys kept', () => {
    const dir = project()
    expect(readSpaceLinks(dir)).toEqual({ ok: true, file: { version: 1, links: [] }, exists: false })
    const added = editSpaceLinks(dir, { add: link(['auth', 'store'], ['auth', 'login']) })
    expect(added.outcome).toBe('changed')
    const read = readSpaceLinks(dir)
    expect(read.ok && read.file.links).toEqual([link(['auth', 'store'], ['auth', 'login'])])
    /* A key a later host wrote is kept through a write. */
    const raw = JSON.parse(readFileSync(file(dir), 'utf8'))
    writeFileSync(file(dir), JSON.stringify({ ...raw, later: { kept: true } }))
    editSpaceLinks(dir, { add: link(['ci'], ['auth'], 'shares') })
    expect(JSON.parse(readFileSync(file(dir), 'utf8')).later).toEqual({ kept: true })
    /* A shares link is stored once, its ends in order. */
    const again = readSpaceLinks(dir)
    expect(again.ok && again.file.links[1]).toMatchObject({ from: ['auth'], to: ['ci'], kind: 'shares' })
  })

  test('the same link again writes nothing; keep clears by; remove takes it out', () => {
    const dir = project()
    const agent = { module: 'kehikot.claude', name: 'Claude' }
    editSpaceLinks(dir, { add: link(['auth', 'store'], ['auth', 'login'], 'blocks', agent) })
    const before = statSync(file(dir)).mtimeMs
    expect(editSpaceLinks(dir, { add: link(['auth', 'store'], ['auth', 'login']) }).outcome).toBe('unchanged')
    expect(statSync(file(dir)).mtimeMs).toBe(before)
    const key = linkKey(link(['auth', 'store'], ['auth', 'login']))
    expect(editSpaceLinks(dir, { keep: key }).outcome).toBe('changed')
    const kept = readSpaceLinks(dir)
    expect(kept.ok && kept.file.links[0]!.by).toBeUndefined()
    expect(editSpaceLinks(dir, { keep: key }).outcome).toBe('unchanged')
    expect(editSpaceLinks(dir, { remove: key }).outcome).toBe('changed')
    const gone = readSpaceLinks(dir)
    expect(gone.ok && gone.file.links).toEqual([])
  })

  test('a file that will not read is left untouched: no links, said why, never written over', () => {
    const dir = project()
    mkdirSync(join(dir, '.kehikot', 'host'), { recursive: true })
    for (const bad of ['{ not json', JSON.stringify({ version: 2, links: [] }), JSON.stringify([])]) {
      writeFileSync(file(dir), bad)
      expect(readSpaceLinks(dir)).toEqual({ ok: false, why: UNREADABLE_SAID })
      expect(editSpaceLinks(dir, { add: link(['auth'], ['ci']) })).toEqual({ outcome: 'declined', why: UNREADABLE_SAID })
      expect(followSpaceLinks(dir, { removed: ['auth'] })).toEqual({ removed: [], moved: [] })
      expect(readFileSync(file(dir), 'utf8')).toBe(bad)
    }
  })

  test('follows a space: a move rewrites every path under it, a removal drops its links', () => {
    const dir = project({ auth: AUTH, ci: CI })
    editSpaces(dir, { create: { parent: ['auth', 'login'], name: 'Form' } })
    editSpaceLinks(dir, { add: link(['auth', 'login', 'form'], ['ci', 'release']) })
    editSpaceLinks(dir, { add: link(['auth', 'docs'], ['ci'], 'shares') })
    const moved = followSpaceLinks(dir, { moved: { from: ['auth', 'login'], to: ['auth', 'store', 'login'] } })
    expect(moved.moved).toEqual([['blocks:auth/login/form>ci/release', 'blocks:auth/store/login/form>ci/release']])
    let read = readSpaceLinks(dir)
    expect(read.ok && read.file.links.map(linkKey)).toEqual(['blocks:auth/store/login/form>ci/release', 'shares:auth/docs>ci'])
    const removed = followSpaceLinks(dir, { removed: ['ci'] })
    expect(removed.removed.sort()).toEqual(['blocks:auth/store/login/form>ci/release', 'shares:auth/docs>ci'])
    read = readSpaceLinks(dir)
    expect(read.ok && read.file.links).toEqual([])
  })

  test('the spaces’ one writer tells the links: a space deleted permanently takes its links with it', () => {
    const dir = project()
    setSpaceChanges((path, change) => void followSpaceLinks(path, change))
    editSpaces(dir, { create: { parent: ['auth', 'login'], name: 'Form' } })
    editSpaceLinks(dir, { add: link(['auth', 'login', 'form'], ['ci']) })
    expect(editSpaces(dir, { remove: { path: ['auth', 'login', 'form'], confirm: true } }).outcome).toBe('changed')
    /* Deleted is a mark that keeps them; deleted permanently, they go. */
    expect(readSpaceLinks(dir).ok && (readSpaceLinks(dir) as { file: { links: unknown[] } }).file.links.length).toBe(1)
    expect(editSpaces(dir, { purge: { path: ['auth', 'login', 'form'] } }).outcome).toBe('changed')
    const read = readSpaceLinks(dir)
    expect(read.ok && read.file.links).toEqual([])
    setSpaceChanges(null)
  })

  test('the marks follow the keys', () => {
    const db = openDb(':memory:')
    const marks = new LinkMarks(db, () => 5)
    marks.mark('u1', 'blocks:a>b', 'kehikot.claude', 's1', 'because')
    marks.mark('u1', 'shares:a>c', 'kehikot.claude', 's1')
    marks.follow('u1', { removed: ['shares:a>c'], moved: [['blocks:a>b', 'blocks:x/a>b']] })
    expect(marks.all('u1')).toEqual([{ key: 'blocks:x/a>b', module: 'kehikot.claude', session: 's1', why: 'because', at: 5 }])
  })
})

describe('the spaces’ states, worked out', () => {
  test('steps with no space are ghosts, a step started is its space, the plan’s order is drawn from it, and what waits is blocked', async () => {
    const { readSpaceStates } = await import('../server/projects/spaceStates.ts')
    const { SpacePlanKeys } = await import('../server/projects/spacePlanKeys.ts')
    const db = openDb(':memory:')
    const { writePlan } = await import('kehikot-module-protocol/serve')
    const dir = project()
    writePlan(dir, 'kehikot.plans', 'auth', { steps: [{ id: 'design', title: 'Design' }, { id: 'build', title: 'Build', after: ['design'] }, { id: 'ship', title: 'Ship', after: ['build'] }] })
    const added = addProject(db, dir, 'Thesis', true)
    if (!added.ok) throw new Error(added.why)
    const uid = added.project.uid!
    new SpacePlanKeys(db).set(uid, { module: 'kehikot.plans', epic: 'auth', id: 'design' }, ['auth', 'login'])
    editSpaceLinks(dir, { add: link(['ci', 'release'], ['auth', 'docs']) })
    const entry = { module: 'kehikot.claude', name: 'Claude', id: 'q', state: 'attention', label: 'asks', priority: 'normal', refs: [], entered: 1, opened: 1, closed: null, how: null, seen: null, dismissed: null, origin: 'module', place: { epic: 'auth', parts: ['login'] } } as never
    const map = await readSpaceStates({ db, project: { id: added.project.id, path: dir, uid }, entries: [entry], nameOf: (id) => (id === 'kehikko' ? 'Kehikot' : id) }, ['auth'])
    const auth = map.nodes.find((one) => one.key === 'auth')!
    expect(auth.children.map((one) => [one.key, one.state, Boolean(one.ghost)])).toEqual([
      ['auth/login', 'you', false],
      ['auth/store', 'idle', false],
      ['auth/docs', 'blocked', false],
      ['auth/~kehikot.plans~build', 'blocked', true],
      ['auth/~kehikot.plans~ship', 'blocked', true],
    ])
    expect(map.edges.map((one) => [one.key, one.source])).toEqual([
      ['plan:auth/login>auth/~kehikot.plans~build', 'plan'],
      ['plan:auth/~kehikot.plans~build>auth/~kehikot.plans~ship', 'plan'],
      ['blocks:ci/release>auth/docs', 'link'],
    ])
    expect(auth.children[3]!.why).toBe('It waits for Login.')
    /* Folded, CI is worked out without its steps: nothing is asked of a space nobody unfolded. */
    expect(map.unfolded).toEqual(['auth'])
  })

  /*
   * #672: a conversation counts in the space it is placed in, never in the parts it picked there. P with sub-spaces A → B → C
   * (blocks links); the same rule at the top level and deeper, as the agent kit says a place (`space` beside epic and parts).
   */
  describe('a conversation is at work only where it is placed (#672)', () => {
    const working = (place: Record<string, unknown>, id = 'w') => ({ module: 'kehikot.claude', name: 'Claude', id, state: 'working', label: 'works', priority: 'normal', refs: [], entered: 1, opened: 1, closed: null, how: null, seen: null, dismissed: null, origin: 'module', session: id, place }) as never
    /* The place an agent module says for a conversation in `space` with `picked` picked there (the kit's `activityPlace`). */
    const at = (space: string[], picked: string[] = []) => ({ epic: space[0], parts: space.length === 1 ? picked : [space[1]], space })
    const deep = () => {
      const dir = project()
      for (const name of ['A', 'B', 'C']) editSpaces(dir, { create: { parent: ['auth', 'login'], name } })
      return dir
    }
    const cases = [
      { depth: 'top level', make: () => project(), p: ['auth'], kids: ['login', 'store', 'docs'], names: ['Login', 'Session store', 'Docs'] },
      { depth: 'deeper', make: deep, p: ['auth', 'login'], kids: ['a', 'b', 'c'], names: ['A', 'B', 'C'] },
    ]
    for (const one of cases) {
      const states = async (entries: unknown[]) => {
        const { readSpaceStates } = await import('../server/projects/spaceStates.ts')
        const dir = one.make()
        const [a, b, c] = one.kids.map((id) => [...one.p, id])
        editSpaceLinks(dir, { add: link(a!, b!) })
        editSpaceLinks(dir, { add: link(b!, c!) })
        const db = openDb(':memory:')
        const map = await readSpaceStates({ db, project: { id: 1, path: dir, uid: null }, entries: entries as never, nameOf: (id) => id }, [one.p[0]!])
        const find = (path: string[]) => {
          let level = map.nodes
          let node: (typeof map.nodes)[number] | undefined
          for (let i = 1; i <= path.length; i += 1) {
            node = level.find((n) => n.key === path.slice(0, i).join('/'))
            level = node?.children ?? []
          }
          return node!
        }
        return [one.p, a!, b!, c!].map((path) => [find(path).state, find(path).why])
      }
      const [A, B] = one.names

      test(`${one.depth}: P at work with A picked — P working, A idle, B and C still blocked`, async () => {
        const [p, a, b, c] = await states([working(at(one.p, [one.kids[0]!]))])
        expect(p![0]).toBe('working')
        expect(a![0]).toBe('idle')
        expect(b).toEqual(['blocked', `It waits for ${A}.`])
        expect(c).toEqual(['blocked', `It waits for ${B}.`])
      })

      test(`${one.depth}: P at work with several parts picked counts in none of them`, async () => {
        const [p, a, b, c] = await states([working(at(one.p, one.kids.slice(0, 2)))])
        expect([p![0], a![0], b![0], c![0]]).toEqual(['working', 'idle', 'blocked', 'blocked'])
      })

      /* An older place, epic and parts with no `space` beside them (a top-level P only: deeper needs a space): several parts are picked in the epic. */
      if (one.p.length === 1) {
        test(`${one.depth}: epic and several parts with no space — P at work, not each part`, async () => {
          const [p, a, b] = await states([working({ epic: one.p[0], parts: one.kids.slice(0, 2) })])
          expect([p![0], a![0], b![0]]).toEqual(['working', 'idle', 'blocked'])
        })
      }

      test(`${one.depth}: a conversation placed in A counts there`, async () => {
        const [p, a, b] = await states([working(at([...one.p, one.kids[0]!]))])
        expect(p![0]).toBe('idle')
        expect(a![0]).toBe('working')
        expect(b).toEqual(['blocked', `It waits for ${A}.`])
      })
    }
  })

  test('a stacked blocks link says so, and a parent’s watch is counted on what it names', async () => {
    const { readSpaceStates } = await import('../server/projects/spaceStates.ts')
    const db = openDb(':memory:')
    const dir = project()
    editSpaceLinks(dir, { add: link(['auth', 'login'], ['auth', 'docs']) })
    editSpaceLinks(dir, { stack: 'blocks:auth/login>auth/docs', on: true })
    const map = await readSpaceStates({ db, project: { id: 1, path: dir, uid: null }, entries: [], nameOf: (one) => one, watched: () => new Map([['auth/docs', 1]]) }, ['auth'])
    expect(map.edges.find((one) => one.key === 'blocks:auth/login>auth/docs')?.stacked).toBe(true)
    expect(map.nodes.find((one) => one.key === 'auth')?.children.find((one) => one.key === 'auth/docs')?.watched).toBe(1)
  })
})

describe('at the host’s door', () => {
  async function standing(over: { module?: string; conversation?: string } = {}) {
    const { Openness } = await import('../server/page/open.ts')
    const { call } = await import('../server/mcp/mcp.ts')
    const db = openDb(':memory:')
    const dir = project()
    const added = addProject(db, dir, 'Thesis', true)
    if (!added.ok) throw new Error(added.why)
    const canvas = createCanvas(db, 'writing', added.project.id)
    const openness = new Openness()
    const door = {
      db,
      which: () => openness.open(),
      wake: () => {},
      epicsChanged: () => {},
      epicWritten: () => {},
      dispositionsChanged: () => {},
      seen: async () => [{ id: 'kehikot.claude', name: 'Claude', condition: 'ready' }],
      session: over.conversation ?? 'session-a-0123456789',
      here: over.module
        ? ({ token: null, via: 'token', module: over.module, conversation: over.conversation ?? 'c1', project: added.project, epic: null, parts: [], key: null, canvas: null, space: null } as never)
        : null,
    }
    return { db, call, door, kehikko: canvas.id, dir, id: added.project.id }
  }

  test('read_canvas says the links of the space it is about, and what shares means', async () => {
    const { call, door, kehikko, dir, db, id } = await standing()
    const { setSubject } = await import('../server/projects/canvases.ts')
    editSpaceLinks(dir, { add: link(['ci', 'release'], ['auth', 'login']) })
    setSubject(db, id, { epic: 'auth', parts: ['login'] })
    const read = await call('read_canvas', { kehikko }, door)
    expect(read.text).toContain('Links of this space: it waits for CI › Release (ci/release) (the person’s); it shares with its sibling sub-spaces Auth › Session store (auth/store), Auth › Docs (auth/docs).')
    expect(read.text).toContain('never makes anything wait')
  })
})

describe('only the host writes the links file', () => {
  test('no source but the store names the file to write it, and the store’s writers are reached only from the protocol’s spaces.link, a parent’s Take back and the server’s follow', () => {
    const repo = join(import.meta.dir, '..')
    const sources: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name)
        if (name === 'node_modules' || name.startsWith('.')) continue
        if (statSync(path).isDirectory()) walk(path)
        else if (/\.(ts|tsx|mjs|js)$/.test(name)) sources.push(path)
      }
    }
    walk(join(repo, 'server'))
    walk(join(repo, 'src'))
    /* Spelled as a file name in code (a string), or its constant used: comments may say its name. */
    const naming = sources.filter((path) => /['"`]space-links\.json['"`]|\bSPACE_LINKS_FILE\b(?!\s*=)/.test(readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''))).map((path) => relative(repo, path))
    /* And the store of the project, which keeps the file to read it (its flat files) and writes nothing at all. */
    expect(naming.sort()).toEqual(['server/base/treeReading.ts', 'server/projects/spaceLinks.ts'])
    expect(readFileSync(join(repo, 'server/base/treeReading.ts'), 'utf8')).not.toMatch(/\b(writeFile|rename|unlink|rm)(Sync)?\(/)
    const writing = sources.filter((path) => /\beditSpaceLinks\(|\bfollowSpaceLinks\(/.test(readFileSync(path, 'utf8'))).map((path) => relative(repo, path)).sort()
    /* The orchestrator's log removes a link it made on the person's Take back (protocol 2.122.0, a page-only route; `takeBackLink.ts`).
       `spaceMap.ts`: a module's `spaces.link` (protocol 2.132.0), the person's from the page-only route, an agent's for its conversation. */
    expect(writing).toEqual(['server/agents/orchestrator/takeBackLink.ts', 'server/answers/spaceMap.ts', 'server/projects/followSpaces.ts', 'server/projects/spaceLinks.ts'])
    /* The page never writes it: it presses through the page-only route. */
    const page = sources.filter((path) => path.includes(`${join(repo, 'src')}`) && /writeFileSync|space-links/.test(readFileSync(path, 'utf8')))
    expect(page).toEqual([])
  })

  test('the person’s link edits are the page’s alone, and the host has no map route of its own', async () => {
    const { PAGE_ONLY } = await import('../server/guard.ts')
    expect(PAGE_ONLY).toContain('/host/spaces/edit')
    expect([...PAGE_ONLY].filter((path) => path.startsWith('/host/map'))).toEqual([])
  })
})

describe('a turn that ended is not the space done (protocol 2.186.0, left)', () => {
  const entry = (state: 'working' | 'attention' | 'done', extra: Record<string, unknown> = {}) =>
    ({ module: 'kehikot.claude', name: 'Claude', id: 'e', state, label: 'turn', priority: 'normal', refs: [], entered: 1, opened: 1, closed: null, how: null, seen: null, dismissed: null, origin: 'module', session: 'e', place: { epic: 'auth', parts: ['docs'], space: ['auth', 'docs'] }, ...extra }) as never
  const docs = async (entries: unknown[]) => {
    const { readSpaceStates, eachStateNode } = await import('../server/projects/spaceStates.ts')
    const map = await readSpaceStates({ db: openDb(':memory:'), project: { id: 1, path: project(), uid: null }, entries: entries as never, nameOf: (id) => id }, ['auth'])
    const node = eachStateNode(map.nodes).find((one) => one.key === 'auth/docs')!
    return { state: node.state, left: node.left ?? null }
  }

  test('its agent ended its turn with the work open: paused, never done', async () => {
    expect(await docs([entry('done')])).toEqual({ state: 'idle', left: 'paused' })
  })

  test('seeing that turn does not finish the space: still paused', async () => {
    expect(await docs([entry('done', { seen: 1 })])).toEqual({ state: 'idle', left: 'paused' })
  })

  test('a turn that stopped without finishing needs the person and is stalled', async () => {
    expect(await docs([entry('attention', { named: { id: 'stalled', says: 'Stopped without finishing' } })])).toEqual({ state: 'you', left: 'stalled' })
  })

  test('at work, waiting for an answer, put away or nobody: no turn end', async () => {
    expect((await docs([entry('working')])).left).toBeNull()
    expect((await docs([entry('attention')])).left).toBeNull()
    expect((await docs([entry('done', { dismissed: 1 })])).left).toBeNull()
    expect((await docs([])).left).toBeNull()
  })
})
