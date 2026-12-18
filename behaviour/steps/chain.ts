/** `features/chain.feature`: a space's sub-spaces are an ordered chain to done (#579). */
import { expect } from 'bun:test'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import type { Path } from '../harness/screens.ts'
import { AT_EVERY_DEPTH, type Kehikot } from '../harness/world.ts'
import { atEach, named } from './places.ts'

const pathOf = (w: Kehikot): Path => named<{ path: Path }>(w).path

export const chainSteps = defineSteps<Kehikot>((define) => {
  atEach(define, 'a conversation for <space> splits its work into Design, then Build following it', AT_EVERY_DEPTH, async (w, { path }) => {
    await w.agent.must('set_my_place', path.length ? { project: w.host.project, space: path } : { project: w.host.project, epic: null })
    await w.agent.must('edit_space', { project: w.host.project, create: { parent: path, name: 'Design', summary: 'How it looks and works' } })
    w.kept.set('linked', await w.agent.must('edit_space', { project: w.host.project, create: { parent: path, name: 'Build', summary: 'Compiles and packages it', follows: 'design' } }))
  })

  define('Build comes after Design, as an agent’s link I can take back', (w) => {
    const said = String(w.kept.get('linked'))
    expect(said).toContain('comes after')
    expect(said).toContain(`(${[...pathOf(w), 'design'].join('/')})`)
    expect(said).toContain('takes it back')
  })

  atEach(define, 'my_place says which sub-space of <space> is next up — never Build, which waits for Design — and where to read how to structure them', AT_EVERY_DEPTH, async (w, { path }) => {
    const place = String(await w.agent.must('my_place'))
    expect(place).toContain('Next up: ')
    expect(place).toContain('the first sub-space not done whose predecessors are done')
    expect(place).not.toContain(`(${[...path, 'build'].join('/')}) — the first sub-space not done`)
    expect(place).toContain('kehikko-spaces')
  })

  define('the conversation makes Docs without placing it in the chain', async (w) => {
    w.kept.set('docs', await w.agent.must('edit_space', { project: w.host.project, create: { parent: pathOf(w), name: 'Docs', summary: 'Guides for people using it' } }))
  })
  define('it is told Docs is linked to no sibling, with the sibling it would follow', (w) => {
    const said = String(w.kept.get('docs'))
    expect(said).toContain('Sub-spaces not linked to any sibling')
    expect(said).toContain(`(${[...pathOf(w), 'docs'].join('/')}) — after `)
    expect(said).toContain('Leave one unlinked only when it truly depends on none of the others')
  })
})
