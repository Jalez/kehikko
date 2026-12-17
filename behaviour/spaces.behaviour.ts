import { expect } from 'bun:test'

import { and, feature, given, then, when } from './dsl.ts'
import { AT_EVERY_DEPTH, BELOW_ROOT, STARTING_TREE, kehikot, type Kehikot } from './harness/world.ts'

feature(
  'Spaces at every depth',
  {
    file: import.meta.path,
    about: [
      'A project holds a tree of spaces to any depth, and every space works the same however deep it is.',
      'The root space holds all of a project’s spaces and is called Root. It is the one exception: it is the project’s own, so it is not renamed, moved or deleted.',
    ],
    world: kehikot,
  },
  ({ scenario, outline }) => {
    const tree = given<Kehikot>(`the project’s spaces are ${STARTING_TREE}`, (w) => w.startingTree())

    outline('I can make a space inside any space', { covers: ['UC-SPACE-1'] }, AT_EVERY_DEPTH, ({ path }) => [
      tree,
      when<Kehikot>('an agent makes a space "Notes" in <space>', (w) => w.agent.must('edit_space', { project: w.host.project, create: { parent: path, name: 'Notes', summary: 'Loose notes while working' } })),
      then<Kehikot>('"Notes" is in the tree directly under <space>', async (w) => {
        expect((await w.node(path)).children.map((one) => one.name)).toContain('Notes')
      }),
    ])

    outline('A new space uses its parent’s kehikko unless one is chosen', { covers: ['UC-KEH-1'] }, AT_EVERY_DEPTH, ({ path }) => [
      tree,
      and<Kehikot>('I count the project’s kehikot', async (w) => {
        w.kept.set('count', (await w.person.kehikot()).length)
      }),
      when<Kehikot>('an agent makes a space "Notes" in <space> without choosing a kehikko', (w) =>
        w.agent.must('edit_space', { project: w.host.project, create: { parent: path, name: 'Notes', summary: 'Loose notes while working' } }),
      ),
      then<Kehikot>('"Notes" uses the kehikko of <space>', async (w) => {
        expect(await w.person.kehikkoOf([...path, 'notes'])).toBe(await w.person.kehikkoOf(path))
      }),
      and<Kehikot>('no kehikko was made', async (w) => {
        expect((await w.person.kehikot()).length).toBe(w.kept.get('count') as number)
      }),
    ])

    outline('A new space asked to have a new empty kehikko gets one named after it', { covers: ['UC-KEH-1'] }, AT_EVERY_DEPTH, ({ path }) => [
      tree,
      when<Kehikot>('an agent makes a space "Notes" in <space> with kehikko: {}', (w) =>
        w.agent.must('edit_space', { project: w.host.project, create: { parent: path, name: 'Notes', summary: 'Loose notes while working', kehikko: {} } }),
      ),
      then<Kehikot>('"Notes" uses a new kehikko called "Notes"', async (w) => {
        expect(await w.person.kehikkoOf([...path, 'notes'])).toBe('Notes')
      }),
    ])

    outline('Whoever makes a space chooses its kehikko', { covers: ['UC-KEH-1'] }, AT_EVERY_DEPTH, ({ path }) => [
      tree,
      and<Kehikot>('the project has a kehikko "Review"', (w) => w.person.newKehikko('Review')),
      when<Kehikot>('an agent makes a space "Notes" in <space> with the kehikko "Review"', (w) =>
        w.agent.must('edit_space', { project: w.host.project, create: { parent: path, name: 'Notes', summary: 'Loose notes while working', kehikko: { use: 'Review' } } }),
      ),
      then<Kehikot>('"Notes" uses "Review"', async (w) => {
        expect(await w.person.kehikkoOf([...path, 'notes'])).toBe('Review')
      }),
      and<Kehikot>('no kehikko called "Notes" was made', async (w) => {
        expect((await w.person.kehikot()).map((one) => one.name)).not.toContain('Notes')
      }),
    ])

    outline('I can rename a space', { covers: ['UC-SPACE-1'] }, BELOW_ROOT, ({ path }) => [
      tree,
      when<Kehikot>('an agent renames <space> to "Renamed"', async (w) => {
        w.kept.set('under', (await w.node(path)).children)
        await w.agent.must('edit_space', { project: w.host.project, rename: { path, name: 'Renamed' } })
      }),
      then<Kehikot>('the space is called "Renamed", in the same place, with what was under it', async (w) => {
        const node = await w.node(path)
        expect(node.name).toBe('Renamed')
        expect(node.children).toEqual(w.kept.get('under') as never)
      }),
    ])

    scenario('Root is called Root, and is not renamed, moved or deleted', { covers: ['UC-SPACE-1'] }, [
      tree,
      when<Kehikot>('an agent asks for its place at the project itself', async (w) => {
        await w.agent.must('set_my_place', { project: w.host.project, epic: null })
        w.kept.set('place', await w.agent.must('my_place'))
      }),
      then<Kehikot>('it is told it is in the root space, called Root', (w) => {
        expect(w.kept.get('place')).toContain('the root space, called Root')
      }),
      when<Kehikot>('an agent tries to rename Root, move it or delete it', async (w) => {
        const project = w.host.project
        w.kept.set('answers', [
          await w.agent.call('edit_space', { project, rename: { path: [], name: 'Mine' } }),
          await w.agent.call('edit_space', { project, move: { path: [], parent: ['auth'] } }),
          await w.agent.call('edit_space', { project, remove: { path: [], confirm: true } }),
        ])
      }),
      then<Kehikot>('each is refused', (w) => {
        for (const answer of w.kept.get('answers') as { failed: boolean }[]) expect(answer.failed).toBe(true)
      }),
      and<Kehikot>(`the spaces are still ${STARTING_TREE}`, async (w) => {
        expect((await w.person.spaces()).map((one) => one.name)).toEqual(['Auth', 'Billing'])
        expect((await w.node(['auth', 'login', 'errors'])).name).toBe('Errors')
        expect((await w.node(['billing', 'invoices', 'overdue'])).name).toBe('Overdue')
      }),
    ])

    outline('I can move a space under any space, or up to Root', { covers: ['UC-SPACE-1'] }, AT_EVERY_DEPTH, ({ path }) => [
      tree,
      when<Kehikot>('an agent moves Billing › Invoices under <space>', (w) =>
        w.agent.must('edit_space', { project: w.host.project, move: { path: ['billing', 'invoices'], parent: path } }),
      ),
      then<Kehikot>('Invoices is directly under <space>', async (w) => {
        expect((await w.node(path)).children.map((one) => one.id)).toContain('invoices')
      }),
      and<Kehikot>('Overdue is still under Invoices', async (w) => {
        expect((await w.node([...path, 'invoices'])).children.map((one) => one.name)).toEqual(['Overdue'])
      }),
      and<Kehikot>('Billing no longer holds it', async (w) => {
        expect((await w.node(['billing'])).children).toEqual([])
      }),
    ])

    outline('A space that moves takes its kehikko and its modules with it', { covers: ['UC-SPACE-1', 'UC-KEH-1'] }, AT_EVERY_DEPTH, ({ path }) => [
      tree,
      and<Kehikot>('Billing › Invoices uses the kehikko "Ledger"', async (w) => {
        await w.person.newKehikko('Ledger')
        await w.person.useKehikko(['billing', 'invoices'], 'Ledger')
      }),
      and<Kehikot>('the module Alpha is set up in Invoices to show only red', async (w) => {
        await w.host.addModule('kehikot.alpha', 'Alpha')
        await w.person.setUpContainer(['billing', 'invoices'], 'kehikot.alpha', { colour: 'red' })
      }),
      when<Kehikot>('an agent moves Billing › Invoices under <space>', (w) =>
        w.agent.must('edit_space', { project: w.host.project, move: { path: ['billing', 'invoices'], parent: path } }),
      ),
      then<Kehikot>('Invoices still uses "Ledger"', async (w) => {
        expect(await w.person.kehikkoOf([...path, 'invoices'])).toBe('Ledger')
      }),
      and<Kehikot>('Alpha in Invoices still shows only red', async (w) => {
        expect(await w.person.containerSetUp([...path, 'invoices'], 'kehikot.alpha')).toEqual({ colour: 'red' })
      }),
    ])

    outline('A space cannot move into itself', { covers: ['UC-SPACE-1'] }, BELOW_ROOT, ({ path }) => [
      tree,
      when<Kehikot>('an agent tries to move <space> into itself', async (w) => {
        w.kept.set('answer', await w.agent.call('edit_space', { project: w.host.project, move: { path, parent: path } }))
      }),
      then<Kehikot>('it is refused, saying a space cannot move into itself', (w) => {
        const answer = w.kept.get('answer') as { text: string; failed: boolean }
        expect(answer.failed).toBe(true)
        expect(answer.text).toContain('cannot move into itself')
      }),
      and<Kehikot>('<space> is where it was', async (w) => {
        expect((await w.node(path)).id).toBe(path[path.length - 1]!)
      }),
    ])

    const summaryOf = async (w: Kehikot, path: readonly string[]) => ((await w.node([...path])) as { summary?: string | null }).summary ?? null

    outline('A new space says what it provides, in at most 10 words', { covers: ['UC-SPACE-1'] }, AT_EVERY_DEPTH, ({ path }) => [
      tree,
      when<Kehikot>('an agent makes a space "Notes" in <space> without a summary, and then with one of 11 words', async (w) => {
        const none = await w.agent.call('edit_space', { project: w.host.project, create: { parent: path, name: 'Notes' } })
        const long = await w.agent.call('edit_space', { project: w.host.project, create: { parent: path, name: 'Notes', summary: 'one two three four five six seven eight nine ten eleven' } })
        w.kept.set('answers', [none, long])
      }),
      then<Kehikot>('both are refused, saying a space needs a summary of at most 10 words, and no "Notes" is made', async (w) => {
        const [none, long] = w.kept.get('answers') as { text: string; failed: boolean }[]
        expect(none!.failed).toBe(true)
        expect(none!.text).toContain('A space needs a summary')
        expect(long!.failed).toBe(true)
        expect(long!.text).toContain('at most 10 words; this one has 11')
        expect((await w.node(path)).children.map((one) => one.name)).not.toContain('Notes')
      }),
      when<Kehikot>('it makes "Notes" with the summary "Loose notes while working"', (w) =>
        w.agent.must('edit_space', { project: w.host.project, create: { parent: path, name: 'Notes', summary: 'Loose notes while working' } }),
      ),
      then<Kehikot>('"Notes" says it provides "Loose notes while working"', async (w) => {
        expect(await summaryOf(w, [...path, 'notes'])).toBe('Loose notes while working')
      }),
    ])

    outline('Anyone can change what a space says it provides', { covers: ['UC-SPACE-1'] }, BELOW_ROOT, ({ path }) => [
      tree,
      when<Kehikot>('an agent describes <space> as "Does its part now"', (w) =>
        w.agent.must('edit_space', { project: w.host.project, describe: { path, summary: 'Does its part now' } }),
      ),
      then<Kehikot>('<space> says it provides "Does its part now", and nothing else about it changed', async (w) => {
        expect(await summaryOf(w, path)).toBe('Does its part now')
        expect((await w.node(path)).id).toBe(path[path.length - 1]!)
      }),
    ])
  },
)
