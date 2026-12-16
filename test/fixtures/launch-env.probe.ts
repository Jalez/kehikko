import { expect, test } from 'bun:test'
import { join } from 'node:path'

import { INHERITED } from '../setup.ts'

/* Run only by `setup-launch-env.test.ts`, in a child given every variable a host hands down: the preload must have cleared them. */
test('the shell’s launch is not the suite’s', () => {
  const left = INHERITED.filter((variable) => variable !== 'KEHIKKO_RESTART_FILE' && process.env[variable] !== undefined)
  expect(left).toEqual([])
  /* The desktop shell's restart request is a file it watches: a test's host writes a scratch one, never the app's. */
  expect(process.env.KEHIKKO_RESTART_FILE).not.toBe('/somewhere/the/app/watches')
  expect(process.env.KEHIKKO_RESTART_FILE?.startsWith(join(process.env.KEHIKOT_LOGS_DIR ?? '/nowhere', '..'))).toBe(true)
  expect(process.env.KEHIKOT_LAUNCH_REQUIRE).toBe('1')
})
