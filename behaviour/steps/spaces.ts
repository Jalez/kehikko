/** `features/spaces.feature`: spaces at every depth. */
import { expect } from 'bun:test'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import type { Path } from '../harness/screens.ts'
import { AT_EVERY_DEPTH, BELOW_ROOT, STARTING_TREE, type Kehikot } from '../harness/world.ts'
import { atEach, named } from './places.ts'

/** The ids of the place the outline is said at. */
const pathOf = (w: Kehikot): Path => named<{ path: Path }>(w).path

const summaryOf = async (w: Kehikot, path: readonly string[]) => ((await w.node([...path])) as { summary?: string | null }).summary ?? null

export const spacesSteps = defineSteps<Kehikot>((define) => {
  define('an older agent creates Archive and adds Notes with the original space tools', async (w) => {
    const project = w.host.project
    w.kept.set('created', await w.agent.must('create_epic', { project, title: 'Archive', summary: 'Past work' }))
    w.kept.set('added', await w.agent.must('set_parts', { project, epic: 'archive', add: { name: 'Notes', summary: 'Past notes' } }))
  })
  define('Archive contains Notes and both edits appear in the answers', async (w) => {
    expect(w.kept.get('created')).toContain('Archive')
    expect(w.kept.get('added')).toContain('Notes')
    expect(await summaryOf(w, ['archive', 'notes'])).toBe('Past notes')
  })
  atEach(define, 'an agent makes a space "Notes" in <space>', AT_EVERY_DEPTH, (w, { path }) =>
    w.agent.must('edit_space', { project: w.host.project, create: { parent: path, name: 'Notes', summary: 'Loose notes while working' } }),
  )
  atEach(define, '"Notes" is in the tree directly under <space>', AT_EVERY_DEPTH, async (w, { path }) => {
    expect((await w.node(path)).children.map((one) => one.name)).toContain('Notes')
  })

  define('I count the project’s kehikot', async (w) => {
    w.kept.set('count', (await w.person.kehikot()).length)
  })
  atEach(define, 'an agent makes a space "Notes" in <space> without choosing a kehikko', AT_EVERY_DEPTH, (w, { path }) =>
    w.agent.must('edit_space', { project: w.host.project, create: { parent: path, name: 'Notes', summary: 'Loose notes while working' } }),
  )
  atEach(define, '"Notes" uses the kehikko of <space>', AT_EVERY_DEPTH, async (w, { path }) => {
    expect(await w.person.kehikkoOf([...path, 'notes'])).toBe(await w.person.kehikkoOf(path))
  })
  define('no kehikko was made', async (w) => {
    expect((await w.person.kehikot()).length).toBe(w.kept.get('count') as number)
  })

  atEach(define, 'an agent makes a space "Notes" in <space> with kehikko: {}', AT_EVERY_DEPTH, (w, { path }) =>
    w.agent.must('edit_space', { project: w.host.project, create: { parent: path, name: 'Notes', summary: 'Loose notes while working', kehikko: {} } }),
  )
  define('"Notes" uses a new kehikko called "Notes"', async (w) => {
    expect(await w.person.kehikkoOf([...pathOf(w), 'notes'])).toBe('Notes')
  })

  atEach(define, 'an agent makes a space "Notes" in <space> with the kehikko "Review"', AT_EVERY_DEPTH, (w, { path }) =>
    w.agent.must('edit_space', { project: w.host.project, create: { parent: path, name: 'Notes', summary: 'Loose notes while working', kehikko: { use: 'Review' } } }),
  )
  define('"Notes" uses "Review"', async (w) => {
    expect(await w.person.kehikkoOf([...pathOf(w), 'notes'])).toBe('Review')
  })
  define('no kehikko called "Notes" was made', async (w) => {
    expect((await w.person.kehikot()).map((one) => one.name)).not.toContain('Notes')
  })

  atEach(define, 'an agent renames <space> to "Renamed"', BELOW_ROOT, async (w, { path }) => {
    w.kept.set('under', (await w.node(path)).children)
    await w.agent.must('edit_space', { project: w.host.project, rename: { path, name: 'Renamed' } })
  })
  define('the space is called "Renamed", in the same place, with what was under it', async (w) => {
    const node = await w.node(pathOf(w))
    expect(node.name).toBe('Renamed')
    expect(node.children).toEqual(w.kept.get('under') as never)
  })

  define('an agent asks for its place at the project itself', async (w) => {
    await w.agent.must('set_my_place', { project: w.host.project, epic: null })
    w.kept.set('place', await w.agent.must('my_place'))
  })
  define('it is told it is in the root space, called Root', (w) => {
    expect(w.kept.get('place')).toContain('the root space, called Root')
  })
  define('an agent tries to rename Root, move it or delete it', async (w) => {
    const project = w.host.project
    w.kept.set('answers', [
      await w.agent.call('edit_space', { project, rename: { path: [], name: 'Mine' } }),
      await w.agent.call('edit_space', { project, move: { path: [], parent: ['auth'] } }),
      await w.agent.call('edit_space', { project, remove: { path: [], confirm: true } }),
    ])
  })
  define('each is refused', (w) => {
    for (const answer of w.kept.get('answers') as { failed: boolean }[]) expect(answer.failed).toBe(true)
  })
  define(`the spaces are still ${STARTING_TREE}`, async (w) => {
    expect((await w.person.spaces()).map((one) => one.name)).toEqual(['Auth', 'Billing'])
    expect((await w.node(['auth', 'login', 'errors'])).name).toBe('Errors')
    expect((await w.node(['billing', 'invoices', 'overdue'])).name).toBe('Overdue')
  })

  atEach(define, 'an agent moves Billing › Invoices under <space>', AT_EVERY_DEPTH, (w, { path }) =>
    w.agent.must('edit_space', { project: w.host.project, move: { path: ['billing', 'invoices'], parent: path } }),
  )
  atEach(define, 'Invoices is directly under <space>', AT_EVERY_DEPTH, async (w, { path }) => {
    expect((await w.node(path)).children.map((one) => one.id)).toContain('invoices')
  })
  define('Overdue is still under Invoices', async (w) => {
    expect((await w.node([...pathOf(w), 'invoices'])).children.map((one) => one.name)).toEqual(['Overdue'])
  })
  define('Billing no longer holds it', async (w) => {
    expect((await w.node(['billing'])).children).toEqual([])
  })

  define('Billing › Invoices uses the kehikko "Ledger"', async (w) => {
    await w.person.newKehikko('Ledger')
    await w.person.useKehikko(['billing', 'invoices'], 'Ledger')
  })
  define('the module Alpha is set up in Invoices to show only red', async (w) => {
    await w.host.addModule('kehikot.alpha', 'Alpha')
    await w.person.setUpContainer(['billing', 'invoices'], 'kehikot.alpha', { colour: 'red' })
  })
  define('Invoices still uses "Ledger"', async (w) => {
    expect(await w.person.kehikkoOf([...pathOf(w), 'invoices'])).toBe('Ledger')
  })
  define('Alpha in Invoices still shows only red', async (w) => {
    expect(await w.person.containerSetUp([...pathOf(w), 'invoices'], 'kehikot.alpha')).toEqual({ colour: 'red' })
  })

  atEach(define, 'an agent tries to move <space> into itself', BELOW_ROOT, async (w, { path }) => {
    w.kept.set('answer', await w.agent.call('edit_space', { project: w.host.project, move: { path, parent: path } }))
  })
  define('it is refused, saying a space cannot move into itself', (w) => {
    const answer = w.kept.get('answer') as { text: string; failed: boolean }
    expect(answer.failed).toBe(true)
    expect(answer.text).toContain('cannot move into itself')
  })
  atEach(define, '<space> is where it was', BELOW_ROOT, async (w, { path }) => {
    expect((await w.node(path)).id).toBe(path[path.length - 1]!)
  })

  atEach(define, 'an agent makes a space "Notes" in <space> without a summary, and then with one of 11 words', AT_EVERY_DEPTH, async (w, { path }) => {
    const none = await w.agent.call('edit_space', { project: w.host.project, create: { parent: path, name: 'Notes' } })
    const long = await w.agent.call('edit_space', { project: w.host.project, create: { parent: path, name: 'Notes', summary: 'one two three four five six seven eight nine ten eleven' } })
    w.kept.set('answers', [none, long])
  })
  define('both are refused, saying a space needs a summary of at most 10 words, and no "Notes" is made', async (w) => {
    const [none, long] = w.kept.get('answers') as { text: string; failed: boolean }[]
    expect(none!.failed).toBe(true)
    expect(none!.text).toContain('A space needs a summary')
    expect(long!.failed).toBe(true)
    expect(long!.text).toContain('at most 10 words; this one has 11')
    expect((await w.node(pathOf(w))).children.map((one) => one.name)).not.toContain('Notes')
  })
  define('it makes "Notes" with the summary "Loose notes while working"', (w) =>
    w.agent.must('edit_space', { project: w.host.project, create: { parent: pathOf(w), name: 'Notes', summary: 'Loose notes while working' } }),
  )
  define('"Notes" says it provides "Loose notes while working"', async (w) => {
    expect(await summaryOf(w, [...pathOf(w), 'notes'])).toBe('Loose notes while working')
  })

  atEach(define, 'an agent describes <space> as "Does its part now"', BELOW_ROOT, (w, { path }) =>
    w.agent.must('edit_space', { project: w.host.project, describe: { path, summary: 'Does its part now' } }),
  )
  atEach(define, '<space> says it provides "Does its part now", and nothing else about it changed', BELOW_ROOT, async (w, { path }) => {
    expect(await summaryOf(w, path)).toBe('Does its part now')
    expect((await w.node(path)).id).toBe(path[path.length - 1]!)
  })
})
