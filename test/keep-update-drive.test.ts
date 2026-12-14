import { expect, test } from 'bun:test'
import { join } from 'node:path'

/*
 * A module set to stay running, updated while it runs, then the host relaunched — on a scratch host
 * running the real host code (`dev/keep-update.drive.mjs`, with CHECK=1). The soak beside the
 * lifecycle model (`test/lifecycle-model.test.ts`): the Updates row is read as the page reads it, each
 * offered press is pressed, and the module must end running the installed version from its own
 * folder. Nothing reaches the internet or the person's machine: every location is scratch, every
 * `https://` request goes to a fake GitHub, and git reads a local repository.
 */
test('a kept module updated while it runs, then the host relaunched, is got out by what its row offers', () => {
  const root = join(import.meta.dir, '..')
  const run = Bun.spawnSync([process.execPath, join(root, 'dev/keep-update.drive.mjs')], {
    cwd: root,
    env: { ...process.env, BUN: process.execPath, CHECK: '1' },
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: 240_000,
  })
  const out = `${run.stdout.toString()}${run.stderr.toString()}`
  if (run.exitCode !== 0) console.error(out)
  expect(out).toContain('the kept module came out healthy')
  expect(run.exitCode).toBe(0)
}, 250_000)
