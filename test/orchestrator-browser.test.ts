import { expect } from 'bun:test'
import { join } from 'node:path'

import { browserTest } from './browser-gate.ts'

/*
 * The project orchestrator's line drawn for real: none until a space is chosen, then the line, its Log, Stop and
 * Resume, and gone with Map and flows off (`dev/orchestrator.drive.mjs`, on a scratch host). On bee only
 * (`dev/bee-browser-tests.sh`).
 */
browserTest('the orchestrator’s line comes with its space, opens its Log, stops and resumes, and goes with Map and flows off', () => {
  const root = join(import.meta.dir, '..')
  const run = Bun.spawnSync([process.env.NODE ?? 'node', join(root, 'dev/orchestrator.drive.mjs')], {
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
