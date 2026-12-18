/** `features/delete.feature`: deleting a space can be undone. */
import { expect } from 'bun:test'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import { nodeAt, type Path } from '../harness/screens.ts'
import { BELOW_ROOT, type Kehikot } from '../harness/world.ts'
import { atEach, named } from './places.ts'

/** The places a deleting agent is said to delete: below Root, and Billing. */
const DELETED = [...BELOW_ROOT, { space: 'Billing', path: ['billing'] as Path }]

export const deleteSteps = defineSteps<Kehikot>((define) => {
  atEach(define, 'an agent deletes <space>, the person having said so', DELETED, (w, { path }) => w.agent.must('edit_space', { project: w.host.project, remove: { path, confirm: true } }))

  atEach(define, 'an agent asks to delete <space> without confirming', BELOW_ROOT, async (w, { path }) => {
    w.kept.set('answer', await w.agent.must('edit_space', { project: w.host.project, remove: { path } }))
  })
  atEach(define, 'it is told what is filed under <space>, and to ask again with confirm', BELOW_ROOT, (w, { name }) => {
    const answer = w.kept.get('answer') as string
    expect(answer).toContain(`Filed under ${name}:`)
    expect(answer).toContain('confirm: true')
  })
  atEach(define, '<space> is still in the tree, and nothing is under Deleted', BELOW_ROOT, async (w, { path }) => {
    expect(nodeAt(await w.person.spaces(), path)).not.toBeNull()
    expect(await w.person.deleted()).toEqual([])
  })

  atEach(define, '<space> is not in the tree', BELOW_ROOT, async (w, { path }) => {
    expect(nodeAt(await w.person.spaces(), path)).toBeNull()
  })
  atEach(define, '<space> is under Deleted', BELOW_ROOT, async (w, { path }) => {
    expect((await w.person.deleted()).map((one) => one.path)).toEqual([[...path]])
  })

  atEach(define, '<space> uses its own kehikko', BELOW_ROOT, async (w, { path, name }) => {
    w.kept.set('kehikko', await w.person.kehikkoOf(path))
    expect(w.kept.get('kehikko')).toBe(name)
  })
  atEach(define, 'I press Restore on <space> under Deleted', BELOW_ROOT, (w, { path }) => w.person.restore(path))
  atEach(define, '<space> is back where it was, with the spaces that were under it', BELOW_ROOT, async (w, { path, name }) => {
    const node = await w.node(path)
    expect(node.name).toBe(name)
    if (path.length === 1) expect((await w.node([...path, 'login', 'errors'])).name).toBe('Errors')
  })
  define('it still uses its own kehikko', async (w) => {
    expect(await w.person.kehikkoOf(named<{ path: Path }>(w).path)).toBe(w.kept.get('kehikko') as string)
  })
  define('nothing is under Deleted', async (w) => {
    expect(await w.person.deleted()).toEqual([])
  })

  define('an agent deletes Auth › Login › Errors, and then Auth › Login', async (w) => {
    await w.agent.must('edit_space', { project: w.host.project, remove: { path: ['auth', 'login', 'errors'], confirm: true } })
    await w.agent.must('edit_space', { project: w.host.project, remove: { path: ['auth', 'login'], confirm: true } })
  })
  define('I press Restore on Errors', (w) => w.person.restore(['auth', 'login', 'errors']))
  define('Errors is directly under Root', async (w) => {
    expect((await w.person.spaces()).map((one) => one.name)).toContain('Errors')
  })
  define('Login is still under Deleted', async (w) => {
    expect((await w.person.deleted()).map((one) => one.name)).toEqual(['Login'])
  })

  define('a request from anywhere but my page asks to restore Billing, or to delete it for good', async (w) => {
    const project = (await w.person.project()).id
    w.kept.set('asked', [await w.stranger.post('/host/spaces/restore', { project, path: ['billing'] }), await w.stranger.post('/host/spaces/purge', { project, path: ['billing'] })])
  })
  define('both are refused', (w) => {
    for (const one of w.kept.get('asked') as { status: number }[]) expect(one.status).toBe(403)
  })
  define('Billing is still under Deleted', async (w) => {
    expect((await w.person.deleted()).map((one) => one.name)).toEqual(['Billing'])
  })
})
