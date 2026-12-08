import { and, feature, given, then, when } from './dsl.ts'
import { screens, type Screens } from './harness/page.ts'
import { STARTING_TREE, makeStartingTree } from './harness/world.ts'

/* Root uses a kehikko chosen for it, so every example names the kehikko it expects. */
const PLACES = [
  { space: 'Root', path: [] as string[], kehikko: 'Overview' },
  { space: 'Auth', path: ['auth'], kehikko: 'Auth' },
  { space: 'Auth › Login › Errors', path: ['auth', 'login', 'errors'], kehikko: 'Errors' },
] as const

feature(
  'Going from space to space',
  {
    file: import.meta.path,
    about: ['The space picker takes me to any space, at any depth, and Root. Going into a space shows that space’s own kehikko.'],
    tier: 'screens',
    world: screens,
  },
  ({ outline }) => {
    outline('Going to a space with the space picker shows its own kehikko', PLACES, ({ path, space, kehikko }) => [
      given<Screens>(`the project’s spaces are ${STARTING_TREE}`, (w) => makeStartingTree(w.agent, w.host.project)),
      and<Screens>('Root uses the kehikko "Overview"', async (w) => {
        await w.person.newKehikko('Overview')
        await w.person.useKehikko([], 'Overview')
      }),
      and<Screens>('I am looking at Billing', async (w) => {
        await w.lookingAt(['billing'])
        await w.openPage()
        await w.bar.saysSpace('Billing')
      }),
      when<Screens>('I go to <space> with the space picker', (w) => w.picker.go(path, space.split('›').pop()!.trim())),
      then<Screens>('the bar says I am in <space>', (w) => w.bar.saysSpace(space)),
      and<Screens>('the kehikko shown is <kehikko>', (w) => w.bar.saysKehikko(kehikko)),
    ])
  },
)
