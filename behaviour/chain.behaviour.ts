import { expect } from 'bun:test'

import { feature, given, then, when } from './dsl.ts'
import { AT_EVERY_DEPTH, STARTING_TREE, kehikot, type Kehikot } from './harness/world.ts'

/*
 * Sub-space-driven work (#579): a space splits its work into sub-spaces as an ordered chain to done and hands them out
 * one after another — the same at Root and at every depth.
 */
feature(
  'A space’s sub-spaces are an ordered chain to done',
  {
    file: import.meta.path,
    about: [
      'A space hands work to its sub-spaces whenever it belongs to one; its own conversation plans, splits, hands out, reviews and integrates. The sub-spaces are best an ordered chain: each follows the one before, and the chain is done when its last link is.',
      'An agent places a new sub-space in the chain as it makes it (follows), and I keep or take back that link. Its conversation is told which sub-space is next up, and which are linked to no sibling — a suggestion, never forced.',
    ],
    world: kehikot,
  },
  ({ outline }) => {
    const tree = given<Kehikot>(`the project’s spaces are ${STARTING_TREE}`, (w) => w.startingTree())
    const chain = (path: readonly string[]) =>
      when<Kehikot>('a conversation for <space> splits its work into Design, then Build following it', async (w) => {
        await w.agent.must('set_my_place', path.length ? { project: w.host.project, space: path } : { project: w.host.project, epic: null })
        await w.agent.must('edit_space', { project: w.host.project, create: { parent: path, name: 'Design', summary: 'How it looks and works' } })
        w.kept.set('linked', await w.agent.must('edit_space', { project: w.host.project, create: { parent: path, name: 'Build', summary: 'Compiles and packages it', follows: 'design' } }))
      })

    outline('An agent places a new sub-space after the one it follows', { covers: ['UC-SPACE-3'] }, AT_EVERY_DEPTH, ({ path }) => [
      tree,
      chain(path),
      then<Kehikot>('Build comes after Design, as an agent’s link I can take back', (w) => {
        const said = String(w.kept.get('linked'))
        expect(said).toContain('comes after')
        expect(said).toContain(`(${[...path, 'design'].join('/')})`)
        expect(said).toContain('takes it back')
      }),
    ])

    outline('Its conversation is told which sub-space is next up', { covers: ['UC-SPACE-3'] }, AT_EVERY_DEPTH, ({ path }) => [
      tree,
      chain(path),
      then<Kehikot>('my_place says which sub-space of <space> is next up — never Build, which waits for Design — and where to read how to structure them', async (w) => {
        const place = String(await w.agent.must('my_place'))
        expect(place).toContain('Next up: ')
        expect(place).toContain('the first sub-space not done whose predecessors are done')
        expect(place).not.toContain(`(${[...path, 'build'].join('/')}) — the first sub-space not done`)
        expect(place).toContain('kehikko-spaces')
      }),
    ])

    outline('A sub-space linked to no sibling is said, with where it would fit', { covers: ['UC-SPACE-3'] }, AT_EVERY_DEPTH, ({ path }) => [
      tree,
      chain(path),
      when<Kehikot>('the conversation makes Docs without placing it in the chain', async (w) => {
        w.kept.set('docs', await w.agent.must('edit_space', { project: w.host.project, create: { parent: path, name: 'Docs', summary: 'Guides for people using it' } }))
      }),
      then<Kehikot>('it is told Docs is linked to no sibling, with the sibling it would follow', (w) => {
        const said = String(w.kept.get('docs'))
        expect(said).toContain('Sub-spaces not linked to any sibling')
        expect(said).toContain(`(${[...path, 'docs'].join('/')}) — after `)
        expect(said).toContain('Leave one unlinked only when it truly depends on none of the others')
      }),
    ])
  },
)
