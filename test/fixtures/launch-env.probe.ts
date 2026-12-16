import { expect, test } from 'bun:test'
import { join } from 'node:path'

/* Run only by `setup-launch-env.test.ts`, in a child given what a Kehikot shell holds: the preloads must have dropped all of it. */
test('the shell’s launch is not the suite’s', () => {
  const leaked = Object.entries(process.env).filter(([name, value]) => name !== 'PROBE_SECRET_WAS' && (value?.startsWith('inherited-') || value === process.env.PROBE_SECRET_WAS))
  expect(leaked.map(([name]) => name)).toEqual([])
  expect(process.env.KEHIKOT_LAUNCH_SECRET).toBeUndefined()
  expect(process.env.KEHIKKO_LISTEN_PORT).toBeUndefined()
  expect(process.env.KEHIKKO_FRONT_RECORDS).toBeUndefined()
  /* The desktop shell's restart request is a file it watches: a test's host writes a scratch one, never the app's. */
  expect(process.env.KEHIKKO_RESTART_FILE?.startsWith(join(process.env.KEHIKOT_LOGS_DIR ?? '/nowhere', '..'))).toBe(true)
  expect(process.env.KEHIKOT_LAUNCH_REQUIRE).toBe('1')
})
