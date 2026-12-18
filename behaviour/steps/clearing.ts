/** `features/inbox.feature`, its scenario of an agent's proposal to clear: the person's one press decides (#1112). */
import { expect } from 'bun:test'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import { Agent, type InboxItem } from '../harness/screens.ts'
import type { Kehikot } from '../harness/world.ts'

/** The place token of the agent that proposes clearing: a conversation an agent module placed in the project. */
const PROPOSER = `proposer-${'4'.repeat(24)}`
const proposer = (w: Kehikot): Agent => new Agent(w.host, PROPOSER)

export const clearingSteps = defineSteps<Kehikot>((define) => {
  define('two modules each left an item in my Inbox, and an agent is placed in the project', async (w) => {
    await w.host.addModule('kehikot.alpha', 'Alpha')
    await w.host.addModule('kehikot.beta', 'Beta')
    await w.host.addModule('kehikot.gamma', 'Gamma')
    await w.host.placeConversation('kehikot.gamma', PROPOSER, 'proposer-1', [])
    await w.person.inbox().moduleSays('kehikot.alpha', 'Alpha', [{ id: 'old-build', state: 'attention', label: 'The old build failed' }])
    await w.person.inbox().moduleSays('kehikot.beta', 'Beta', [{ id: 'reminder', state: 'attention', label: 'A stale reminder' }])
  })
  define('the agent proposes clearing both', async (w) => {
    w.kept.set('proposed', await proposer(w).must('propose_clearing', { ids: ['kehikot.alpha/old-build', 'kehikot.beta/reminder'], why: 'Both were handled in their own conversations.' }))
  })
  define('it is told my one press decides, not a yes in its conversation', (w) => {
    const said = w.kept.get('proposed') as string
    expect(said).toContain('that press is their decision')
    expect(said).toContain('do not ask them to approve it in this conversation')
  })
  define('nothing is cleared yet', async (w) => {
    expect((await w.person.inbox().item('The old build failed')).dismissed).toBeNull()
    expect((await w.person.inbox().item('A stale reminder')).dismissed).toBeNull()
  })
  define('I press Clear them on the proposal', async (w) => {
    const proposal = (await w.person.inbox().items()).find((one) => one.module === 'kehikko.clearing' && one.id.startsWith('proposal:') && one.closed === null)
    if (!proposal) throw new Error('the Inbox holds no open proposal')
    expect(proposal.label).toContain('proposes clearing 2 items')
    w.kept.set('proposal', proposal)
    const pressed = await w.person.inbox().press(proposal.module, proposal.id, 0, proposal.entered!)
    expect(pressed.ok, pressed.why).toBe(true)
  })
  define('both items are put away, and the proposal no longer asks me', async (w) => {
    expect((await w.person.inbox().item('The old build failed')).dismissed).not.toBeNull()
    expect((await w.person.inbox().item('A stale reminder')).dismissed).not.toBeNull()
    expect((await w.person.inbox().items()).some((one) => one.id.startsWith('proposal:') && one.closed === null)).toBe(false)
  })
  define('the agent is told what was cleared', async (w) => {
    const read = await proposer(w).must('read_messages')
    expect(read).toContain('pressed Clear them on your proposal')
    expect(read).toContain('2 items cleared (kehikot.alpha/old-build, kehikot.beta/reminder)')
  })
  define('I press Clear them on it again', async (w) => {
    const proposal = w.kept.get('proposal') as InboxItem
    w.kept.set('again', await w.person.inbox().press(proposal.module, proposal.id, 0, proposal.entered!))
  })
  define('I am told it no longer asks, and nothing changes', async (w) => {
    expect((w.kept.get('again') as { ok: boolean }).ok).toBe(false)
    expect((await w.person.inbox().item('The old build failed')).dismissed).not.toBeNull()
    expect(await proposer(w).must('read_messages')).not.toMatch(/pressed Clear them on your proposal[\s\S]*pressed Clear them on your proposal/)
  })
})
