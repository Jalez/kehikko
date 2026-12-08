import { expect } from 'bun:test'

import { feature, given, then, when } from './dsl.ts'
import { STARTING_TREE, kehikot, type Kehikot } from './harness/world.ts'

/*
 * The parent space is the orchestrator: a space's conversation knows its parent and its sub-spaces, at every
 * depth. Root has no parent and works with the person directly.
 */
const FAMILIES = [
  { space: 'Root', path: [] as string[], parent: 'none: it works with the person directly', parentSaid: 'it has no parent and works with the person directly', children: 'Auth and Billing', childrenSaid: ['Auth (auth', 'Billing (billing'] },
  { space: 'Auth', path: ['auth'], parent: 'Root', parentSaid: 'Its parent space: Root, the root space.', children: 'Login', childrenSaid: ['Its sub-spaces: Login (auth/login'] },
  { space: 'Auth › Login › Errors', path: ['auth', 'login', 'errors'], parent: 'Auth › Login', parentSaid: 'Its parent space: Auth › Login (auth/login).', children: 'none', childrenSaid: ['It has no sub-spaces.'] },
] as const

feature(
  'A space knows its parent and its sub-spaces',
  {
    file: import.meta.path,
    about: [
      'A child space reports to its parent space and works through it with me. So every space’s conversation is told its parent, if it has one, and its sub-spaces, if it has any — at every depth.',
    ],
    world: kehikot,
  },
  ({ outline }) => {
    const tree = given<Kehikot>(`the project’s spaces are ${STARTING_TREE}`, (w) => w.startingTree())
    const placed = (path: readonly string[]) =>
      when<Kehikot>('a conversation is for <space> and asks where it is', async (w) => {
        await w.agent.must('set_my_place', path.length ? { project: w.host.project, space: path } : { project: w.host.project, epic: null })
        w.kept.set('place', await w.agent.must('my_place'))
      })

    outline('A conversation in a space is told its parent space', FAMILIES, ({ path, parentSaid }) => [
      tree,
      placed(path),
      then<Kehikot>('it is told its parent is <parent>', (w) => {
        expect(w.kept.get('place')).toContain(parentSaid)
      }),
    ])

    outline('A conversation in a space is told its sub-spaces', FAMILIES, ({ path, childrenSaid }) => [
      tree,
      placed(path),
      then<Kehikot>('it is told its sub-spaces are <children>', (w) => {
        for (const said of childrenSaid) expect(w.kept.get('place')).toContain(said)
      }),
    ])
  },
)
