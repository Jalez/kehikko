import { expect, test } from 'bun:test'

/* Run only by `setup-launch-env.test.ts`, as a child of the suite: what its test handed it is still here. */
test('the flag the test gave its child is kept', () => {
  expect(process.env.KEHIKKO_CHILD_FLAG).toBe('1')
})
