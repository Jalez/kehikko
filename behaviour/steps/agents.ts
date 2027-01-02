/** `features/agents.feature`: agents and modules. */
import { expect } from 'bun:test'
import { until } from 'kehikot-module-protocol/testing'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import type { HandedSkill } from '../harness/host.ts'
import { Agent } from '../harness/screens.ts'
import type { Kehikot } from '../harness/world.ts'

/** The key a conversation is given with its place. */
const KEY = `key-${'1'.repeat(28)}`
const ROOT_TOKEN = `alpha-root-${'x'.repeat(24)}`
/** The Root skill among what a conversation was handed, or undefined. */
const rootSkill = (w: Kehikot, kept: string) => (w.kept.get(kept) as HandedSkill[]).find((one) => one.name === 'kehikko-root')

const PROMPT = 'waiting for your permission to use EnterWorktree: /w/features'
const STOPPED = { id: 'conversation-1', state: 'attention' as const, label: 'Write the features', session: 'conversation-1', question: { text: PROMPT, to: { module: 'kehikot.alpha', session: 'conversation-1' } } }

async function recordedWatcherCalls(w: Kehikot, count: number) {
  const read = () => w.host.calls('kehikot.watcher', 'kehikot.watcher')
  let calls: Awaited<ReturnType<typeof read>> = []
  // The host can finish looking up the caller and file the row after sending the response.
  await until(async () => {
    calls = await read()
    return calls.length >= count
  }, { within: 5000, what: `the Watcher's ${count} recorded calls` })
  expect(calls).toHaveLength(count)
  return calls
}

export const agentsSteps = defineSteps<Kehikot>((define) => {
  define('a conversation that Kehikot does not know, in no project', (w) => w.agent.connect())
  define('it sends a message to the project', async (w) => {
    w.kept.set('first', await w.agent.call('send_message', { body: 'Who owns the login page?', to: { project: true } }))
  })
  define('it is told to name its place first, and nothing is sent', (w) => {
    const first = w.kept.get('first') as { text: string; failed: boolean }
    expect(first.failed).toBe(true)
    expect(first.text).toContain('set_my_place')
  })
  define('it names the project as its place and sends the message again', async (w) => {
    await w.agent.must('set_my_place', { project: w.host.project, epic: null })
    w.kept.set('second', await w.agent.must('send_message', { body: 'Who owns the login page?', to: { project: true } }))
  })
  define('the message is sent', (w) => {
    expect(w.kept.get('second')).toContain('Sent (message #1)')
  })
  define('it can read the message back', async (w) => {
    expect(await w.agent.must('read_messages')).toContain('"Who owns the login page?"')
  })

  define('a conversation that the agent module Alpha placed in the project', async (w) => {
    await w.host.addModule('kehikot.alpha', 'Alpha', { STANDIN_TRAFFIC: w.host.api })
    await w.host.placeConversation('kehikot.alpha', KEY, 'conversation-1', [])
  })
  define('an outside conversation asks Alpha a question', async (w) => {
    await w.agent.must('set_my_place', { project: w.host.project, epic: null })
    await w.agent.must('send_message', { kind: 'question', body: 'Proceed?', to: { session: { module: 'kehikot.alpha', session: 'conversation-1' } } })
    const own = await w.agent.must('read_messages')
    expect(own).not.toContain('send_message({"replyTo"')
    const address = own.match(/This conversation’s address: (\{.*?\})/)
    w.kept.set('senderAddress', JSON.parse(address![1]!))
  })
  define('Alpha sees how to reply to that exact question', async (w) => {
    const alpha = new Agent(w.host, KEY)
    w.kept.set('alphaReply', alpha)
    expect(await alpha.must('read_messages')).toContain('send_message({"replyTo":1,"body":"Your answer"})')
  })
  define('a malformed reply is refused even with a destination', async (w) => {
    const alpha = w.kept.get('alphaReply') as Agent
    const bad = await alpha.call('send_message', { to: { project: true }, replyTo: '#1', body: 'Invalid' })
    expect(bad.failed).toBe(true)
    expect(bad.text).toContain('positive integer')
  })
  define('the sender sees only the explicit answer linked to the question', async (w) => {
    const alpha = w.kept.get('alphaReply') as Agent
    await alpha.must('send_message', { to: { session: w.kept.get('senderAddress') }, body: 'Progress' })
    await alpha.must('send_message', { replyTo: 1, body: 'Proceed' })
    const mail = await w.agent.must('read_messages')
    expect(mail).toContain('Progress')
    expect(mail).not.toContain('Invalid')
    expect(mail).toMatch(/answering #1.*"Proceed"/)
    expect(mail.match(/answering #1/g)).toHaveLength(1)
  })

  define('Alpha sees no reply example for the answered question', async (w) => {
    const alpha = w.kept.get('alphaReply') as Agent
    const mail = await alpha.must('read_messages', { unread: false })
    expect(mail).toContain('Proceed?')
    expect(mail).not.toContain('send_message({"replyTo"')
  })
  define('the outside conversation asks four more questions', async (w) => {
    for (let i = 1; i <= 4; i++) {
      await w.agent.must('send_message', { kind: 'question', body: `Continue ${i}?`, to: { session: { module: 'kehikot.alpha', session: 'conversation-1' } } })
    }
  })
  define('Alpha sees one reply example and a short list of unanswered question IDs', async (w) => {
    const alpha = w.kept.get('alphaReply') as Agent
    const mail = await alpha.must('read_messages', { unread: false })
    expect(mail).toContain('Continue 4?')
    expect(mail.match(/send_message\(\{"replyTo"/g)).toHaveLength(1)
    expect(mail).toContain('(#4, #5, #6, …): send_message({"replyTo":4,"body":"Your answer"})')
  })

  define('a module installed a moment ago, that shows who calls whom', async (w) => {
    /* Kehikot knows Alpha by now, and so does not look for the newer one by itself (`server/modules/newcomers.ts`). */
    await w.host.calls('kehikot.alpha', 'kehikot.alpha')
    await w.host.addModule('kehikot.watcher', 'Watcher', { STANDIN_TRAFFIC: w.host.api })
    await w.host.calls('kehikot.watcher', 'kehikot.watcher')
  })
  define('the conversation uses that module’s tools', (w) => w.agent.usesModule('kehikot.watcher', KEY))
  define('the call is said to be from Alpha’s conversation', async (w) => {
    const [call] = await recordedWatcherCalls(w, 1)
    expect(call?.caller).toMatchObject({ kind: 'session' })
    expect(call?.caller?.name).toContain('session')
  })
  define('someone uses them with a key Kehikot never gave', (w) => w.agent.usesModule('kehikot.watcher', KEY.replaceAll('1', '2')))
  define('that call is said to be from no conversation', async (w) => {
    const calls = await recordedWatcherCalls(w, 2)
    expect(calls[1]?.caller?.kind).not.toBe('session')
  })

  define('a conversation of the agent module Alpha is stopped at a permission prompt', async (w) => {
    await w.host.addModule('kehikot.alpha', 'Alpha')
    await w.host.placeConversation('kehikot.alpha', KEY, 'conversation-1', [])
    await w.person.inbox().moduleSays('kehikot.alpha', 'Alpha', [STOPPED])
  })
  define('another conversation sends it a message', async (w) => {
    await w.agent.must('set_my_place', { project: w.host.project, epic: null })
    w.kept.set('sent', await w.agent.must('send_message', { body: 'Use another folder.', to: { session: { module: 'kehikot.alpha', session: 'conversation-1' } } }))
  })
  define('the sender is told that only I can answer the prompt', (w) => {
    expect(w.kept.get('sent')).toContain('which no message answers. Only the person can')
    expect(w.kept.get('sent')).not.toContain('/w/features')
    expect(w.kept.get('sent')).toContain('Status: read_messages.')
  })
  define('the prompt still needs me', async (w) => {
    expect((await w.person.inbox().item('Write the features')) as object).not.toHaveProperty('answered')
  })
  define('I answer the prompt, and the conversation works on', (w) =>
    w.person.inbox().moduleSays('kehikot.alpha', 'Alpha', [{ id: 'conversation-1', state: 'working', label: 'Write the features', session: 'conversation-1' }]))
  define('nothing is said to wait for me any more', async (w) => {
    expect((await w.person.inbox().item('Write the features')).state).toBe('working')
  })

  define('an agent module installs Kehikot’s adopt skill', async (w) => {
    w.kept.set('skill', await w.agent.skill('kehikko-spaces'))
  })
  define('the skill says how to read what no space holds and how to place each item', (w) => {
    const skill = w.kept.get('skill') as string
    expect(skill).toContain('name: kehikko-spaces')
    expect(skill).toContain('read_unadopted')
    expect(skill).toContain('adopt_item')
  })
  define('an agent asks what is waiting to be adopted in a project that tracks nothing', async (w) => {
    w.kept.set('waiting', await w.agent.must('read_unadopted', { project: w.host.project }))
  })
  define('it is told nothing is waiting', (w) => {
    expect(w.kept.get('waiting')).toContain('is waiting to be adopted')
    expect(w.kept.get('waiting')).toContain('No tracker item')
  })

  define('the project has a space Auth, and the agent module Alpha', async (w) => {
    await w.startingTree()
    await w.host.addModule('kehikot.alpha', 'Alpha')
  })
  define('Alpha starts a conversation at Root, and one in Auth', async (w) => {
    const { key } = (await w.person.kehikot())[0]!
    w.kept.set('kehikko', key)
    w.kept.set('root', await w.host.placeConversation('kehikot.alpha', ROOT_TOKEN, 'alpha-root', [], key))
    w.kept.set('auth', await w.host.placeConversation('kehikot.alpha', `alpha-auth-${'x'.repeat(24)}`, 'alpha-auth', ['auth']))
  })
  define('the Root conversation reconnects without its key and names Root', async (w) => {
    await new Agent(w.host, ROOT_TOKEN).must('read_orchestration')
    await w.agent.must('set_my_place', { project: w.host.project, epic: null })
  })
  define('it sees its connection’s limits and how to recover its place', async (w) => {
    const place = await w.agent.must('my_place')
    expect(place).toContain('No conversation key was verified')
    expect(place).toContain('placeToken')
    expect(place).not.toContain('Sub-space-driven work')
    expect((await w.agent.call('read_orchestration')).failed).toBe(true)
  })
  define('it presents its own key on the replacement connection', async (w) => {
    const place = await w.agent.must('my_place', { placeToken: ROOT_TOKEN })
    expect(place).toContain('(alpha-root)')
    expect(place).not.toContain(ROOT_TOKEN)
  })
  define('it can read orchestration while another connection still cannot', async (w) => {
    await w.agent.must('read_orchestration')
    const other = new Agent(w.host)
    await other.must('set_my_place', { project: w.host.project, epic: null })
    expect((await other.call('my_place', { placeToken: ROOT_TOKEN.replaceAll('x', 'y') })).failed).toBe(true)
    expect((await other.call('read_orchestration')).failed).toBe(true)
    await w.agent.must('read_orchestration')
  })
  define('the one at Root is handed the skill, which says the spaces do the work', (w) => {
    expect(rootSkill(w, 'root')?.text).toContain('the spaces do the work')
  })
  define('the one in Auth is not', (w) => {
    expect(rootSkill(w, 'auth')).toBeUndefined()
  })
  define('the context of the one at Root is cleared, and Alpha asks again what it should know', async (w) => {
    w.kept.set('again', await w.host.placeConversation('kehikot.alpha', ROOT_TOKEN, 'alpha-root', [], w.kept.get('kehikko') as string))
  })
  define('it is handed the skill again', (w) => {
    expect(rootSkill(w, 'again')).toEqual(rootSkill(w, 'root'))
  })
  define('it can read the skill at the door too', async (w) => {
    expect(await new Agent(w.host, ROOT_TOKEN).must('kehikko_skills', { name: 'kehikko-root' })).toContain('the spaces do the work')
  })

  define('the module Alpha is installed', async (w) => {
    await w.host.addModule('kehikot.alpha', 'Alpha')
    expect(await w.person.modules()).toContain('kehikot.alpha')
  })
  define('Alpha is stopped and I uninstall it', async (w) => {
    await w.host.stopModule('kehikot.alpha')
    await w.person.uninstall('kehikot.alpha')
  })
  define('Alpha is not in the module list', async (w) => {
    expect(await w.person.modules()).not.toContain('kehikot.alpha')
  })
})
