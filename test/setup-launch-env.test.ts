import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { mintLaunchSecret } from 'kehikot-module-protocol/serve'

import { INHERITED } from './setup.ts'

/*
 * The suite never depends on the shell it runs in. A session Kehikot started holds `KEHIKOT_LAUNCH_SECRET` (and the
 * app's shell `KEHIKKO_SHELL_LAUNCH`); inherited, every host a test spawned took that secret for its own and fenced its
 * doors against the test, and 29 host-start and launch tests timed out locally while CI, which holds neither, was
 * green. The preload (`test/setup.ts`) clears every one in `INHERITED`: a test run with them set sees none of them,
 * and the desktop's restart file is a scratch one.
 */
test('a suite run from a shell that holds a launch secret does not inherit it', () => {
  const root = join(import.meta.dir, '..')
  const run = Bun.spawnSync([process.execPath, 'test', join(root, 'test/fixtures/launch-env.probe.ts')], {
    cwd: root,
    env: {
      ...process.env,
      ...Object.fromEntries(INHERITED.map((variable) => [variable, `inherited-${variable}`])),
      KEHIKOT_LAUNCH_SECRET: mintLaunchSecret(),
      KEHIKOT_HOST: 'http://127.0.0.1:4170',
      KEHIKOT_ORIGINS: 'http://127.0.0.1:4170',
      KEHIKKO_RESTART_FILE: '/somewhere/the/app/watches',
    },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const out = `${run.stdout.toString()}${run.stderr.toString()}`
  expect(out).toContain('1 pass')
  expect(run.exitCode).toBe(0)
}, 60_000)
