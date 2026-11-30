import { expect } from 'bun:test'
import { join } from 'node:path'

import { browserTest } from './browser-gate.ts'

/*
 * A module has an agent started through the host, pressed in its own page (`dev/service-calls.drive.mjs`, on
 * a scratch host with stand-in modules): the host's dialog every time, at every width, by the keyboard; the
 * conversation started once; and a conversation's own start, within the person's rule. It needs
 * Playwright's browsers.
 */
browserTest('a module asks to have an agent started, and the host’s dialog decides', () => {
  const root = join(import.meta.dir, '..')
  const run = Bun.spawnSync([process.env.NODE ?? 'node', join(root, 'dev/service-calls.drive.mjs')], {
    cwd: root,
    env: { ...process.env, BUN: process.execPath },
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: 340_000,
  })
  const out = `${run.stdout.toString()}${run.stderr.toString()}`
  /* The pictures go through a run's output: a run's own files are removed when it passes. */
  if (run.exitCode !== 0 || process.env.SHOTS_PRINT === '1') console.log(out)
  expect(out).toContain('all good')
  expect(run.exitCode).toBe(0)
}, 350_000)
