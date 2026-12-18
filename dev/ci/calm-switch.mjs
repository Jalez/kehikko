/*
 * `dev/calm-switch.drive.mjs` on a scratch host of its own, as CI's drives run it (`dev/ci/drives.mjs`): the drive
 * itself is pointed at a page that is already running, and is never to be pointed at a person's own host.
 *
 *     node dev/ci/calm-switch.mjs [out dir]
 *
 * Boots a scratch host (`dev/scratch-host.mjs`: two projects, Wide and Tall on each), runs the drive against its page
 * with Playwright's own Chromium and the host's launch folder, and stops the host. It passes when the drive does: no
 * container or page moves in sight once a switch back to a kehikko or project already seen is shown.
 */
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'

import { bootHost, HOST, scratch, stop } from '../scratch-host.mjs'

const OUT = process.argv[2] ?? join(process.env.DRIVE_LOGS ?? '/tmp', 'calm-switch')
const page = await bootHost('calm-switch')
const run = spawnSync(process.execPath, [join(HOST, 'dev/calm-switch.drive.mjs'), page, OUT], {
  cwd: HOST,
  env: { ...process.env, PLAYWRIGHT: join(HOST, 'node_modules/playwright-core/index.mjs'), KEHIKOT_LAUNCH_DIR: join(scratch.root, 'launch') },
  stdio: 'inherit',
  timeout: 5 * 60_000,
})
stop()
if (run.status === 0) console.log('\nthe calm switch: every switch back to a place already seen held still')
process.exit(run.status ?? 1)
