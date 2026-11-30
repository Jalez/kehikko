import { expect } from 'bun:test'
import { join } from 'node:path'

import { browserTest } from './browser-gate.ts'

/*
 * A go from the Inbox, drawn for real: a row, Alt+Shift+N and one into another
 * project, each leaving one Go back mark that says where the person was, which
 * the keyboard reaches and which puts them back there (`dev/go-back.drive.mjs`,
 * on a scratch host). On bee only (`dev/bee-browser-tests.sh`).
 */
browserTest('a go from the Inbox leaves a Go back mark that puts the person back', () => {
  const root = join(import.meta.dir, '..')
  const run = Bun.spawnSync([process.env.NODE ?? 'node', join(root, 'dev/go-back.drive.mjs')], {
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
