import { expect } from 'bun:test'

import { and, feature, given, then, when } from './dsl.ts'
import { AT_EVERY_DEPTH, STARTING_TREE, kehikot, type Kehikot } from './harness/world.ts'

feature(
  'One space, one kehikko',
  {
    file: import.meta.path,
    about: [
      'Each space shows one kehikko, its own. I can change which kehikko a space uses; the change is per space and remembered.',
      'A kehikko is only an arrangement. What a module holds in a space belongs to the space, so changing the kehikko loses nothing.',
    ],
    world: kehikot,
  },
  ({ scenario, outline }) => {
    const tree = given<Kehikot>(`the project’s spaces are ${STARTING_TREE}`, (w) => w.startingTree())
    const review = and<Kehikot>('the project has a kehikko "Review"', (w) => w.person.newKehikko('Review'))

    outline('I change which kehikko a space uses, and it stays after a restart', { covers: ['UC-KEH-1'] }, AT_EVERY_DEPTH, ({ path }) => [
      tree,
      review,
      when<Kehikot>('I choose "Review" for <space>', (w) => w.person.useKehikko(path, 'Review')),
      and<Kehikot>('the app restarts', (w) => w.host.restart()),
      then<Kehikot>('<space> uses "Review"', async (w) => {
        expect(await w.person.kehikkoOf(path)).toBe('Review')
      }),
      and<Kehikot>('Billing still uses its own kehikko', async (w) => {
        expect(await w.person.kehikkoOf(['billing'])).toBe('Billing')
      }),
    ])

    scenario('Only I change which kehikko a space uses', { covers: ['UC-KEH-1'] }, [
      tree,
      review,
      when<Kehikot>('a request from anywhere but my page asks for "Review" in Billing', async (w) => {
        const project = (await w.person.project()).id
        const key = (await w.person.kehikot()).find((one) => one.name === 'Review')!.key
        w.kept.set('asked', await w.stranger.post('/host/space-kehikot', { project, space: 'billing', kehikko: key }))
      }),
      then<Kehikot>('it is refused', (w) => {
        expect((w.kept.get('asked') as { status: number }).status).toBe(403)
      }),
      and<Kehikot>('Billing still uses its own kehikko', async (w) => {
        expect(await w.person.kehikkoOf(['billing'])).toBe('Billing')
      }),
    ])

    outline('A module keeps how I set it up in a space when the space changes kehikko', { covers: ['UC-KEH-1'] }, AT_EVERY_DEPTH, ({ path }) => [
      tree,
      review,
      and<Kehikot>('the module Alpha is set up in <space> to show only red', async (w) => {
        await w.host.addModule('kehikot.alpha', 'Alpha')
        await w.person.setUpContainer(path, 'kehikot.alpha', { colour: 'red' })
      }),
      when<Kehikot>('I choose "Review" for <space>', (w) => w.person.useKehikko(path, 'Review')),
      then<Kehikot>('Alpha in <space> still shows only red', async (w) => {
        expect(await w.person.containerSetUp(path, 'kehikot.alpha')).toEqual({ colour: 'red' })
      }),
      and<Kehikot>('Alpha in Billing was never set up', async (w) => {
        expect(await w.person.containerSetUp(['billing'], 'kehikot.alpha')).toBeNull()
      }),
    ])
  },
)
