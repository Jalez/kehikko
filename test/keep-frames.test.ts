import { expect } from 'bun:test'
import { join } from 'node:path'

import { browserTest } from './browser-gate.ts'

/*
 * A module on both kehikot of a switch keeps its page: the same iframe element, not loaded or fetched
 * again, and never faded out on the way — it moves to its place on the kehikko arriving. A module on
 * only the kehikko left is hidden, one on only the kehikko arriving is shown. In Chromium and WebKit,
 * with and without reduced motion (`dev/keep-frames.drive.mjs`, CHECK=1). Run on bee.
 */
for (const reduced of [false, true]) {
  browserTest(`a switch keeps the pages of the modules on both kehikot${reduced ? ', reduced motion' : ''}`, () => {
    const root = join(import.meta.dir, '..')
    const run = Bun.spawnSync([process.env.NODE ?? 'node', join(root, 'dev/keep-frames.drive.mjs')], {
      cwd: root,
      env: { ...process.env, BUN: process.execPath, CHECK: '1', REDUCED: reduced ? '1' : '0' },
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: 230_000,
    })
    const out = `${run.stdout.toString()}${run.stderr.toString()}`
    console.log(out)
    expect(out).toContain('every check held')
    expect(run.exitCode).toBe(0)
  }, 240_000)
}
