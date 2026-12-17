import { expect } from 'bun:test'
import { join } from 'node:path'

import { browserTest } from './browser-gate.ts'

/*
 * The kehikko hazed by a drag out of the bar (`dev/bar-drag-tint.drive.mjs`, with CHECK=1): a press on EVERY control
 * of the bar, and on the first words of whatever it opens, dragged out over the kehikko, leaves no selection or layer
 * over the canvas, during the drag, after the release or after Escape, in WebKit and Chromium.
 */
browserTest('no drag from any control of the bar tints the kehikko, in WebKit and Chromium', () => {
  const root = join(import.meta.dir, '..')
  const run = Bun.spawnSync([process.env.NODE ?? 'node', join(root, 'dev/bar-drag-tint.drive.mjs')], {
    cwd: root,
    env: { ...process.env, BUN: process.execPath, CHECK: '1' },
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: 400_000,
  })
  const out = `${run.stdout.toString()}${run.stderr.toString()}`
  console.log(out)
  expect(out).toContain('no drag from any bar control tinted the kehikko, in WebKit and Chromium')
  expect(run.exitCode).toBe(0)
}, 420_000)
