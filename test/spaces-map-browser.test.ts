import { expect } from 'bun:test'
import { join } from 'node:path'

import { browserTest } from './browser-gate.ts'

/*
 * The Spaces Map drawn for real: the bar's Map button, every space folded, a press unfolding one, Esc and M, the
 * space picker's map icon, the side panel beside the map, and Map and flows turned off and on (`dev/spaces-map.drive.mjs`, on a scratch host). On
 * bee only (`dev/bee-browser-tests.sh`).
 */
browserTest('the Spaces Map opens folded, unfolds, closes on Esc, opens on M, and goes with Map and flows off', () => {
  const root = join(import.meta.dir, '..')
  const run = Bun.spawnSync([process.env.NODE ?? 'node', join(root, 'dev/spaces-map.drive.mjs')], {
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
