import { expect } from 'bun:test'
import { join } from 'node:path'

import { TIMING } from '../src/host/switching.ts'
import { browserTest } from './browser-gate.ts'

/*
 * Module pages take clicks, typing and the wheel — in WebKit, the desktop
 * app's engine, and in Chromium — after a load, a kehikko switch, a project
 * switch, a header menu press, a resize and a fold.
 *
 * 0.1.54 and 0.1.55 shipped a canvas where they did not: a full-canvas layer
 * over the pages took every click, and every test passed, because no test
 * pressed inside a page the way a hand does. `dev/pages-take-input.drive.mjs`
 * does, with a real pointer and keyboard on a scratch host of its own, and
 * this runs it on bee with the other browser tests, so it is not a probe
 * somebody has to remember. A minute and a half on bee.
 *
 * It needs Playwright's browsers in Playwright's own cache. Missing, it fails
 * and says the command that installs them. It runs on bee only
 * (`dev/bee-browser-tests.sh`; `test/browser-gate.ts`).
 */
browserTest('every module page takes the pointer, the keyboard and the wheel, in WebKit and Chromium', () => {
  const root = join(import.meta.dir, '..')
  const run = Bun.spawnSync([process.env.NODE ?? 'node', join(root, 'dev/pages-take-input.drive.mjs')], {
    cwd: root,
    /* The switch's cap the drive holds the hand-over to: `capMs` itself, spelled once (`src/host/switching.ts`). */
    env: { ...process.env, BUN: process.execPath, SWITCH_CAP_MS: String(TIMING.capMs) },
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: 240_000,
  })
  const out = `${run.stdout.toString()}${run.stderr.toString()}`
  if (run.exitCode !== 0) console.error(out)
  expect(out).toContain('every page took the pointer, the keyboard and the wheel')
  expect(run.exitCode).toBe(0)
}, 250_000)
