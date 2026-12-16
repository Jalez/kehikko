import { expect } from 'bun:test'
import { join } from 'node:path'

import { browserTest } from './browser-gate.ts'

/*
 * The canvas washed in blue (`test/canvas-tint.test.ts`), with the real page in WebKit and Chromium
 * (`dev/canvas-tint.drive.mjs`, with CHECK=1): a drag out of the Pinned menu, a drag across the kehikko and
 * select all leave no selection painted over the canvas, during the gesture or after it.
 */
browserTest('no drag or select-all tints the kehikko, in WebKit and Chromium', () => {
  const root = join(import.meta.dir, '..')
  const run = Bun.spawnSync([process.env.NODE ?? 'node', join(root, 'dev/canvas-tint.drive.mjs')], {
    cwd: root,
    env: { ...process.env, BUN: process.execPath, CHECK: '1' },
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: 170_000,
  })
  const out = `${run.stdout.toString()}${run.stderr.toString()}`
  console.log(out)
  expect(out).toContain('nothing tinted the canvas, in WebKit and Chromium')
  expect(run.exitCode).toBe(0)
}, 180_000)
