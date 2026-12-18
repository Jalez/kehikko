/**
 * Whether the module protocol this host SAYS it has is the one it is built with.
 *
 *   bun dev/protocol-said.ts   # exits 1 with the reason when they differ
 *
 * The host says `PACKAGE_VERSION` (from `kehikot-module-protocol`) as its protocol: to modules, in the Updates menu,
 * and to `meetsProtocol` / `fitOf` when it decides what it can run. Kehikot 0.28.2 was built from a host pinning
 * protocol 2.202.0, yet said 2.197: the package's own constant had not been bumped since 2.197.0 (protocol #288 deleted
 * the test that held it), and the Updates menu read "needs Kehikot 0.28.2 or later (you have 0.28.2)". Three things
 * have to agree, and each can drift on its own:
 *
 * - `pinned`: the version `package.json` pins (`#vX.Y.Z`), what this host is meant to have;
 * - `installed`: the `package.json` of the copy in `node_modules`, what `bun install` put there (a stale install);
 * - `said`: `PACKAGE_VERSION` in that copy, what the host will say.
 *
 * `build:sidecar` refuses to build when they differ, so a release built from them fails; the behaviour suite holds
 * the running host to the same (`behaviour/features/protocol.feature`).
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

import { PACKAGE_VERSION } from 'kehikot-module-protocol'

import { protocolPin } from '../server/modules/moduleReleases.ts'

const ROOT = join(import.meta.dir, '..')

export interface ProtocolFacts {
  pinned: string | null
  installed: string | null
  said: string
}

/** What this checkout pins, has installed and says. */
export function protocolFacts(root = ROOT): ProtocolFacts {
  const pinned = protocolPin(readFileSync(join(root, 'package.json'), 'utf8'))
  let installed: string | null = null
  try {
    const at = createRequire(join(root, 'package.json')).resolve('kehikot-module-protocol/package.json')
    installed = (JSON.parse(readFileSync(at, 'utf8')) as { version?: unknown }).version as string
  } catch {
    installed = null
  }
  return { pinned, installed: typeof installed === 'string' ? installed : null, said: PACKAGE_VERSION }
}

/** Why the protocol this host says is not the one it is built with, or null when all three agree. */
export function protocolSaidWrongly(facts: ProtocolFacts): string | null {
  if (facts.pinned === null) return 'package.json pins no kehikot-module-protocol version (#vX.Y.Z)'
  if (facts.installed !== facts.pinned) return `package.json pins protocol ${facts.pinned}, but node_modules has ${facts.installed ?? 'none'}: run bun install`
  if (facts.said !== facts.pinned) return `protocol ${facts.pinned} is installed, but its PACKAGE_VERSION says ${facts.said}, so this host would say module protocol ${facts.said}: pin a protocol release whose PACKAGE_VERSION is its own version`
  return null
}

if (import.meta.main) {
  const wrong = protocolSaidWrongly(protocolFacts())
  if (wrong) {
    console.error(`protocol-said: ${wrong}`)
    process.exit(1)
  }
  console.log(`protocol-said: ${PACKAGE_VERSION}`)
}
