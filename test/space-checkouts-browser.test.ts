import { expect } from 'bun:test'
import { join } from 'node:path'

import { browserTest } from './browser-gate.ts'

/*
 * The git checkouts in the space picker (`dev/space-checkouts.drive.mjs`, on a scratch host with a real
 * repository): the list never waits for git and no row moves when the answer comes, at 200 to 900 pixels;
 * the ones in no space are one line at the foot; what git says is text. It needs Playwright's browsers.
 */
browserTest('the space picker shows each space’s checkouts and nothing moves when they come', () => {
  const root = join(import.meta.dir, '..')
  const run = Bun.spawnSync([process.env.NODE ?? 'node', join(root, 'dev/space-checkouts.drive.mjs')], {
    cwd: root,
    env: { ...process.env, BUN: process.execPath },
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: 290_000,
  })
  const out = `${run.stdout.toString()}${run.stderr.toString()}`
  if (run.exitCode !== 0) console.error(out)
  expect(out).toContain('all good')
  expect(run.exitCode).toBe(0)
}, 300_000)
