import { expect } from 'bun:test'
import { join } from 'node:path'

import { browserTest } from './browser-gate.ts'

/*
 * menu-no-layout-shift blames a menu only for what moved once it was there: a header that changed between the press
 * and the menu is not the menu's, and a menu that pushes the header still is (`dev/menu-shift.drive.mjs`, in WebKit
 * and Chromium). Main went red on the first (#893). It needs Playwright's browsers.
 */
browserTest('a menu is blamed only for what moved once it opened, in WebKit and Chromium', () => {
  const root = join(import.meta.dir, '..')
  const run = Bun.spawnSync([process.env.NODE ?? 'node', join(root, 'dev/menu-shift.drive.mjs')], {
    cwd: root,
    env: { ...process.env, KEHIKOT_UI_INVARIANTS: 'off' },
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: 90_000,
  })
  const out = `${run.stdout.toString()}${run.stderr.toString()}`
  console.log(out)
  expect(out).toContain('all good')
  expect(run.exitCode).toBe(0)
}, 100_000)
