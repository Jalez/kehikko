import { expect } from 'bun:test'
import { join } from 'node:path'

import { browserTest } from './browser-gate.ts'

/*
 * A page left alone asks close to nothing of its host (`dev/idle-page.drive.mjs`, with CHECK=1): the real page in
 * Chromium on a scratch host with its stand-in modules, a minute untouched, counted from the host's record of
 * traffic. Reads happen on the host's news, never on a clock; polling came back twice after it was fixed (#384,
 * #548), and this is what fails when it does again. It needs Playwright's Chromium.
 */
browserTest('a page left alone asks its host close to nothing, and a conversation turning rereads nothing it did not move', () => {
  const root = join(import.meta.dir, '..')
  const run = Bun.spawnSync([process.env.NODE ?? 'node', join(root, 'dev/idle-page.drive.mjs')], {
    cwd: root,
    env: { ...process.env, BUN: process.execPath, CHECK: '1' },
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: 240_000,
  })
  const out = `${run.stdout.toString()}${run.stderr.toString()}`
  console.log(out)
  expect(out).toContain('the counts were read from the record of traffic, with the page in Chromium')
  expect(run.exitCode).toBe(0)
}, 250_000)
