import { expect } from 'bun:test'

import { and, feature, given, then, when } from './dsl.ts'
import { kehikot, type Kehikot } from './harness/world.ts'

const ALPHA_SAYS = [
  { id: 'colour', state: 'attention' as const, label: 'Pick a colour' },
  { id: 'tests', state: 'done' as const, label: 'Tests pass' },
]

feature(
  'The Inbox remembers what I did with it',
  {
    file: import.meta.path,
    about: [
      'The Inbox is one record of what modules need, are doing and have said. What I have seen stays seen and what I dismissed stays away — across restarts, and when a module says the same thing again.',
    ],
    world: kehikot,
  },
  ({ scenario }) => {
    const alpha = given<Kehikot>('the module Alpha told the Inbox "Pick a colour" (needs me) and "Tests pass" (done)', async (w) => {
      await w.host.addModule('kehikot.alpha', 'Alpha')
      await w.person.inbox().moduleSays('kehikot.alpha', 'Alpha', ALPHA_SAYS)
    })

    scenario('A finished item I have seen stays seen after a restart', { covers: ['UC-INBOX-1'] }, [
      alpha,
      when<Kehikot>('I see "Tests pass"', (w) => w.person.inbox().see('Tests pass')),
      and<Kehikot>('the app restarts', (w) => w.host.restart()),
      and<Kehikot>('Alpha tells the Inbox the same list again', (w) => w.person.inbox().moduleSays('kehikot.alpha', 'Alpha', ALPHA_SAYS)),
      then<Kehikot>('"Tests pass" is still seen', async (w) => {
        expect((await w.person.inbox().item('Tests pass')).seen).not.toBeNull()
      }),
      and<Kehikot>('"Pick a colour" still needs me', async (w) => {
        const item = await w.person.inbox().item('Pick a colour')
        expect(item.state).toBe('attention')
        expect(item.dismissed).toBeNull()
      }),
    ])

    scenario('An item I dismiss leaves at once and stays away after a restart', { covers: ['UC-INBOX-1'] }, [
      alpha,
      when<Kehikot>('I dismiss "Pick a colour"', (w) => w.person.inbox().dismiss('Pick a colour')),
      then<Kehikot>('"Pick a colour" is put away at once', async (w) => {
        expect((await w.person.inbox().item('Pick a colour')).dismissed).not.toBeNull()
      }),
      when<Kehikot>('the app restarts', (w) => w.host.restart()),
      and<Kehikot>('Alpha tells the Inbox the same list again', (w) => w.person.inbox().moduleSays('kehikot.alpha', 'Alpha', ALPHA_SAYS)),
      then<Kehikot>('"Pick a colour" is still put away', async (w) => {
        expect((await w.person.inbox().item('Pick a colour')).dismissed).not.toBeNull()
      }),
    ])
  },
)
