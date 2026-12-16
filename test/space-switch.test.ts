import { expect } from 'bun:test'
import { join } from 'node:path'

import { browserTest } from './browser-gate.ts'

/*
 * A switch of space between two kehikot that share modules is a diff, not a new canvas: no page of a
 * module on both is loaded again, no container of one is mounted again, only what came mounts and only
 * what went unmounts, and a page on both is never faded on the way. Within the ceilings of
 * `dev/perf/space-switch-budget.json`. In Chromium and WebKit, with and without reduced motion
 * (`dev/space-switch.drive.mjs`, CHECK=1). Run on bee and in CI's browser job.
 */
for (const reduced of [false, true]) {
  browserTest(`a space switch keeps the containers and pages of the modules on both kehikot${reduced ? ', reduced motion' : ''}`, () => {
    const root = join(import.meta.dir, '..')
    const run = Bun.spawnSync([process.env.NODE ?? 'node', join(root, 'dev/space-switch.drive.mjs')], {
      cwd: root,
      env: { ...process.env, BUN: process.execPath, CHECK: '1', REDUCED: reduced ? '1' : '0' },
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: 290_000,
    })
    const out = `${run.stdout.toString()}${run.stderr.toString()}`
    console.log(out)
    expect(out).toContain('every check held')
    expect(run.exitCode).toBe(0)
  }, 300_000)
}
