import { expect } from 'bun:test'

import { and, feature, given, then, when } from './dsl.ts'
import { BELOW_ROOT, STARTING_TREE, kehikot, type Kehikot } from './harness/world.ts'
import { nodeAt, type Path } from './harness/screens.ts'

feature(
  'Deleting a space can be undone',
  {
    file: import.meta.path,
    about: [
      'Deleting a space marks it deleted: it leaves the tree and the picker and waits under Deleted, with everything filed under it kept, until I restore it with one press.',
      'Only I delete a space for good. An agent asks first and is told what is filed under it.',
    ],
    world: kehikot,
  },
  ({ scenario, outline }) => {
    const tree = given<Kehikot>(`the project’s spaces are ${STARTING_TREE}`, (w) => w.startingTree())
    const deleteIt = (path: Path, space = '<space>') =>
      when<Kehikot>(`an agent deletes ${space}, the person having said so`, (w) => w.agent.must('edit_space', { project: w.host.project, remove: { path, confirm: true } }))

    outline('Deleting a space first says what is filed under it, and changes nothing', { covers: ['UC-SPACE-1'] }, BELOW_ROOT, ({ path, name }) => [
      tree,
      when<Kehikot>('an agent asks to delete <space> without confirming', async (w) => {
        w.kept.set('answer', await w.agent.must('edit_space', { project: w.host.project, remove: { path } }))
      }),
      then<Kehikot>('it is told what is filed under <space>, and to ask again with confirm', (w) => {
        const answer = w.kept.get('answer') as string
        expect(answer).toContain(`Filed under ${name}:`)
        expect(answer).toContain('confirm: true')
      }),
      and<Kehikot>('<space> is still in the tree, and nothing is under Deleted', async (w) => {
        expect(nodeAt(await w.person.spaces(), path)).not.toBeNull()
        expect(await w.person.deleted()).toEqual([])
      }),
    ])

    outline('A deleted space leaves the tree and waits under Deleted', { covers: ['UC-SPACE-1'] }, BELOW_ROOT, ({ path }) => [
      tree,
      deleteIt(path),
      then<Kehikot>('<space> is not in the tree', async (w) => {
        expect(nodeAt(await w.person.spaces(), path)).toBeNull()
      }),
      and<Kehikot>('<space> is under Deleted', async (w) => {
        expect((await w.person.deleted()).map((one) => one.path)).toEqual([[...path]])
      }),
    ])

    outline('I restore a deleted space with one press, back where it was with what was under it', { covers: ['UC-SPACE-1'] }, BELOW_ROOT, ({ path, name }) => [
      tree,
      and<Kehikot>('<space> uses its own kehikko', async (w) => {
        w.kept.set('kehikko', await w.person.kehikkoOf(path))
        expect(w.kept.get('kehikko')).toBe(name)
      }),
      deleteIt(path),
      when<Kehikot>('I press Restore on <space> under Deleted', (w) => w.person.restore(path)),
      then<Kehikot>('<space> is back where it was, with the spaces that were under it', async (w) => {
        const node = await w.node(path)
        expect(node.name).toBe(name)
        if (path.length === 1) expect((await w.node([...path, 'login', 'errors'])).name).toBe('Errors')
      }),
      and<Kehikot>('it still uses its own kehikko', async (w) => {
        expect(await w.person.kehikkoOf(path)).toBe(w.kept.get('kehikko') as string)
      }),
      and<Kehikot>('nothing is under Deleted', async (w) => {
        expect(await w.person.deleted()).toEqual([])
      }),
    ])

    scenario('A deleted space whose parent is gone comes back under Root', { covers: ['UC-SPACE-1'] }, [
      tree,
      when<Kehikot>('an agent deletes Auth › Login › Errors, and then Auth › Login', async (w) => {
        await w.agent.must('edit_space', { project: w.host.project, remove: { path: ['auth', 'login', 'errors'], confirm: true } })
        await w.agent.must('edit_space', { project: w.host.project, remove: { path: ['auth', 'login'], confirm: true } })
      }),
      and<Kehikot>('I press Restore on Errors', (w) => w.person.restore(['auth', 'login', 'errors'])),
      then<Kehikot>('Errors is directly under Root', async (w) => {
        expect((await w.person.spaces()).map((one) => one.name)).toContain('Errors')
      }),
      and<Kehikot>('Login is still under Deleted', async (w) => {
        expect((await w.person.deleted()).map((one) => one.name)).toEqual(['Login'])
      }),
    ])

    scenario('Only my own page restores a deleted space or deletes it for good', { covers: ['UC-SPACE-1'] }, [
      tree,
      deleteIt(['billing'], 'Billing'),
      when<Kehikot>('a request from anywhere but my page asks to restore Billing, or to delete it for good', async (w) => {
        const project = (await w.person.project()).id
        w.kept.set('asked', [await w.stranger.post('/host/spaces/restore', { project, path: ['billing'] }), await w.stranger.post('/host/spaces/purge', { project, path: ['billing'] })])
      }),
      then<Kehikot>('both are refused', (w) => {
        for (const one of w.kept.get('asked') as { status: number }[]) expect(one.status).toBe(403)
      }),
      and<Kehikot>('Billing is still under Deleted', async (w) => {
        expect((await w.person.deleted()).map((one) => one.name)).toEqual(['Billing'])
      }),
    ])
  },
)
