/**
 * `features/subspaces.feature`: a space runs its sub-spaces. One control in its header, Start sub-spaces while it
 * does not, Stop while it does — the same at Root and at every depth. The starts themselves are its conversation's
 * (start_in_space), under my limits.
 */
import { expect } from 'bun:test'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import { Agent, type Path } from '../harness/screens.ts'
import { AT_EVERY_DEPTH, type Kehikot } from '../harness/world.ts'
import { atEach, named } from './places.ts'

const pathOf = (w: Kehikot): Path => named<{ path: Path }>(w).path

export const subspacesSteps = defineSteps<Kehikot>((define) => {
  /* Linked into one chain with the sub-spaces it already has: a roadmap, which is what Start runs (unlinked, the header offers Organize). */
  atEach(define, '<space> has a sub-space Next, in one chain with its other sub-spaces', AT_EVERY_DEPTH, async (w, { path }) => {
    const [first, second] = (await w.node(path)).children.map((one) => one.id)
    await w.agent.must('edit_space', { project: w.host.project, create: { parent: [...path], name: 'Next', summary: 'What comes next', ...(first ? { follows: first } : {}), ...(second ? { precedes: second } : {}) } })
  })
  atEach(define, 'a conversation of Alpha placed in <space> is live there and acts as its parent', AT_EVERY_DEPTH, async (w, { path }) => {
    await w.host.addModule('kehikot.alpha', 'Alpha')
    const token = `alpha-token-${'x'.repeat(24)}`
    await w.host.placeConversation('kehikot.alpha', token, 'alpha-1', path)
    // Root is an explicit placement. An activity without a place cannot identify a live parent.
    const place = path.length
      ? { space: [...path], epic: path[0]!, ...(path.length > 1 ? { parts: [path[1]!] } : {}) }
      : { space: [] satisfies [] }
    await w.person.inbox().moduleSays('kehikot.alpha', 'Alpha', [
      { id: 'conversation', state: 'working', label: 'Working', session: 'alpha-1', place },
    ])
    /* Its first parent tool claims the space for it (the one rule of a space's parent conversation). */
    await new Agent(w.host, token).must('read_orchestration')
  })
  atEach(define, 'I switched off <space>’s running of its sub-spaces', AT_EVERY_DEPTH, (w, { path }) => w.person.subSpaces(path).switchOff())
  atEach(define, 'the header of <space> offers Start sub-spaces', AT_EVERY_DEPTH, async (w, { path }) => {
    expect(await w.person.subSpaces(path).shows()).toEqual({ kind: 'start', can: true })
  })
  define('I press Start sub-spaces', async (w) => {
    w.kept.set('said', await w.person.subSpaces(pathOf(w)).pressStart())
  })
  define('its conversation is told it may start work in its sub-spaces', (w) => {
    expect(w.kept.get('said')).toBe('Started. Its conversation was told it may start work in its sub-spaces.')
  })
  define('the same place in the header is Stop', async (w) => {
    expect(await w.person.subSpaces(pathOf(w)).shows()).toEqual({ kind: 'stop' })
  })
  define('I press Stop', (w) => w.person.subSpaces(pathOf(w)).pressStop())
  atEach(define, 'the header of <space> offers Start sub-spaces again', AT_EVERY_DEPTH, async (w, { path }) => {
    expect(await w.person.subSpaces(path).shows()).toEqual({ kind: 'start', can: true })
  })
})
