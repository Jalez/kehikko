/** `features/inbox.feature`: the Inbox remembers what I did with it. */
import { expect } from 'bun:test'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import type { Kehikot } from '../harness/world.ts'

const ALPHA_SAYS = [
  { id: 'colour', state: 'attention' as const, label: 'Pick a colour' },
  { id: 'tests', state: 'done' as const, label: 'Tests pass' },
]

export const inboxSteps = defineSteps<Kehikot>((define) => {
  define('the module Alpha told the Inbox "Pick a colour" (needs me) and "Tests pass" (done)', async (w) => {
    await w.host.addModule('kehikot.alpha', 'Alpha')
    await w.person.inbox().moduleSays('kehikot.alpha', 'Alpha', ALPHA_SAYS)
  })
  define('I see "Tests pass"', (w) => w.person.inbox().see('Tests pass'))
  define('Alpha tells the Inbox the same list again', (w) => w.person.inbox().moduleSays('kehikot.alpha', 'Alpha', ALPHA_SAYS))
  define('"Tests pass" is still seen', async (w) => {
    expect((await w.person.inbox().item('Tests pass')).seen).not.toBeNull()
  })
  define('"Pick a colour" still needs me', async (w) => {
    const item = await w.person.inbox().item('Pick a colour')
    expect(item.state).toBe('attention')
    expect(item.dismissed).toBeNull()
  })

  define('I dismiss "Pick a colour"', (w) => w.person.inbox().dismiss('Pick a colour'))
  define('"Pick a colour" is put away at once', async (w) => {
    expect((await w.person.inbox().item('Pick a colour')).dismissed).not.toBeNull()
  })
  define('"Pick a colour" is still put away', async (w) => {
    expect((await w.person.inbox().item('Pick a colour')).dismissed).not.toBeNull()
  })
})
