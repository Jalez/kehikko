import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import type { SpaceNode } from 'kehikot-module-protocol'

import { epicsDir, hostPath } from '../server/base/hostData.ts'
import { call, type Door } from '../server/mcp/mcp.ts'
import { Openness } from '../server/page/open.ts'
import { createCanvas, open } from '../server/projects/canvases.ts'
import { listEpics, readParts } from '../server/projects/holdings.ts'
import { partsSetBy } from '../server/projects/partsAsSpaces.ts'
import { addProject } from '../server/projects/projects.ts'
import { deletedHeldIn } from '../server/projects/spaceDeleted.ts'
import { SPACE_ROUTES } from '../server/projects/spaceRoutes.ts'
import { deletedSpaces, editSpaces, keptTree, spaceTree, type SpaceEdit, type SpaceLifeEdit } from '../server/projects/spaces.ts'
import { SPACES_FILE, readSpaces, spacesUnreadSaid } from '../server/projects/spacesFile.ts'

/**
 * One writer of the tree of spaces, and one reader of its file:
 *  - a `spaces.json` that is there but will not read is never written over, and is said, not shown as a wrong tree;
 *  - the older words (`create_epic`, `set_parts`, a module's `parts.set`) are edits of the tree made by `editSpaces`,
 *    so a removed part is the restorable mark, under Deleted, and an edit is told as a reorganization;
 *  - the page's epic and parts writers are gone.
 */

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-one-writer-')))
afterAll(() => rmSync(ROOT, { recursive: true, force: true }))
let made = 0

/** A project with the epic `thesis` and its parts `intro` and `methods`, made through the one writer. */
function thesis(): string {
  const dir = join(ROOT, `p${made++}`)
  mkdirSync(epicsDir(dir), { recursive: true })
  for (const edit of [
    { create: { parent: [], name: 'Thesis', id: 'thesis' } },
    { create: { parent: ['thesis'], name: 'Intro' } },
    { create: { parent: ['thesis'], name: 'Methods' } },
  ] satisfies SpaceEdit[]) {
    const done = editSpaces(dir, edit)
    if (done.outcome !== 'changed') throw new Error(done.why)
  }
  return dir
}

const spacesPath = (dir: string) => hostPath(dir, SPACES_FILE)!
const shape = (nodes: readonly SpaceNode[]): unknown => nodes.map((node) => [node.id, shape(node.children)])

describe('a spaces.json that will not read', () => {
  const broken = {
    'not JSON': '{"version": 1, "spaces": [',
    'not an object': '[1, 2, 3]\n',
    'not a tree of spaces': JSON.stringify({ version: 1, migrated: '2026-01-01', spaces: [{ id: 'Not An Id', name: 'x', children: [] }] }),
  }

  for (const [why, text] of Object.entries(broken)) {
    test(`${why}: no edit writes over it, each is refused with a sentence, and the file is as it was`, () => {
      const dir = thesis()
      /* What a person would lose: a space deeper than the epic files say, a deleted mark. */
      editSpaces(dir, { create: { parent: ['thesis', 'methods'], name: 'Deep' } })
      writeFileSync(spacesPath(dir), text)
      expect(readSpaces(dir)).toMatchObject({ state: 'unreadable' })
      const edits: (SpaceEdit | SpaceLifeEdit)[] = [
        { create: { parent: [], name: 'Another' } },
        { create: { parent: ['thesis'], name: 'Results' } },
        { rename: { path: ['thesis'], name: 'Renamed' } },
        { move: { path: ['thesis', 'methods'], after: null } },
        { remove: { path: ['thesis', 'intro'], confirm: true } },
        { restore: { path: ['thesis', 'intro'] } },
        { purge: { path: ['thesis', 'intro'] } },
      ]
      for (const edit of edits) {
        const done = editSpaces(dir, edit)
        expect(done.outcome, JSON.stringify(edit)).toBe('declined')
        expect(done.why).toContain('The tree of spaces could not be read')
        expect(done.why).toContain('will not write over a file it cannot read')
        expect(readFileSync(spacesPath(dir), 'utf8')).toBe(text)
      }
      /* Nothing else was written either: no epic made, no part listed. */
      expect(listEpics(dir).map((epic) => epic.slug)).toEqual(['thesis'])
      expect(readParts(dir, 'thesis')!.map((part) => part.id)).toEqual(['intro', 'methods'])
    })
  }

  test('readers say it could not be read, and show no tree rather than the one the epic files alone make', () => {
    const dir = thesis()
    writeFileSync(spacesPath(dir), '{ nope')
    expect(spaceTree(dir)).toEqual([])
    expect(keptTree(dir)).toEqual([])
    expect(deletedSpaces(dir)).toEqual([])
    expect(spacesUnreadSaid(dir)).toContain('will not read (it is not JSON)')
    /* What the deleted spaces hold reads through the one reader: nothing known, and the epic still listed. */
    expect(deletedHeldIn(dir).epics.size).toBe(0)
    expect(listEpics(dir).map((epic) => epic.slug)).toEqual(['thesis'])
  })

  test('a file that reads, and none at all, are no trouble', () => {
    const dir = thesis()
    expect(spacesUnreadSaid(dir)).toBeNull()
    rmSync(spacesPath(dir))
    expect(readSpaces(dir)).toEqual({ state: 'absent' })
    expect(spacesUnreadSaid(dir)).toBeNull()
    /* No file: the tree is the epic files', and the next edit writes it. */
    expect(shape(spaceTree(dir))).toEqual([['thesis', [['intro', []], ['methods', []]]]])
    expect(editSpaces(dir, { create: { parent: [], name: 'Second' } }).outcome).toBe('changed')
    expect(readSpaces(dir).state).toBe('read')
  })
})

describe('the older words go through the one writer', () => {
  function standing(dir: string) {
    const db = open(':memory:')
    const added = addProject(db, dir, 'Thesis')
    if (!added.ok) throw new Error(added.why)
    const canvas = createCanvas(db, 'writing', added.project.id)
    const told: { edit: SpaceEdit; before: readonly SpaceNode[] }[] = []
    const openness = new Openness()
    const door: Door = {
      db,
      which: () => openness.open(),
      wake: () => {},
      epicsChanged: () => {},
      dispositionsChanged: () => {},
      seen: async () => [],
      reorganizations: {
        edited: (_project, _organizer, edit, before) => told.push({ edit, before }),
        complete: () => ({ told: [] }),
      },
    }
    return { door, kehikko: canvas.id, told, project: added.project }
  }

  test('set_parts remove is the restorable mark, asked for with confirm as edit_space asks, and told', async () => {
    const dir = thesis()
    const { door, kehikko, told } = standing(dir)
    const asked = await call('set_parts', { kehikko, epic: 'thesis', remove: { id: 'methods' } }, door)
    expect(asked.failed).toBe(false)
    expect(asked.text).toContain('Ask again with confirm')
    expect(deletedSpaces(dir)).toEqual([])
    expect(told).toEqual([])

    const done = await call('set_parts', { kehikko, epic: 'thesis', remove: { id: 'methods', confirm: true } }, door)
    expect(done.failed).toBe(false)
    expect(done.text).toContain('Deleted thesis/methods: it is under Deleted')
    /* Under Deleted, with its place in the epic's file kept: one press restores it. */
    expect(deletedSpaces(dir).map((one) => one.path)).toEqual([['thesis', 'methods']])
    expect(readParts(dir, 'thesis')!.map((part) => part.id)).toEqual(['intro', 'methods'])
    expect(listEpics(dir).find((epic) => epic.slug === 'thesis')!.parts!.map((part) => part.id)).toEqual(['intro'])
    expect(told.map((one) => one.edit)).toEqual([{ remove: { path: ['thesis', 'methods'], confirm: true } }])

    expect(editSpaces(dir, { restore: { path: ['thesis', 'methods'] } }).outcome).toBe('changed')
    expect(shape(spaceTree(dir))).toEqual([['thesis', [['intro', []], ['methods', []]]]])
  })

  test('set_parts add, rename and move are the same edits of the tree, told the same way', async () => {
    const dir = thesis()
    const { door, kehikko, told } = standing(dir)
    expect((await call('set_parts', { kehikko, epic: 'thesis', add: { name: 'Results', summary: 'What the study found', after: 'intro' } }, door)).failed).toBe(false)
    expect((await call('set_parts', { kehikko, epic: 'thesis', rename: { id: 'results', name: 'Findings' } }, door)).failed).toBe(false)
    expect((await call('set_parts', { kehikko, epic: 'thesis', move: { id: 'results', after: null } }, door)).failed).toBe(false)
    expect(shape(spaceTree(dir))).toEqual([['thesis', [['results', []], ['intro', []], ['methods', []]]]])
    expect(spaceTree(dir)[0]!.children[0]!.name).toBe('Findings')
    expect(told.map((one) => one.edit)).toEqual([
      { create: { parent: ['thesis'], name: 'Results', summary: 'What the study found', after: 'intro' } },
      { rename: { path: ['thesis', 'results'], name: 'Findings' } },
      { move: { path: ['thesis', 'results'], after: null } },
    ])
    const missing = await call('set_parts', { kehikko, epic: 'thesis', remove: { id: 'nope', confirm: true } }, door)
    expect(missing).toMatchObject({ failed: true })
    expect((await call('set_parts', { kehikko, epic: 'another', add: { name: 'A', summary: 'The first part' } }, door)).text).toContain('no such epic')
  })

  test('create_epic is edit_space create at the top: in the tree, told, and with its kehikko', async () => {
    const dir = thesis()
    const { door, kehikko, told } = standing(dir)
    const done = await call('create_epic', { kehikko, title: 'Second thesis', slug: 'second', summary: 'A second study' }, door)
    expect(done.failed).toBe(false)
    expect(done.text).toStartWith('Done:')
    expect(spaceTree(dir).map((node) => node.id)).toEqual(['thesis', 'second'])
    expect(told.map((one) => one.edit)).toEqual([{ create: { parent: [], name: 'Second thesis', summary: 'A second study', id: 'second', after: undefined } }])
    /* A slug that is already a top-level space is refused, never overwritten. */
    expect((await call('create_epic', { kehikko, title: 'Again', slug: 'second', summary: 'The same slug again' }, door)).failed).toBe(true)
  })

  test('a module’s parts.set: the same writer, the protocol’s answer, and a remove is the mark', () => {
    const dir = thesis()
    const project = { id: 1, path: dir }
    const edits: SpaceEdit[] = []
    const edited = (at: typeof project, edit: SpaceEdit) => {
      edits.push(edit)
      return editSpaces(at.path, edit)
    }
    expect(partsSetBy(project, 'thesis', { add: { name: 'Results' } }, edited)).toMatchObject({
      outcome: 'changed',
      id: 'results',
      parts: [{ id: 'intro' }, { id: 'methods' }, { id: 'results', name: 'Results' }],
    })
    const removed = partsSetBy(project, 'thesis', { remove: { id: 'intro' } }, edited)
    expect(removed).toMatchObject({ outcome: 'changed', id: 'intro', parts: [{ id: 'methods' }, { id: 'results' }] })
    expect(deletedSpaces(dir).map((one) => one.path)).toEqual([['thesis', 'intro']])
    expect(edits).toEqual([{ create: { parent: ['thesis'], name: 'Results', after: undefined } }, { remove: { path: ['thesis', 'intro'], confirm: true } }])
    expect(partsSetBy(project, 'thesis', { rename: { id: 'nope', name: 'x' } }, edited)).toMatchObject({ outcome: 'no-such-part' })
    expect(partsSetBy(project, 'nothing', { add: { name: 'x' } }, edited)).toMatchObject({ outcome: 'declined' })
    expect(edits).toHaveLength(2)
  })
})

describe('the page has one write of the spaces', () => {
  test('no route writes an epic or a part around the one writer', () => {
    const routes = Object.values(SPACE_ROUTES).map((route) => `${route.method} ${route.path}`)
    expect(routes).toEqual(['GET /host/epics', 'POST /host/spaces', 'GET /host/dispositions'])
  })
})
