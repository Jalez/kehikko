/** `features/protocol.feature`: the module protocol Kehikot says it has, and what a refused release says of it. */
import { expect } from 'bun:test'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import { protocolFacts, protocolSaidWrongly } from '../../dev/protocol-said.ts'
import { needsNewerSaid, type ModuleRelease } from '../../src/shared/moduleReleases.ts'
import { needsKehikotSaid, type WorksWith } from '../../src/shared/worksWith.ts'
import type { Kehikot } from '../harness/world.ts'

const TAG = 'v1.28.12'
const WORKS: WorksWith = { kind: 'from', need: '2.202.0', from: '0.28.2', until: null }
const HAVE = { app: '0.28.2', protocol: '2.197.0' }

export const protocolSteps = defineSteps<Kehikot>((define) => {
  define('I ask Kehikot which module protocol it has', async (w) => {
    /* The protocol the page compares a release with (`/host/module-release`, for a module that is not installed). */
    const answer = await w.host.fetch('/host/module-release?id=kehikot.nothing-here')
    expect(answer.status).toBe(200)
    w.kept.set('protocol', ((await answer.json()) as { protocol: string }).protocol)
  })
  define('it says the protocol its package pins, as installed', (w) => {
    const facts = protocolFacts()
    expect(protocolSaidWrongly(facts)).toBeNull()
    expect(w.kept.get('protocol')).toBe(facts.pinned)
  })

  define('Journeys 1.28.12 works with Kehikot 0.28.2 and later, with module protocol 2.202', (w) => {
    const release = { needsNewer: { tag: TAG, protocol: WORKS.need }, works: { [TAG]: WORKS } } as unknown as ModuleRelease
    w.kept.set('release', release)
  })
  define('I have Kehikot 0.28.2, which says module protocol 2.197', (w) => void w.kept.set('have', HAVE))
  define("I read Journeys' line in Updates", (w) => {
    w.kept.set('said', needsNewerSaid(w.kept.get('release') as ModuleRelease, HAVE))
  })
  define('I am told {string}', (w, sentence) => {
    expect(w.kept.get('said')).toBe(String(sentence))
    expect(String(w.kept.get('said'))).not.toContain('(you have 0.28.2)')
  })
  define('an agent is told {string}', (_w, sentence) => {
    expect(needsKehikotSaid('1.28.12', WORKS, HAVE)).toBe(String(sentence))
  })
})
