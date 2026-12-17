import { expect } from 'bun:test'
import { join } from 'node:path'

import { browserTest } from './browser-gate.ts'

/*
 * axe's contrast is read on a page whose colours have settled, also when the machine is so loaded that a whole
 * transition passes while axe holds the thread (`dev/axe-still.drive.mjs`, in WebKit and Chromium). A pull request went
 * red on a colour 3% of the way from dark to light. It needs Playwright's browsers.
 */
browserTest('a contrast is judged on the colour a page settles on, never on one in passing, in WebKit and Chromium', () => {
  const root = join(import.meta.dir, '..')
  const run = Bun.spawnSync([process.env.NODE ?? 'node', join(root, 'dev/axe-still.drive.mjs')], {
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
