import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { PAGE_ONLY, own, refusal } from '../server/guard.ts'
import { SPACE_FILE, treeHostDir, treeSwitched } from '../server/base/hostTree.ts'
import { Inbox } from '../server/inbox/inbox.ts'
import { TREE_INBOX_MODULE, TREE_OFFER_ID, TREE_OFFER_SAYS, TREE_REFUSED_SAYS, treeOfferDesk } from '../server/inbox/treeOffer.ts'
import { open } from '../server/projects/canvases.ts'
import { addProject, projectById } from '../server/projects/projects.ts'
import { editSpaces, keptTree, migrateSpaces, spaceTree } from '../server/projects/spaces.ts'
import { migrateTree, treeNotices, treeWait } from '../server/projects/treeMigration.ts'
import { copyDiffers, readBackFailure, treeDiffers } from '../server/projects/treeReadBack.ts'
import type { HeldNode } from '../src/shared/spaceHeld.ts'

/**
 * Jalez/kehikko#684: the move to the tree read its staging copy back without Root's record, so the top-level spaces
 * read back by name, and a project whose top-level spaces were in any other order was refused at every start, said
 * only in the log. Root's order is staged and read back like every level's now; a refusal names what differed and
 * raises the project's tree line in the Inbox, with Try again. Scratch projects only.
 */

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'kehikot-tree-order-')))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))
let made = 0
const quiet = () => {}

/** A project in the layout from before the tree whose top-level spaces are NOT alphabetical: mid, beta, alpha. */
function unorderedProject(): string {
  const dir = join(scratch, `p${(made += 1)}`)
  const epics = join(dir, '.kehikot', 'host', 'epics')
  mkdirSync(epics, { recursive: true })
  for (const slug of ['alpha', 'beta', 'mid']) {
    writeFileSync(join(epics, `${slug}.json`), `${JSON.stringify({ slug, title: slug.toUpperCase(), parts: [{ id: 'one', name: 'One' }, { id: 'two', name: 'Two' }] }, null, 2)}\n`)
  }
  writeFileSync(join(dir, '.kehikot', 'host', 'trackers.json'), '{"sources":[]}\n')
  migrateSpaces(dir, quiet, '2026-12-10')
  expect(editSpaces(dir, { move: { path: ['mid'], after: null } })).toMatchObject({ outcome: 'changed' })
  expect(editSpaces(dir, { move: { path: ['beta'], after: 'mid' } })).toMatchObject({ outcome: 'changed' })
  /* And below the top too: two before one. */
  expect(editSpaces(dir, { move: { path: ['alpha', 'two'], after: null } })).toMatchObject({ outcome: 'changed' })
  return dir
}

const ids = (tree: readonly { id: string; children: readonly unknown[] }[]): unknown =>
  tree.map((node) => [node.id, ids(node.children as { id: string; children: readonly unknown[] }[])])

describe('the top-level order reads back', () => {
  test('a project whose top-level spaces are not alphabetical moves, and reads back the same', () => {
    const dir = unorderedProject()
    const before = { tree: ids(spaceTree(dir)), kept: JSON.stringify(keptTree(dir)) }
    expect(keptTree(dir).map((node) => node.id)).toEqual(['mid', 'beta', 'alpha'])

    const said: string[] = []
    expect(migrateTree(dir, (line) => said.push(line), '2026-12-10', 'order').outcome).toBe('moved')
    expect(said.some((line) => line.includes('did not read back'))).toBe(false)
    expect(treeSwitched(dir)).toBe(true)
    expect(ids(spaceTree(dir))).toEqual(before.tree)
    expect(JSON.stringify(keptTree(dir))).toBe(before.kept)
    /* The switch is Root's record that read back: its order as kept, and when. */
    expect(JSON.parse(readFileSync(join(treeHostDir(dir), SPACE_FILE), 'utf8'))).toEqual({ version: 1, migrated: '2026-12-10', order: ['mid', 'beta', 'alpha'] })
    /* The staging copy is gone, and nothing was put aside. */
    expect(existsSync(join(dir, '.kehikot', '.tree-staging-order'))).toBe(false)
    expect(existsSync(join(dir, '.kehikot', '.tree-abandoned-order'))).toBe(false)
    expect(treeWait(dir)).toBeNull()
  })
})

describe('a real mismatch is still refused, and says where', () => {
  const node = (id: string, children: HeldNode[] = [], more: Partial<HeldNode> = {}): HeldNode => ({ id, name: id, children, ...more }) as HeldNode
  const kept = [node('b', [node('x'), node('y')]), node('a')]

  test('the same tree reads back', () => {
    expect(treeDiffers(kept, structuredClone(kept))).toBeNull()
  })

  test('the top level in another order, a level below, a name, a mark', () => {
    expect(treeDiffers(kept, [node('a'), node('b', [node('x'), node('y')])])).toBe('the spaces at the top level are not the same or not in the same order')
    expect(treeDiffers(kept, [node('b', [node('y'), node('x')]), node('a')])).toBe('the spaces under b are not the same or not in the same order')
    expect(treeDiffers(kept, [node('b', [node('x'), node('y', [], { name: 'Why' })]), node('a')])).toBe('the space b/y reads with another name, stamp or mark')
    expect(treeDiffers(kept, [node('b', [node('x'), node('y')]), node('a', [], { deleted: 5 })])).toBe('the space a reads with another name, stamp or mark')
    expect(treeDiffers(kept, [node('b', [node('x')]), node('a')])).toBe('the spaces under b are not the same or not in the same order')
  })

  test('a copied file is named relative to .kehikot, never by its contents', () => {
    const base = join(scratch, 'bytes', '.kehikot')
    const from = join(base, 'host')
    const to = join(base, '.tree-staging-x', 'modules', 'host')
    mkdirSync(join(from, 'reading'), { recursive: true })
    mkdirSync(join(to, 'reading'), { recursive: true })
    writeFileSync(join(from, 'trackers.json'), 'secret-one')
    writeFileSync(join(to, 'trackers.json'), 'secret-one')
    writeFileSync(join(from, 'reading', 'a.json'), 'secret-two')
    writeFileSync(join(to, 'reading', 'a.json'), 'secret-TWO')
    const pairs = [[join(from, 'trackers.json'), join(to, 'trackers.json')], [join(from, 'reading'), join(to, 'reading')]] as const
    expect(copyDiffers(pairs, base)).toBe(join('host', 'reading', 'a.json'))
    const failure = readBackFailure(kept, kept, pairs, base)
    expect(failure).toBe(`a copied file did not read back: ${join('host', 'reading', 'a.json')}`)
    expect(failure).not.toContain('secret')
    /* A tree mismatch is named first. */
    expect(readBackFailure(kept, [node('a'), node('b', [node('x'), node('y')])], pairs, base)).toStartWith('the tree did not read back: the spaces at the top level')
    writeFileSync(join(to, 'reading', 'a.json'), 'secret-two')
    expect(readBackFailure(kept, kept, pairs, base)).toBeNull()
  })
})

describe('a refused move reaches the person', () => {
  /** The host as the server wires it: an Inbox, the tree line's desk, and what the moves say heard by it. */
  function host(dir: string) {
    const db = open(':memory:')
    const inbox = new Inbox(db)
    const offer = treeOfferDesk({ inbox, projectById: (id) => projectById(db, id), changed: () => {}, by: 'Kehikot', log: quiet })
    const added = addProject(db, dir, undefined, false, false)
    if (!added.ok) throw new Error(added.why)
    const project = added.project
    treeNotices.waits = (root) => {
      if (root === dir) offer.say(project)
    }
    const line = () => inbox.entry(project.id, TREE_INBOX_MODULE, TREE_OFFER_ID)
    return { db, offer, project, line }
  }

  test('raised once with the reason, updated by Try again, cleared by a move that succeeds', async () => {
    const dir = unorderedProject()
    const spaces = join(dir, '.kehikot', 'host', 'spaces.json')
    const good = readFileSync(spaces, 'utf8')
    writeFileSync(spaces, 'not json')
    const { db, offer, project, line } = host(dir)
    try {
      /* The start's move: refused, and the line raised with the reason and what to do. */
      const first = migrateTree(dir, quiet)
      expect(first.outcome).toBe('refused')
      expect(treeWait(dir)).toEqual({ kind: 'refused', why: first.why! })
      const raised = line()
      expect(raised?.label).toBe(TREE_REFUSED_SAYS.label)
      expect(raised?.detail).toBe(TREE_REFUSED_SAYS.detail(first.why!))
      expect(raised?.detail).toContain('spaces.json will not read')
      expect(raised?.question?.choices).toEqual([TREE_REFUSED_SAYS.choices.again, TREE_OFFER_SAYS.choices.later])

      /* The next start meets the same refusal: the line is the one there, not raised again. */
      migrateTree(dir, quiet)
      offer.say(project)
      expect(line()?.entered).toBe(raised!.entered)
      expect(line()?.closed).toBeNull()

      /* Try again while it is still broken: refused, the line says the new reason. */
      writeFileSync(spaces, '[]')
      const again = await offer.answer(project.id, TREE_OFFER_ID, TREE_REFUSED_SAYS.choices.again)
      expect(again.ok).toBe(false)
      const now = treeWait(dir)
      expect(now?.kind).toBe('refused')
      expect(line()?.detail).toBe(TREE_REFUSED_SAYS.detail((now as { why: string }).why))
      expect(treeSwitched(dir)).toBe(false)

      /* Fixed: Try again moves it at once, and the line is gone. */
      writeFileSync(spaces, good)
      expect(await offer.answer(project.id, TREE_OFFER_ID, TREE_REFUSED_SAYS.choices.again)).toEqual({ ok: true, said: TREE_REFUSED_SAYS.moved })
      expect(treeSwitched(dir)).toBe(true)
      expect(treeWait(dir)).toBeNull()
      const after = line()
      expect(after === null || after.closed !== null).toBe(true)
    } finally {
      delete treeNotices.waits
      db.close()
    }
  })

  test('a refusal cleared by a later move at start clears the line, and Not now dismisses it for good', async () => {
    const dir = unorderedProject()
    const spaces = join(dir, '.kehikot', 'host', 'spaces.json')
    renameSync(spaces, `${spaces}.good`)
    writeFileSync(spaces, 'not json')
    const { db, offer, project, line } = host(dir)
    try {
      expect(migrateTree(dir, quiet).outcome).toBe('refused')
      expect(await offer.answer(project.id, TREE_OFFER_ID, TREE_OFFER_SAYS.choices.later)).toEqual({ ok: true, said: '' })
      expect(line()?.dismissed).not.toBeNull()
      /* The next start, refused the same way: still dismissed. */
      migrateTree(dir, quiet)
      offer.say(project)
      expect(line()?.dismissed).not.toBeNull()
      /* Fixed by hand, the next start moves it: the line closes. */
      renameSync(`${spaces}.good`, spaces)
      expect(migrateTree(dir, quiet).outcome).toBe('moved')
      const after = line()
      expect(after === null || after.closed !== null).toBe(true)
    } finally {
      delete treeNotices.waits
      db.close()
    }
  })

  test('Try again is the page’s press alone: the answer route refuses a program', () => {
    const PAGE = 'http://127.0.0.1:4181'
    const self = own({}, 4180, [PAGE])
    const json = { 'content-type': 'application/json', 'content-length': '2' }
    const ask = (headers: Record<string, string>) => refusal({ method: 'POST', pathname: '/host/inbox/answer', headers: new Headers({ host: '127.0.0.1:4180', ...headers }) }, self)
    expect(PAGE_ONLY).toContain('/host/inbox/answer')
    expect(ask({ origin: PAGE, ...json })).toBeNull()
    expect(ask({ ...json })?.status).toBe(403)
  })
})
