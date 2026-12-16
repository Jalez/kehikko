import { expect, test } from 'bun:test'
import { join } from 'node:path'

import { getRoutes, KNOWN, SKIPPED } from '../dev/restart-same.drive.mjs'

/*
 * Stale after a restart: nothing the page reads changes because the host restarted on the same folder, as the app
 * restarts it after an update (`dev/restart-same.drive.mjs`, with CHECK=1, on a scratch host).
 */
test('every GET route is read across a restart, or says why not', () => {
  const routes = getRoutes()
  expect(routes.length).toBeGreaterThan(30)
  const stale = [...Object.keys(SKIPPED), ...Object.keys(KNOWN)].filter((route) => !routes.includes(route))
  expect(stale, 'listed, and no longer a GET route: take it out').toEqual([])
})

test('nothing the page reads changes because the host restarted', () => {
  const root = join(import.meta.dir, '..')
  const run = Bun.spawnSync([process.env.NODE ?? 'node', join(root, 'dev/restart-same.drive.mjs')], {
    cwd: root,
    env: { ...process.env, BUN: process.execPath, CHECK: '1' },
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: 240_000,
  })
  const out = `${run.stdout.toString()}${run.stderr.toString()}`
  if (run.exitCode !== 0) console.error(out)
  expect(out).toContain('routes read before and after a restart')
  expect(run.exitCode).toBe(0)
}, 250_000)
