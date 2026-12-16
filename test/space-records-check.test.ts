import { expect, test } from 'bun:test'

import { problems } from '../dev/space-records-check.ts'

/* Every reader of the epic files is listed with why the FILE, not the tree of spaces, is what it means (`dev/space-records-check.ts`). */
test('no new reader of the epic files where the tree of spaces is meant', () => {
  expect(problems()).toEqual([])
})
