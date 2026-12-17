import { expect } from 'bun:test'
import { join } from 'node:path'

import { browserTest } from './browser-gate.ts'

/*
 * "This app's own server is not answering." for a blip (`dev/server-blip.drive.mjs`, with CHECK=1): a module's server
 * restarted under its page is ridden out with no cover, an outage is said, and the page comes back by itself after it, in
 * WebKit and Chromium.
 */
browserTest('a module server restart is ridden out, an outage is said, and the page comes back by itself', () => {
  const root = join(import.meta.dir, '..')
  const run = Bun.spawnSync([process.env.NODE ?? 'node', join(root, 'dev/server-blip.drive.mjs')], {
    cwd: root,
    env: { ...process.env, BUN: process.execPath, CHECK: '1' },
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: 300_000,
  })
  const out = `${run.stdout.toString()}${run.stderr.toString()}`
  console.log(out)
  expect(out).toContain('a blip is ridden out, an outage is said, and the page comes back by itself, in WebKit and Chromium')
  expect(run.exitCode).toBe(0)
}, 320_000)
