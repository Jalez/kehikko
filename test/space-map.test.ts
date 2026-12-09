import { hostPath } from '../server/base/hostData.ts'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { SPACE_EDIT_SAYS, spacesLinkResult, spacesLinksResult, spacesStatesResult, spacesTreeResult, type ParentMark } from 'kehikot-module-protocol'

import { answerCall } from '../server/answers/answers.ts'
import type { Here } from '../server/messages/doorPlaces.ts'
import { open as openDb } from '../server/projects/canvases.ts'
import { FinishedSpaces } from '../server/projects/checkoutCare.ts'
import { LinkMarks } from '../server/projects/linkMarks.ts'
import { addProject, type Project } from '../server/projects/projects.ts'
import { LINKS_PER_SESSION_HOUR, SpaceMap, type SpaceMapDeps } from '../server/answers/spaceMap.ts'
import { SPACE_EDIT_ROUTE_SAYS, spaceMapDesk } from '../server/answers/spaceMapRoutes.ts'
import { editSpaceLinks, readSpaceLinks, SPACE_LINKS_FILE } from '../server/projects/spaceLinks.ts'
import { relaySpaceEdit } from '../src/host/spaceEdits.ts'

/**
 * The spaces' map answered to a module (protocol 2.132.0): `spaces.tree`, `spaces.links`, `spaces.states` read through
 * `/host/call`'s `answerCall` and held to the manifest; `spaces.link` as the person's (the page-only route, on a press)
 * and as an agent's (a module's server, for the conversation its token names) with provenance, pace and refusals; and
 * `spaces.parent`, the person's switch.
 */

const root = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-space-map-')))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const ME = 'kehikot.map'
const TOKEN = 't'.repeat(32)
const AUTH = { slug: 'auth', title: 'Auth', parts: [{ id: 'login', name: 'Login' }, { id: 'store', name: 'Session store' }, { id: 'docs', name: 'Docs' }] }
const CI = { slug: 'ci', title: 'CI', parts: [{ id: 'release', name: 'Release' }] }

let made = 0
function standing(over: Partial<SpaceMapDeps> = {}) {
  const dir = join(root, `p${(made += 1)}`)
  mkdirSync(join(dir, '.kehikot', 'host', 'epics'), { recursive: true })
  for (const [slug, body] of Object.entries({ auth: AUTH, ci: CI })) writeFileSync(join(dir, '.kehikot', 'host', 'epics', `${slug}.json`), `${JSON.stringify(body, null, 2)}\n`)
  const db = openDb(':memory:')
  const added = addProject(db, dir, 'Thesis', true)
  if (!added.ok) throw new Error(added.why)
  const project = added.project
  const told: number[] = []
  const switched: { space: string[]; off: boolean }[] = []
  const marks = new Map<string, ParentMark>([['auth', 'on'], ['ci', 'on']])
  const here = (conversation: string | null = 'c1'): Here => ({ token: TOKEN, via: 'token', module: 'kehikot.claude', conversation, project, epic: null, parts: [], key: null, canvas: null, space: null })
  const deps: SpaceMapDeps = {
    db,
    entries: () => [],
    nameOf: (module) => (module === 'kehikot.claude' ? 'Claude' : module),
    mapChanged: (one) => void told.push(one),
    paces: new Map(),
    parents: () => marks,
    rootParent: () => 'on',
    setOff: (_project, space, off) => {
      switched.push({ space, off })
      if (space.length) marks.set(space.join('/'), off ? 'off' : 'on')
      return { ok: true }
    },
    resolve: async (token) => ({ here: token === TOKEN ? here() : null }),
    ...over,
  }
  const map = new SpaceMap(deps)
  return { db, dir, project, map, told, switched, deps }
}

const linksOf = (dir: string) => {
  const read = readSpaceLinks(dir)
  return read.ok ? read.file.links : []
}

describe('reads', () => {
  test('spaces.tree: the tree at every depth, and the finished spaces', () => {
    const { map, dir, db, project } = standing()
    new FinishedSpaces(db).finish(project.uid!, ['auth', 'docs'])
    const tree = spacesTreeResult.parse(map.tree(dir))
    expect(tree.tree.map((one) => one.id)).toEqual(['auth', 'ci'])
    expect(tree.tree[0]!.children.map((one) => one.name)).toEqual(['Login', 'Session store', 'Docs'])
    expect(tree.finished).toEqual([['auth', 'docs']])
    expect(map.tree('/nowhere')).toBeNull()
  })

  test('spaces.tree (2.134.0): each space’s one kehikko, its own or the one above it, and the root’s', async () => {
    const { createCanvas, listCanvases } = await import('../server/projects/canvases.ts')
    const { SpaceKehikot } = await import('../server/projects/spaceKehikot.ts')
    const { map, dir, db, project } = standing()
    const first = listCanvases(db).find((one) => one.project === project.id)!
    const wide = createCanvas(db, 'Wide', project.id, 'wide')
    const memory = new SpaceKehikot(db)
    memory.remember(project.id, 'auth', 'wide')
    const tree = spacesTreeResult.parse(map.tree(dir))
    const auth = tree.tree.find((one) => one.id === 'auth')!
    expect(auth.kehikko).toEqual({ key: 'wide', name: 'Wide', id: wide.id, own: true })
    expect(auth.children[0]!.kehikko).toEqual({ key: 'wide', name: 'Wide', id: wide.id, own: false })
    /* None anywhere above: the project's first, not its own. */
    expect(tree.tree.find((one) => one.id === 'ci')!.kehikko).toEqual({ key: first.key!, name: first.name, id: first.id, own: false })
    expect(tree.root.kehikko).toEqual({ key: first.key!, name: first.name, id: first.id, own: false })
    memory.remember(project.id, '', first.key!)
    expect(spacesTreeResult.parse(map.tree(dir)).root.kehikko?.own).toBe(true)
  })

  test('spaces.states (2.134.0, 2.138.0): the plans’ steps of the space asked about, a started one with its space, the rest loose', async () => {
    const { writePlan } = await import('kehikot-module-protocol/serve')
    const { SpacePlanKeys: StepSpaces } = await import('../server/projects/spacePlanKeys.ts')
    const { map, dir, db, project } = standing()
    writePlan(dir, 'kehikot.plans', 'auth', { steps: [{ id: 'design', title: 'Design' }, { id: 'build', title: 'Build', after: ['design'] }] })
    new StepSpaces(db).set(project.uid!, { module: 'kehikot.plans', epic: 'auth', id: 'design' }, ['auth', 'login'])
    /* 2.138.0: the steps of the space asked about itself (Auth's plan), each naming it as its parent. */
    const read = spacesStatesResult.parse(await map.states(dir, ['auth']))
    expect(read.steps.map((one) => [one.id, one.space, one.after, one.top, one.parent])).toEqual([
      ['design', ['auth', 'login'], [], 'auth', ['auth']],
      ['build', null, ['design'], 'auth', ['auth']],
    ])
    /* A space with no plan of its own has no steps rows. */
    expect(spacesStatesResult.parse(await map.states(dir, ['auth', 'login'])).steps).toEqual([])
    expect(read.steps[1]!.state).toBe('blocked')
    /* Ghosts stay out of the spaces' rows; no space asked, no steps. */
    expect(read.states.some((one) => one.space.some((id) => id.startsWith('~')))).toBe(false)
    expect(spacesStatesResult.parse(await map.states(dir)).steps).toEqual([])
  })

  test('spaces.links: provenance (by, session, why), stacked, and off when the file does not read', () => {
    const { map, dir, db, project } = standing()
    editSpaceLinks(dir, { add: { from: ['auth', 'store'], to: ['auth', 'login'], kind: 'blocks', at: '2026-12-08T10:00:00.000Z', by: { module: 'kehikot.claude', name: 'Claude' } }, stacked: true })
    editSpaceLinks(dir, { add: { from: ['auth'], to: ['ci'], kind: 'shares', at: '2026-12-08T10:00:00.000Z' } })
    new LinkMarks(db).mark(project.uid!, 'blocks:auth/store>auth/login', 'kehikot.claude', 'c1', 'the store first')
    const read = spacesLinksResult.parse(map.links(dir))
    expect(read.off).toBeNull()
    const agents = read.edges.find((one) => one.kind === 'blocks')!
    expect(agents).toMatchObject({ source: 'link', by: { module: 'kehikot.claude', name: 'Claude' }, session: 'c1', why: 'the store first', stacked: true })
    expect(read.edges.find((one) => one.kind === 'shares')).toMatchObject({ by: null, session: null, stacked: false })
    writeFileSync(hostPath(dir, SPACE_LINKS_FILE)!, '{ not json')
    const off = spacesLinksResult.parse(map.links(dir))
    expect(off.off).toContain('does not read')
    expect(off.edges.filter((one) => one.source === 'link')).toEqual([])
  })

  test('spaces.states: every space, its state and why, a parent mark, the root, a blocked space by its link', async () => {
    const { map, dir } = standing()
    editSpaceLinks(dir, { add: { from: ['auth', 'store'], to: ['auth', 'login'], kind: 'blocks', at: '2026-12-08T10:00:00.000Z' } })
    const read = spacesStatesResult.parse(await map.states(dir, ['auth']))
    const login = read.states.find((one) => one.space.join('/') === 'auth/login')!
    expect(login.state).toBe('blocked')
    expect(login.why).toContain('Session store')
    expect(read.states.find((one) => one.space.join('/') === 'auth')!.parent).toBe('on')
    expect(read.root.parent).toBe('on')
    expect(read.states.length).toBe(6)
  })

  test('through answerCall: held to spaces:read, standing in a project', async () => {
    const { map, dir } = standing()
    const reads = { tree: (r: string) => map.tree(r), links: (r: string) => map.links(r), states: (r: string, s?: readonly string[]) => map.states(r, s) }
    const asked = (uses: string[], at: string | null = dir) =>
      answerCall(ME, 'spaces.tree', {}, { knownModule: (id) => id === ME, grants: { may: (_m, c) => uses.includes(c) }, root: at, spaces: reads })
    const ok = await asked(['spaces:read'])
    expect(ok.ok && spacesTreeResult.parse(ok.data).tree.length).toBe(2)
    const refused = await asked([])
    expect(refused.ok).toBe(false)
    if (!refused.ok) expect(refused.error).toContain('spaces:read')
    const nowhere = await asked(['spaces:read'], null)
    expect(nowhere.ok).toBe(false)
    const states = await answerCall(ME, 'spaces.states', { space: ['auth'] }, { knownModule: (id) => id === ME, grants: { may: () => true }, root: dir, spaces: reads })
    expect(states.ok && spacesStatesResult.parse(states.data).states.length).toBe(6)
  })
})

describe('spaces.link, the person’s', () => {
  test('adds a link that is theirs (no by), removes any link, keeps and takes back only an agent’s; the pages are told', () => {
    const { map, dir, project, told } = standing()
    const add = map.edit(project, { act: 'add', from: ['auth', 'store'], to: ['auth', 'login'], kind: 'blocks' }, { kind: 'person' })
    expect(add).toMatchObject({ outcome: 'changed', key: 'blocks:auth/store>auth/login' })
    expect(linksOf(dir)[0]!.by).toBeUndefined()
    expect(told).toEqual([project.id])
    expect(map.edit(project, { act: 'keep', from: ['auth', 'store'], to: ['auth', 'login'], kind: 'blocks' }, { kind: 'person' })).toMatchObject({ outcome: 'declined', why: SPACE_EDIT_SAYS.notAgents })
    expect(map.edit(project, { act: 'take-back', from: ['auth', 'store'], to: ['auth', 'login'], kind: 'blocks' }, { kind: 'person' }).outcome).toBe('declined')
    expect(map.edit(project, { act: 'stack', from: ['auth', 'store'], to: ['auth', 'login'], kind: 'blocks' }, { kind: 'person' }).outcome).toBe('changed')
    expect(map.edit(project, { act: 'remove', from: ['auth', 'store'], to: ['auth', 'login'], kind: 'blocks' }, { kind: 'person' }).outcome).toBe('changed')
    expect(linksOf(dir)).toEqual([])
    expect(map.edit(project, { act: 'remove', from: ['auth', 'store'], to: ['auth', 'login'], kind: 'blocks' }, { kind: 'person' }).outcome).toBe('unchanged')
  })

  test('held to linkRefusal: a loop, a space and one it holds, a space that is not there', () => {
    const { map, project } = standing()
    map.edit(project, { act: 'add', from: ['auth', 'store'], to: ['auth', 'login'], kind: 'blocks' }, { kind: 'person' })
    const loop = map.edit(project, { act: 'add', from: ['auth', 'login'], to: ['auth', 'store'], kind: 'blocks' }, { kind: 'person' })
    expect(loop.outcome).toBe('declined')
    expect(loop.why).toContain('loop')
    expect(map.edit(project, { act: 'add', from: ['auth'], to: ['auth', 'login'], kind: 'blocks' }, { kind: 'person' }).why).toContain('holds')
    expect(map.edit(project, { act: 'add', from: ['auth'], to: ['nope'], kind: 'blocks' }, { kind: 'person' }).why).toContain('no space')
    expect(map.edit(project, { act: 'add', from: ['auth', 'store'], to: ['auth', 'login'], kind: 'blocks' }, { kind: 'person' }).outcome).toBe('unchanged')
  })

  test('the page-only route: a press, a registered module that asked for spaces:links, no token; then the person’s', async () => {
    const { map, dir, project } = standing()
    const desk = spaceMapDesk({ map, known: (id) => id === ME, may: (module, capability) => module === ME && capability === 'spaces:links', projectOf: (id) => (id === project.id ? project : null) })
    const post = async (body: Record<string, unknown>) => {
      const response = await desk.route(new Request('http://x/host/spaces/edit', { method: 'POST', body: JSON.stringify(body) }), new URL('http://x/host/spaces/edit'))
      return (await response!.json()) as { ok: boolean; data?: unknown }
    }
    const params = { act: 'add', from: ['auth', 'store'], to: ['auth', 'login'], kind: 'blocks' }
    const said = async (body: Record<string, unknown>) => spacesLinkResult.parse((await post(body)).data)
    expect((await said({ module: ME, project: project.id, pressed: false, method: 'spaces.link', params })).why).toBe(SPACE_EDIT_SAYS.noPress)
    expect((await said({ module: 'kehikot.other', project: project.id, pressed: true, method: 'spaces.link', params })).why).toBe(SPACE_EDIT_ROUTE_SAYS.module)
    expect((await said({ module: ME, project: project.id, pressed: true, method: 'spaces.link', params: { ...params, token: TOKEN } })).why).toBe(SPACE_EDIT_SAYS.pageToken)
    expect((await said({ module: ME, project: 999, pressed: true, method: 'spaces.link', params })).why).toBe(SPACE_EDIT_ROUTE_SAYS.project)
    expect((await said({ module: ME, project: project.id, pressed: true, method: 'spaces.link', params })).outcome).toBe('changed')
    expect(linksOf(dir)[0]!.by).toBeUndefined()
    /* A manifest that did not ask is refused naming the capability. */
    const unasked = spaceMapDesk({ map, known: () => true, may: () => false, projectOf: () => project })
    const response = await unasked.route(new Request('http://x/host/spaces/edit', { method: 'POST', body: JSON.stringify({ module: ME, project: project.id, pressed: true, method: 'spaces.link', params }) }), new URL('http://x/host/spaces/edit'))
    expect(spacesLinkResult.parse(((await response!.json()) as { data: unknown }).data).why).toContain('spaces:links')
  })

  test('the page relays only on a fresh press, and never a token', async () => {
    const posted: unknown[] = []
    const post = (async (_url: string, init: RequestInit) => {
      posted.push(JSON.parse(String(init.body)))
      return new Response(JSON.stringify({ ok: true, data: { outcome: 'changed', why: '', key: 'k' } }))
    }) as unknown as typeof fetch
    const params = { act: 'add', from: ['a'], to: ['b'], kind: 'blocks' }
    const unpressed = await relaySpaceEdit(ME, 'spaces.link', params, false, 1, post)
    expect(unpressed.ok && spacesLinkResult.parse(unpressed.data).why).toBe(SPACE_EDIT_SAYS.noPress)
    const tokened = await relaySpaceEdit(ME, 'spaces.link', { ...params, token: TOKEN }, true, 1, post)
    expect(tokened.ok && spacesLinkResult.parse(tokened.data).why).toBe(SPACE_EDIT_SAYS.pageToken)
    expect(posted).toEqual([])
    const sent = await relaySpaceEdit(ME, 'spaces.link', params, true, 1, post)
    expect(sent.ok).toBe(true)
    expect(posted).toEqual([{ module: ME, project: 1, pressed: true, method: 'spaces.link', params }])
  })
})

describe('spaces.link, an agent’s through a module’s server', () => {
  test('signed with the conversation’s module, marked with the conversation and why, the pages told', async () => {
    const { map, dir, db, project, told } = standing()
    const done = await map.fromServer({ act: 'add', from: ['auth', 'store'], to: ['ci', 'release'], kind: 'blocks', why: 'the release needs the store', token: TOKEN }, { named: false, project: null })
    expect(done).toMatchObject({ outcome: 'changed', key: 'blocks:auth/store>ci/release' })
    expect(linksOf(dir)[0]!.by).toEqual({ module: 'kehikot.claude', name: 'Claude' })
    expect(new LinkMarks(db).all(project.uid!)[0]).toMatchObject({ key: 'blocks:auth/store>ci/release', module: 'kehikot.claude', session: 'c1', why: 'the release needs the store' })
    expect(told).toEqual([project.id])
    /* And read back with that provenance. */
    expect(map.links(dir)!.edges[0]).toMatchObject({ session: 'c1', why: 'the release needs the store' })
  })

  test('refused: no token, an unknown token, keep or take back, the person’s link, another project; a retired map setting refuses nothing', async () => {
    const { map, dir, project } = standing()
    const ask = { act: 'add' as const, from: ['auth', 'store'], to: ['auth', 'login'], kind: 'blocks' as const }
    expect((await map.fromServer(ask, { named: false, project: null })).why).toBe(SPACE_EDIT_SAYS.noToken)
    expect((await map.fromServer({ ...ask, token: 'u'.repeat(32) }, { named: false, project: null })).why).toBe(SPACE_EDIT_SAYS.noPlace)
    expect((await map.fromServer({ ...ask, act: 'keep', token: TOKEN }, { named: false, project: null })).why).toBe(SPACE_EDIT_SAYS.agentAct)
    expect((await map.fromServer({ ...ask, act: 'take-back', token: TOKEN }, { named: false, project: null })).why).toBe(SPACE_EDIT_SAYS.agentAct)
    map.edit(project, ask, { kind: 'person' })
    expect((await map.fromServer({ ...ask, act: 'remove', token: TOKEN }, { named: false, project: null })).why).toBe(SPACE_EDIT_SAYS.personsLink)
    expect(linksOf(dir).length).toBe(1)
    expect((await map.fromServer({ ...ask, from: ['ci'], to: ['auth'], token: TOKEN }, { named: true, project: '/elsewhere' })).outcome).toBe('declined')
    /* A project that turned the host's Map off before it was a module keeps the key; nothing reads it now. */
    writeFileSync(join(dir, '.kehikot', 'host', 'settings.json'), JSON.stringify({ version: 1, mapAndFlows: false }))
    expect((await map.fromServer({ ...ask, from: ['ci'], to: ['auth'], token: TOKEN }, { named: false, project: null })).outcome).toBe('changed')
  })

  test('parent spaces: a run of a stopped parent’s tree is refused in the parent’s words; a parent’s own link is logged', async () => {
    const logged: { from: string[]; to: string[]; kind: string }[] = []
    let held: string | null = 'Held: nothing was linked.'
    const { map, dir } = standing({ parentRefusal: () => held, linkedBy: (_here, link) => void logged.push(link) })
    const ask = { act: 'add' as const, from: ['auth', 'store'], to: ['auth', 'login'], kind: 'blocks' as const, token: TOKEN }
    expect(await map.fromServer(ask, { named: false, project: null })).toMatchObject({ outcome: 'declined', why: 'Held: nothing was linked.' })
    expect(linksOf(dir).length).toBe(0)
    held = null
    expect((await map.fromServer(ask, { named: false, project: null })).outcome).toBe('changed')
    expect((await map.fromServer({ ...ask, act: 'stack' }, { named: false, project: null })).outcome).toBe('changed')
    expect(logged).toEqual([{ from: ['auth', 'store'], to: ['auth', 'login'], kind: 'blocks' }])
  })

  test('an agent removes and stacks its own link; paced per conversation and per project', async () => {
    const paces = new Map<string, number[]>()
    const { map, dir } = standing({ paces })
    const ask = { from: ['auth', 'store'], to: ['auth', 'login'], kind: 'blocks' as const, token: TOKEN }
    expect((await map.fromServer({ ...ask, act: 'add' }, { named: false, project: null })).outcome).toBe('changed')
    expect((await map.fromServer({ ...ask, act: 'stack' }, { named: false, project: null })).outcome).toBe('changed')
    expect(JSON.parse(readFileSync(hostPath(dir, SPACE_LINKS_FILE)!, 'utf8')).stacked).toEqual(['blocks:auth/store>auth/login'])
    expect((await map.fromServer({ ...ask, act: 'remove' }, { named: false, project: null })).outcome).toBe('changed')
    expect(paces.get('session:c1')?.length).toBe(3)
    paces.set('session:c1', Array.from({ length: LINKS_PER_SESSION_HOUR }, () => Date.now()))
    const slow = await map.fromServer({ ...ask, act: 'add' }, { named: false, project: null })
    expect(slow.outcome).toBe('declined')
    expect(slow.why).toContain(String(LINKS_PER_SESSION_HOUR))
    expect(linksOf(dir)).toEqual([])
  })
})

describe('spaces.parent, the person’s switch', () => {
  test('switches a space or the root through the parent spaces’ switch; unchanged when so already; no such space refused', () => {
    const { map, project, switched, told } = standing()
    expect(map.parent(project, { space: ['auth'], runs: false })).toMatchObject({ outcome: 'changed', mark: 'off' })
    expect(switched).toEqual([{ space: ['auth'], off: true }])
    expect(told).toEqual([project.id])
    expect(map.parent(project, { space: ['auth'], runs: false }).outcome).toBe('unchanged')
    expect(map.parent(project, { space: [], runs: true }).outcome).toBe('unchanged')
    expect(map.parent(project, { space: [], runs: false }).outcome).toBe('changed')
    expect(map.parent(project, { space: ['nope'], runs: true }).outcome).toBe('declined')
    expect(map.parent(project as Project, { space: 'auth' }).outcome).toBe('declined')
  })
})
