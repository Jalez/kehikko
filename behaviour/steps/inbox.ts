/** `features/inbox.feature`: the Inbox remembers what I did with it. */
import { expect } from 'bun:test'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import type { InboxItem } from '../harness/screens.ts'
import type { Kehikot } from '../harness/world.ts'

const ALPHA = 'kehikot.alpha'
const CONVERSATION = 'conversation-1'
const KEY = `inbox-${'7'.repeat(26)}`
const NAME_QUESTION = 'Which name should the parser have?'
/** The decision event an agent module declares (`tell_finished needs-decision`). */
const DECISION = [{ id: 'needs-decision', says: 'Needs a decision', state: 'attention' }]

/** Whether an item still needs the person: `attention`, and not answered in the state it is in now. */
const needsMe = (item: InboxItem): boolean => item.state === 'attention' && item.answered?.entered !== item.entered

/** The "Needs the person" block of what `read_inbox` says, or '' when it has none. */
const needingBlock = (text: string): string => /Needs the person[^\n]*\n((?: {2}.*\n?)*)/.exec(text)?.[1] ?? ''

const ALPHA_SAYS = [
  { id: 'colour', state: 'attention' as const, label: 'Pick a colour' },
  { id: 'tests', state: 'done' as const, label: 'Tests pass' },
]

export const inboxSteps = defineSteps<Kehikot>((define) => {
  define('the module Alpha told the Inbox "Pick a colour" (needs me) and "Tests pass" (done)', async (w) => {
    await w.host.addModule('kehikot.alpha', 'Alpha')
    await w.person.inbox().moduleSays('kehikot.alpha', 'Alpha', ALPHA_SAYS)
  })
  define('I see "Tests pass"', (w) => w.person.inbox().see('Tests pass'))
  define('Alpha tells the Inbox the same list again', (w) => w.person.inbox().moduleSays('kehikot.alpha', 'Alpha', ALPHA_SAYS))
  define('"Tests pass" is still seen', async (w) => {
    expect((await w.person.inbox().item('Tests pass')).seen).not.toBeNull()
  })
  define('"Pick a colour" still needs me', async (w) => {
    const item = await w.person.inbox().item('Pick a colour')
    expect(item.state).toBe('attention')
    expect(item.dismissed).toBeNull()
  })

  define('I dismiss "Pick a colour"', (w) => w.person.inbox().dismiss('Pick a colour'))
  define('"Pick a colour" is put away at once', async (w) => {
    expect((await w.person.inbox().item('Pick a colour')).dismissed).not.toBeNull()
  })
  define('"Pick a colour" is still put away', async (w) => {
    expect((await w.person.inbox().item('Pick a colour')).dismissed).not.toBeNull()
  })

  define(`a conversation of the agent module Alpha asks me "${NAME_QUESTION}"`, async (w) => {
    await w.host.addModule(ALPHA, 'Alpha')
    await w.host.placeConversation(ALPHA, KEY, CONVERSATION, [])
    await w.person.inbox().moduleSays(ALPHA, 'Alpha', [
      { id: CONVERSATION, state: 'attention', label: 'Write the parser', session: CONVERSATION, question: { text: NAME_QUESTION, to: { module: ALPHA, session: CONVERSATION } } },
    ])
    expect(needsMe(await w.person.inbox().item('Write the parser'))).toBe(true)
  })
  define('another conversation answers it with a message', async (w) => {
    await w.agent.must('set_my_place', { project: w.host.project, epic: null })
    await w.agent.must('send_message', { body: 'Call it reader.', to: { session: { module: ALPHA, session: CONVERSATION } } })
  })
  define('the question no longer needs me', async (w) => {
    expect(needsMe(await w.person.inbox().item('Write the parser'))).toBe(false)
  })
  define('an agent reading the Inbox finds it going on, not needing me', async (w) => {
    const read = await w.agent.must('read_inbox', { project: w.host.project, scope: 'everywhere' })
    expect(needingBlock(read)).not.toContain('Write the parser')
    expect(read).toMatch(/Working \(1\):\n {2}.*Write the parser/)
  })

  define('a conversation of the agent module Alpha ends its turn asking me to decide "Push the branch?"', async (w) => {
    await w.host.addModule(ALPHA, 'Alpha', { STANDIN_EVENTS: JSON.stringify(DECISION) })
    await w.host.placeConversation(ALPHA, KEY, CONVERSATION, [])
    /* Its decision event is the one its manifest declares: the host has read it once it lists the module. */
    expect(await w.person.modules()).toContain(ALPHA)
    await w.person.inbox().moduleSays(ALPHA, 'Alpha', [
      { id: 'decision-1', state: 'attention', label: 'Push the branch?', session: CONVERSATION, event: 'needs-decision', since: 1_000, question: { text: 'Push the branch?', to: { module: ALPHA, session: CONVERSATION } } },
    ])
    const asked = await w.person.inbox().item('Push the branch?')
    expect(asked.named?.id).toBe('needs-decision')
    expect(needsMe(asked)).toBe(true)
  })
  define('that conversation later says it finished', (w) =>
    w.person.inbox().moduleSays(ALPHA, 'Alpha', [
      { id: 'decision-1', state: 'attention', label: 'Push the branch?', session: CONVERSATION, event: 'needs-decision', since: 1_000, question: { text: 'Push the branch?', to: { module: ALPHA, session: CONVERSATION } } },
      { id: CONVERSATION, state: 'done', label: 'Pushed the branch', session: CONVERSATION, since: 2_000 },
    ]))
  define('the decision is put away as answered', async (w) => {
    const item = await w.person.inbox().item('Push the branch?')
    expect(item.dismissed).not.toBeNull()
    expect(item.dismissed).toBe(item.entered ?? null)
  })
  define('an agent reading the Inbox finds nothing needing me', async (w) => {
    expect(needingBlock(await w.agent.must('read_inbox', { project: w.host.project, scope: 'everywhere' }))).toBe('')
  })
})
