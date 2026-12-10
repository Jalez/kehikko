/**
 * What a module's `bun install` runs in `test/module-update-host.test.ts` (its `postinstall`): the
 * one moment an update is held in the middle, after the checkout moved and before the module is
 * started again.
 *
 *     bun probe.ts <out> <module's address> <host's address> <kehikko> [fail|gate:<file>]
 *
 * It writes to `<out>` what is true at that moment: whether the module still answers, and how the
 * host says it. It also has the page say it has the kehikko open, which is when the host starts
 * what is needed and not running: nothing may start the module here. `fail` ends it with code 1;
 * `gate:<file>` holds it until that file is there.
 */
import { existsSync, writeFileSync } from 'node:fs'

import { carryLaunch } from '../../launched.ts'

/* It speaks for the test, as a program and as the page: with the launch, as the suite does (`launched.ts`). */
carryLaunch()

const [out, module, host, kehikko, mode] = process.argv.slice(2)
if (!out || !module || !host || !kehikko) throw new Error('usage: probe.ts <out> <module> <host> <kehikko> [fail|gate:<file>]')

const answers = await fetch(`${module}/.well-known/kehikot-module.json`, { signal: AbortSignal.timeout(1000) }).then((r) => r.ok, () => false)
const read = (path: string) => fetch(`${host}${path}`).then((r) => r.json()) as Promise<any>
const page = { origin: `http://127.0.0.1:${Number(new URL(host).port) + 1}`, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' }
if (kehikko !== '0') await fetch(`${host}/host/open`, { method: 'POST', headers: page, body: JSON.stringify({ page: 'the-page', kehikko: Number(kehikko) }) })
const modules = await read('/host/modules')
const steps = await read('/host/steps')
const updates = await read('/host/updates')
writeFileSync(out, JSON.stringify({ answers, presences: modules.presences, steps, progress: updates.progress }))

if (mode?.startsWith('gate:')) while (!existsSync(mode.slice('gate:'.length))) await Bun.sleep(50)
if (mode === 'fail') {
  console.error('the install broke')
  process.exit(1)
}
