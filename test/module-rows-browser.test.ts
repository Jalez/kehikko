import { expect } from 'bun:test'
import { join } from 'node:path'

import { browserTest } from './browser-gate.ts'

/*
 * The module list's rows drawn for real at 380, 280 and 200 pixels, light and dark: an offered update (blue border,
 * Update), a module just updated (green border, its "What's new" badge, nothing under its name) and a plain row.
 * `dev/visual/module-rows.shots.mjs` fails when they do not hold; the DOM tests of the same rules are
 * `test/module-row-update-dom.test.tsx` and `test/module-update-notes-dom.test.tsx`. On bee only
 * (`dev/bee-browser-tests.sh`; `test/browser-gate.ts`).
 */
browserTest('the module rows: blue for an update, green with What’s new when just updated, plain otherwise', () => {
  const root = join(import.meta.dir, '..')
  const run = Bun.spawnSync([process.env.NODE ?? 'node', join(root, 'dev/visual/module-rows.shots.mjs')], {
    cwd: root,
    env: { ...process.env, ...(process.env.SHOTS ? { SHOTS_DIR: process.env.SHOTS } : {}) },
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: 240_000,
  })
  const out = `${run.stdout.toString()}${run.stderr.toString()}`
  /* The screenshots, as base64, for whoever ran this from afar (`PRINT_SHOTS=1`). */
  if (process.env.PRINT_SHOTS === '1' || run.exitCode !== 0) console.log(out)
  expect(out).toContain('the module rows hold')
  expect(run.exitCode).toBe(0)
}, 250_000)
