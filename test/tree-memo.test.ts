import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { BETWEEN_MS, TREE_MEMO_MS, memoTree, readOnce, treeMemoFor, treeWritten } from '../server/base/treeMemo.ts'
import { AskedReads } from '../server/base/settled.ts'

/**
 * #548: every spaces read walked the project's space folders from disk, synchronously; the map's tree, links and
 * states each walked again, and every piece of news re-ran every remembered read.
 */

describe('one walk of the tree for every read of one moment', () => {
  test('reads of one moment of a watched project walk once; a write, or the bound, walks again', () => {
    const before = treeMemoFor.watched
    treeMemoFor.watched = (root) => root === '/p'
    try {
      treeWritten()
      let walks = 0
      const clock = { at: 0 }
      const read = () => memoTree('/p', 'tree\n/p', () => ++walks, () => clock.at)
      for (let n = 0; n < 20; n += 1) read()
      expect(walks).toBe(1)
      treeWritten()
      read()
      expect(walks).toBe(2)
      clock.at += TREE_MEMO_MS
      read()
      expect(walks).toBe(3)
    } finally {
      treeMemoFor.watched = before
    }
  })

  test('#611: a watched project is read once across requests until a write, or the bound; an unwatched one every time', () => {
    const before = treeMemoFor.watched
    treeMemoFor.watched = (root) => root === '/w'
    try {
      treeWritten()
      let reads = 0
      const clock = { at: 0 }
      const read = (root: string) => readOnce(`tree\n${root}`, () => ({ reads: ++reads }), () => clock.at)
      /* Requests one after another, none inside a reading: one read of disk. The `.kehikot` folder is its project's. */
      for (let n = 0; n < 10; n += 1) expect(read('/w')).toEqual({ reads: 1 })
      readOnce('folders\n/w/.kehikot', () => ++reads, () => clock.at)
      readOnce('folders\n/w/.kehikot', () => ++reads, () => clock.at)
      expect(reads).toBe(2)
      /* Each caller gets its own copy. */
      const mine = read('/w') as { reads: number }
      mine.reads = 99
      expect(read('/w')).toEqual({ reads: 1 })
      treeWritten()
      expect(read('/w')).toEqual({ reads: 3 })
      clock.at += BETWEEN_MS
      expect(read('/w')).toEqual({ reads: 4 })
      for (let n = 0; n < 3; n += 1) read('/elsewhere')
      expect(reads).toBe(7)
    } finally {
      treeMemoFor.watched = before
    }
  })

  test('a project nobody watches is read from disk every time: nothing would say a hand edit there', () => {
    let walks = 0
    for (let n = 0; n < 5; n += 1) memoTree('/q', 'tree\n/q', () => ++walks, () => 0)
    expect(walks).toBe(5)
  })

  test('the watcher drops a kept walk on any event it hears, and the server keeps walks only where it watches', () => {
    const content = readFileSync(join(import.meta.dir, '..', 'server', 'projects', 'content.ts'), 'utf8')
    const watcher = content.slice(content.indexOf('watch(dir, { recursive: true }'))
    expect(watcher.slice(0, 300)).toContain('treeWritten()')
    expect(readFileSync(join(import.meta.dir, '..', 'server', 'server.ts'), 'utf8')).toContain('treeMemoFor.watched = (root) => contentWatch.watches(root)')
  })

  test('every writer of what the walk reads says so', () => {
    const at = (...path: string[]) => readFileSync(join(import.meta.dir, '..', ...path), 'utf8')
    const spaces = at('server', 'projects', 'spaces.ts')
    expect(spaces).toContain("memoTree(root, `tree\\n${root}`")
    expect(spaces.slice(spaces.indexOf('function writeFile('), spaces.indexOf('function writeFile(') + 600)).toContain('treeWritten()')
    expect(spaces.slice(spaces.indexOf('function writeText('), spaces.indexOf('function writeText(') + 700)).toContain('treeWritten()')
    const holdings = at('server', 'projects', 'holdings.ts')
    expect(holdings.match(/treeWritten\(\)/g)?.length).toBeGreaterThanOrEqual(5)
    const tree = at('server', 'base', 'hostTree.ts')
    expect(tree.match(/treeWritten\(\)/g)?.length).toBeGreaterThanOrEqual(3)
    expect(at('server', 'projects', 'content.ts')).toContain('treeWritten()')
  })
})

describe('the settled news prints one at a time', () => {
  test('news while a print is made is printed once after it, never answered by the one under way', async () => {
    const reads = new AskedReads()
    let value = 'before'
    let runs = 0
    let release: () => void = () => {}
    let gate: Promise<void> = new Promise((done) => (release = done))
    let started: () => void = () => {}
    reads.read('/p', 'k', () => {
      runs += 1
      const seen = value
      started()
      return gate.then(() => seen)
    })
    runs = 0
    const reading = new Promise<void>((done) => (started = done))
    const first = reads.print('/p')
    await reading
    /* The news came after the first print read. */
    value = 'after'
    const second = reads.print('/p')
    const third = reads.print('/p')
    expect(second).toBe(third)
    release()
    gate = Promise.resolve()
    const [a, b] = await Promise.all([first, second])
    expect(a).not.toBe(b)
    expect(runs).toBe(2)
  })
})
