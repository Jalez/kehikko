import { trackerDecisionSteps } from './trackerDecisions.ts'
import { singleDecisionSteps } from './singleDecision.ts'
import { parentReplySteps } from './parentReplies.ts'
import { captured, type Captured } from '../../src/host/goToIt.ts'
import { planDecisionSteps } from './planDecisions.ts'
/** `features/inbox.feature`: the Inbox remembers what I did with it. */
import { expect } from 'bun:test'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import { addressItem, writeTargets } from '../../server/inbox/writeTo.ts'
import { readOf } from '../../src/host/inboxDoor.ts'
import { applyList, needing, personalEntry, sections, statusOnly, type Entry } from '../../src/shared/inbox.ts'
import { retiredItem, RETIRED_INBOX_MODULE } from '../../server/modules/retired.ts'
import { Agent, type InboxItem } from '../harness/screens.ts'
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

const conversationSteps = defineSteps<Kehikot>((define) => {
  const previous = new WeakMap<Kehikot, Entry[]>()
  define('the Inbox still holds a stalled run and a retired module offer', (w) => {
    const options = { now: 1000, host: true }
    previous.set(w, [
      ...applyList([], 'kehikko.orchestrator', 'Parent', [{ id: 'run:128:stalled', state: 'attention', label: 'No progress' }], options).puts,
      ...applyList([], RETIRED_INBOX_MODULE, 'Modules', [retiredItem(['Alpha'])], options).puts,
    ])
  })
  define('only uninstalling needs me and the stalled run stays visible as status', (w) => {
    const entries = previous.get(w)!
    expect(needing(entries).map((one) => one.id)).toEqual(['retired-installed'])
    expect(sections(entries).working.map((one) => one.id)).toEqual(['run:128:stalled'])
    expect(entries.map(statusOnly)).toEqual([true, false])
    expect(entries.map(personalEntry).map((one) => one.state)).toEqual(['working', 'attention'])
    expect(entries[0]!.state).toBe('attention')
    expect(entries[0]!.dismissed).toBeNull()
  })
  define('the header separates agent questions from personal counts across projects', async () => {
    const run = Bun.spawn([process.execPath, 'behaviour/harness/inboxHeader.tsx'], { stderr: 'pipe' })
    const errors = await new Response(run.stderr).text()
    expect(await run.exited, errors).toBe(0)
  })
  define('the synthetic host routes the {word} opening', async (_world, route) => {
    const run = Bun.spawn([process.execPath, 'behaviour/harness/inboxHandoff.tsx', String(route)], { stderr: 'pipe' })
    const errors = await new Response(run.stderr).text()
    expect(await run.exited, errors).toBe(0)
  })
  define('Alpha receives a question and a report addressed to its conversation', async (w) => {
    await w.host.addModule(ALPHA, 'Alpha')
    await w.host.placeConversation(ALPHA, KEY, CONVERSATION, [])
    await new Agent(w.host, KEY).must('read_messages', { unread: true })
    await w.agent.must('set_my_place', { project: w.host.project, epic: null })
    const to = { session: { module: ALPHA, session: CONVERSATION } }
    await w.agent.must('send_message', { to, kind: 'question', body: 'Which test suite?' })
    await w.agent.must('send_message', { to, kind: 'report', body: 'Parser passed.' })
  })
  define('Alpha reads both and neither needs me', async (w) => {
    const read = await new Agent(w.host, KEY).must('read_messages', { unread: true })
    expect(read).toContain('Which test suite?')
    expect(read).toContain('Parser passed.')
    expect((await w.person.inbox().items()).filter(needsMe)).toHaveLength(0)
  })
  define('the same conversation name is listed in two projects but known in only one', (w) => {
    const to = { module: ALPHA, session: CONVERSATION }
    const question = { text: NAME_QUESTION, to }
    previous.set(w, [
      ...applyList([], ALPHA, 'Alpha', [
        { id: 'progress', state: 'working', label: 'Parsing', session: CONVERSATION },
        { id: 'different', state: 'attention', label: 'Conflict', session: 'other', question },
        { id: CONVERSATION, state: 'working', label: 'No address' },
      ], { now: 1000 }).puts,
      ...applyList([], 'example.mail', 'Mail', [
        { id: 'asked', state: 'attention', label: NAME_QUESTION, question },
      ], { now: 1000, relays: true }).puts,
    ])
  })
  define('only the verified project offers Write to and the relayed question still needs me', (w) => {
    const entries = previous.get(w)!
    const to = { module: ALPHA, session: CONVERSATION }
    const here = writeTargets([])
    const there = writeTargets([to])
    const remote = entries.map((entry) => addressItem(entry, there, () => true))
    expect(addressItem(entries[3]!, there).writeTo).toBeUndefined()
    expect(needing(remote)).toContain(remote[3]!)
    const read = readOf({
      entries: () => entries.map((entry) => addressItem(entry, here, () => true)),
      elsewhere: () => [{ project: { id: 2, name: 'Other' }, entries: remote }],
      names: () => ({ epic: () => null, part: () => null, kehikko: () => null }),
      at: () => ({ space: [] }), projectName: () => 'Here', next: () => null,
      rev: () => 1, muted: () => [], earlier: () => 0, hasProject: () => true,
      log: async () => null, act() {}, open() {}, use() {},
      answer: async () => ({ ok: true }), say: async () => ({ ok: true }),
    })
    expect(JSON.stringify(read.items)).not.toContain('writeTo')
    const rows = read.elsewhere[0]!.items
    expect(rows.filter((item) => 'writeTo' in item && item.writeTo).map((item) => item.id)).toEqual(['progress', 'asked'])
    expect(rows[3]?.asks?.answerHere).toBe(true)
  })
})

const recordSteps = defineSteps<Kehikot>((define) => {
  define('Alpha reports a stopped conversation and another waiting for permission', async (w) => {
    const events = [{ id: 'stalled', says: 'Stopped without finishing', state: 'attention' }]
    await w.host.addModule(ALPHA, 'Alpha', { STANDIN_EVENTS: JSON.stringify(events) })
    expect(await w.person.modules()).toContain(ALPHA)
    await w.person.inbox().moduleSays(ALPHA, 'Alpha', [
      { id: 'quiet', state: 'attention', session: 'first', label: 'No progress', event: 'stalled' },
      { id: 'prompt', state: 'attention', session: 'second', label: 'Allow Bash?' },
    ])
  })
  define('only the permission prompt needs me and both records remain open', async (w) => {
    const read = await w.agent.must('read_inbox', { project: w.host.project, scope: 'everywhere' })
    expect(needingBlock(read)).toContain('Allow Bash?')
    expect(needingBlock(read)).not.toContain('No progress')
    expect(read).toContain('No progress')
    for (const label of ['No progress', 'Allow Bash?']) expect((await w.person.inbox().item(label)).dismissed).toBeNull()
  })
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
})

const replySteps = defineSteps<Kehikot>((define) => {
  define('Alpha asks for my decision with {word} and {word}', async (w, first, second) => {
    await w.host.addModule(ALPHA, 'Alpha')
    await w.host.placeConversation(ALPHA, KEY, CONVERSATION, [])
    await w.person.inbox().moduleSays(ALPHA, 'Alpha', [{
      id: CONVERSATION, state: 'attention', session: CONVERSATION, label: NAME_QUESTION,
      question: { text: NAME_QUESTION, choices: [String(first), String(second)], to: { module: ALPHA, session: CONVERSATION } },
    }])
  })
  define('Alpha replaces the question before my press', async (w) => {
    const box = w.person.inbox()
    const old = await box.item(NAME_QUESTION)
    await box.moduleSays(ALPHA, 'Alpha', [{
      id: CONVERSATION, state: 'attention', session: CONVERSATION, label: 'New question', since: old.entered,
      question: { text: 'Do something else?', choices: ['Approve', 'Deny'], to: { module: ALPHA, session: CONVERSATION } },
    }])
    expect((await box.press(old.module, old.id, 0, old.entered!)).ok).toBe(false)
  })
  define('the new question remains unanswered and Alpha gets no approval', async (w) => {
    const item = await w.person.inbox().item('New question')
    expect(item.dismissed).toBeNull()
    expect(item.answered).toBeUndefined()
    expect(await new Agent(w.host, KEY).must('read_messages', { unread: true })).not.toContain('Approve')
  })
  define('I answer from the Inbox with {string}', async (w, words) => {
    const box = w.person.inbox()
    const { module, id, entered } = await box.item(NAME_QUESTION)
    const choice = ['Approve', 'Deny'].indexOf(String(words))
    expect(await box.sendWords('answer', { module, item: id, entered, ...(choice < 0 ? { answer: words } : { choice }) })).toBe(true)
  })
  define('Alpha receives my words {string} via the Inbox', async (w, words) => {
    const read = await new Agent(w.host, KEY).must('read_messages', { unread: true })
    expect(read).toContain(String(words))
    expect(read).toContain('Inbox')
  })
  define('my answered question is dismissed and cannot be sent twice', async (w) => {
    const box = w.person.inbox()
    const item = await box.item(NAME_QUESTION)
    expect(item.answered?.entered).toBe(item.entered!)
    expect(item.dismissed).toBe(item.entered!)
    expect((await box.press(item.module, item.id, 0, item.entered!)).ok).toBe(false)
  })
  define('I write {string} to Alpha from the Inbox', async (w, words) => {
    await new Agent(w.host, KEY).must('read_messages', { unread: true })
    const to = (await w.person.inbox().item(NAME_QUESTION)).writeTo
    expect(to).toEqual({ module: ALPHA, session: CONVERSATION })
    const params = { to, body: words, answerItem: { module: ALPHA, id: CONVERSATION } }
    expect(await w.person.inbox().sendWords('say', { ...params, to: { module: ALPHA, session: 'unknown' } })).toBe(false)
    expect(await w.person.inbox().sendWords('say', params, false)).toBe(false)
    expect(await w.person.inbox().sendWords('say', params)).toBe(true)
    const project = await w.person.project()
    const { messages } = await (await w.host.fetch('/host/messages?project=' + project.id)).json()
    expect(messages.find((m: { body: string }) => m.body === words)).not.toHaveProperty('answerItem')
  })
  define('Alpha has a question in the former mailbox and {word} successor container', async (w, already) => {
    await w.host.addModule(ALPHA, 'Alpha')
    await w.host.addModule('example.mail', 'Old mailbox')
    await w.host.placeConversation(ALPHA, KEY, CONVERSATION, [])
    await w.person.arrange([
      { i: 'example.mail', x: 0, y: 0, w: 4, h: 5 },
      ...(already === 'one' ? [{ i: 'example.letters', x: 5, y: 0, w: 4, h: 5 }] : []),
    ])
    await new Agent(w.host, KEY).must('send_message', {
      to: { module: 'example.mail' }, body: NAME_QUESTION, kind: 'question', choices: ['Approve', 'Deny'],
    })
  })
  define('the mailbox retires into the Inbox', (w) => w.host.replaceMailbox('example.mail', 'example.letters'))
  define('the Inbox alone occupies column {int}', async (w, column) => {
    const placements = await w.person.rectangles()
    expect(placements.map((p) => p.i)).toEqual(['example.letters'])
    expect(placements[0]?.x).toBe(Number(column))
  })
})

const resolutionSteps = defineSteps<Kehikot>((define) => {
  define('another conversation suggests a name in a message', async (w) => {
    await w.agent.must('set_my_place', { project: w.host.project, epic: null })
    await w.agent.must('send_message', { body: 'Call it reader.', to: { session: { module: ALPHA, session: CONVERSATION } } })
  })
  define('the question still needs me and the message reaches Alpha', async (w) => {
    expect(needsMe(await w.person.inbox().item('Write the parser'))).toBe(true)
    const read = await w.agent.must('read_inbox', { project: w.host.project, scope: 'everywhere' })
    expect(needingBlock(read)).toContain('Write the parser')
    expect(await new Agent(w.host, KEY).must('read_messages', { unread: true })).toContain('Call it reader.')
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

const decisions = ['First file', 'Second file'].map((label, index) => ({
  id: CONVERSATION + ':decision:' + index, label, session: CONVERSATION, event: 'needs-decision',
  state: 'attention' as const, since: 1000 + index, question: { text: 'Which name?', to: { module: ALPHA, session: CONVERSATION } },
}))

const replaySteps = defineSteps<Kehikot>((define) => {
  const closures = new WeakMap<Kehikot, { news: Entry[]; open: Entry[] }>()
  define('Alpha omits both questions and reports them again', async w => {
    await w.person.inbox().moduleSays(ALPHA, 'Alpha', [])
    await w.person.inbox().moduleSays(ALPHA, 'Alpha', decisions)
  })
  define('Alpha confirms a chat answer to the first decision', async w => {
    const { id: project } = await w.person.project()
    const { id, session, label } = decisions[0]!
    const items = [{ id, session, label, state: 'done', detail: 'answered', since: Date.now() }, decisions[1]]
    const response = await w.host.fetch('/host/inbox/report', {
      method: 'POST', headers: { 'content-type': 'application/json', origin: w.host.pageOrigin },
      body: JSON.stringify({ project, module: ALPHA, name: 'Alpha', items }),
    })
    expect(response.ok).toBe(true)
    closures.set(w, await response.json())
  })
  define('no completion notice appears for the decision', w => {
    const { news, open } = closures.get(w)!
    expect(news).toHaveLength(0)
    expect(open.map(one => one.id)).not.toContain(decisions[0]!.id)
  })
  define('Alpha omits both questions and replays them after a restart', async w => {
    await w.person.inbox().moduleSays(ALPHA, 'Alpha', [])
    await w.host.restart()
    await w.person.inbox().moduleSays(ALPHA, 'Alpha', decisions)
  })
  define('only the second decision returns', async w => {
    expect((await w.person.inbox().items()).filter(needsMe).map(one => one.label)).toEqual(['Second file'])
  })
})

const decisionSteps = defineSteps<Kehikot>((define) => {
  const to = { module: ALPHA, session: CONVERSATION }
  define('Alpha has two decisions for the same conversation', async w => {
    await w.host.addModule(ALPHA, 'Alpha', { STANDIN_EVENTS: JSON.stringify(DECISION) })
    await w.host.placeConversation(ALPHA, KEY, CONVERSATION, [])
    expect(await w.person.modules()).toContain(ALPHA)
    await w.person.inbox().moduleSays(ALPHA, 'Alpha', decisions)
  })
  define('another conversation reports progress and Alpha works and finishes', async w => {
    await w.agent.must('set_my_place', { project: w.host.project, epic: null })
    await w.agent.must('send_message', { kind: 'report', body: 'Parser passed.', to: { session: to } })
    for (const [index, state] of (['working', 'done'] as const).entries()) {
      await w.person.inbox().moduleSays(ALPHA, 'Alpha', [...decisions,
        { id: CONVERSATION, state, session: CONVERSATION, label: 'Other work', since: 2000 + index }])
      for (const { label } of decisions) expect((await w.person.inbox().item(label)).dismissed).toBeNull()
    }
  })
  const atPress = new WeakMap<Kehikot, Captured[]>()
  async function landed(w: Kehikot) {
    const { id: project } = await w.person.project()
    const response = await w.host.fetch('/host/inbox/act', {
      method: 'POST', headers: { 'content-type': 'application/json', origin: w.host.pageOrigin },
      body: JSON.stringify({ project, do: 'went', keys: atPress.get(w) }),
    })
    expect(await response.json()).toMatchObject({ ok: true, changed: 0 })
  }
  define('I open one decision in its conversation', async w => {
    const { id } = await w.person.project()
    const { open }: { open: Entry[] } = await (await w.host.fetch('/host/inbox?project=' + id)).json()
    const asking = open.filter(one => one.named?.id === 'needs-decision')
    expect(asking).toHaveLength(2)
    expect(captured(open, asking[0]!).map(one => one.id)).toEqual([CONVERSATION])
    // Even an older page that captured both cannot dismiss either on arrival.
    atPress.set(w, asking.map(({ module, id, entered }) => ({ module, id, entered })))
    await landed(w)
  })
  define('a delayed landing arrives for both decisions', landed)
  define('both decisions still need me', async w => {
    for (const { label } of decisions) expect(needsMe(await w.person.inbox().item(label))).toBe(true)
  })
  define('I answer the older decision and the host restarts', async w => {
    const box = w.person.inbox()
    const { module, id, entered } = await box.item('First file')
    expect(await box.sendWords('answer', { module, item: id, entered, answer: 'Birch' })).toBe(true)
    await w.host.restart()
  })
  define('only that decision has my answer and its message identifies it', async w => {
    const first = await w.person.inbox().item('First file')
    expect(first.answered?.entered).toBe(first.entered!)
    expect(first.dismissed).toBe(first.entered!)
    expect((await w.person.inbox().item('Second file')).dismissed).toBeNull()
    const project = await w.person.project()
    const { messages } = await (await w.host.fetch('/host/messages?project=' + project.id)).json()
    expect(messages).toContainEqual(expect.objectContaining({ body: 'Birch', answerItem: { module: ALPHA, id: first.id } }))
    expect(messages.filter((m: { answerItem?: unknown }) => m.answerItem)).toHaveLength(1)
    expect(await new Agent(w.host, KEY).must('read_messages', { unread: true })).toContain('Birch')
  })
  define('I dismiss the other decision and the host restarts', async w => {
    await w.person.inbox().dismiss('Second file')
    await w.host.restart()
  })
  define('the other decision is put away without an answer', async w => {
    const second = await w.person.inbox().item('Second file')
    expect(second.dismissed).toBe(second.entered!)
    expect(second.answered).toBeUndefined()
  })
})

const dismissalSteps = defineSteps<Kehikot>((define) => {
  define('only its conversation gets one dismissal report even after Undo and another press', async w => {
    const second = await w.person.inbox().item('Second file')
    const { id: project } = await w.person.project()
    const keys = [second, second].map(({ module, id, entered, state, session }) => ({ module, id, entered, state, session }))
    for (const [act, changed] of [['dismiss', 0], ['undismiss', 1], ['dismiss', 1]]) {
      const response = await w.host.fetch('/host/inbox/act', {
        method: 'POST', headers: { 'content-type': 'application/json', origin: w.host.pageOrigin },
        body: JSON.stringify({ project, do: act, keys }),
      })
      expect(await response.json()).toMatchObject({ ok: true, changed })
    }
    const { messages } = await (await w.host.fetch('/host/messages?project=' + project)).json()
    const notices = messages.filter((m: { body: string }) => m.body.includes('Resend only'))
    expect(notices).toHaveLength(1)
    expect(notices[0]).toMatchObject({ kind: 'report', to: { session: { module: ALPHA, session: CONVERSATION } } })
    expect(notices[0].body).toContain(second.id)
    expect(notices[0].body).not.toContain(decisions[0]!.id)
    expect(await new Agent(w.host, KEY).must('read_messages', { unread: true })).toContain('no answer or approval')
  })
  const other = 'conversation-2'
  const otherKey = 'inbox-' + '8'.repeat(26)
  define('I dismiss a group including a stale item and an unknown conversation', async w => {
    await w.host.placeConversation(ALPHA, otherKey, other, [])
    // As at a live door, each agent has identified its token to the host before the press.
    for (const key of [KEY, otherKey]) await new Agent(w.host, key).must('read_messages', { unread: true })
    const { id: project } = await w.person.project()
    const extras = [other, 'missing', other].map((session, i) => ({
      id: 'group-' + i, label: 'Group ' + i, session, state: 'attention' as const, since: 3000 + i,
    }))
    await w.person.inbox().moduleSays(ALPHA, 'Alpha', [...decisions, ...extras])
    const keys = (await w.person.inbox().items()).map(({ module, id, entered, state, session }) =>
      ({ module, id, entered: id === 'group-2' ? 1 : entered, state, session }))
    const response = await w.host.fetch('/host/inbox/act', {
      method: 'POST', headers: { 'content-type': 'application/json', origin: w.host.pageOrigin },
      body: JSON.stringify({ project, do: 'dismiss', keys: [...keys, ...keys] }),
    })
    expect(await response.json()).toMatchObject({ ok: true, changed: 4 })
    expect((await w.person.inbox().item('Group 2')).dismissed).toBeNull()
  })
  define('each known conversation gets one private report for its own dismissed items', async w => {
    const read = (key: string) => new Agent(w.host, key).must('read_messages', { unread: true })
    const first = await read(KEY)
    const second = await read(otherKey)
    for (const { id } of decisions) {
      expect(first).toContain(id)
      expect(second).not.toContain(id)
    }
    expect(first).not.toContain('group-')
    expect(second).toContain('group-0')
    expect(second).not.toContain('group-1')
    expect(second).not.toContain('group-2')
    for (const text of [first, second]) expect(text.match(/Resend only/g)).toHaveLength(1)
  })
})

export const inboxSteps = [...trackerDecisionSteps, ...dismissalSteps, ...singleDecisionSteps, ...parentReplySteps, ...planDecisionSteps, ...conversationSteps, ...recordSteps, ...replySteps, ...resolutionSteps, ...decisionSteps, ...replaySteps]
