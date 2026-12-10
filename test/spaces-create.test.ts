import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { METHODS, spacesCreateResult } from 'kehikot-module-protocol'

import { answer, type PartsDoor } from '../server/answers/answers.ts'
import { epicsDir } from '../server/base/hostData.ts'
import { editSpaces, spaceTree, type SpaceEdit } from '../server/projects/spaces.ts'
import { ANSWERED_BY_THE_SERVER, unanswered } from '../src/shared/division.ts'

/**
 * A module's `spaces.create` (protocol 2.144.0): a new space at any depth (`[]` makes a top-level one), the same create
 * edit_space makes, by the one writer of the tree, held to `METHODS['spaces.create']`. Checked at Root, depth 1 and depth 3.
 */

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-spaces-create-')))
afterAll(() => rmSync(ROOT, { recursive: true, force: true }))
let made = 0

const DEPTHS: { name: string; at: string[] }[] = [
  { name: 'Root', at: [] },
  { name: 'depth 1', at: ['app'] },
  { name: 'depth 3', at: ['app', 'auth', 'login'] },
]

function project(at: readonly string[]): string {
  const dir = join(ROOT, `p${made++}`)
  mkdirSync(epicsDir(dir), { recursive: true })
  for (let depth = 0; depth < at.length; depth++) {
    const done = editSpaces(dir, { create: { parent: at.slice(0, depth), name: at[depth]!, id: at[depth]! } } satisfies SpaceEdit)
    if (done.outcome !== 'changed') throw new Error(done.why)
  }
  return dir
}

function childrenAt(dir: string, path: readonly string[]): string[] | null {
  let level = spaceTree(dir)
  for (const id of path) {
    const next = level.find((one) => one.id === id)
    if (!next) return null
    level = next.children
  }
  return level.map((one) => one.id)
}

describe('a module’s spaces.create', () => {
  const ME = 'kehikot.map'
  const door = (granted = [ME]): PartsDoor => ({
    may: (module, capability) => capability === METHODS['spaces.create'] && granted.includes(module),
    edit: () => {
      throw new Error('not this one')
    },
    /* As server.ts makes it: the same edit edit_space's create makes, by editSpaces. */
    create: (root, asked) => {
      const done = editSpaces(root, { create: { parent: asked.space, name: asked.name, ...(asked.after !== undefined ? { after: asked.after } : {}) } })
      return done.outcome === 'changed' && done.path ? { outcome: 'changed', space: done.path, why: '' } : { outcome: 'declined', space: null, why: done.outcome === 'changed' ? 'no path' : done.why }
    },
  })
  /* Held to its capability as every method is, by the grants the server passes (`kept` in answers.ts). */
  const grants = { may: (module: string, capability: string) => capability === METHODS['spaces.create'] && module === ME }
  const ask = (module: string, root: string | null, params: unknown, given: PartsDoor | null = door()) => {
    const out = answer(module, 'spaces.create', params, { knownModule: (id) => id === ME || id === 'kehikot.other', keep: () => {}, root, divide: given, grants })
    return out.ok ? spacesCreateResult.parse(out.data) : out
  }

  test('the server answers it, and every method the protocol names is answered', () => {
    expect(unanswered()).toEqual([])
    expect(ANSWERED_BY_THE_SERVER as readonly string[]).toContain('spaces.create')
  })

  for (const { name, at } of DEPTHS) {
    test(`${name}: made by the same writer edit_space uses, at that depth, where after says`, () => {
      const dir = project(at)
      editSpaces(dir, { create: { parent: at, name: 'First' } })
      expect(ask(ME, dir, { space: at, name: 'Second' })).toEqual({ outcome: 'changed', space: [...at, 'second'], why: '' })
      expect(ask(ME, dir, { space: at, name: 'Zero', after: null })).toMatchObject({ outcome: 'changed', space: [...at, 'zero'] })
      expect(childrenAt(dir, at)).toEqual(['zero', 'first', 'second'])
    })
  }

  test('a module that did not declare it is refused; a call standing in no project, or a host with no tree to edit, is declined with why', () => {
    const dir = project(['app'])
    expect(ask('kehikot.other', dir, { space: ['app'], name: 'X' })).toMatchObject({ ok: false })
    expect(ask(ME, null, { space: [], name: 'X' })).toMatchObject({ outcome: 'declined' })
    expect(ask(ME, dir, { space: ['app'], name: 'X' }, null)).toMatchObject({ outcome: 'declined' })
    expect(ask(ME, dir, { space: ['nope'], name: 'X' })).toMatchObject({ outcome: 'declined' })
    expect(childrenAt(dir, ['app'])).toEqual([])
  })
})
