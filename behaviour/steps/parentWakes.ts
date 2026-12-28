/**
 * `features/parent-wakes.feature`: a sub-space's question and the idle conversation of the space above it. A real host; the
 * agent is a stand-in that hands messages to its conversations (`STANDIN_DELIVERS`). Its terminal is played here as the
 * protocol's helper plays it: after a knock that names the conversation it looks (`preview`), takes the messages (`claim`),
 * types them and says so (`submitted`).
 */
import { expect } from 'bun:test'
import { TURN_EVENTS, type AgentMessage } from 'kehikot-module-protocol'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import { Agent } from '../harness/screens.ts'
import type { Kehikot } from '../harness/world.ts'

const ALPHA = 'kehikot.alpha'
const ROOT = 'alpha-root'
const FIRST = 'alpha-first'
const SECOND = 'alpha-second'
const OTHER = 'alpha-other'
const QUESTION = 'Which rule wins, A or B?'
const AUTH = { epic: 'auth', space: ['auth'] }
/** Longer than the host holds a second knock back (`KNOCK_EVERY_MS`), and than its look after an Inbox turn. */
const QUIET_MS = 2_500

type Item = Parameters<ReturnType<Kehikot['person']['inbox']>['moduleSays']>[2][number]
type Handed = { messages: AgentMessage[]; delivery?: { claim?: string } }

const tokenOf = (session: string) => `${session}-${'x'.repeat(24)}`
const agentOf = (w: Kehikot, session: string) => new Agent(w.host, tokenOf(session))

/** What Alpha's page says to the Inbox: its whole list each time, one line per conversation; null takes the line away. */
async function says(w: Kehikot, session: string, item: Partial<Item> | null): Promise<void> {
  const list = (w.kept.get('list') as Map<string, Item> | undefined) ?? new Map<string, Item>()
  w.kept.set('list', list)
  if (item) list.set(session, { id: session, session, state: 'working', label: session, place: session === ROOT || session === OTHER ? { space: [] } : AUTH, ...item })
  else list.delete(session)
  await w.person.inbox().moduleSays(ALPHA, 'Alpha', [...list.values()])
}

const permission = (session: string): Partial<Item> => ({
  state: 'attention',
  question: { text: 'waiting for your permission to use Bash: ls', choices: [], to: { module: ALPHA, session } },
})

const asksHost = (w: Kehikot, delivery: Record<string, unknown>): Promise<Handed> =>
  w.host.moduleAsks<Handed>(ALPHA, 'messages.read', { token: tokenOf(ROOT), unread: false, delivery })

/** Every knock not looked at yet, answered as an idle terminal answers it: what it typed. */
async function looks(w: Kehikot): Promise<void> {
  const knocks = await w.host.knocks(ALPHA)
  const from = (w.kept.get('knocks') as number | undefined) ?? 0
  w.kept.set('knocks', knocks.length)
  const typed = (w.kept.get('typed') as string[] | undefined) ?? []
  w.kept.set('typed', typed)
  for (const knock of knocks.slice(from)) {
    if (knock.sessions && !knock.sessions.includes(ROOT)) continue
    const waiting = await asksHost(w, { action: 'preview' })
    if (!waiting.messages.length) continue
    const taken = await asksHost(w, { action: 'claim', ids: waiting.messages.map((one) => one.id) })
    if (!taken.delivery?.claim) continue
    typed.push(...taken.messages.map((one) => one.body))
    await asksHost(w, { action: 'submitted', claim: taken.delivery.claim })
  }
}

async function typedWithin(w: Kehikot, ms: number, enough: number): Promise<string[]> {
  const until = Date.now() + ms
  do {
    await looks(w)
    if ((w.kept.get('typed') as string[]).length >= enough) break
    await Bun.sleep(100)
  } while (Date.now() < until)
  return w.kept.get('typed') as string[]
}

interface Told {
  id: number
  open: boolean
  said: string
}
async function told(w: Kehikot): Promise<Told[]> {
  const project = await w.person.project()
  return ((await (await w.host.fetch(`/host/messages?project=${project.id}`)).json()) as { delivery: Told[] }).delivery
}
const waits = async (w: Kehikot): Promise<string> => {
  const open = (await told(w)).filter((one) => one.open)
  expect(open).toHaveLength(1)
  return open[0]!.said
}

async function rootParent(w: Kehikot): Promise<{ project: number; parent: number }> {
  const project = (await w.person.project()).id
  const { parents } = (await (await w.host.fetch(`/host/orchestrator?project=${project}`)).json()) as { parents: { parents: { id: number; ids: string[] }[] } }
  return { project, parent: parents.parents.find((one) => !one.ids.length)!.id }
}

const send = (w: Kehikot, session: string, kind: 'question' | 'report', body: string) =>
  agentOf(w, session).must('send_message', { to: { session: { module: ALPHA, session: ROOT } }, kind, body })

async function found(w: Kehikot): Promise<boolean> {
  const { presences } = (await (await w.host.fetch('/host/modules')).json()) as { presences: { id: string; condition: string }[] }
  return presences.some((one) => one.id === ALPHA && one.condition === 'ready')
}

const setupSteps = defineSteps<Kehikot>((define) => {
  define('Root has a conversation that hands out its work, and Auth has two of its own', async (w) => {
    await w.host.addModule(ALPHA, 'Alpha', { STANDIN_AGENT: '1', STANDIN_NOTICES: '1', STANDIN_DELIVERS: '1', STANDIN_EVENTS: JSON.stringify(TURN_EVENTS) })
    /* The host knocks only on a module it has found answering: until then a message has nobody to be handed to. */
    const until = Date.now() + 30_000
    while (!(await found(w))) {
      if (Date.now() > until) throw new Error('the host never found Alpha')
      await Bun.sleep(50)
    }
    for (const [session, space] of [[ROOT, []], [FIRST, ['auth']], [SECOND, ['auth']]] as const) {
      await w.host.placeConversation(ALPHA, tokenOf(session), session, space)
      await says(w, session, { state: 'working' })
    }
    await agentOf(w, ROOT).must('read_orchestration')
  })
  define('Alpha has taken the report for Root', async (w) => {
    const waiting = await asksHost(w, { action: 'preview' })
    const report = waiting.messages.find((one) => one.body === 'Half way.')
    expect(report).toBeDefined()
    await says(w, ROOT, { state: 'done' })
    const taken = await asksHost(w, { action: 'claim', ids: [report!.id] })
    expect(taken.delivery?.claim).toBeTruthy()
    expect(taken.messages.map((one) => one.body)).toContain('Half way.')
  })
  define('a replacement connection with the other Auth key cannot read Root’s report or run Root', async (w) => {
    await w.agent.must('set_my_place', { project: w.host.project, epic: null })
    const place = await w.agent.must('my_place', { placeToken: tokenOf(SECOND) })
    expect(place).toContain(`(${SECOND})`)
    expect(place).not.toContain('As their parent')
    expect(await w.agent.must('read_messages', { unread: false })).not.toContain('Half way.')
    expect((await w.agent.call('read_orchestration')).failed).toBe(true)
    expect(await agentOf(w, ROOT).must('read_messages', { unread: false })).toContain('Half way.')
  })
  define("Root's conversation has no watch", () => {})
  define("Root's conversation has an open watch on Auth", async (w) => {
    await agentOf(w, ROOT).must('watch', { about: { space: ['auth'] }, when: 'report', why: 'The release needs it' })
  })
  define("Root's conversation has a watch on Auth that a report ended", async (w) => {
    const root = agentOf(w, ROOT)
    await root.must('watch', { about: { space: ['auth'] }, when: 'report', why: 'The release needs it' })
    await send(w, SECOND, 'report', 'Half way.')
    await root.must('read_messages')
    const until = Date.now() + 20_000
    while ((await root.must('read_orchestration')).includes('Open watches (1 of')) {
      if (Date.now() > until) throw new Error('the report never ended the watch')
      await Bun.sleep(200)
    }
  })
  define("Root's conversation finished its turn and I looked at it", async (w) => {
    await says(w, ROOT, { state: 'done' })
    await w.person.inbox().see(ROOT)
  })
  define("Root's conversation finished its turn and left the Inbox", async (w) => {
    await says(w, ROOT, { state: 'done' })
    await says(w, ROOT, null)
  })
  define("Root's conversation stopped without finishing", (w) => says(w, ROOT, { state: 'attention', event: 'stalled' }))
  define('the other conversation in Auth waits at a permission prompt', (w) => says(w, SECOND, permission(SECOND)))
  define("Root's conversation waits at a permission prompt", (w) => says(w, ROOT, permission(ROOT)))
  define("Root's conversation is at work", (w) => says(w, ROOT, { state: 'working' }))
  define('I opened a second conversation in Root and have not said which hands out its work', async (w) => {
    await w.host.placeConversation(ALPHA, tokenOf(OTHER), OTHER, [])
    await says(w, OTHER, { state: 'working' })
  })
  define("I stopped Root's sub-spaces", async (w) => {
    expect((await w.person.post('/host/orchestrator/stop', await rootParent(w))).ok).toBe(true)
  })
})

const deliverySteps = defineSteps<Kehikot>((define) => {
  define('a conversation in Auth asks it a question', async (w) => void (await send(w, FIRST, 'question', QUESTION)))
  define('a conversation in Auth reports progress to it', async (w) => void (await send(w, FIRST, 'report', 'Half way.')))
  define("the question is typed into Root's conversation once", async (w) => {
    expect((await typedWithin(w, 20_000, 1)).filter((one) => one === QUESTION)).toEqual([QUESTION])
    expect((await typedWithin(w, QUIET_MS, 2)).filter((one) => one === QUESTION)).toEqual([QUESTION])
  })
  define("nothing is typed into Root's conversation", async (w) => {
    /* Only after its knock came: nothing typed before that says nothing. */
    const until = Date.now() + 20_000
    while (!(await w.host.knocks(ALPHA)).some((one) => one.sessions?.includes(ROOT))) {
      if (Date.now() > until) throw new Error('the host never knocked for the message')
      await Bun.sleep(100)
    }
    expect(await typedWithin(w, QUIET_MS, 1)).toEqual([])
  })
  define("nothing more is typed into Root's conversation", async (w) => expect(await typedWithin(w, QUIET_MS, 2)).toEqual([QUESTION]))
  define("I answer the prompt and Root's conversation finishes its turn", async (w) => {
    await says(w, ROOT, { state: 'working' })
    await says(w, ROOT, { state: 'done' })
  })
  define("Root's conversation works and finishes again", async (w) => {
    await says(w, ROOT, { state: 'working' })
    await says(w, ROOT, { state: 'done' })
  })
  define("I start Root's sub-spaces again", async (w) => {
    const { project } = await rootParent(w)
    expect((await w.person.post('/host/orchestrator/start', { project, space: [] })).ok).toBe(true)
  })
  define("Root's conversation answers it", async (w) => {
    const [asked] = (await told(w)).filter((one) => one.open)
    await agentOf(w, ROOT).must('send_message', { to: { session: { module: ALPHA, session: FIRST } }, body: 'A wins.', replyTo: asked!.id })
  })
})

const readSteps = defineSteps<Kehikot>((define) => {
  define('I read that the question was delivered and not answered', async (w) => expect(await waits(w)).toBe('Delivered, not answered yet.'))
  define('I read that the question waits for my answer to that conversation', async (w) => expect(await waits(w)).toBe('Not delivered yet: its conversation waits for you. Answer it, and this comes next.'))
  define('I read that the question waits for that turn to end', async (w) => expect(await waits(w)).toBe('Not delivered yet: its conversation is at work. It comes when that turn ends.'))
  define('I read that the question waits because the space is stopped', async (w) => expect(await waits(w)).toBe('Not delivered yet: the space is stopped or switched off. Start it in its header.'))
  define('no question waits for a reply', async (w) => {
    const [question] = await told(w)
    expect((await told(w)).filter((one) => one.open)).toEqual([])
    expect(question!.said).toBe('Answered.')
  })
  define("a conversation in Auth is told to report to Root's conversation", async (w) => {
    expect(await agentOf(w, FIRST).must('my_place')).toContain(`Its conversation is Alpha ${ROOT} (module ${ALPHA}): report to it with send_message`)
  })
})

export const parentWakesSteps = [...setupSteps, ...deliverySteps, ...readSteps]
