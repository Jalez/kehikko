import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import type { SpaceNode } from 'kehikot-module-protocol'

import { epicFile, hostPath, hostRoot } from '../server/base/hostData.ts'
import { EPIC_FILE, PATH_BUDGET_SAID, SPACE_FILE, filedUnder, readMovesLog, treeHostDir, treeSwitched } from '../server/base/hostTree.ts'
import { createEpic, editParts, listEpics, readEpic } from '../server/projects/holdings.ts'
import { deletedSpaces, editSpaces, keptTree, migrateSpaces, spaceTree } from '../server/projects/spaces.ts'
import { MIGRATED_FILE, migrateTree, olderHostChanges, treeNotices } from '../server/projects/treeMigration.ts'
import { treePlace } from '../server/projects/content.ts'
import { holdsOf } from '../server/answers/spaceMap.ts'
import { toWireContext } from '../src/host/context.ts'

/**
 * `.kehikot/` mirrors the tree of spaces (protocol 2.136.0): a project's own data moved once into a folder per space
 * (staging, read back, switch last, the old files kept), then every edit of the tree is folders — a move one rename,
 * a delete a mark, a permanent delete the folder gone — and an older Kehikot writing the old files is said once.
 * Scratch projects only.
 */

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'kehikot-tree-')))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

let made = 0
/** A project in the old layout: epics, their tracker state, a project file, and a module's flat folder. */
function oldProject(): string {
  const dir = join(scratch, `p${(made += 1)}`)
  const host = join(dir, '.kehikot', 'host')
  mkdirSync(join(host, 'epics'), { recursive: true })
  mkdirSync(join(host, 'state'), { recursive: true })
  writeFileSync(join(host, 'epics', 'auth.json'), `{\n  "slug": "auth",\n  "title": "Auth",\n  "parts": [{ "id": "login", "name": "Login" }, { "id": "signup", "name": "Sign-up" }]\n}\n`)
  writeFileSync(join(host, 'epics', 'billing.json'), `${JSON.stringify({ slug: 'billing', title: 'Billing' }, null, 2)}\n`)
  writeFileSync(join(host, 'state', 'auth.json'), '{"refs":[]}\n')
  writeFileSync(join(host, 'trackers.json'), '{"sources":[]}\n')
  mkdirSync(join(dir, '.kehikot', 'notes'), { recursive: true })
  writeFileSync(join(dir, '.kehikot', 'notes', 'notes.json'), '{"notes":[]}\n')
  migrateSpaces(dir, () => {}, '2026-12-01')
  return dir
}

const ids = (tree: readonly SpaceNode[]): unknown => tree.map((node) => [node.id, node.name, ids(node.children)])
const quiet = () => {}

describe('the migration', () => {
  test('stages, reads back, switches last and keeps every old file', () => {
    const dir = oldProject()
    /* A deeper space, so the tree is more than the epics. */
    editSpaces(dir, { create: { parent: ['auth', 'login'], name: 'Passkeys' } })
    const before = { tree: ids(spaceTree(dir)), kept: JSON.stringify(keptTree(dir)), auth: readEpic(dir, 'auth') }
    const oldFiles = readdirSync(join(dir, '.kehikot', 'host'), { recursive: true }).sort()
    expect(treeSwitched(dir)).toBe(false)

    expect(migrateTree(dir, quiet, '2026-12-08', 'a').outcome).toBe('moved')
    expect(treeSwitched(dir)).toBe(true)
    /* The same tree, the same epics, read from the folders. */
    expect(ids(spaceTree(dir))).toEqual(before.tree)
    expect(JSON.stringify(keptTree(dir))).toBe(before.kept)
    expect(readEpic(dir, 'auth')).toEqual(before.auth)
    /* Every space is a folder with modules/ and spaces/, the epic record byte for byte in the space holding it. */
    const auth = join(dir, '.kehikot', 'spaces', 'auth')
    expect(readFileSync(join(auth, 'modules', 'host', EPIC_FILE), 'utf8')).toBe(readFileSync(join(dir, '.kehikot', 'host', 'epics', 'auth.json'), 'utf8'))
    expect(existsSync(join(auth, 'modules', 'host', 'state.json'))).toBe(true)
    expect(existsSync(join(auth, 'spaces', 'login', 'spaces', 'passkeys', 'modules', 'host', SPACE_FILE))).toBe(true)
    /* The project's own files are Root's; the old ones untouched; no staging left; modules' folders not touched. */
    expect(hostRoot(dir)).toBe(treeHostDir(dir))
    expect(hostPath(dir, 'trackers.json')).toBe(join(dir, '.kehikot', 'modules', 'host', 'trackers.json'))
    expect(readFileSync(hostPath(dir, 'trackers.json')!, 'utf8')).toBe('{"sources":[]}\n')
    expect(readdirSync(join(dir, '.kehikot', 'host'), { recursive: true }).sort()).toEqual(oldFiles)
    expect(readdirSync(join(dir, '.kehikot')).filter((name) => name.startsWith('.tree-'))).toEqual([])
    expect(existsSync(join(dir, '.kehikot', 'notes', 'notes.json'))).toBe(true)
    expect(JSON.parse(readFileSync(join(treeHostDir(dir), MIGRATED_FILE), 'utf8')).files['epics/auth.json']).toBeString()
    /* Once. */
    expect(migrateTree(dir, quiet).outcome).toBe('already')
  })

  test('a crash before the switch leaves the old layout read, and the next run puts the leftovers aside', () => {
    const dir = oldProject()
    mkdirSync(join(dir, '.kehikot', 'spaces', 'auth', 'modules', 'host'), { recursive: true })
    expect(treeSwitched(dir)).toBe(false)
    expect(listEpics(dir).map((one) => one.slug).sort()).toEqual(['auth', 'billing'])
    expect(migrateTree(dir, quiet, '2026-12-08', 'b').outcome).toBe('moved')
    expect(existsSync(join(dir, '.kehikot', '.tree-abandoned-b', 'spaces', 'auth'))).toBe(true)
    expect(ids(spaceTree(dir))).toEqual([
      ['auth', 'Auth', [['login', 'Login', []], ['signup', 'Sign-up', []]]],
      ['billing', 'Billing', []],
    ])
  })

  test('the host tells modules the project is on the tree', () => {
    const subject = { project: { id: 1, name: 'p', path: '/p', storage: 'tree' as const }, epic: null, scope: 'project' as const }
    expect((toWireContext(subject as never, 'light') as { storage?: string }).storage).toBe('tree')
    const before = { project: { id: 1, name: 'p', path: '/p' }, epic: null, scope: 'project' as const }
    expect((toWireContext(before as never, 'light') as { storage?: string }).storage).toBeUndefined()
  })
})

describe('the tree after the switch', () => {
  function moved(): string {
    const dir = oldProject()
    migrateTree(dir, quiet, '2026-12-08', 'c')
    return dir
  }

  test('create and rename write the space’s own folder and record; a new epic gets its folder', () => {
    const dir = moved()
    expect(editSpaces(dir, { create: { parent: ['billing'], name: 'Invoices' } }).outcome).toBe('changed')
    expect(existsSync(join(dir, '.kehikot', 'spaces', 'billing', 'spaces', 'invoices', 'modules', 'host', SPACE_FILE))).toBe(true)
    expect(editSpaces(dir, { rename: { path: ['billing', 'invoices'], name: 'Bills' } }).outcome).toBe('changed')
    const record = JSON.parse(readFileSync(join(dir, '.kehikot', 'spaces', 'billing', 'spaces', 'invoices', 'modules', 'host', SPACE_FILE), 'utf8'))
    expect(record.name).toBe('Bills')
    expect(createEpic(dir, { title: 'Search' }).ok).toBe(true)
    expect(existsSync(join(dir, '.kehikot', 'spaces', 'search', 'modules', 'host', EPIC_FILE))).toBe(true)
    /* A part made through the epic's writer lands in the epic's record and gets its own folder. */
    expect(editParts(dir, 'search', { add: { name: 'Index' } }).result.outcome).toBe('changed')
    editSpaces(dir, { rename: { path: ['search'], name: 'Search' } })
    expect(JSON.stringify(ids(spaceTree(dir)))).toContain('index')
    expect(existsSync(join(dir, '.kehikot', 'spaces', 'search', 'spaces', 'index'))).toBe(true)
  })

  test('a move is one folder rename, logged, with what modules filed going along', () => {
    const dir = moved()
    const filed = join(dir, '.kehikot', 'spaces', 'auth', 'spaces', 'login', 'modules', 'flows')
    mkdirSync(filed, { recursive: true })
    writeFileSync(join(filed, 'flow.json'), '{}')
    const done = editSpaces(dir, { move: { path: ['auth', 'login'], parent: ['billing'] } })
    expect(done.outcome).toBe('changed')
    expect(existsSync(join(dir, '.kehikot', 'spaces', 'billing', 'spaces', 'login', 'modules', 'flows', 'flow.json'))).toBe(true)
    expect(existsSync(join(dir, '.kehikot', 'spaces', 'auth', 'spaces', 'login'))).toBe(false)
    expect(readMovesLog(treeHostDir(dir))).toEqual([expect.objectContaining({ from: ['auth', 'login'], to: ['billing', 'login'], done: true })])
    /* It still holds the part it held, and the epic record stayed whole with the epic. */
    expect(holdsOf(spaceTree(dir))).toContainEqual({ path: ['billing', 'login'], epic: 'auth', part: 'login' })
    expect(epicFile(dir, 'auth')).toBe(join(dir, '.kehikot', 'spaces', 'auth', 'modules', 'host', EPIC_FILE))
    /* And back under Root, with its own id kept. */
    expect(editSpaces(dir, { move: { path: ['billing', 'login'], parent: [] } }).outcome).toBe('changed')
    expect(existsSync(join(dir, '.kehikot', 'spaces', 'login', 'modules', 'flows', 'flow.json'))).toBe(true)
  })

  test('a create or a move past the path budget is refused with a sentence and nothing moves', () => {
    const dir = moved()
    const chain = (top: string): string[] => {
      let parent: string[] = []
      for (let at = 0; at < 4; at += 1) {
        const done = editSpaces(dir, { create: { parent, name: `${top} ${'x'.repeat(60)} ${at}` } })
        expect(done.outcome).toBe('changed')
        parent = done.path!
      }
      return parent
    }
    const x = chain('first')
    const y = chain('second')
    const moving = editSpaces(dir, { move: { path: [x[0]!], parent: y } })
    expect(moving.outcome).toBe('declined')
    expect(moving.why).toContain(PATH_BUDGET_SAID)
    expect(existsSync(join(dir, '.kehikot', 'spaces', x[0]!))).toBe(true)
    let parent = y
    let refused = ''
    for (let at = 0; at < 6 && !refused; at += 1) {
      const done = editSpaces(dir, { create: { parent, name: `deeper ${'y'.repeat(60)} ${at}` } })
      if (done.outcome === 'changed') parent = done.path!
      else refused = done.why
    }
    expect(refused).toContain(PATH_BUDGET_SAID)
  })

  test('delete is a mark in the space’s record; restore takes it off; permanent delete removes the folder', () => {
    const dir = moved()
    const filed = join(dir, '.kehikot', 'spaces', 'billing', 'modules', 'kanban')
    mkdirSync(filed, { recursive: true })
    writeFileSync(join(filed, 'moves.json'), '{}')
    expect(editSpaces(dir, { remove: { path: ['billing'], confirm: true } }).outcome).toBe('changed')
    expect(spaceTree(dir).map((node) => node.id)).toEqual(['auth'])
    expect(JSON.parse(readFileSync(join(dir, '.kehikot', 'spaces', 'billing', 'modules', 'host', SPACE_FILE), 'utf8')).deleted).toBeNumber()
    expect(deletedSpaces(dir).map((one) => one.path)).toEqual([['billing']])
    expect(editSpaces(dir, { restore: { path: ['billing'] } }).outcome).toBe('changed')
    expect(spaceTree(dir).map((node) => node.id)).toEqual(['auth', 'billing'])

    expect(filedUnder(dir, ['billing'])).toEqual(new Map([['kanban', 1]]))
    editSpaces(dir, { remove: { path: ['billing'], confirm: true } })
    expect(editSpaces(dir, { purge: { path: ['billing'] } }).outcome).toBe('changed')
    expect(existsSync(join(dir, '.kehikot', 'spaces', 'billing'))).toBe(false)
    expect(keptTree(dir).map((node) => node.id)).toEqual(['auth'])
    /* The old files are still as they were: that is the person's to remove. */
    expect(existsSync(join(dir, '.kehikot', 'host', 'epics', 'billing.json'))).toBe(true)
  })

  test('an older Kehikot writing the old files is said once, and nothing is merged', () => {
    const dir = moved()
    const told: string[] = []
    treeNotices.tell = (_root, sentence) => told.push(sentence)
    try {
      expect(olderHostChanges(dir)).toEqual([])
      writeFileSync(join(dir, '.kehikot', 'host', 'epics', 'auth.json'), '{"slug":"auth","title":"Auth (older)"}\n')
      expect(migrateTree(dir, quiet).olderChanged).toEqual(['epics/auth.json'])
      migrateTree(dir, quiet)
      expect(told.length).toBe(1)
      expect(told[0]).toContain('An older Kehikot changed .kehikot/host/')
      expect(readEpic(dir, 'auth')?.title).toBe('Auth')
    } finally {
      delete treeNotices.tell
    }
  })
})

describe('the content watcher reads tree paths', () => {
  test('a module folder at Root or in a space at any depth', () => {
    expect(treePlace(['modules', 'notes', 'notes.json'])).toEqual({ module: 'notes', rest: ['notes.json'] })
    expect(treePlace(['spaces', 'a', 'spaces', 'b', 'modules', 'flows', 'flow.json'])).toEqual({ module: 'flows', rest: ['flow.json'] })
    expect(treePlace(['spaces', 'a', 'modules', 'host', 'epic.json'])).toEqual({ module: 'host', rest: ['epic.json'] })
    expect(treePlace(['spaces', 'a'])).toBeNull()
    expect(treePlace(['spaces', 'a', 'modules', 'flows'])).toBeNull()
  })
})

describe('the storage check knows the tree', () => {
  test('a module’s flat folder, a hand-built tree path, an id in a file name and the host’s files warn', async () => {
    const { scanTreeText, TREE_FAILS } = await import('../dev/storage-boundary.ts')
    expect(TREE_FAILS).toBe(false)
    const rules = (line: string) => scanTreeText(line, 'src/a.ts', 'kehikko-flows').map((one) => one.rule)
    expect(rules('const dir = moduleDir(project, MODULE)')).toEqual(['flat-module-dir'])
    expect(rules('const dir = moduleDir(project, MODULE, context.space)')).toEqual([])
    expect(rules("const p = join(root, '.kehikot', 'spaces', id)")).toEqual(['hand-built-tree'])
    expect(rules('const file = `${slug}.json`')).toEqual(['id-in-module-folder'])
    expect(rules("const epic = join(project, HOST_FOLDER, 'x.json')")).toEqual(['host-files-by-hand'])
    expect(rules('const dir = moduleDir(project, MODULE) // kehikot-storage: legacy-read moving the old folder')).toEqual([])
    /* A built bundle is not held (its source is), nor are the tree's own writers. */
    expect(scanTreeText('#!/usr/bin/env bun\n// @bun\nconst dir = moduleDir(project, MODULE)', 'serve.ts', 'kehikot.notes')).toEqual([])
    expect(scanTreeText('const dir = moduleDir(project, MODULE)', 'server/a.ts', 'kehikko')).toEqual([])
  })

  test('the disk lint: a space folder holds only modules/ and spaces/', async () => {
    const { lintProject } = await import('../dev/storage-boundary.ts')
    const dir = oldProject()
    migrateTree(dir, quiet, '2026-12-08', 'lint')
    expect(lintProject(dir)).toEqual({ problems: [], before: ['host', 'notes'] })
    writeFileSync(join(dir, '.kehikot', 'spaces', 'auth', 'stray.json'), '{}')
    expect(lintProject(dir).problems).toEqual(['.kehikot/spaces/auth/stray.json is beside modules/ and spaces/, where nothing else goes.'])
  })
})

describe('a module’s folders, and what is left from before', () => {
  test('moduleFolders finds the flat folder and one in every space, Root included', async () => {
    const { moduleFolders } = await import('../server/base/hostTree.ts')
    const dir = oldProject()
    migrateTree(dir, quiet, '2026-12-08', 'mf')
    expect(moduleFolders(dir, 'kehikot.notes')).toEqual([join(dir, '.kehikot', 'notes')])
    const root = join(dir, '.kehikot', 'modules', 'notes')
    const deep = join(dir, '.kehikot', 'spaces', 'auth', 'spaces', 'login', 'modules', 'notes')
    mkdirSync(root, { recursive: true })
    mkdirSync(deep, { recursive: true })
    expect(moduleFolders(dir, 'kehikot.notes').sort()).toEqual([join(dir, '.kehikot', 'notes'), deep, root].sort())
  })

  test('left from before: the old host folder, and a module’s flat folder only once it moved; the person’s Remove takes exactly those', async () => {
    const { leftFromBefore, removeLeftFromBefore } = await import('../server/projects/storage.ts')
    const dir = oldProject()
    expect(leftFromBefore(dir)).toEqual([])
    migrateTree(dir, quiet, '2026-12-08', 'lb')
    expect(leftFromBefore(dir)).toEqual(['host'])
    mkdirSync(join(dir, '.kehikot', 'modules', 'notes'), { recursive: true })
    writeFileSync(join(dir, '.kehikot', 'modules', 'notes', 'moved.json'), '{"version":1,"entries":[]}\n')
    expect(leftFromBefore(dir)).toEqual(['host', 'notes'])
    expect(removeLeftFromBefore(dir)).toEqual({ removed: ['host', 'notes'], left: [] })
    expect(readdirSync(join(dir, '.kehikot')).sort()).toEqual(['modules', 'project.json', 'spaces'].filter((one) => existsSync(join(dir, '.kehikot', one))))
    expect(treeSwitched(dir)).toBe(true)
  })

  test('the permanent delete’s preview names what its folder holds', async () => {
    const { purgePreviewSaid, deletePreviewSaid } = await import('../src/shared/spaceLifecycle.ts')
    const preview = { name: 'Auth', kinds: [], keeping: [], inFolder: [{ name: 'Notes', files: 3 }, { name: 'Slides', files: 1 }] }
    expect(purgePreviewSaid(preview)).toContain('Its folder goes with it: Notes 3 files, Slides 1 file.')
    expect(deletePreviewSaid(preview)).toContain('In its folder: Notes 3 files, Slides 1 file.')
  })
})

describe('what an older Kehikot changed is never offered for removal', () => {
  test('the old host folder stays out of the Remove once it changed after the move', async () => {
    const { leftFromBefore } = await import('../server/projects/storage.ts')
    const dir = oldProject()
    migrateTree(dir, quiet, '2026-12-08', 'oc')
    expect(leftFromBefore(dir)).toContain('host')
    writeFileSync(join(dir, '.kehikot', 'host', 'trackers.json'), '{"sources":[{"changed":true}]}\n')
    expect(leftFromBefore(dir)).not.toContain('host')
  })
})

describe('a .kehikot git tracks: offered, never moved by itself', () => {
  test('read flat and offered in the Inbox; Move it does the staged move and leaves uncommitted changes; Not now dismisses', async () => {
    const { execFileSync } = await import('node:child_process')
    const { open } = await import('../server/projects/canvases.ts')
    const { addProject, projectById } = await import('../server/projects/projects.ts')
    const { Inbox } = await import('../server/inbox/inbox.ts')
    const { TREE_INBOX_MODULE, TREE_OFFER_ID, TREE_OFFER_SAYS, treeOfferDesk } = await import('../server/projects/treeOffer.ts')
    const { waitsForTreeMove } = await import('../server/projects/treeMigration.ts')
    const git = (cwd: string, ...args: string[]): string =>
      execFileSync('git', ['-C', cwd, '-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { stdio: 'pipe', encoding: 'utf8' })

    const dir = oldProject()
    git(dir, 'init', '-q')
    git(dir, 'add', '-A')
    git(dir, 'commit', '-qm', 'committed .kehikot')
    const db = open(':memory:')
    const inbox = new Inbox(db)
    const waited: string[] = []
    treeNotices.waits = (root) => waited.push(root)
    try {
      /* Opening it changes nothing git tracks: still flat, and the person is offered the move. */
      const added = addProject(db, dir)
      if (!added.ok) throw new Error(added.why)
      expect(treeSwitched(dir)).toBe(false)
      /* (Adding it may have kept project.json out of git in .gitignore, as it always did; nothing under .kehikot moved.) */
      expect(git(dir, 'status', '--porcelain', '--untracked-files=all').split('\n').filter((one) => one.includes('.kehikot/'))).toEqual([])
      expect(waitsForTreeMove(dir)).toBe(true)
      expect(waited).toContain(dir)

      const offer = treeOfferDesk({ inbox, projectById: (id) => projectById(db, id), changed: () => {}, by: 'Kehikot' })
      offer.say(added.project)
      const line = inbox.entry(added.project.id, TREE_INBOX_MODULE, TREE_OFFER_ID)
      expect(line?.label).toBe(TREE_OFFER_SAYS.label)

      /* Not now: dismissed, nothing moved. */
      expect(await offer.answer(added.project.id, TREE_OFFER_ID, TREE_OFFER_SAYS.choices.later)).toEqual({ ok: true, said: '' })
      expect(treeSwitched(dir)).toBe(false)

      /* Move it: the same staged move, the old files kept, the rest left uncommitted for the person. */
      expect(await offer.answer(added.project.id, TREE_OFFER_ID, TREE_OFFER_SAYS.choices.move)).toEqual({ ok: true, said: TREE_OFFER_SAYS.moved })
      expect(treeSwitched(dir)).toBe(true)
      expect(readEpic(dir, 'auth')?.title).toBe('Auth')
      const changed = git(dir, 'status', '--porcelain', '--untracked-files=all')
      expect(changed).toContain('.kehikot/modules/host/space.json')
      expect(changed).toContain('.kehikot/spaces/auth/modules/host/epic.json')
      expect(changed.split('\n').some((one) => one.startsWith(' D') || one.startsWith('D '))).toBe(false)
      expect(git(dir, 'log', '--oneline').trim().split('\n')).toHaveLength(1)
      /* And the line is gone. */
      const after = inbox.entry(added.project.id, TREE_INBOX_MODULE, TREE_OFFER_ID)
      expect(after === null || after.closed !== null).toBe(true)
    } finally {
      delete treeNotices.waits
      db.close()
    }
  })
})
