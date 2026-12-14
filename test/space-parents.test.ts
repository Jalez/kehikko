import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { familyOf, rooted } from 'kehikot-module-protocol'

import { SPACES_FILE, editSpaces, migrateSpaces, spaceTree } from '../server/projects/spaces.ts'
import { hostPath } from '../server/base/hostData.ts'
import { spacesText } from '../server/mcp/words.ts'
import { heldSaid, holderOf } from '../server/agents/orchestrator/spaceHold.ts'
import type { StartRow } from '../server/agents/agentStarts.ts'
import { levelRows } from '../src/shared/spaces.ts'
import { alsoUnderTargets } from '../src/shared/spaceParents.ts'
import type { HeldNode } from '../src/shared/spaceHeld.ts'

/**
 * A space may belong to more than one parent (Jalez/kehikko#675): one home (folder, worktree, path), listed under
 * others as the same space. Each rule the issue settles, through the one writer and the answers that read it.
 */

const root = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-space-parents-')))
afterAll(() => rmSync(root, { recursive: true, force: true }))

let made = 0
/** A project whose spaces are Web › Login, Mobile and Billing. */
function project(): string {
  const dir = join(root, `p${(made += 1)}`)
  mkdirSync(join(dir, '.kehikot', 'host', 'epics'), { recursive: true })
  const write = (slug: string, body: unknown) => writeFileSync(join(dir, '.kehikot', 'host', 'epics', `${slug}.json`), `${JSON.stringify(body, null, 2)}\n`)
  write('web', { slug: 'web', title: 'Web', parts: [{ id: 'login', name: 'Login' }] })
  write('mobile', { slug: 'mobile', title: 'Mobile', parts: [] })
  write('billing', { slug: 'billing', title: 'Billing', parts: [] })
  migrateSpaces(dir, () => {})
  return dir
}

const nodeIn = (tree: readonly HeldNode[], ids: readonly string[]): HeldNode | undefined => {
  let level = tree
  let node: HeldNode | undefined
  for (const id of ids) {
    node = level.find((one) => one.id === id)
    if (!node) return undefined
    level = node.children
  }
  return node
}

const listed = () => {
  const dir = project()
  const done = editSpaces(dir, { addParent: { path: ['web', 'login'], parent: ['mobile'] } })
  expect(done.outcome).toBe('changed')
  return dir
}

describe('listing a space under another parent', () => {
  test('it is kept once, at its home, with the other parent by id', () => {
    const dir = listed()
    const tree = spaceTree(dir)
    expect(nodeIn(tree, ['web', 'login'])?.alsoUnder).toEqual(['mobile'])
    expect(nodeIn(tree, ['mobile'])?.children).toEqual([])
    expect(readFileSync(hostPath(dir, SPACES_FILE)!, 'utf8').match(/"alsoUnder"/g)).toHaveLength(1)
  })

  test('it shows as a sub-space in both parents, marked', () => {
    const tree = spaceTree(listed())
    expect(levelRows(tree, ['web'])).toEqual([{ ids: ['web', 'login'], name: 'Login', children: 0, above: [], alsoUnder: ['Mobile'] }])
    expect(levelRows(tree, ['mobile'])).toEqual([{ ids: ['web', 'login'], name: 'Login', children: 0, above: [], home: ['Web'] }])
    const text = spacesText(tree)
    expect(text).toContain('- Login [web/login] (also under Mobile)')
    expect(text).toContain('- Login [web/login] (also here; home: Web)')
  })

  test('each parent’s family has it, by its home ids, so wakes and reports go to both', () => {
    const tree = spaceTree(listed())
    for (const parent of [['web'], ['mobile']]) expect(familyOf(rooted(tree), parent)?.children.map((child) => child.ids)).toEqual([['web', 'login']])
  })

  test('either path names it', () => {
    const dir = listed()
    expect(editSpaces(dir, { rename: { path: ['mobile', 'login'], name: 'Sign in' } }).outcome).toBe('changed')
    expect(nodeIn(spaceTree(dir), ['web', 'login'])?.name).toBe('Sign in')
  })

  test('the picker offers only parents the writer would take', () => {
    const tree = spaceTree(listed())
    expect(alsoUnderTargets(tree, ['web', 'login']).map((one) => one.ids.join('/'))).toEqual(['billing'])
    expect(alsoUnderTargets(tree, ['web']).map((one) => one.ids.join('/')).sort()).toEqual(['billing', 'mobile'])
  })
})

describe('removal', () => {
  test('removing it from an extra parent only unlinks it there', () => {
    const dir = listed()
    expect(editSpaces(dir, { removeParent: { path: ['web', 'login'], parent: ['mobile'] } }).outcome).toBe('changed')
    const tree = spaceTree(dir)
    expect(nodeIn(tree, ['web', 'login'])?.alsoUnder).toBeUndefined()
    expect(levelRows(tree, ['mobile'])).toEqual([])
  })

  test('removing it from its home while other parents remain is refused, naming rehome', () => {
    const dir = listed()
    const done = editSpaces(dir, { remove: { path: ['web', 'login'], confirm: true } })
    expect(done.outcome).not.toBe('changed')
    expect(done.why).toContain('rehome')
    expect(nodeIn(spaceTree(dir), ['web', 'login'])?.deleted).toBeUndefined()
  })

  test('rehome makes another parent its home, and the old home a listing', () => {
    const dir = listed()
    expect(editSpaces(dir, { rehome: { path: ['web', 'login'], parent: ['mobile'] } }).outcome).toBe('changed')
    const tree = spaceTree(dir)
    expect(nodeIn(tree, ['web', 'login'])).toBeUndefined()
    expect(nodeIn(tree, ['mobile', 'login'])?.alsoUnder).toEqual(['web'])
    expect(editSpaces(dir, { removeParent: { path: ['mobile', 'login'], parent: ['web'] } }).outcome).toBe('changed')
    expect(editSpaces(dir, { remove: { path: ['mobile', 'login'], confirm: true } }).outcome).toBe('changed')
  })
})

describe('cycles', () => {
  test('a space is never listed under its own descendant, nor moved under a space listed below it', () => {
    const dir = project()
    expect(editSpaces(dir, { addParent: { path: ['web'], parent: ['web', 'login'] } }).outcome).not.toBe('changed')
    expect(editSpaces(dir, { addParent: { path: ['mobile'], parent: ['web', 'login'] } }).outcome).toBe('changed')
    /* Web › Login › (Mobile): listing Web under Mobile would make Web its own ancestor through Login. */
    expect(editSpaces(dir, { addParent: { path: ['web'], parent: ['mobile'] } }).outcome).not.toBe('changed')
    expect(editSpaces(dir, { move: { path: ['web'], parent: ['mobile'] } }).outcome).not.toBe('changed')
  })
})

describe('an old record', () => {
  test('a spaces file written before alsoUnder reads with one parent each', () => {
    const tree = spaceTree(project())
    expect(nodeIn(tree, ['web', 'login'])?.alsoUnder).toBeUndefined()
    expect(levelRows(tree, ['web'])).toEqual([{ ids: ['web', 'login'], name: 'Login', children: 0, above: [] }])
    expect(levelRows(tree, ['mobile'])).toEqual([])
  })
})

describe('one start at a time per space, whichever parent asks', () => {
  const run = (over: Partial<StartRow>): StartRow =>
    ({ id: 7, title: 'Build the login form', agent: { module: 'kehikot.agent', name: 'Agent' }, handle: null, conversation: null, outcome: 'making', space: ['web', 'login'], parent: 1, stopped: null, ...over }) as unknown as StartRow
  test('another parent’s run being made holds the space', () => {
    expect(holderOf([run({})], ['web', 'login'], 2, [])?.id).toBe(7)
  })
  test('the same parent’s own runs never hold it against itself', () => {
    expect(holderOf([run({})], ['web', 'login'], 1, [])).toBeNull()
  })
  test('a started run holds it only while its conversation is live there', () => {
    const started = run({ outcome: 'started', conversation: 'abc' })
    expect(holderOf([started], ['web', 'login'], 2, [])).toBeNull()
    expect(holderOf([started], ['web', 'login'], 2, [{ module: 'kehikot.agent', session: 'abc' }])?.id).toBe(7)
  })
  test('a run elsewhere, failed or stopped holds nothing', () => {
    expect(holderOf([run({ space: ['billing'] })], ['web', 'login'], 2, [])).toBeNull()
    expect(holderOf([run({ outcome: 'failed' })], ['web', 'login'], 2, [])).toBeNull()
    expect(holderOf([run({ stopped: 1 })], ['web', 'login'], 2, [])).toBeNull()
  })
  test('the refusal names who holds it', () => {
    const said = heldSaid('Web › Login', run({}), 'Mobile')
    expect(said).toContain('Web › Login is held by a run Mobile’s conversation started')
    expect(said).toContain('start 7')
  })
})
