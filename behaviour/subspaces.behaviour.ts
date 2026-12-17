import { expect } from 'bun:test'

import { and, feature, given, then, when } from './dsl.ts'
import { Agent } from './harness/screens.ts'
import { AT_EVERY_DEPTH, STARTING_TREE, kehikot, type Kehikot } from './harness/world.ts'

/*
 * A space runs its sub-spaces: one control in its header, Start sub-spaces while it does not, Stop while it does —
 * the same at Root and at every depth. The starts themselves are its conversation's (start_in_space), under my limits.
 */
feature(
  'I start and stop a space running its sub-spaces from its header',
  {
    file: import.meta.path,
    about: [
      'A space with sub-spaces has one control in its header: Start sub-spaces while it is not running them, Stop while it is. There is no separate line saying it runs them, and what it did in them is in my Inbox, each with Take back.',
    ],
    world: kehikot,
  },
  ({ outline }) => {
    outline('Start sub-spaces becomes Stop, and Stop becomes Start sub-spaces', { covers: ['UC-SPACE-3'] }, AT_EVERY_DEPTH, ({ path }) => [
      given<Kehikot>(`the project’s spaces are ${STARTING_TREE}`, (w) => w.startingTree()),
      /* Linked into one chain with the sub-spaces it already has: a roadmap, which is what Start runs (unlinked, the header offers Organize). */
      and<Kehikot>('<space> has a sub-space Next, in one chain with its other sub-spaces', async (w) => {
        const [first, second] = (await w.node(path)).children.map((one) => one.id)
        await w.agent.must('edit_space', { project: w.host.project, create: { parent: [...path], name: 'Next', summary: 'What comes next', ...(first ? { follows: first } : {}), ...(second ? { precedes: second } : {}) } })
      }),
      and<Kehikot>('a conversation of Alpha placed in <space> is live there and acts as its parent', async (w) => {
        await w.host.addModule('kehikot.alpha', 'Alpha')
        const token = `alpha-token-${'x'.repeat(24)}`
        await w.host.placeConversation('kehikot.alpha', token, 'alpha-1', path)
        await w.person.inbox().moduleSays('kehikot.alpha', 'Alpha', [
          { id: 'conversation', state: 'working', label: 'Working', session: 'alpha-1', ...(path.length ? { place: { epic: path[0]!, ...(path.length > 1 ? { parts: [path[1]!] } : {}), space: [...path] } } : {}) },
        ])
        /* Its first parent tool claims the space for it (the one rule of a space's parent conversation). */
        await new Agent(w.host, token).must('read_orchestration')
      }),
      and<Kehikot>('I switched off <space>’s running of its sub-spaces', (w) => w.person.subSpaces(path).switchOff()),
      then<Kehikot>('the header of <space> offers Start sub-spaces', async (w) => {
        expect(await w.person.subSpaces(path).shows()).toEqual({ kind: 'start', can: true })
      }),
      when<Kehikot>('I press Start sub-spaces', async (w) => {
        w.kept.set('said', await w.person.subSpaces(path).pressStart())
      }),
      then<Kehikot>('its conversation is told it may start work in its sub-spaces', (w) => {
        expect(w.kept.get('said')).toBe('Started. Its conversation was told it may start work in its sub-spaces.')
      }),
      and<Kehikot>('the same place in the header is Stop', async (w) => {
        expect(await w.person.subSpaces(path).shows()).toEqual({ kind: 'stop' })
      }),
      when<Kehikot>('I press Stop', (w) => w.person.subSpaces(path).pressStop()),
      then<Kehikot>('the header of <space> offers Start sub-spaces again', async (w) => {
        expect(await w.person.subSpaces(path).shows()).toEqual({ kind: 'start', can: true })
      }),
    ])
  },
)
