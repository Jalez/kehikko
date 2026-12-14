/**
 * `bun run check:polling` (protocol 2.179.0): check:polling v2 over this host's `server/` and `src/` and the source of
 * every registered module (`workspace` in `storage-boundary.ts`, as `check:storage` reads them), with the protocol's
 * own rule (`kehikot-module-protocol/check/polling`).
 *
 * Every repeating timer — `setInterval(`, a `setTimeout(` that schedules its own function again, `refetchInterval:` —
 * needs `// kehikot-polling: allow <reason>` on its line or the line above, and one that asks a method the host pushes
 * news of inside it is reported even with one. REPORT-ONLY in this release: it prints every timer and the count, and
 * exits 0 unless the older rule (a news method on a timer with no reason) fails. A later release fails the report too.
 *
 *   bun run check:polling            # this host and every registered module
 *   bun run check:polling --host     # this host only
 */
import { join } from 'node:path'

import { checkPollingSources, saidTimer, sourcesOf, type PollingCheck } from 'kehikot-module-protocol/check/polling'

import { workspace } from './storage-boundary.ts'

const HOST = join(import.meta.dir, '..')

/** This host's own sources: `server/` and `src/`, paths kept relative to the host. */
export function hostSources(): { path: string; text: string }[] {
  return ['server', 'src'].flatMap((dir) => sourcesOf(join(HOST, dir)).map((one) => ({ ...one, path: `${dir}/${one.path}` })))
}

export function checkAll(hostOnly: boolean): PollingCheck[] {
  const checks = [checkPollingSources('kehikko', hostSources())]
  if (hostOnly) return checks
  for (const repo of workspace().repos) {
    if (repo.name === 'kehikko' || repo.name === 'kehikko-protocol') continue
    checks.push(checkPollingSources(repo.name, sourcesOf(repo.dir)))
  }
  return checks
}

if (import.meta.main) {
  const checks = checkAll(process.argv.includes('--host'))
  let failed = false
  let total = 0
  for (const check of checks) {
    for (const failure of check.failures) console.log(`${check.module}: FAILS — ${failure}`)
    if (check.failures.length) failed = true
    if (!check.timers.length) continue
    total += check.timers.length
    console.log(`${check.module}: ${check.timers.length}`)
    for (const timer of check.timers) console.log(`  ${saidTimer(timer)}`)
  }
  console.log(`check:polling v2 (report-only): ${total} repeating timer${total === 1 ? '' : 's'} to answer for, across ${checks.length} repositor${checks.length === 1 ? 'y' : 'ies'}.`)
  process.exit(failed ? 1 : 0)
}
