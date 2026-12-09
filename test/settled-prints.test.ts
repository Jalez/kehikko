import { describe, expect, test } from 'bun:test'

import { AskedReads } from '../server/base/settled.ts'

/**
 * #548: every piece of news re-ran every remembered read, sometimes twice at once. Prints of a project are made one
 * at a time. (The walk of the tree these reads made is the store of the tree now: `test/space-store.test.ts`.)
 */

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
