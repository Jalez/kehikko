import { expect } from 'bun:test'
import { join } from 'node:path'

import { browserTest } from './browser-gate.ts'

/*
 * The module list while a module updates, its update row open under its name, drawn for real at 380, 280
 * and 200 pixels, light and dark: `dev/visual/module-updating.shots.mjs` fails when the row draws anything
 * but one bar, the row's own. The DOM test of the same rule is `test/one-update-bar-dom.test.tsx`. On bee
 * only (`dev/bee-browser-tests.sh`; `test/browser-gate.ts`).
 */
browserTest('a module updating draws one bar in its row', () => {
  const root = join(import.meta.dir, '..')
  const run = Bun.spawnSync([process.env.NODE ?? 'node', join(root, 'dev/visual/module-updating.shots.mjs')], {
    cwd: root,
    env: { ...process.env, ...(process.env.SHOTS ? { SHOTS_DIR: process.env.SHOTS } : {}) },
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: 240_000,
  })
  const out = `${run.stdout.toString()}${run.stderr.toString()}`
  /* The screenshots, as base64, for whoever ran this from afar (`PRINT_SHOTS=1`). */
  if (process.env.PRINT_SHOTS === '1' || run.exitCode !== 0) console.log(out)
  expect(out).toContain('one bar per running update')
  expect(run.exitCode).toBe(0)
}, 250_000)
