import { test } from 'bun:test'

import { BROWSER_TESTS } from './browser-gate.ts'

/* Run by `app-env.test.ts` in a child of its own, with KEHIKOT_BROWSER_TESTS=1 set as the bee runner sets it. */
test('the browser gate, as the preload left it', () => {
  console.log(`browser tests on: ${BROWSER_TESTS}`)
})
