import { expect } from 'bun:test'
import { join } from 'node:path'

import { browserTest } from './browser-gate.ts'

/*
 * Going back to a space opens the kehikko last looked at there, drawn for real: the space picker,
 * in one calm switch with nothing moving after it is shown, another project and back, and a reload
 * (`dev/space-kehikot.drive.mjs`, on a scratch host). On bee only (`dev/bee-browser-tests.sh`).
 */
browserTest('going back to a space opens the kehikko last looked at there, in one switch', () => {
  const root = join(import.meta.dir, '..')
  const run = Bun.spawnSync([process.env.NODE ?? 'node', join(root, 'dev/space-kehikot.drive.mjs')], {
    cwd: root,
    env: { ...process.env, BUN: process.execPath },
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: 240_000,
  })
  const out = `${run.stdout.toString()}${run.stderr.toString()}`
  if (process.env.PRINT_SHOTS === '1' || run.exitCode !== 0) console.log(out)
  expect(out).toContain('all good')
  expect(run.exitCode).toBe(0)
}, 250_000)
