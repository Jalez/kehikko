/**
 * The test process carries the launch (protocol 2.148.0) the way the person's own programs and
 * window do, so a test of anything else talks to a host it spawned as Kehikot would. The rule is
 * `dev/launched.mjs`, shared with the drives; here the secret is the one the host on a port kept in
 * `launchSecretFile(port)` — the suite's scratch folder (`setup.ts`).
 */
import { readFileSync } from 'node:fs'

import { launchSecret, LAUNCH_SECRET_ENV } from 'kehikot-module-protocol/serve'

import { carryLaunch as carry, cookieFor, UNLAUNCHED } from '../dev/launched.mjs'
import { launchSecretFile } from '../server/base/machineDirs.ts'

export { cookieFor, UNLAUNCHED }

/** The secret the host on `port` kept, or null. */
export function keptSecret(port: number): string | null {
  try {
    return launchSecret({ [LAUNCH_SECRET_ENV]: readFileSync(launchSecretFile(port), 'utf8') })
  } catch {
    return null
  }
}

/** Carry the launch on this process's `fetch`, to whichever host a test spawned. */
export function carryLaunch(): void {
  carry(keptSecret)
}
