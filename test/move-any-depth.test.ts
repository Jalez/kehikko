import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { LIMITS, epicPartsOf, type SpaceNode } from 'kehikot-module-protocol'

import { Reorganizations, reorganizedSays } from '../server/agents/orchestrator/reorganize.ts'
import { epicsDir, hostPath } from '../server/base/hostData.ts'
import { followSubjects, open as openDb, readSubject, setSubject, spaceOfSubject } from '../server/projects/canvases.ts'
import { editEpicRef, editParts, listEpics, readEpic, readParts } from '../server/projects/holdings.ts'
import { addProject } from '../server/projects/projects.ts'
import { MOVES_BACKUP, SPACES_FILE, editSpaces, migrateSpaces, spaceTree } from '../server/projects/spaces.ts'
import { readSpaces } from '../server/projects/spacesFile.ts'
import { doorToken, ensureDoorPlaces, issue, openSession, resolveHere, spaceOfRecord } from '../server/messages/doorPlaces.ts'
import { organizerOf } from '../server/mcp/tools/editSpace.ts'
import { heldAt, heldPlace, placeOfHeld, relocate, type HeldNode } from '../src/shared/spaceHeld.ts'
import { spaceOfPlace, standIn } from '../src/shared/spaces.ts'
import { setSpaceChanges, type SpaceChange } from '../server/projects/spaceChanges.ts'
import { SpacePlanKeys } from '../server/projects/spacePlanKeys.ts'
import { SpaceKehikot } from '../server/projects/spaceKehikot.ts'
import { FinishedSpaces } from '../server/projects/checkoutCare.ts'
import { editSpaceLinks, followSpaceLinks, readSpaceLinks } from '../server/projects/spaceLinks.ts'
import { followPaths } from '../server/projects/followPaths.ts'
import { ParentStore } from '../server/agents/orchestrator/store.ts'

const fileOf = (dir: string) => {
  const read = readSpaces(dir)
  if (read.state !== 'read') throw new Error(`spaces.json is ${read.state}`)
  return read.file
}

/**
 * Spaces move freely at any depth (the person, 8 Dec 2026): any space under any other or to the top, and what is
 * filed under it — refs, steps, documents, what modules filed under its epic or part id, the project's subject, the
 * places of its conversations — goes with it. An older reader of epics and parts sees every epic and part it knew.
 */

const root = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-move-any-depth-')))
afterAll(() => rmSync(root, { recursive: true, force: true }))

let made = 0
function project(epics: Record<string, unknown>): string {
  const dir = join(root, `p${(made += 1)}`)
  mkdirSync(join(dir, '.kehikot', 'host', 'epics'), { recursive: true })
  for (const [slug, body] of Object.entries(epics)) writeFileSync(join(dir, '.kehikot', 'host', 'epics', `${slug}.json`), `${JSON.stringify(body, null, 2)}\n`)
  migrateSpaces(dir, () => {})
  return dir
}

const AUTH = { slug: 'auth', title: 'Auth', parts: [{ id: 'login', name: 'Login' }, { id: 'signup', name: 'Sign-up' }], steps: [{ id: 's1', title: 'Hash passwords' }], refs: ['gh#1'] }
const BILLING = { slug: 'billing', title: 'Billing', parts: [{ id: 'invoices', name: 'Invoices' }] }

const shape = (tree: readonly SpaceNode[]): unknown => tree.map((node) => (node.children.length ? [node.id, shape(node.children)] : node.id))
const epicFile = (dir: string, slug: string) => JSON.parse(readFileSync(join(epicsDir(dir), `${slug}.json`), 'utf8')) as Record<string, unknown>

describe('the holding key', () => {
  const tree: HeldNode[] = [
    { id: 'auth', name: 'Auth', children: [{ id: 'login', name: 'Login', children: [{ id: 'errors', name: 'Errors', children: [] }] }] },
    { id: 'billing', name: 'Billing', children: [] },
  ]
  test('with no stamps it is the protocol’s mapping, at every depth', () => {
    for (const ids of [['auth'], ['auth', 'login'], ['auth', 'login', 'errors'], ['billing']]) expect(heldPlace(tree, ids)).toEqual(epicPartsOf(ids))
    expect(heldPlace(tree, ['auth'], ['login'])).toEqual({ epic: 'auth', parts: ['login'] })
    expect(placeOfHeld(tree, 'auth', ['login'])).toEqual({ ids: ['auth', 'login'], picked: [] })
  })
  test('a stamp keeps what a moved space held, and what is under it keeps its own', () => {
    const moved: HeldNode[] = [{ id: 'billing', name: 'Billing', children: [{ id: 'auth', name: 'Auth', held: { epic: 'auth' }, children: [{ id: 'login', name: 'Login', children: [{ id: 'errors', name: 'Errors', children: [] }] }] }] }]
    expect(heldAt(moved, ['billing', 'auth'])).toEqual({ epic: 'auth' })
    expect(heldPlace(moved, ['billing', 'auth', 'login'])).toEqual({ epic: 'auth', parts: ['login'] })
    expect(heldPlace(moved, ['billing', 'auth', 'login', 'errors'])).toEqual({ epic: 'auth', parts: ['login'] })
    expect(placeOfHeld(moved, 'auth', [])).toEqual({ ids: ['billing', 'auth'], picked: [] })
    expect(placeOfHeld(moved, 'auth', ['login'])).toEqual({ ids: ['billing', 'auth', 'login'], picked: [] })
  })
  test('a stored place is read where its space is now', () => {
    const moved: HeldNode[] = [{ id: 'billing', name: 'Billing', children: [{ id: 'auth', name: 'Auth', held: { epic: 'auth' }, children: [{ id: 'login', name: 'Login', children: [{ id: 'errors', name: 'Errors', children: [] }] }] }] }]
    expect(relocate(moved, { epic: 'auth', parts: [] })!.ids).toEqual(['billing', 'auth'])
    expect(relocate(moved, { epic: 'auth', parts: ['login'], space: ['auth', 'login', 'errors'] })!.ids).toEqual(['billing', 'auth', 'login', 'errors'])
    expect(spaceOfPlace({ epic: 'auth', parts: ['login'] }, moved)).toEqual(['billing', 'auth', 'login'])
    expect(spaceOfPlace({ epic: 'auth', parts: ['login'], space: ['auth', 'login', 'errors'] }, moved)).toEqual(['billing', 'auth', 'login', 'errors'])
    /* A part picked in the moved space is not where the place is (#672). */
    expect(spaceOfPlace({ epic: 'auth', parts: ['login'], space: ['auth'] }, moved)).toEqual(['billing', 'auth'])
    expect(spaceOfRecord({ epic: 'auth', parts: [] }, moved)).toEqual(['billing', 'auth'])
    /* Without the tree, as before. */
    expect(spaceOfRecord({ epic: 'auth', parts: [] })).toEqual(['auth'])
  })
})

describe('edit_space move, across every level boundary', () => {
  test('a top-level space under another: the epic file stays, its refs, steps and parts are read as before, and it moves back', () => {
    const dir = project({ auth: AUTH, billing: BILLING })
    const done = editSpaces(dir, { move: { path: ['auth'], parent: ['billing'] } })
    expect(done.outcome).toBe('changed')
    expect(done.path).toEqual(['billing', 'auth'])
    expect(shape(spaceTree(dir))).toEqual([['billing', ['invoices', ['auth', ['login', 'signup']]]]])
    /* What it holds: still the epic auth, with its parts. */
    expect(heldPlace(spaceTree(dir), ['billing', 'auth'])).toEqual({ epic: 'auth', parts: [] })
    expect(heldPlace(spaceTree(dir), ['billing', 'auth', 'login'])).toEqual({ epic: 'auth', parts: ['login'] })
    expect(epicFile(dir, 'auth')).toEqual(AUTH)
    expect((readEpic(dir, 'auth')!.steps as unknown[]).length).toBe(1)
    expect(readEpic(dir, 'auth')!.refs).toEqual(['gh#1'])
    /* An older reader of epics and parts sees every epic and part it knew. */
    expect(listEpics(dir).map((epic) => [epic.slug, (epic.parts ?? []).map((part) => part.id)])).toEqual([['auth', ['login', 'signup']], ['billing', ['invoices']]])
    /* Renamed where it now is: its file's title, as a top-level space's. */
    expect(editSpaces(dir, { rename: { path: ['billing', 'auth'], name: 'Identity' } }).outcome).toBe('changed')
    expect(epicFile(dir, 'auth').title).toBe('Identity')
    /* A space made under it is a part of its epic, in its file. */
    expect(editSpaces(dir, { create: { parent: ['billing', 'auth'], name: 'Tokens' } }).path).toEqual(['billing', 'auth', 'tokens'])
    expect((epicFile(dir, 'auth').parts as { id: string }[]).map((part) => part.id)).toEqual(['login', 'signup', 'tokens'])
    /* Back to the top: no stamp is left. */
    expect(editSpaces(dir, { move: { path: ['billing', 'auth'], parent: [] } }).path).toEqual(['auth'])
    expect(JSON.stringify(fileOf(dir).spaces)).not.toContain('"held"')
  })

  test('a part to the top and under another epic: it holds its part, its epic still lists it, and its refs are its own', () => {
    const dir = project({ auth: AUTH, billing: BILLING })
    expect(editEpicRef(dir, 'auth', 'gh#7', ['login'], true).outcome).toBe('changed')
    expect(editSpaces(dir, { move: { path: ['auth', 'login'], parent: [] } }).path).toEqual(['login'])
    expect(shape(spaceTree(dir))).toEqual([['auth', ['signup']], ['billing', ['invoices']], 'login'])
    expect(heldPlace(spaceTree(dir), ['login'])).toEqual({ epic: 'auth', parts: ['login'] })
    expect(readParts(dir, 'auth')!.find((part) => part.id === 'login')!.refs).toContain('gh#7')
    expect(editSpaces(dir, { move: { path: ['login'], parent: ['billing', 'invoices'] } }).path).toEqual(['billing', 'invoices', 'login'])
    expect(heldPlace(spaceTree(dir), ['billing', 'invoices', 'login'])).toEqual({ epic: 'auth', parts: ['login'] })
    /* Renamed: in its epic's list, where an older host reads it. */
    editSpaces(dir, { rename: { path: ['billing', 'invoices', 'login'], name: 'Sign-in' } })
    expect((epicFile(dir, 'auth').parts as { id: string; name: string }[]).find((part) => part.id === 'login')!.name).toBe('Sign-in')
  })

  test('a deep space to the top, and a top-level space three deep: what is under each keeps its key', () => {
    const dir = project({ auth: AUTH, billing: BILLING })
    editSpaces(dir, { create: { parent: ['auth', 'login'], name: 'Errors' } })
    editSpaces(dir, { create: { parent: ['auth', 'login', 'errors'], name: 'Copy' } })
    expect(editSpaces(dir, { move: { path: ['auth', 'login', 'errors'], parent: [] } }).path).toEqual(['errors'])
    expect(heldPlace(spaceTree(dir), ['errors', 'copy'])).toEqual({ epic: 'auth', parts: ['login'] })
    /* It holds what is in login; it is not login, so login is still shown where it is. */
    expect((shape(spaceTree(dir)) as unknown[])[0]).toEqual(['auth', ['login', 'signup']])
    expect(editSpaces(dir, { move: { path: ['billing'], parent: ['auth', 'login'] } }).path).toEqual(['auth', 'login', 'billing'])
    expect(heldPlace(spaceTree(dir), ['auth', 'login', 'billing', 'invoices'])).toEqual({ epic: 'billing', parts: ['invoices'] })
  })

  test('the refusals: into itself, a sibling with its id, too deep, nowhere', () => {
    const dir = project({ auth: AUTH, billing: { ...BILLING, parts: [{ id: 'login', name: 'Login' }] } })
    expect(editSpaces(dir, { move: { path: ['auth'], parent: ['auth', 'login'] } }).why).toContain('into itself')
    expect(editSpaces(dir, { move: { path: ['auth', 'login'], parent: ['billing'] } }).why).toContain('already holds a space login')
    expect(editSpaces(dir, { move: { path: ['auth'], parent: ['nope'] } }).outcome).toBe('no-such-space')
    let parent = ['billing', 'login']
    while (parent.length < LIMITS.SPACE_DEPTH - 1) parent = editSpaces(dir, { create: { parent, name: `Level ${parent.length}` } }).path!
    expect(editSpaces(dir, { move: { path: ['auth'], parent } }).why).toContain('nest at most')
  })

  test('a reorder of an epic’s own parts keeps its file’s order too', () => {
    const dir = project({ auth: AUTH })
    expect(editSpaces(dir, { move: { path: ['auth', 'signup'], after: null } }).outcome).toBe('changed')
    expect((epicFile(dir, 'auth').parts as { id: string }[]).map((part) => part.id)).toEqual(['signup', 'login'])
    expect(shape(spaceTree(dir))).toEqual([['auth', ['signup', 'login']]])
  })

  test('deleting a space that holds a moved epic keeps that epic until it is deleted permanently, which removes it as removing a top-level space always did', () => {
    const dir = project({ auth: AUTH, billing: BILLING })
    editSpaces(dir, { move: { path: ['auth'], parent: ['billing'] } })
    expect(editSpaces(dir, { remove: { path: ['billing'], confirm: true } }).outcome).toBe('changed')
    expect(spaceTree(dir)).toEqual([])
    expect(existsSync(join(epicsDir(dir), 'auth.json'))).toBe(true)
    expect(editSpaces(dir, { purge: { path: ['billing'] } }).outcome).toBe('changed')
    expect(existsSync(join(epicsDir(dir), 'auth.json'))).toBe(false)
  })
})

describe('the migration: copied before the first such move, read back after every one', () => {
  test('spaces.json and every epic file are copied once, never moved', () => {
    const dir = project({ auth: AUTH, billing: BILLING })
    const before = readFileSync(hostPath(dir, SPACES_FILE)!, 'utf8')
    editSpaces(dir, { move: { path: ['billing'], after: null } })
    expect(existsSync(hostPath(dir, MOVES_BACKUP)!)).toBe(false)
    const reordered = readFileSync(hostPath(dir, SPACES_FILE)!, 'utf8')
    expect(reordered).not.toBe(before)
    editSpaces(dir, { move: { path: ['auth'], parent: ['billing'] } })
    const backup = hostPath(dir, MOVES_BACKUP)!
    expect(readdirSync(backup).sort()).toEqual(['auth.json', 'billing.json', SPACES_FILE])
    expect(readFileSync(join(backup, SPACES_FILE), 'utf8')).toBe(reordered)
    expect(JSON.parse(readFileSync(join(backup, 'auth.json'), 'utf8'))).toEqual(AUTH)
    expect(existsSync(join(epicsDir(dir), 'auth.json'))).toBe(true)
    /* A second move does not copy again. */
    editSpaces(dir, { move: { path: ['billing', 'auth'], parent: [] } })
    expect(readFileSync(join(backup, SPACES_FILE), 'utf8')).toBe(reordered)
  })

  test('a move that would leave a space not holding what it held is put back and refused', () => {
    const dir = project({ auth: AUTH, billing: BILLING })
    editSpaces(dir, { move: { path: ['auth', 'login'], parent: ['billing'] } })
    /* An older host takes login out of auth's list meanwhile. */
    editParts(dir, 'auth', { remove: { id: 'login' } })
    const kept = readFileSync(hostPath(dir, SPACES_FILE)!, 'utf8')
    const back = editSpaces(dir, { move: { path: ['billing', 'login'], parent: ['auth'] } })
    expect(back.outcome).toBe('declined')
    expect(back.why).toContain('losing what is filed under it')
    expect(readFileSync(hostPath(dir, SPACES_FILE)!, 'utf8')).toBe(kept)
    expect(shape(spaceTree(dir))).toEqual([['auth', ['signup']], ['billing', ['invoices', 'login']]])
  })
})

describe('the project’s subject follows, and holds what it held', () => {
  test('standing in a space that moves: the same space where it is now, the same epic and part', () => {
    const db = openDb(':memory:')
    const dir = project({ auth: AUTH, billing: BILLING })
    const added = addProject(db, dir, undefined, true)
    if (!added.ok) throw new Error(added.why)
    const id = added.project.id
    setSubject(db, id, { space: { ids: ['auth', 'login'] }, selection: ['gh#1'] })
    editSpaces(dir, { move: { path: ['auth'], parent: ['billing'] } })
    expect(followSubjects(db, dir, { moved: { from: ['auth'], to: ['billing', 'auth'] } })).toEqual([id])
    const now = readSubject(db, id)!
    expect(now.epic).toBe('auth')
    expect(now.parts).toEqual(['login'])
    expect(now.selection).toEqual(['gh#1'])
    expect(spaceOfSubject(now)!.ids).toEqual(['billing', 'auth', 'login'])
    /* Standing in the moved space itself: its own epic, kept beside its path. */
    expect(setSubject(db, id, { space: { ids: ['billing', 'auth'] } })).toEqual({ epic: 'auth', parts: [], selection: ['gh#1'], space: { ids: ['billing', 'auth'], picked: [] } })
    /* The page's side says the same, with the tree. */
    expect(standIn(['billing', 'auth'], [], spaceTree(dir))).toEqual({ epic: 'auth', parts: [], space: { ids: ['billing', 'auth'], picked: [] } })
  })
})

describe('telling the spaces of a reorganization', () => {
  const tree0: SpaceNode[] = [
    { id: 'auth', name: 'Auth', children: [{ id: 'login', name: 'Login', children: [] }, { id: 'signup', name: 'Sign-up', children: [] }] },
    { id: 'billing', name: 'Billing', children: [] },
  ]
  const tree1: SpaceNode[] = [
    { id: 'auth', name: 'Auth', children: [{ id: 'signup', name: 'Sign-up', children: [] }] },
    { id: 'billing', name: 'Billing', children: [{ id: 'login', name: 'Login', children: [] }] },
  ]
  function harness(live: Record<string, string[]>) {
    let tree = tree0
    const said: { to: string; body: string }[] = []
    const told = new Set<string>()
    const reorg = new Reorganizations({
      store: { noteTold: (_p, key) => told.has(key), noteTell: (_p, keys) => keys.forEach((one) => told.add(one)) },
      tree: () => tree,
      liveIn: (_p, space) => (live[space.join('/')] ?? []).map((session) => ({ module: 'agent', session })),
      say: (_p, to, body) => (said.push({ to: to.session, body }), { ok: true, id: said.length }),
      now: () => 1,
    })
    return { reorg, said, set: (next: SpaceNode[]) => (tree = next) }
  }
  const project_ = { id: 1, path: '/p' }

  test('held until reorganization_complete, then one line per conversation; the organizer and siblings are not told', () => {
    const { reorg, said, set } = harness({ 'billing/login': ['c-login'], auth: ['c-auth'], billing: ['c-billing'], 'auth/signup': ['c-signup'], '': ['c-root'] })
    set(tree1)
    expect(reorg.edited(project_, 'agent\norg', { move: { path: ['auth', 'login'], parent: ['billing'] } }, tree0)).toBe(0)
    expect(said).toEqual([])
    const { told } = reorg.complete(1, 'agent\norg', 'Login is billing work now')
    expect(told.map((one) => one.session).sort()).toEqual(['c-auth', 'c-billing', 'c-login'])
    const login = said.find((one) => one.to === 'c-login')!.body
    expect(login).toContain('Your space Login moved: now under Billing (was under Auth).')
    expect(login).toContain('The reorganizer said: “Login is billing work now”.')
    expect(login).toContain('my_place gives your space’s parent, siblings, sub-spaces and links.')
    expect(said.find((one) => one.to === 'c-auth')!.body).toContain('Your space Auth: its sub-spaces changed.')
    /* Kept once: a second complete tells nothing. */
    expect(reorg.complete(1, 'agent\norg', null).told).toEqual([])
  })

  test('a reorder among siblings tells nobody; the turn ending tells what was held; the page tells at once', () => {
    const { reorg, said, set } = harness({ 'auth/login': ['c-login'], billing: ['c-billing'], 'billing/login': ['c-login'] })
    reorg.edited(project_, 'agent\norg', { move: { path: ['auth', 'signup'], after: null } }, tree0)
    expect(reorg.complete(1, 'agent\norg', null).told).toEqual([])
    set(tree1)
    reorg.edited(project_, 'agent\norg', { move: { path: ['auth', 'login'], parent: ['billing'] } }, tree0)
    expect(said).toEqual([])
    expect(reorg.turnEnded(1, 'agent', 'other')).toBe(0)
    expect(reorg.turnEnded(1, 'agent', 'org')).toBe(2)
    said.length = 0
    set(tree0)
    expect(reorg.edited(project_, null, { move: { path: ['billing', 'login'], parent: ['auth'] } }, tree1)).toBeGreaterThan(0)
  })

  test('over the HTTP door from a fresh MCP session, the conversation is told apart by its place token, not the connection: its own edits are held and never told to it (#544)', async () => {
    const db = openDb(':memory:')
    ensureDoorPlaces(db)
    const dir = project({ auth: AUTH })
    const added = addProject(db, dir, 'p')
    if (!added.ok) throw new Error(added.why)
    const token = 'tok-544-aaaaaaaaaaaaaaaaaaaaaa'
    expect(issue(db, token, 'agent', added.project.uid!)).toBe(true)
    /* A connection made just now, with no token on its URL: the call passes placeToken. */
    const session = openSession(db, 'curl')
    const passed = doorToken(db, null, session, { placeToken: token, path: ['auth', 'login'] })
    expect(passed).toBe(token)
    const { here } = await resolveHere(db, passed, session, async () => ({ epic: 'auth', parts: [], kehikko: null, conversation: 'c-org' }))
    const organizer = organizerOf({ here } as Parameters<typeof organizerOf>[0])
    expect(organizer).toBe('agent\nc-org')
    /* Its edits are held for it; told, it is not among those told, while the others in the spaces are. */
    const { reorg, said, set } = harness({ 'billing/login': ['c-org', 'c-login'], auth: ['c-auth'] })
    set(tree1)
    expect(reorg.edited(project_, organizer, { move: { path: ['auth', 'login'], parent: ['billing'] } }, tree0)).toBe(0)
    expect(reorg.complete(1, organizer!, null).told.map((one) => one.session).sort()).toEqual(['c-auth', 'c-login'])
    expect(said.map((one) => one.to)).not.toContain('c-org')
    /* The same connection's next call needs no token: it was bound. */
    expect(doorToken(db, null, session, {})).toBe(token)
    db.close()
  })

  test('the words: moved, moved within a moved space, renamed, removed, moved and back', () => {
    expect(reorganizedSays({ was: ['auth'], wasNames: ['Auth'], ids: ['billing', 'auth'], names: ['Billing', 'Auth'], children: false, removed: false })).toBe('Your space Auth moved: now under Billing (was under Root).')
    expect(reorganizedSays({ was: ['auth', 'login'], wasNames: ['Auth', 'Login'], ids: ['billing', 'auth', 'login'], names: ['Billing', 'Auth', 'Login'], children: false, removed: false })).toBe(
      'Your space Login moved: now at Root › Billing › Auth › Login (was Root › Auth › Login).',
    )
    expect(reorganizedSays({ was: ['auth'], wasNames: ['Auth'], ids: ['auth'], names: ['Identity'], children: true, removed: false })).toBe('Your space Auth: renamed to Identity; its sub-spaces changed.')
    expect(reorganizedSays({ was: ['auth'], wasNames: ['Auth'], ids: [], names: [], children: false, removed: true })).toBe('Your space Auth was removed.')
    expect(reorganizedSays({ was: ['auth'], wasNames: ['Auth'], ids: ['auth'], names: ['Auth'], children: false, removed: false })).toBeNull()
  })
})

describe('every host store keyed by a space follows a move across the top two levels', () => {
  test('space plan keys, space_kehikot, links, finished spaces, parent rows, starts and the subject, as the server wires them', () => {
    const db = openDb(':memory:')
    const dir = project({ auth: AUTH, billing: BILLING })
    const added = addProject(db, dir, undefined, true)
    if (!added.ok) throw new Error(added.why)
    const { id, uid } = added.project
    const steps = new SpacePlanKeys(db)
    const kehikot = new SpaceKehikot(db)
    const finished = new FinishedSpaces(db)
    const parents = new ParentStore(db)
    const said: SpaceChange[] = []
    setSpaceChanges((root, change) => {
      said.push(change)
      steps.follow(root, change)
      kehikot.follow(root, change)
      followSpaceLinks(root, change)
      finished.follow(uid!, change)
      followPaths(db, 'space_parents', id, change, true)
      followSubjects(db, root, change)
    })
    try {
      steps.set(uid!, { module: 'm', epic: 'auth', id: 's1' } as never, ['auth', 'login', 'step-1'])
      kehikot.remember(id, 'auth/login', 'aaaa1111')
      editSpaceLinks(dir, { add: { from: ['auth', 'login'], to: ['billing', 'invoices'], kind: 'blocks', at: '2026-12-08T10:00:00.000Z' } })
      finished.finish(uid!, ['auth', 'signup'])
      parents.of(id, ['auth'])
      setSubject(db, id, { space: { ids: ['auth', 'login'] } })

      expect(editSpaces(dir, { move: { path: ['auth'], parent: ['billing'] } }).outcome).toBe('changed')
      expect(said).toEqual([{ moved: { from: ['auth'], to: ['billing', 'auth'] } }])
      expect(steps.get(uid!, { module: 'm', epic: 'auth', id: 's1' } as never)).toEqual(['billing', 'auth', 'login', 'step-1'])
      expect(kehikot.all()[String(id)] ?? kehikot.all()[id as never]).toEqual({ 'billing/auth/login': 'aaaa1111' })
      const links = readSpaceLinks(dir)
      expect(links.ok && links.file.links.map((one) => [one.from, one.to])).toEqual([[['billing', 'auth', 'login'], ['billing', 'invoices']]])
      expect(finished.has(uid!, ['billing', 'auth', 'signup'])).toBe(true)
      expect(parents.find(id, ['billing', 'auth'])).not.toBeNull()
      expect(spaceOfSubject(readSubject(db, id)!)!.ids).toEqual(['billing', 'auth', 'login'])

      /* A part to the top: the same, the other way across. */
      said.length = 0
      expect(editSpaces(dir, { move: { path: ['billing', 'auth', 'login'], parent: [] } }).outcome).toBe('changed')
      expect(said).toEqual([{ moved: { from: ['billing', 'auth', 'login'], to: ['login'] } }])
      expect(steps.get(uid!, { module: 'm', epic: 'auth', id: 's1' } as never)).toEqual(['login', 'step-1'])
      const after = readSubject(db, id)!
      expect([after.epic, after.parts, spaceOfSubject(after)!.ids]).toEqual(['auth', ['login'], ['login']])
    } finally {
      setSpaceChanges(null)
    }
  })

  test('a pin or an older module naming an epic and parts stands in the space holding them, wherever it moved', () => {
    const db = openDb(':memory:')
    const dir = project({ auth: AUTH, billing: BILLING })
    const added = addProject(db, dir, undefined, true)
    if (!added.ok) throw new Error(added.why)
    editSpaces(dir, { move: { path: ['auth'], parent: ['billing'] } })
    const now = setSubject(db, added.project.id, { epic: 'auth', parts: ['login'] })!
    expect(now.epic).toBe('auth')
    expect(spaceOfSubject(now)!.ids).toEqual(['billing', 'auth', 'login'])
  })

  test('starts made in a space follow it', () => {
    const db = openDb(':memory:')
    db.exec('create table agent_starts (id integer primary key, project integer, space text)')
    db.query("insert into agent_starts (project, space) values (1, 'auth/login'), (1, 'billing'), (2, 'auth')").run()
    expect(followPaths(db, 'agent_starts', 1, { moved: { from: ['auth'], to: ['billing', 'auth'] } }, false)).toBe(1)
    expect(db.query<{ space: string }, []>('select space from agent_starts order by id').all().map((one) => one.space)).toEqual(['billing/auth/login', 'billing', 'auth'])
  })
})
