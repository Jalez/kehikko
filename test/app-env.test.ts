import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { BROWSER_TESTS } from './browser-gate.ts'
import { APP_ENV_PREFIXES, SUITE_SWITCHES } from './appEnv.ts'

const root = join(import.meta.dir, '..')

/*
 * The suite drops every app variable (`appEnv.ts`), and keeps its own switches. Dropping
 * KEHIKOT_BROWSER_TESTS once skipped every browser test on bee, and the runs passed.
 */
test('every switch the bee runner sets for the suite survives the preload', () => {
  const script = readFileSync(join(root, 'dev/bee-browser-tests.sh'), 'utf8')
  const set = new Set([...script.matchAll(/\b((?:KEHIKOT|KEHIKKO)_[A-Z_]+)=/g)].map((m) => m[1]!))
  const dropped = [...set].filter((name) => APP_ENV_PREFIXES.some((prefix) => name.startsWith(prefix)) && !SUITE_SWITCHES.includes(name))
  expect(dropped, 'set by the runner for the suite, and dropped by the preload').toEqual([])
})

test('a switch the suite reads is kept: KEHIKOT_BROWSER_TESTS reaches the browser gate', () => {
  const probe = Bun.spawnSync([process.execPath, 'test', join(root, 'test/app-env-probe.test.ts')], {
    cwd: root,
    env: { ...process.env, KEHIKKO_TEST_SUITE: '', KEHIKOT_BROWSER_TESTS: '1' },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const out = `${probe.stdout.toString()}${probe.stderr.toString()}`
  expect(out).toContain('browser tests on: true')
  void BROWSER_TESTS
})
