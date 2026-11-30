import { expect } from 'bun:test'
import { join } from 'node:path'

import { browserTest } from './browser-gate.ts'

/*
 * Adopting an item no space names, pressed in an Inbox module's own page (`dev/adopt.drive.mjs`, on a
 * scratch host with stand-in modules): the dialog stays, shows the agent's conversation and its proposal
 * and adopts with one press; an agent that cannot start says why; one not running is started. It needs
 * Playwright's browsers.
 */
browserTest('adopting stays open, shows the agent and what it proposes, and adopts', () => {
  const root = join(import.meta.dir, '..')
  const run = Bun.spawnSync([process.env.NODE ?? 'node', join(root, 'dev/adopt.drive.mjs')], {
    cwd: root,
    env: { ...process.env, BUN: process.execPath },
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: 340_000,
  })
  const out = `${run.stdout.toString()}${run.stderr.toString()}`
  if (run.exitCode !== 0) console.error(out)
  expect(out).toContain('all good')
  expect(run.exitCode).toBe(0)
}, 350_000)
