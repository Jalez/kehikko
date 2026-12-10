import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, describe, expect, test } from 'bun:test'
import { METHODS, nodeAt, spacesSectionsResult, type SpacesSectionsResult } from 'kehikot-module-protocol'

import { answer } from '../server/answers/answers.ts'
import { epicsDir, hostPath } from '../server/base/hostData.ts'
import { SPACE_FILE, hostIn, spaceFolderIn, treeHostDir, treeSwitched } from '../server/base/hostTree.ts'
import { spaceStore } from '../server/base/spaceStore.ts'
import { createSectionRefusal, editSectionsAt } from '../server/mcp/tools/editSections.ts'
import { spacesSectionsBy } from '../server/projects/spaceSections.ts'
import { SPACES_FILE, editSpaces, rootSections, spaceTree } from '../server/projects/spaces.ts'
import { migrateTree } from '../server/projects/treeMigration.ts'
import type { HeldNode } from '../src/shared/spaceHeld.ts'
import { ANSWERED_BY_THE_SERVER, unanswered } from '../src/shared/division.ts'

/**
 * A space's sections (protocol 2.157.0): kept by the tree's one writer at every depth — Root, depth 1, depth 3 — in both
 * layouts a project can be in (the flat `spaces.json` from before the tree, and the tree's records), asked by a module
 * with `spaces.sections` (a page and a server alike: sections have no owner) and by an agent with edit_space.
 */

const SCRATCH = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-space-sections-')))
afterAll(() => rmSync(SCRATCH, { recursive: true, force: true }))
afterEach(() => spaceStore.clear())
let made = 0

const DEPTHS: { name: string; at: string[] }[] = [
  { name: 'Root', at: [] },
  { name: 'depth 1', at: ['app'] },
  { name: 'depth 3', at: ['app', 'auth', 'login'] },
]
const LAYOUTS = ['flat', 'tree'] as const

/** A scratch project with `at` made and three children in it, in the layout asked. */
function project(at: readonly string[], layout: (typeof LAYOUTS)[number]): string {
  const dir = join(SCRATCH, `p${made++}`)
  mkdirSync(epicsDir(dir), { recursive: true })
  const make = (parent: readonly string[], id: string) => {
    const done = editSpaces(dir, { create: { parent: [...parent], name: id, id } })
    if (done.outcome !== 'changed') throw new Error(done.why)
  }
  for (let depth = 0; depth < at.length; depth++) make(at.slice(0, depth), at[depth]!)
  for (const id of ['a', 'b', 'c']) make(at, at.length ? id : `top-${id}`)
  if (layout === 'tree') {
    expect(migrateTree(dir, () => {}, '2026-12-10', `s${made}`).outcome).toBe('moved')
    expect(treeSwitched(dir)).toBe(true)
  }
  return dir
}

const ME = 'kehikot.map'
/** As server.ts wires it: the one writer, for a page and a server alike. */
const ask = (root: string | null, params: unknown, module = ME): SpacesSectionsResult | { ok: false } => {
  const out = answer(module, 'spaces.sections', params, {
    knownModule: (id) => id === ME || id === 'kehikot.other',
    keep: () => {},
    root,
    grants: { may: (m, capability) => m === ME && capability === METHODS['spaces.sections'] },
    spaces: { tree: () => null, links: () => null, states: async () => null, sections: (dir, raw) => spacesSectionsBy({ path: dir }, raw, (p, edit) => editSpaces(p.path, edit)) },
  })
  return out.ok ? spacesSectionsResult.parse(out.data) : { ok: false }
}

const sectionsAt = (dir: string, at: readonly string[]) => (at.length ? ((nodeAt(spaceTree(dir), at) as HeldNode | null)?.sections ?? []) : rootSections(dir))
const childrenOf = (dir: string, at: readonly string[]): HeldNode[] => (at.length ? ((nodeAt(spaceTree(dir), at) as HeldNode | null)?.children ?? []) : spaceTree(dir))
const sectionOfChild = (dir: string, at: readonly string[], id: string) => childrenOf(dir, at).find((one) => one.id === id)?.section ?? null

describe('spaces.sections', () => {
  test('the server answers it, and every method the protocol names is answered', () => {
    expect(unanswered()).toEqual([])
    expect(ANSWERED_BY_THE_SERVER as readonly string[]).toContain('spaces.sections')
  })

  for (const layout of LAYOUTS) {
    for (const { name, at } of DEPTHS) {
      test(`${layout}, ${name}: add, rename, move, place, remove — one rule, kept by the one writer`, () => {
        const dir = project(at, layout)
        const kid = at.length ? 'a' : 'top-a'
        expect(ask(dir, { act: 'add', space: at, name: 'Now' })).toMatchObject({ outcome: 'changed', section: 'now' })
        expect(ask(dir, { act: 'add', space: at, name: 'Next' })).toMatchObject({ outcome: 'changed', section: 'next' })
        expect(ask(dir, { act: 'rename', space: at, section: 'now', name: 'Today' })).toMatchObject({ outcome: 'changed', sections: [{ id: 'now', name: 'Today' }, { id: 'next', name: 'Next' }] })
        expect(ask(dir, { act: 'move', space: at, section: 'next', after: null })).toMatchObject({ outcome: 'changed' })
        expect(sectionsAt(dir, at).map((one) => one.id)).toEqual(['next', 'now'])
        expect(ask(dir, { act: 'place', space: at, child: kid, section: 'now' })).toMatchObject({ outcome: 'changed', section: 'now' })
        expect(sectionOfChild(dir, at, kid)).toBe('now')
        expect(ask(dir, { act: 'place', space: at, child: kid, section: 'now' })).toMatchObject({ outcome: 'unchanged' })

        /* Another edit of the tree keeps them: the writer carries what it read. */
        expect(editSpaces(dir, { create: { parent: [...at], name: 'Later one' } }).outcome).toBe('changed')
        expect(sectionsAt(dir, at).map((one) => one.id)).toEqual(['next', 'now'])
        expect(sectionOfChild(dir, at, kid)).toBe('now')

        /* Removing a section leaves its children in none. */
        expect(ask(dir, { act: 'remove', space: at, section: 'now' })).toMatchObject({ outcome: 'changed', sections: [{ id: 'next', name: 'Next' }] })
        expect(sectionOfChild(dir, at, kid)).toBeNull()
        expect(ask(dir, { act: 'remove', space: at, section: 'next' })).toMatchObject({ outcome: 'changed', sections: [] })
        expect(sectionsAt(dir, at)).toEqual([])
      })
    }

    test(`${layout}: written where the layout keeps a space's marks, and gone from the file when none are left`, () => {
      const dir = project(['app'], layout)
      ask(dir, { act: 'add', space: ['app'], name: 'Now' })
      ask(dir, { act: 'place', space: ['app'], child: 'a', section: 'now' })
      ask(dir, { act: 'add', space: [], name: 'Big' })
      if (layout === 'tree') {
        const app = JSON.parse(readFileSync(join(hostIn(spaceFolderIn(join(dir, '.kehikot'), ['app'])), SPACE_FILE), 'utf8'))
        const a = JSON.parse(readFileSync(join(hostIn(spaceFolderIn(join(dir, '.kehikot'), ['app', 'a'])), SPACE_FILE), 'utf8'))
        const root = JSON.parse(readFileSync(join(treeHostDir(dir), SPACE_FILE), 'utf8'))
        expect(app.sections).toEqual([{ id: 'now', name: 'Now' }])
        expect(a.section).toBe('now')
        expect(root.sections).toEqual([{ id: 'big', name: 'Big' }])
        ask(dir, { act: 'remove', space: [], section: 'big' })
        expect(JSON.parse(readFileSync(join(treeHostDir(dir), SPACE_FILE), 'utf8')).sections).toBeUndefined()
      } else {
        const file = JSON.parse(readFileSync(hostPath(dir, SPACES_FILE)!, 'utf8'))
        expect(file.sections).toEqual([{ id: 'big', name: 'Big' }])
        expect(file.spaces[0].sections).toEqual([{ id: 'now', name: 'Now' }])
        expect(file.spaces[0].children[0].section).toBe('now')
        ask(dir, { act: 'remove', space: [], section: 'big' })
        expect(JSON.parse(readFileSync(hostPath(dir, SPACES_FILE)!, 'utf8')).sections).toBeUndefined()
      }
    })

    test(`${layout}: a space moved under another parent is in none of the new parent's sections`, () => {
      const dir = project(['app'], layout)
      editSpaces(dir, { create: { parent: [], name: 'other', id: 'other' } })
      ask(dir, { act: 'add', space: ['app'], name: 'Now' })
      ask(dir, { act: 'place', space: ['app'], child: 'a', section: 'now' })
      expect(editSpaces(dir, { move: { path: ['app', 'a'], parent: ['other'] } }).outcome).toBe('changed')
      expect(sectionOfChild(dir, ['other'], 'a')).toBeNull()
    })
  }

  test('declined with why: a module that did not declare parts:set, no project, no such space, section or child', () => {
    const dir = project(['app'], 'tree')
    expect(ask(dir, { act: 'add', space: ['app'], name: 'X' }, 'kehikot.other')).toEqual({ ok: false })
    expect(ask(null, { act: 'add', space: [], name: 'X' })).toMatchObject({ outcome: 'declined' })
    expect(ask(dir, { act: 'add', space: ['nope'], name: 'X' })).toMatchObject({ outcome: 'declined' })
    expect(ask(dir, { act: 'rename', space: ['app'], section: 'nope', name: 'X' })).toMatchObject({ outcome: 'declined' })
    expect(ask(dir, { act: 'place', space: ['app'], child: 'zz', section: null })).toMatchObject({ outcome: 'declined' })
    expect(sectionsAt(dir, ['app'])).toEqual([])
  })
})

describe('edit_space’s sections', () => {
  test('one edit, told; create.section checked before anything is made', () => {
    const dir = project(['app'], 'tree')
    const told: number[] = []
    const door = { epicsChanged: (id: number) => told.push(id) }
    const done = editSectionsAt({ id: 7, path: dir, name: 'P' }, { space: ['app'], act: 'add', name: 'Now' }, door)
    expect(done).toEqual({ text: 'Done. The sections of app in P now: Now (now).', failed: false })
    expect(told).toEqual([7])
    expect(editSectionsAt({ id: 7, path: dir, name: 'P' }, { act: 'shuffle' }, door).failed).toBe(true)
    expect(createSectionRefusal(dir, ['app'], 'now')).toBeNull()
    expect(createSectionRefusal(dir, ['app'], undefined)).toBeNull()
    expect(createSectionRefusal(dir, ['app'], 'later')).toContain('app has no section later')
    expect(createSectionRefusal(dir, [], 'now')).toContain('Root has no section now')
  })
})
