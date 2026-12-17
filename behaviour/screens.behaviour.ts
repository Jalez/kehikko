import { and, feature, given, then, when } from './dsl.ts'
import { screens, type Screens } from './harness/page.ts'
import { AT_EVERY_DEPTH, STARTING_TREE, makeStartingTree } from './harness/world.ts'

/* Root uses a kehikko chosen for it, so every example names the kehikko it expects. */
const PLACES = AT_EVERY_DEPTH.map((place) => ({ ...place, kehikko: place.depth ? place.name : 'Overview' }))

feature(
  'Going from space to space',
  {
    file: import.meta.path,
    about: ['The space picker takes me to any space, at any depth, and Root. Going into a space shows that space’s own kehikko.'],
    tier: 'screens',
    world: screens,
  },
  ({ outline }) => {
    outline('Going to a space with the space picker shows its own kehikko', { covers: ['UC-SPACE-2', 'UC-KEH-1'] }, PLACES, ({ path, name, space, kehikko }) => [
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
      when<Screens>('I go to <space> with the space picker', (w) => w.picker.go(path, name)),
      then<Screens>('the bar says I am in <space>', (w) => w.bar.saysSpace(space)),
      and<Screens>('the kehikko shown is <kehikko>', (w) => w.bar.saysKehikko(kehikko)),
    ])
  },
)
