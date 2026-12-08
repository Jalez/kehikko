import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { linkKey, type SpaceLink } from 'kehikot-module-protocol'

import { open as openDb, createCanvas } from '../server/projects/canvases.ts'
import { MAP_AND_FLOWS_OFF, mapAndFlowsOn, setMapAndFlows } from '../server/git/baseBranch.ts'
import { LinkMarks } from '../server/projects/linkMarks.ts'
import { addProject } from '../server/projects/projects.ts'
import { SPACE_LINKS_FILE, UNREADABLE_SAID, editSpaceLinks, followSpaceLinks, readSpaceLinks } from '../server/projects/spaceLinks.ts'
import { editSpaces } from '../server/projects/spaces.ts'
import { setSpaceChanges } from '../server/projects/spaceChanges.ts'
import { LINKS_PER_SESSION_HOUR } from '../server/mcp/tools/map.ts'

/**
 * The links between spaces (protocol 2.121.0): `.kehikot/host/space-links.json`, its one writer, how it follows a
 * space's move and removal, a file that will not read left alone, the door's `link_spaces` and `read_map` with their
 * refusals in words, the "Map and flows" setting, and the source guard that only the host writes the file.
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

describe('the map, worked out', () => {
  test('steps with no space are ghosts, a step started is its space, the plan’s order is drawn from it, and what waits is blocked', async () => {
    const { readMap } = await import('../server/projects/spacesMap.ts')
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
    const map = await readMap({ db, project: { id: added.project.id, path: dir, uid }, entries: [entry], nameOf: (id) => (id === 'kehikko' ? 'Kehikot' : id) }, ['auth'])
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
})

describe('Map and flows, the project’s setting', () => {
  test('on by default; off is written as false and on again as the key gone, other keys kept', () => {
    const dir = project()
    expect(mapAndFlowsOn(dir)).toBe(true)
    writeFileSync(join(dir, '.kehikot', 'host', 'settings.json'), JSON.stringify({ version: 1, baseBranch: 'main' }))
    expect(setMapAndFlows(dir, false)).toEqual({ outcome: 'changed', on: false })
    expect(JSON.parse(readFileSync(join(dir, '.kehikot', 'host', 'settings.json'), 'utf8'))).toEqual({ version: 1, baseBranch: 'main', mapAndFlows: false })
    expect(mapAndFlowsOn(dir)).toBe(false)
    expect(setMapAndFlows(dir, false).outcome).toBe('unchanged')
    expect(setMapAndFlows(dir, true)).toEqual({ outcome: 'changed', on: true })
    expect(JSON.parse(readFileSync(join(dir, '.kehikot', 'host', 'settings.json'), 'utf8'))).toEqual({ version: 1, baseBranch: 'main' })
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
    const told: number[] = []
    const door = {
      db,
      which: () => openness.open(),
      wake: () => {},
      epicsChanged: () => {},
      epicWritten: () => {},
      dispositionsChanged: () => {},
      seen: async () => [{ id: 'kehikot.claude', name: 'Claude', condition: 'ready' }],
      links: new Map<string, number[]>(),
      mapChanged: (one: number) => void told.push(one),
      session: over.conversation ?? 'session-a-0123456789',
      here: over.module
        ? ({ token: null, via: 'token', module: over.module, conversation: over.conversation ?? 'c1', project: added.project, epic: null, parts: [], key: null, canvas: null, space: null } as never)
        : null,
    }
    return { db, call, door, kehikko: canvas.id, dir, id: added.project.id, told }
  }

  test('link_spaces links, signs it as the agent’s, marks it, and tells the pages', async () => {
    const { call, door, kehikko, dir, id, told, db } = await standing({ module: 'kehikot.claude', conversation: 'c1' })
    const done = await call('link_spaces', { kehikko, from: 'auth/store', to: ['ci', 'release'], kind: 'blocks', why: 'the release needs the store' }, door)
    expect(done.failed).toBe(false)
    expect(done.text).toContain('CI › Release now waits for Auth › Session store.')
    const read = readSpaceLinks(dir)
    expect(read.ok && read.file.links[0]).toMatchObject({ from: ['auth', 'store'], to: ['ci', 'release'], kind: 'blocks', by: { module: 'kehikot.claude', name: 'Claude' } })
    expect(told).toEqual([id])
    const uid = (db.query('select uid from projects where id = ?').get(id) as { uid: string }).uid
    expect(new LinkMarks(db).all(uid)).toMatchObject([{ key: 'blocks:auth/store>ci/release', module: 'kehikot.claude', session: 'c1', why: 'the release needs the store' }])
    const map = await call('read_map', { kehikko, spaces: [['auth'], ['ci']] }, door)
    expect(map.text).toContain('Release waits for Session store — an agent’s (Claude): the release needs the store')
  })

  test('link_spaces marks a blocks link stacked, alone or as it links; the Map and read_map say so (host slice H2)', async () => {
    const { call, door, kehikko, dir, db, id } = await standing({ module: 'kehikot.claude', conversation: 'c1' })
    const { readMap } = await import('../server/projects/spacesMap.ts')
    const made = await call('link_spaces', { kehikko, from: 'auth/login', to: 'auth/docs', kind: 'blocks', stacked: true }, door)
    expect(made.text).toContain('Stacked: once Auth › Login’s run finished its turn and its change is open, Auth › Docs may start on Auth › Login’s unmerged branch.')
    expect((await call('link_spaces', { kehikko, from: 'auth/login', to: 'ci', kind: 'shares', stacked: true }, door)).text).toBe('stacked is for a blocks link only: a shares link makes nothing wait. Nothing was linked.')
    expect((await call('link_spaces', { kehikko, from: 'auth/login', to: 'auth/docs', kind: 'blocks', stacked: true }, door)).text).toBe('That link is stacked already; nothing changed.')
    const read = readSpaceLinks(dir)
    expect(read.ok && (read.file as Record<string, unknown>).stacked).toEqual(['blocks:auth/login>auth/docs'])
    const map = await readMap({ db, project: { id, path: dir, uid: null }, entries: [], nameOf: (one) => one, watched: () => new Map([['auth/docs', 1]]) }, ['auth'])
    expect(map.edges.find((one) => one.key === 'blocks:auth/login>auth/docs')?.stacked).toBe(true)
    expect(map.nodes.find((one) => one.key === 'auth')?.children.find((one) => one.key === 'auth/docs')?.watched).toBe(1)
    expect((await call('read_map', { kehikko, spaces: [['auth']] }, door)).text).toContain('Docs waits for Login — an agent’s (Claude) — stacked: may start on its unmerged branch')
    const off = await call('link_spaces', { kehikko, from: 'auth/login', to: 'auth/docs', kind: 'blocks', stacked: false }, door)
    expect(off.text).toBe('Not stacked: Auth › Docs waits for Auth › Login’s change to be merged.')
  })

  test('refusals are said in words, and change nothing', async () => {
    const { call, door, kehikko, dir } = await standing({ module: 'kehikot.claude' })
    await call('link_spaces', { kehikko, from: 'auth/login', to: 'auth/docs', kind: 'blocks' }, door)
    const loop = await call('link_spaces', { kehikko, from: 'auth/docs', to: 'auth/login', kind: 'blocks' }, door)
    expect(loop).toEqual({ text: 'That would make a loop: Login waits for Docs, which waits for Login. Nothing was linked.', failed: true })
    expect((await call('link_spaces', { kehikko, from: ['auth'], to: ['auth', 'login'], kind: 'blocks' }, door)).text).toBe('A space cannot block a space it holds or is held by.')
    expect((await call('link_spaces', { kehikko, from: 'nope', to: 'ci', kind: 'blocks' }, door)).text).toBe('There is no space nope in this project. Nothing was linked.')
    expect((await call('link_spaces', { kehikko, from: 'auth/login', to: 'auth/docs', kind: 'blocks' }, door)).text).toBe('Already linked so; nothing changed.')
    expect((await call('link_spaces', { kehikko, from: 'auth/login', to: 'auth/docs', kind: 'waits' }, door)).text).toBe('kind is blocks or shares. Nothing was linked.')
    const read = readSpaceLinks(dir)
    expect(read.ok && read.file.links).toHaveLength(1)
  })

  test('a link the person made is theirs to remove; an agent’s is taken back', async () => {
    const { call, door, kehikko, dir } = await standing({ module: 'kehikot.claude' })
    editSpaceLinks(dir, { add: link(['auth', 'login'], ['ci']) })
    expect(await call('link_spaces', { kehikko, from: 'auth/login', to: 'ci', kind: 'blocks', remove: true }, door)).toEqual({ text: 'That link is the person’s; only they remove it.', failed: true })
    await call('link_spaces', { kehikko, from: 'auth/docs', to: 'ci', kind: 'shares' }, door)
    const back = await call('link_spaces', { kehikko, from: 'ci', to: 'auth/docs', kind: 'shares', remove: true }, door)
    expect(back.text).toBe('Took back: CI shares with Auth › Docs.')
    const read = readSpaceLinks(dir)
    expect(read.ok && read.file.links.map(linkKey)).toEqual(['blocks:auth/login>ci'])
  })

  test('one conversation changes at most twenty links an hour', async () => {
    const { call, door, kehikko } = await standing({ module: 'kehikot.claude' })
    const now = Date.now()
    door.links.set(`session:c1`, Array.from({ length: LINKS_PER_SESSION_HOUR }, () => now))
    expect(await call('link_spaces', { kehikko, from: 'auth/docs', to: 'ci', kind: 'shares' }, door)).toEqual({ text: 'You changed 20 links in the last hour; ask the person before more.', failed: true })
  })

  test('with Map and flows off, the tools say so and change nothing', async () => {
    const { call, door, kehikko, dir } = await standing({ module: 'kehikot.claude' })
    setMapAndFlows(dir, false)
    expect(await call('link_spaces', { kehikko, from: 'auth/docs', to: 'ci', kind: 'shares' }, door)).toEqual({ text: MAP_AND_FLOWS_OFF, failed: true })
    expect(await call('read_map', { kehikko }, door)).toEqual({ text: MAP_AND_FLOWS_OFF, failed: true })
    expect(existsSync(file(dir))).toBe(false)
    expect((await call('read_canvas', { kehikko }, door)).text).toContain(MAP_AND_FLOWS_OFF)
  })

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
  test('no source but the store names the file to write it, and the store’s writers are reached only from the door, the map’s routes and the server’s follow', () => {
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
    expect(naming).toEqual(['server/projects/spaceLinks.ts'])
    const writing = sources.filter((path) => /\beditSpaceLinks\(|\bfollowSpaceLinks\(/.test(readFileSync(path, 'utf8'))).map((path) => relative(repo, path)).sort()
    /* The orchestrator's log removes a link it made on the person's Take back (protocol 2.122.0, a page-only route).
       `spaceMap.ts`: a module's `spaces.link` (protocol 2.132.0), the person's from the page-only route, an agent's for its conversation. */
    expect(writing).toEqual(['server/agents/orchestrator/orchestration.ts', 'server/answers/spaceMap.ts', 'server/mcp/tools/map.ts', 'server/projects/mapRoutes.ts', 'server/projects/spaceLinks.ts', 'server/server.ts'])
    /* The page never writes it: it presses through the page-only route. */
    const page = sources.filter((path) => path.includes(`${join(repo, 'src')}`) && /writeFileSync|space-links/.test(readFileSync(path, 'utf8')))
    expect(page).toEqual([])
  })

  test('the map’s writes are the page’s alone', async () => {
    const { PAGE_ONLY } = await import('../server/guard.ts')
    expect(PAGE_ONLY).toContain('/host/map/setting')
    expect(PAGE_ONLY).toContain('/host/map/link')
    expect(PAGE_ONLY).not.toContain('/host/map')
  })
})
