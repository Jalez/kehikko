import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { mintLaunchSecret } from 'kehikot-module-protocol/serve'

import { SUITE_ENV } from './appEnv.ts'

const withoutSuiteMark = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv => Object.fromEntries(Object.entries(env).filter(([name]) => name !== SUITE_ENV))

/*
 * The suite never depends on the shell it runs in. A session Kehikot started holds that Kehikot's launch secret,
 * address and origins, the port its front passes connections to, the front's record socket and the shell's restart
 * file; inherited, every host a test spawned took them for its own (one listened on the app's port instead of its
 * test's), and 37 host-start and launch tests failed locally while CI, which holds none, was green. The first preload
 * (`test/appEnv.ts`) drops every KEHIKOT_ and KEHIKKO_ variable: a test run with all of them set sees none of them,
 * and the desktop's restart file is a scratch one.
 */
test('a suite run from a shell Kehikot started inherits none of its launch', () => {
  const root = join(import.meta.dir, '..')
  const secret = mintLaunchSecret()
  const shell = {
    KEHIKOT_LAUNCH_SECRET: secret,
    KEHIKKO_SHELL_LAUNCH: 'inherited-1',
    KEHIKOT_HOST: 'inherited-http://127.0.0.1:4170',
    KEHIKOT_ORIGIN: 'inherited-origin',
    KEHIKOT_ORIGINS: 'inherited-origins',
    KEHIKOT_RESTART_REASON: 'inherited-app-update',
    KEHIKOT_RESTART_VERSION: 'inherited-0.16.0',
    KEHIKOT_START_TOKEN: 'inherited-token',
    KEHIKKO_RESTART_FILE: 'inherited-/somewhere/the/app/watches',
    KEHIKKO_APP_VERSION: 'inherited-0.16.0',
    KEHIKKO_LISTEN_PORT: 'inherited-65510',
    KEHIKKO_FRONT_RECORDS: 'inherited-front.sock',
    KEHIKKO_HOST_DIR: 'inherited-dir',
    KEHIKKO_PORT: 'inherited-4170',
    KEHIKKO_API_PORT: 'inherited-4171',
    KEHIKOT_NEXT_YEARS_VARIABLE: 'inherited-new',
  }
  const run = Bun.spawnSync([process.execPath, 'test', join(root, 'test/fixtures/launch-env.probe.ts')], {
    cwd: root,
    /* A shell, not a test's child: the suite's own mark is not in it (`appEnv.ts`). */
    env: { ...withoutSuiteMark(process.env), ...shell, PROBE_SECRET_WAS: secret },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const out = `${run.stdout.toString()}${run.stderr.toString()}`
  if (run.exitCode !== 0) console.error(out)
  expect(out).toContain('1 pass')
  expect(run.exitCode).toBe(0)
}, 60_000)

/* A test that runs `bun test` again in a child hands it what it means it to have, and the child keeps it: dropped
   there, a test that re-runs itself by such a flag (`kehikko-settings-dom.test.tsx`) ran itself again, without end. */
test('a child the suite runs keeps the variables its test gave it', () => {
  const root = join(import.meta.dir, '..')
  const run = Bun.spawnSync([process.execPath, 'test', join(root, 'test/fixtures/child-env.probe.ts')], {
    cwd: root,
    env: { ...process.env, KEHIKKO_CHILD_FLAG: '1' },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const out = `${run.stdout.toString()}${run.stderr.toString()}`
  if (run.exitCode !== 0) console.error(out)
  expect(out).toContain('1 pass')
  expect(run.exitCode).toBe(0)
}, 60_000)
