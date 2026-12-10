import { expect } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { browserTest } from './browser-gate.ts'

/*
 * A page load asks each of the host's page endpoints once, and the host asks no module for its
 * manifest on the page's own reports — read from the host's own record of traffic, as the Monitor
 * reads it, on a scratch host with three stand-in modules (`dev/traffic-counts.drive.mjs`, with
 * CHECK=1: one page, twenty seconds). Monitor once saw `/host/health`, `/host/modules`,
 * `/host/settings`, `/host/onboarding` and `/host/whats-new` asked several times per load, every
 * manifest re-read every few seconds for "the page says what it has open", and `git fetch` on every
 * checkout on every automatic update check. And no read is answered the same more than the watch allows in a
 * minute (`server/base/repeats.ts`): a stand-in reads steps and spaces on every news while another says an
 * agent's activity every second, which is how #548 asked `steps.status` hundreds of times a minute. Forty-five
 * seconds, so a read once a second unchanged goes past the allowance. It needs Playwright's Chromium.
 */
browserTest('a page load asks each page endpoint once, no manifest is fetched for its reports, and no read is answered the same again and again', () => {
  const root = join(import.meta.dir, '..')
  /* The repeat watch runs only on demand: the drive turns it on, or "no repeats" would hold trivially. */
  expect(readFileSync(join(root, 'dev/traffic-counts.drive.mjs'), 'utf8')).toContain("KEHIKOT_WATCH_REPEATS: '1'")
  const run = Bun.spawnSync([process.env.NODE ?? 'node', join(root, 'dev/traffic-counts.drive.mjs')], {
    cwd: root,
    env: { ...process.env, BUN: process.execPath, CHECK: '1', PAGES: '1', DURATION_MS: '45000' },
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: 180_000,
  })
  const out = `${run.stdout.toString()}${run.stderr.toString()}`
  if (run.exitCode !== 0) console.error(out)
  expect(out).toContain('the counts were read from the record of traffic')
  expect(run.exitCode).toBe(0)
}, 190_000)
