import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import type { SpaceNode } from 'kehikot-module-protocol'

import { epicFile, epicsDir, hostPath } from '../server/base/hostData.ts'
import { open as openDb } from '../server/projects/canvases.ts'
import { CheckoutCareDesk, FinishedSpaces } from '../server/projects/checkoutCare.ts'
import { listEpics } from '../server/projects/holdings.ts'
import { addProject, type Project } from '../server/projects/projects.ts'
import { setSpaceChanges, type SpaceChange } from '../server/projects/spaceChanges.ts'
import { previewOf, spaceLifeDesk, type PreviewDeps } from '../server/projects/spaceLifecycle.ts'
import { SPACES_FILE, deletedSpaces, editSpaces, migrateSpaces, spaceTree } from '../server/projects/spaces.ts'
import { epicPlacesByRef, epicsByRef } from '../server/trackers/reading.ts'
import { refsOf } from '../server/trackers/spaceRefs.ts'
import { PAGE_ONLY } from '../server/guard.ts'
import { deletePreviewSaid, filedSaid, mayFinish, moveTargets, purgePreviewSaid, FINISHED_CHOICES, SPACES_INBOX_MODULE } from '../src/shared/spaceLifecycle.ts'
import { isHostQuestion } from '../src/shared/hostIds.ts'

/**
 * A space's lifecycle (the person, 8 Dec 2026): Delete is a restorable mark — out of the tree and the picker, under
 * Deleted, keeping its id, its files and its kehikko — Restore is one press, Delete permanently is the person's only and
 * comes after a preview of what is filed under it; and an agent finishes its own space or one under it, never removing a
 * folder on its word.
 */

const root = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-space-lifecycle-')))
afterAll(() => rmSync(root, { recursive: true, force: true }))

let made = 0
function project(epics: Record<string, unknown>): string {
  const dir = join(root, `p${(made += 1)}`)
  mkdirSync(join(dir, '.kehikot', 'host', 'epics'), { recursive: true })
  for (const [slug, body] of Object.entries(epics)) writeFileSync(join(dir, '.kehikot', 'host', 'epics', `${slug}.json`), `${JSON.stringify(body, null, 2)}\n`)
  migrateSpaces(dir, () => {})
  return dir
}

const AUTH = {
  slug: 'auth',
  title: 'Auth',
  parts: [
    { id: 'login', name: 'Login' },
    { id: 'signup', name: 'Sign-up' },
  ],
  steps: [{ id: 's1', title: 'Hash passwords' }],
  refs: ['gh#1', 'gh#2'],
  partRefs: { login: ['gh#2'] },
}
const BILLING = { slug: 'billing', title: 'Billing', parts: [{ id: 'invoices', name: 'Invoices' }], refs: ['gh#9'] }

const shape = (tree: readonly SpaceNode[]): unknown => tree.map((node) => (node.children.length ? [node.id, shape(node.children)] : node.id))
const file = (dir: string) => JSON.parse(readFileSync(hostPath(dir, SPACES_FILE)!, 'utf8')) as { spaces: { id: string; deleted?: number; children: unknown[] }[] }

describe('Delete space… marks it deleted', () => {
  test('without confirm it only says; with confirm the space leaves the tree, keeps its file, and is listed under Deleted', () => {
    const dir = project({ auth: AUTH, billing: BILLING })
    const asked = editSpaces(dir, { remove: { path: ['auth'] } })
    expect(asked.outcome).toBe('confirm')
    expect(asked.why).toContain('one press restores it')
    expect(shape(spaceTree(dir))).toEqual([['auth', ['login', 'signup']], ['billing', ['invoices']]])

    expect(editSpaces(dir, { remove: { path: ['auth'], confirm: true } }).outcome).toBe('changed')
    expect(shape(spaceTree(dir))).toEqual([['billing', ['invoices']]])
    /* Kept where it was, with its file. */
    expect(existsSync(join(epicsDir(dir), 'auth.json'))).toBe(true)
    expect(file(dir).spaces.find((one) => one.id === 'auth')!.deleted).toBeGreaterThan(0)
    expect(deletedSpaces(dir)).toEqual([{ path: ['auth'], name: 'Auth', at: expect.any(Number), parentGone: false, under: 2 }])
    /* No reader is told of it: epics.list leaves it out, and its tracker items are no space's. */
    expect(listEpics(dir).map((one) => one.slug)).toEqual(['billing'])
    expect(epicsByRef(dir).has('gh#1')).toBe(false)
    expect(epicPlacesByRef(dir).has('gh#2')).toBe(false)
    expect(epicsByRef(dir).get('gh#9')).toBe('billing')
  })

  test('a deleted sub-space leaves its epic’s parts in what every reader is told', () => {
    const dir = project({ auth: AUTH })
    editSpaces(dir, { remove: { path: ['auth', 'login'], confirm: true } })
    expect(shape(spaceTree(dir))).toEqual([['auth', ['signup']]])
    expect(listEpics(dir)[0]!.parts!.map((one) => one.id)).toEqual(['signup'])
    /* Its id stays taken: a new space of that name is another one. */
    expect(editSpaces(dir, { create: { parent: ['auth'], name: 'Login' } }).path).not.toEqual(['auth', 'login'])
  })

  test('a deleted space is no target of any edit until it is restored', () => {
    const dir = project({ auth: AUTH, billing: BILLING })
    editSpaces(dir, { remove: { path: ['auth'], confirm: true } })
    expect(editSpaces(dir, { rename: { path: ['auth'], name: 'X' } }).outcome).toBe('no-such-space')
    expect(editSpaces(dir, { move: { path: ['billing'], parent: ['auth'] } }).outcome).toBe('no-such-space')
    expect(editSpaces(dir, { remove: { path: ['auth'], confirm: true } }).outcome).toBe('no-such-space')
  })
})

describe('Restore', () => {
  test('puts it back where it was, with everything under it', () => {
    const dir = project({ auth: AUTH, billing: BILLING })
    const before = shape(spaceTree(dir))
    editSpaces(dir, { remove: { path: ['auth'], confirm: true } })
    const done = editSpaces(dir, { restore: { path: ['auth'] } })
    expect(done.outcome).toBe('changed')
    expect(shape(spaceTree(dir))).toEqual(before)
    expect(listEpics(dir).map((one) => one.slug).sort()).toEqual(['auth', 'billing'])
    expect(deletedSpaces(dir)).toEqual([])
  })

  test('under Root when the space it was in is gone, keeping what it holds', () => {
    const dir = project({ auth: AUTH, billing: BILLING })
    editSpaces(dir, { remove: { path: ['auth', 'login'], confirm: true } })
    editSpaces(dir, { remove: { path: ['auth'], confirm: true } })
    expect(deletedSpaces(dir).find((one) => one.path.join('/') === 'auth/login')!.parentGone).toBe(true)
    const told: SpaceChange[] = []
    setSpaceChanges((_root, change) => told.push(change))
    try {
      const done = editSpaces(dir, { restore: { path: ['auth', 'login'] } })
      expect(done.outcome).toBe('changed')
      expect(done.path).toEqual(['login'])
    } finally {
      setSpaceChanges(null)
    }
    expect(told).toEqual([{ moved: { from: ['auth', 'login'], to: ['login'] } }])
    expect(spaceTree(dir).map((one) => one.id).sort()).toEqual(['billing', 'login'])
    expect(deletedSpaces(dir).map((one) => one.path.join('/'))).toEqual(['auth'])
  })

  test('is refused, in words, when Root already has a space of its id', () => {
    const dir = project({ auth: AUTH, billing: BILLING })
    editSpaces(dir, { remove: { path: ['billing', 'invoices'], confirm: true } })
    editSpaces(dir, { remove: { path: ['billing'], confirm: true } })
    editSpaces(dir, { create: { parent: [], name: 'Invoices', id: 'invoices' } })
    const done = editSpaces(dir, { restore: { path: ['billing', 'invoices'] } })
    expect(done.outcome).toBe('declined')
    expect(done.why).toContain('Root already holds a space invoices')
  })

  test('names only a deleted space', () => {
    const dir = project({ auth: AUTH })
    expect(editSpaces(dir, { restore: { path: ['auth'] } }).outcome).toBe('no-such-space')
  })
})

describe('Delete permanently', () => {
  test('only a deleted space; its files go, and what keeps it by path is told it was removed', () => {
    const dir = project({ auth: AUTH, billing: BILLING })
    expect(editSpaces(dir, { purge: { path: ['auth'] } }).outcome).toBe('no-such-space')
    expect(existsSync(join(epicsDir(dir), 'auth.json'))).toBe(true)
    editSpaces(dir, { remove: { path: ['auth'], confirm: true } })
    const told: SpaceChange[] = []
    setSpaceChanges((_root, change) => told.push(change))
    try {
      expect(editSpaces(dir, { purge: { path: ['auth'] } }).outcome).toBe('changed')
    } finally {
      setSpaceChanges(null)
    }
    expect(existsSync(join(epicsDir(dir), 'auth.json'))).toBe(false)
    expect(told).toContainEqual({ removed: ['auth'] })
    expect(deletedSpaces(dir)).toEqual([])
    expect(file(dir).spaces.map((one) => one.id)).toEqual(['billing'])
  })

  test('the page-only routes, and the list and the preview', async () => {
    expect(PAGE_ONLY).toContain('/host/spaces/restore')
    expect(PAGE_ONLY).toContain('/host/spaces/purge')
    expect(PAGE_ONLY).not.toContain('/host/spaces/deleted')
    const dir = project({ auth: AUTH, billing: BILLING })
    const known = { id: 7, name: 'P', path: dir, uid: 'u7', missing: false } as unknown as Project
    const edits: unknown[] = []
    const desk = spaceLifeDesk({
      ...NO_DEPS,
      projectById: (id) => (id === 7 ? known : null),
      edited: (_project, edit) => (edits.push(edit), editSpaces(dir, edit)),
    })
    const ask = (path: string, init?: RequestInit) => desk.route(new Request(`http://h${path}`, init), new URL(`http://h${path}`))
    editSpaces(dir, { remove: { path: ['auth'], confirm: true } })
    const list = (await (await ask('/host/spaces/deleted?project=7'))!.json()) as { deleted: { path: string[] }[] }
    expect(list.deleted.map((one) => one.path)).toEqual([['auth']])
    const preview = (await (await ask('/host/spaces/preview?project=7&path=auth'))!.json()) as { purge: string; preview: { kinds: { kind: string; count: number }[] } }
    expect(preview.purge).toContain('permanently')
    expect(preview.preview.kinds.find((one) => one.kind === 'tracker items')!.count).toBe(2)
    const post = (path: string, body: unknown) => ask(path, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })
    expect((await post('/host/spaces/restore', { project: 7, path: 'auth' }))!.status).toBe(400)
    expect(((await (await post('/host/spaces/restore', { project: 7, path: ['auth'] }))!.json()) as { outcome: string }).outcome).toBe('changed')
    expect(edits).toEqual([{ restore: { path: ['auth'] } }])
    editSpaces(dir, { remove: { path: ['auth'], confirm: true } })
    expect(((await (await post('/host/spaces/purge', { project: 7, path: ['auth'] }))!.json()) as { outcome: string }).outcome).toBe('changed')
    expect(existsSync(join(epicsDir(dir), 'auth.json'))).toBe(false)
  })
})

const NO_DEPS: PreviewDeps = { liveIn: () => [], checkouts: () => [], keepers: () => [], refsOf: (dir, ids, tree) => refsOf(dir, ids, tree) }

describe('the preview: what is filed under a space and its sub-spaces, counted per kind', () => {
  test('from the host’s data and the modules that keep their own files', () => {
    const dir = project({ auth: AUTH, billing: BILLING })
    const folder = join(root, 'wt-auth-login')
    mkdirSync(folder, { recursive: true })
    const known = { id: 3, name: 'P', path: dir, uid: 'u3', missing: false } as unknown as Project
    const deps: PreviewDeps = {
      liveIn: (_project, space) => (space.join('/') === 'auth/login' ? [{ module: 'm.one', session: 's1' }] : space.join('/') === 'auth' ? [{ module: 'm.one', session: 's1' }, { module: 'm.two', session: 's2' }] : []),
      checkouts: () => [
        { space: 'auth/login', folder },
        { space: 'auth-2', folder },
        { space: 'auth/signup', folder: join(root, 'not-there') },
      ],
      keepers: () => ['Notes'],
      refsOf: (dir, ids, tree) => refsOf(dir, ids, tree),
    }
    const preview = previewOf(deps, known, ['auth'])!
    expect(preview.name).toBe('Auth')
    expect(Object.fromEntries(preview.kinds.map((one) => [one.kind, one.count]))).toEqual({ spaces: 2, 'tracker items': 2, steps: 1, documents: 0, conversations: 2, worktrees: 1 })
    expect(preview.keeping).toEqual(['Notes'])
    expect(deletePreviewSaid(preview)).toBe(
      'Filed under Auth: 2 spaces under it, 2 tracker items, 1 step, 2 conversations and 1 worktree. Notes keeps its own files for it, which Kehikot cannot ask it to drop. Deleting it moves it under Deleted with all of that kept; one press restores it.',
    )
    expect(purgePreviewSaid(preview)).toContain('Press again to delete it permanently.')
    /* A sub-space alone: its own part's refs, and none of its epic's steps counted twice. */
    expect(Object.fromEntries(previewOf(deps, known, ['auth', 'login'])!.kinds.map((one) => [one.kind, one.count]))).toEqual({ spaces: 0, 'tracker items': 1, steps: 0, documents: 0, conversations: 1, worktrees: 1 })
    expect(previewOf(deps, known, ['nope'])).toBeNull()
  })

  test('words for nothing, and for several modules', () => {
    expect(filedSaid([{ kind: 'steps', count: 0 }])).toBe('nothing the host keeps')
    expect(deletePreviewSaid({ name: 'A', kinds: [], keeping: ['Notes', 'Journeys'] })).toContain('Notes, Journeys keep their own files for it, which Kehikot cannot ask them to drop.')
  })
})

describe('Move to… and who may finish: the pure rules', () => {
  const TREE = [
    { id: 'auth', name: 'Auth', children: [{ id: 'login', name: 'Login', children: [{ id: 'errors', name: 'Errors', children: [] }] }] },
    { id: 'billing', name: 'Billing', children: [] },
  ]
  test('every space not inside it nor the one it is in, and Root unless it is at the top', () => {
    expect(moveTargets(TREE, ['auth', 'login']).map((one) => one.ids.join('/'))).toEqual(['', 'billing'])
    expect(moveTargets(TREE, ['billing']).map((one) => one.ids.join('/'))).toEqual(['auth', 'auth/login', 'auth/login/errors'])
    expect(moveTargets(TREE, ['auth', 'login', 'errors']).find((one) => one.ids.join('/') === 'billing')!.names).toEqual(['Billing'])
  })
  test('its own space and under it; never Root, a sibling or a parent', () => {
    expect(mayFinish(['auth'], ['auth'])).toBe(true)
    expect(mayFinish(['auth'], ['auth', 'login', 'errors'])).toBe(true)
    expect(mayFinish([], ['billing'])).toBe(true)
    expect(mayFinish([], [])).toBe(false)
    expect(mayFinish(['auth', 'login'], ['auth'])).toBe(false)
    expect(mayFinish(['auth'], ['billing'])).toBe(false)
    expect(mayFinish(['auth'], ['auth-2'])).toBe(false)
  })
})

describe('an agent finishes a space', () => {
  function care(dir: string) {
    const db = openDb(':memory:')
    const added = addProject(db, dir)
    if (!('project' in added)) throw new Error('not added')
    const project = added.project as Project
    const finished = new FinishedSpaces(db)
    const reports: { module: string; items: { id: string; label: string; question?: { choices: string[] }; place?: unknown }[] }[] = []
    const asked: unknown[] = []
    const desk = new CheckoutCareDesk({
      db,
      finished,
      rows: { of: () => [], get: () => null },
      projectById: (id) => (id === project.id ? project : null),
      projects: () => [project],
      mainOf: async () => null,
      trackers: { rowsHeld: () => [] },
      /* No repository: no worktrees to clear (`test/finish-worktrees.test.ts` has real git). */
      worktreesOf: async () => null,
      clearing: () => ({ git: async () => (asked.push('git'), { code: 1, out: '', bytes: new Uint8Array(), err: '' }), pull: async () => null }),
      keeper: { providers: () => (asked.push('providers'), []), originOf: async () => null },
      remake: async () => ({ ok: false, why: 'no' }),
      inbox: { report: (_project, module, _by, items) => (reports.push({ module, items: items as never }), { rev: 1 }) },
      changed: () => {},
      news: () => {},
    })
    return { desk, project, finished, reports, asked }
  }

  test('folds it as Finish does, asks no keeper, and says it in its Inbox with Reopen', async () => {
    const dir = project({ auth: AUTH, billing: BILLING })
    const { desk, project: known, finished, reports, asked } = care(dir)
    const done = await desk.finishBy(known.id, ['auth', 'login'], 'An agent')
    expect(done.ok).toBe(true)
    expect(asked).toEqual([])
    expect(finished.has(known.uid!, ['auth', 'login'])).toBe(true)
    const line = reports.at(-1)!
    expect(line.module).toBe(SPACES_INBOX_MODULE)
    expect(line.items).toHaveLength(1)
    expect(line.items[0]!.label).toBe('An agent finished Auth › Login')
    expect(line.items[0]!.question!.choices).toEqual([FINISHED_CHOICES.reopen, FINISHED_CHOICES.keep])
    expect(line.items[0]!.place).toEqual({ epic: 'auth', space: ['auth', 'login'] })
    expect(isHostQuestion({ module: SPACES_INBOX_MODULE, id: line.items[0]!.id, origin: 'host' }, 'answer')).toBe(true)
    /* Twice is said, not done twice. */
    expect(await desk.finishBy(known.id, ['auth', 'login'], 'An agent')).toEqual({ ok: false, why: 'Auth › Login is already finished.' })
    expect((await desk.finishBy(known.id, ['nope'], 'An agent')).ok).toBe(false)

    /* Reopen from the line: back, and the line leaves. */
    const reopened = await desk.answerFinished(known.id, line.items[0]!.id, FINISHED_CHOICES.reopen)
    expect(reopened.ok).toBe(true)
    expect(finished.has(known.uid!, ['auth', 'login'])).toBe(false)
    expect(reports.at(-1)!.items).toEqual([])
  })

  test('Keep it finished: the line leaves and the space stays finished; the person’s own Finish says nothing', async () => {
    const dir = project({ auth: AUTH, billing: BILLING })
    const { desk, project: known, finished, reports } = care(dir)
    await desk.finishBy(known.id, ['billing'], 'An agent')
    const id = reports.at(-1)!.items[0]!.id
    expect(await desk.answerFinished(known.id, id, 'Something else')).toMatchObject({ ok: false })
    expect(await desk.answerFinished(known.id, id, FINISHED_CHOICES.keep)).toEqual({ ok: true, said: '' })
    expect(finished.has(known.uid!, ['billing'])).toBe(true)
    expect(reports.at(-1)!.items).toEqual([])
    await desk.finish(known.id, ['auth'])
    expect(finished.said(known.uid!)).toEqual([])
  })
})

describe('finish_space at the door', () => {
  test('its own space and under it, never beyond, never unplaced', async () => {
    const { finishSpaceAt } = await import('../server/mcp/tools/finishSpace.ts')
    const { ORCHESTRATOR_TOOLS } = await import('../server/mcp/orchestratorGuard.ts')
    const dir = project({ auth: AUTH, billing: BILLING })
    const db = openDb(':memory:')
    const added = addProject(db, dir)
    if (!('project' in added)) throw new Error('not added')
    const known = added.project as Project
    const calls: string[] = []
    const door = (space: string[] | null | undefined) =>
      ({
        db,
        here: space === undefined ? null : { project: known, space, module: 'm.agent', via: 'token' },
        finishSpace: async (_project: number, path: readonly string[], module: string | null) => (calls.push(`${path.join('/')} by ${module}`), { ok: true, said: [] }),
        epicsChanged: () => {},
      }) as never
    expect((await finishSpaceAt(known.id, { path: ['auth', 'login'] }, door(['auth']))).failed).toBe(false)
    expect((await finishSpaceAt(known.id, { path: ['auth'] }, door(['auth']))).failed).toBe(false)
    expect((await finishSpaceAt(known.id, { path: ['billing'] }, door(null))).failed).toBe(false)
    const sibling = await finishSpaceAt(known.id, { path: ['billing'] }, door(['auth']))
    expect(sibling.failed).toBe(true)
    expect(sibling.text).toContain('is not your space or under it')
    expect((await finishSpaceAt(known.id, { path: ['auth'] }, door(['auth', 'login']))).failed).toBe(true)
    expect((await finishSpaceAt(known.id, { path: [] }, door(null))).text).toContain('Root')
    expect((await finishSpaceAt(known.id, { path: ['auth'] }, door(undefined))).text).toContain('belongs to no place')
    expect((await finishSpaceAt(known.id, { path: ['nope'] }, door(null))).failed).toBe(true)
    expect(calls).toEqual(['auth/login by m.agent', 'auth by m.agent', 'billing by m.agent'])
    /* Runs a parent started call it in their own project, held to their own subtree by the rule above. */
    expect(ORCHESTRATOR_TOOLS.finish_space).toEqual({ kind: 'pinned', acts: true })
  })

  test('edit_space remove without confirm lists what is filed under it; with confirm it says it is restorable', async () => {
    const { editSpace } = await import('../server/mcp/tools/editSpace.ts')
    const dir = project({ auth: AUTH, billing: BILLING })
    const db = openDb(':memory:')
    const added = addProject(db, dir)
    if (!('project' in added)) throw new Error('not added')
    const known = added.project as Project
    const door = { db, here: null, epicsChanged: () => {}, spacePreview: (p: Project, path: readonly string[]) => previewOf(NO_DEPS, p, path) } as never
    const canvas = { id: 1, name: 'K', project: known.id } as never
    const asked = await editSpace.run({ door, canvas, how: '', placed: () => undefined }, { remove: { path: ['auth'] } })
    expect(asked.failed).toBe(false)
    expect(asked.text).toContain('Filed under Auth: 2 spaces under it, 2 tracker items and 1 step.')
    expect(asked.text).toContain('Ask again with confirm: true')
    const done = await editSpace.run({ door, canvas, how: '', placed: () => undefined }, { remove: { path: ['auth'], confirm: true } })
    expect(done.text).toContain('restore it with one press')
    expect(existsSync(epicFile(dir, 'auth'))).toBe(true)
  })
})
