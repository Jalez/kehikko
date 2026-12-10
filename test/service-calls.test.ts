import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AGENT_TASKS, PREPARE_SAYS, SERVER_ASK_PATH, SERVICE_CALL_SAYS, type ActivityItem, type AgentTasks, type ServicesCallResult } from 'kehikot-module-protocol'
import { mintServerPass, serverPassReply, spendServerPass } from 'kehikot-module-protocol/serve'
import { fakeServiceProvider, type FakeServiceProvider } from 'kehikot-module-protocol/testing'

import { STARTING_MOST_MS } from '../server/agents/agentSession.ts'
import { AgentStarts } from '../server/agents/agentStarts.ts'
import { atWork, type AtWork } from '../server/agents/atWork.ts'
import { SERVICE_CALL_ROUTES, serviceCallDesk } from '../server/agents/serviceCallRoutes.ts'
import { ASKED_AT_ONCE, ServiceCalls, taskAgentOn } from '../server/agents/serviceCalls.ts'
import { answer } from '../server/answers/answers.ts'
import { serverAskDesk } from '../server/answers/serverAsk.ts'
import { PAGE_ONLY, own, refusal } from '../server/guard.ts'
import { TOOL_NAMES } from '../server/mcp/mcp.ts'
import { ensureDoorPlaces, hereOf, issue, resolveHere, type Recorded } from '../server/messages/doorPlaces.ts'
import { open } from '../server/projects/canvases.ts'
import { addProject, type Project } from '../server/projects/projects.ts'
import { ensureSettings, settingsRoute } from '../server/settings/agentSettings.ts'
import { readStartsMost, readStartsRule, writeStartsMost, writeStartsRule } from '../server/settings/startsRule.ts'
import { ANSWERED_BY_THE_VIEW, answeredFor } from '../src/shared/division.ts'
import {
  chooseSaid,
  PRIMARY_AT,
  START_LIMITS,
  START_SAYS,
  STARTS_MOST,
  STARTS_MOST_DEFAULT,
  STARTS_WORDS,
  startLabel,
  startOfItem,
  startSaid,
  startsCountFromInput,
  startsMostChange,
  startsRuleChange,
  type StartsMost,
  type StartsRule,
} from '../src/shared/serviceCalls.ts'

/**
 * `services.call` on this host (protocol 2.116.0): a module has an agent started through it, from a page on
 * the person's press and Start in the host's dialog, from a server for a conversation within limits. Real
 * HTTP between the host's relay and a stand-in provider that asks whether the host vouched; every place
 * and database is scratch, and every port is one the system gave.
 */

const PLANNER = 'stand.planner'
const OTHER = 'stand.other'
const token = (n: number | string) => `token-${String(n).padStart(26, '0')}`

/* Five agent modules, as five different programs describe themselves: none is known to the host's code. */
const FIVE: { module: string; name: string; tasks: AgentTasks }[] = [
  { module: 'stand.one', name: 'One', tasks: { name: 'One', program: 'One Code', start: '/api/tasks/start', view: '/app?session={session}' } },
  { module: 'stand.two', name: 'Two', tasks: { name: 'Two', program: 'two', start: '/api/task', view: '/app?open={session}&task=1' } },
  { module: 'stand.three', name: 'Three', tasks: { name: 'Three', program: 'Three CLI', start: '/api/tasks/start-now', view: '/app?conversation={session}' } },
  { module: 'stand.four', name: 'Four', tasks: { name: 'Four', program: 'four', start: '/api/v1/tasks/start', view: '/app?session={session}' } },
  { module: 'stand.five', name: 'Five', tasks: { name: 'Five', program: 'five code', start: '/api/start', view: '/app?s={session}' } },
]
const ONE = FIVE[0]!

/** Stands for the modules' origins: answers each one's `start` as the test says, after asking whether the host vouched. */
interface Posted {
  path: string
  body: Record<string, unknown>
}

let folder: string
let file: string
let db: Database
let project: Project
let elsewhere: Project
let now: number
let records: Map<string, Omit<Recorded, 'projectUid'>>
let rule: StartsRule
let answers: (path: string, body: Record<string, unknown>) => Response | Promise<Response>
let posted: Posted[]
let refusedPass: number
let server: ReturnType<typeof Bun.serve>
let lists: ActivityItem[][]
let failures: string[]
let working: Map<string, AtWork>
let agents: typeof FIVE
let onKehikko: string[]
let primary: string | null
let woken: string[]
let wakes: { ok: true } | { ok: false; why: string }
let calls: ServiceCalls
let starts: AgentStarts
let nextHandle = 0

const accepted = () => Response.json({ outcome: 'started', session: `h-${(nextHandle += 1)}`, pending: true })

/** This host, as it is made when it starts: again over the same database is a restart. */
function boot(): void {
  starts = new AgentStarts(db, () => now)
  const providers = (service: string) => (service === AGENT_TASKS ? agents.map((one) => ({ module: one.module, name: one.name, placed: null, descriptor: one.tasks })) : [])
  calls = new ServiceCalls({
    starts,
    known: (module) => module === PLANNER || module === OTHER,
    may: (module, capability) => module === PLANNER && capability === 'services:call',
    nameOf: (module) => ({ [PLANNER]: 'Planner', [OTHER]: 'Other' })[module] ?? FIVE.find((one) => one.module === module)?.name ?? module,
    pathOf: (id) => (id === project.id ? project.path : id === elsewhere.id ? elsewhere.path : null),
    kehikkoAt: (id, key) => (id === project.id && (key === null || key === 'wide') ? { id: 7, key: 'wide', name: 'Wide' } : id === elsewhere.id ? { id: 8, key: 'far', name: 'Far' } : null),
    taskAgent: (id, root, kehikko) => taskAgentOn({ providers, agentsOn: () => ({ agents: onKehikko, primary, kehikko: 'Journey' }) }, id, root, kehikko),
    providers,
    originOf: async (module) => (agents.some((one) => one.module === module) ? `http://127.0.0.1:${server.port}` : null),
    wake: async (module) => {
      woken.push(module)
      return wakes
    },
    resolve: (one) => resolveHere(db, one, null, async (_module, asked) => records.get(asked) ?? null),
    uidOf: (id) => (id === project.id ? project.uid! : elsewhere.uid!),
    rule: () => rule,
    atWork: async (one) => working.get(one.token) ?? 'unknown',
    list: (_project, items) => lists.push(items),
    failed: (_row, why) => failures.push(why),
    news: () => {},
  })
}

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'service-calls-')))
  file = join(folder, 'frame.sqlite')
  db = open(file)
  ensureDoorPlaces(db)
  ensureSettings(db)
  const make = (name: string) => {
    const at = mkdtempSync(join(folder, `${name}-`))
    const added = addProject(db, at, name)
    if (!added.ok) throw new Error(added.why)
    return added.project
  }
  project = make('thesis')
  elsewhere = make('other')
  now = Date.now()
  rule = 'limits'
  records = new Map()
  posted = []
  lists = []
  failures = []
  woken = []
  wakes = { ok: true }
  working = new Map()
  agents = [ONE]
  onKehikko = [ONE.module]
  primary = null
  refusedPass = 0
  nextHandle = 0
  answers = accepted
  server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const url = new URL(request.url)
      if (!spendServerPass(request.headers.get('x-kehikot-pass'))) {
        refusedPass += 1
        return Response.json({ ok: false, error: 'not vouched for' }, { status: 403 })
      }
      const body = (await request.json()) as Record<string, unknown>
      posted.push({ path: url.pathname, body })
      return answers(url.pathname, body)
    },
  })
  boot()
})

afterEach(() => {
  server.stop(true)
  db.close()
  rmSync(folder, { recursive: true, force: true })
})

/** A conversation the host knows, with its token; `made` now. */
function conversation(n: number | string, over: Partial<Omit<Recorded, 'projectUid'>> & { module?: string; in?: Project } = {}): string {
  const one = token(n)
  const { module = ONE.module, in: where = project, ...place } = over
  /* Issued at a time of its own, as any two things are. */
  now += 5
  expect(issue(db, one, module, where.uid!, now)).toBe(true)
  now += 5
  records.set(one, { epic: 'methods', parts: ['login'], kehikko: 'wide', conversation: `c-${n}`, ...place })
  return one
}

const BODY = { title: 'Wire it up', brief: 'Do the step.\nThen say so.' }
const ask = (body: unknown = BODY, over: Record<string, unknown> = {}) => ({ service: 'agent.tasks', op: 'start', body, ...over })
const asServer = (of: string | undefined, body: unknown = BODY, module = PLANNER, asked: { named: boolean; project: string | null } = { named: false, project: null }): Promise<ServicesCallResult> =>
  calls.server(module, { ...ask(body), ...(of === undefined ? {} : { token: of }) }, asked)
const page = (body: unknown = BODY, over: Partial<{ module: string; project: number; kehikko: string | null; params: unknown }> = {}) => ({ module: PLANNER, project: project.id, kehikko: 'wide' as string | null, params: ask(body), ...over })
const press = (body: unknown = BODY, over: Partial<{ agent: string | null; again: boolean; module: string }> = {}) =>
  calls.start({ ...page(body, over.module ? { module: over.module } : {}), from: { epic: 'methods', parts: ['login'] }, agent: over.agent ?? null, again: over.again ?? false })
const offered = async (body: unknown = BODY, over = {}) => {
  const got = await calls.offer(page(body, over))
  if (!('offer' in got)) throw new Error(`no offer: ${got.result.why}`)
  return got.offer
}
const declined = (why: string): ServicesCallResult => ({ outcome: 'declined', why, answer: null })
const report = (module: string, session: string, over = {}) => calls.reported(module, { session, outcome: 'started', conversation: null, why: '', ...over })

describe('who answers', () => {
  test('a page’s is the page’s, a server’s is /host/server-ask: /host/call answers neither, and it is told only to a module that declares it', () => {
    expect(ANSWERED_BY_THE_VIEW as readonly string[]).toContain('services.call')
    expect(answer(PLANNER, 'services.call', ask(), { knownModule: () => true } as never)).toMatchObject({ ok: false })
    expect(answeredFor(['services:call'])).toContain('services.call')
    expect(answeredFor(['services:read'])).not.toContain('services.call')
  })

  test('the POSTs are the page’s alone, and no tool of the host’s door reaches them', () => {
    const origin = 'http://127.0.0.1:4170'
    const self = own({}, 4171, [origin])
    const asked = (path: string, headers: Record<string, string>) => refusal({ method: 'POST', pathname: path, headers: new Headers({ host: '127.0.0.1:4171', 'content-type': 'application/json', ...headers }) }, self)
    for (const path of [SERVICE_CALL_ROUTES.offer.path, SERVICE_CALL_ROUTES.start.path, '/host/settings']) {
      expect(PAGE_ONLY).toContain(path)
      expect(asked(path, {})?.status).toBe(403)
      expect(asked(path, { origin: 'http://127.0.0.1:9999' })?.status).toBe(403)
      expect(asked(path, { origin })).toBeNull()
    }
    /* The project orchestrator's start_in_space (protocol 2.122.0) is its own and answers it alone, through its own limits; it reaches no page route and no setting. */
    expect(TOOL_NAMES.filter((name) => /service|(^|_)start_/.test(name) && name !== 'start_in_space')).toEqual([])
  })

  test('a server’s question without the capability is refused, with it answered, and one over 64 KB declined in words', async () => {
    const seen: unknown[] = []
    const desk = (may: boolean) =>
      serverAskDesk({
        known: () => true,
        originOf: async () => 'http://127.0.0.1:1',
        may: () => may,
        projectAt: (at) => (at === '/p' ? '/p' : null),
        answer: () => ({ ok: true, data: {} }) as never,
        calls: async (module, params, asked) => {
          seen.push({ module, asked })
          return calls.server(module, params, asked)
        },
        fetch: (async (input: string | URL) => {
          const url = new URL(String(input))
          const said = serverPassReply('GET', url.pathname, url.searchParams)!
          return Response.json(said.body, { status: said.status })
        }) as unknown as typeof fetch,
      })
    const url = new URL(`http://127.0.0.1:4180${SERVER_ASK_PATH}`)
    const asking = (params: unknown, project?: string) => new Request(url, { method: 'POST', body: JSON.stringify({ module: PLANNER, pass: mintServerPass(), method: 'services.call', params, ...(project ? { project } : {}) }) })
    expect(await (await desk(false).route(asking(ask()), url))!.json()).toMatchObject({ ok: false, refused: 'grant' })
    expect(seen).toEqual([])
    expect(await (await desk(true).route(asking({ ...ask(), token: token(9) }, '/nowhere'), url))!.json()).toMatchObject({ ok: true, data: { outcome: 'declined', why: SERVICE_CALL_SAYS.noPlace } })
    expect(seen).toEqual([{ module: PLANNER, asked: { named: true, project: null } }])
    const large = await (await desk(true).route(asking({ ...ask({ title: 't', brief: 'x'.repeat(70 * 1024) }), token: token(9) }), url))!.json()
    expect(large).toMatchObject({ ok: true, data: { outcome: 'declined', why: SERVICE_CALL_SAYS.tooLarge } })
    expect(posted).toEqual([])
  })
})

describe('what a call may say', () => {
  /* `agent.tasks.stop` is open since protocol 2.125.0: see its own block below. */
  const closed: [string, string][] = [
    ['agent.tasks', 'view'],
    ['agent.tasks', 'constructor'],
    ['conversations.finder', 'bring'],
    ['work.queue', 'run'],
    ['nobody.knows', 'start'],
  ]
  test('a closed operation is refused in words, from a page and a server', async () => {
    const of = conversation(1)
    for (const [service, op] of closed) {
      const why = `Kehikot does not relay ${service}.${op} for a module.`
      expect(await calls.offer(page(BODY, { params: ask(BODY, { service, op }) }))).toEqual({ result: declined(why) })
      expect(await calls.server(PLANNER, { ...ask(BODY, { service, op }), token: of }, { named: false, project: null })).toEqual(declined(why))
    }
    expect(posted).toEqual([])
  })

  test('what the host says is refused with any value, naming it', async () => {
    const of = conversation(1)
    for (const key of ['project', 'place', 'folder', 'branch', 'checkout', 'provider', 'asker']) {
      const why = `The body says ${key}, which is Kehikot’s to say. Leave it out.`
      for (const value of [null, '', '/etc', { module: 'stand.one' }]) {
        expect(await calls.offer(page({ ...BODY, [key]: value }))).toEqual({ result: declined(why) })
        expect(await press({ ...BODY, [key]: value })).toMatchObject({ phase: 'failed', why })
        expect(await asServer(of, { ...BODY, [key]: value })).toEqual(declined(why))
      }
    }
    expect(posted).toEqual([])
    expect(db.query('select * from agent_starts').all()).toEqual([])
  })

  test('a module that did not declare it, or is not registered, is declined at the press too', async () => {
    expect(await press(BODY, { module: OTHER })).toMatchObject({ phase: 'failed', why: expect.stringContaining('services:call') })
    expect(await press(BODY, { module: 'stand.nobody' })).toMatchObject({ phase: 'failed', why: START_SAYS.noModule })
    expect(posted).toEqual([])
  })

  test('a hostile brief: shown as it is sent, with what is not seen taken out; markup and a leading dash are text; 8001 characters are declined', async () => {
    const brief = '--dangerously-skip ‮evil‬​ <img src=x onerror=alert(1)> </mark>\u0007\u{e0041} [x](https://e)'
    const said = '--dangerously-skip evil <img src=x onerror=alert(1)> </mark> [x](https://e)'
    const offer = await offered({ title: 'A ‮title', brief })
    expect(offer).toMatchObject({ title: 'A title', brief: said })
    await press({ title: 'A ‮title', brief })
    expect(posted[0]!.body).toMatchObject({ title: 'A title', brief: said })
    const of = conversation(1)
    expect(await asServer(of, { title: 't', brief: 'x'.repeat(8001) })).toEqual(declined('The body does not fit agent.tasks.start: brief.'))
    expect(await calls.offer(page({ title: 't', brief: 'x'.repeat(8001) }))).toEqual({ result: declined('The body does not fit agent.tasks.start: brief.') })
    expect(await calls.offer(page({ title: 'two\nlines', brief: 'b' }))).toMatchObject({ result: { outcome: 'declined' } })
    expect(posted.length).toBe(1)
    /* The longest there may be goes whole: a session's own cut at 2000 is not this. */
    await press({ title: 'long', brief: 'y'.repeat(8000) })
    expect((posted[1]!.body.brief as string).length).toBe(8000)
  })
})

describe('from a page: the person’s press on Start', () => {
  test('the offer says who asks, the agent, where it works and the whole text, and starts nothing', async () => {
    expect(await offered()).toEqual({
      from: { module: PLANNER, name: 'Planner' },
      service: 'agent.tasks',
      op: 'start',
      ...BODY,
      agent: { module: ONE.module, name: 'One' },
      choose: [],
      update: [],
      placed: true,
      at: { id: 7, key: 'wide', name: 'Wide' },
      folder: project.path,
      runs: expect.stringContaining('Nothing is copied or checked out'),
      had: null,
      step: null,
    })
    expect(posted).toEqual([])
    expect(db.query('select * from agent_starts').all()).toEqual([])
  })

  test('started once, vouched for, at the person’s place, with who asked as data and no folder', async () => {
    expect(await press()).toMatchObject({ agent: { module: ONE.module, name: 'One' }, phase: 'starting', where: 'Wide', session: 'h-1' })
    expect(posted).toEqual([{ path: '/api/tasks/start', body: { project: project.path, ...BODY, place: { epic: 'methods', parts: ['login'], kehikko: 'wide' }, asker: { module: PLANNER } } }])
    expect(refusedPass).toBe(0)
    /* The person's own start is no conversation's: nothing in the Inbox's list, nothing counted. */
    expect(lists).toEqual([])
  })

  test('two presses, at once and later, start it once; a failed one may be tried again', async () => {
    const [a, b] = await Promise.all([press(), press()])
    expect(posted.length).toBe(1)
    expect(a.id).toBe(b.id)
    expect((await press()).id).toBe(a.id)
    expect((await offered()).had).toMatchObject({ id: a.id, phase: 'starting' })
    report(ONE.module, 'h-1', { outcome: 'failed', why: 'One Code is not signed in.' })
    expect(calls.state(project.id, a.id)).toMatchObject({ phase: 'failed', why: 'One couldn’t start “Wire it up”: One Code is not signed in.' })
    expect(failures).toEqual(['One couldn’t start “Wire it up”: One Code is not signed in.'])
    expect((await offered()).had).toBeNull()
    expect((await press()).id).not.toBe(a.id)
    expect(posted.length).toBe(2)
    /* Another title is another start, and after ten minutes so is the same one. */
    await press({ ...BODY, title: 'Other' })
    now += START_LIMITS.sameMs + 1
    await press()
    expect(posted.length).toBe(4)
  })

  test('one nothing is known of is not started again by itself, only when the person says so', async () => {
    const first = await press()
    now += STARTING_MOST_MS + 1
    expect(calls.state(project.id, first.id)).toMatchObject({ phase: 'unknown', why: expect.stringContaining('has not said whether it started') })
    expect((await press()).id).toBe(first.id)
    expect((await press(BODY, { again: true })).id).not.toBe(first.id)
    expect(posted.length).toBe(2)
  })

  test('the kehikko’s primary, its only agent, or the one the person chose of those offered — never another', async () => {
    agents = FIVE
    onKehikko = FIVE.map((one) => one.module)
    expect(await offered()).toMatchObject({ agent: null, choose: FIVE.map(({ module, name }) => ({ module, name })) })
    expect(await press()).toMatchObject({ phase: 'failed' })
    expect(await press(BODY, { agent: 'stand.elsewhere' })).toMatchObject({ phase: 'failed', why: expect.stringContaining('Open it again to choose another') })
    expect(posted).toEqual([])
    expect(await press(BODY, { agent: 'stand.three' })).toMatchObject({ phase: 'starting', agent: { module: 'stand.three' } })
    primary = 'stand.four'
    expect(await offered({ ...BODY, title: 'b' })).toMatchObject({ agent: { module: 'stand.four' }, choose: [] })
    expect(await press({ ...BODY, title: 'b' })).toMatchObject({ agent: { module: 'stand.four' } })
    expect(await press({ ...BODY, title: 'c' }, { agent: 'stand.one' })).toMatchObject({ phase: 'failed' })
  })

  test('no agent: said, nothing started; one not on the kehikko is offered as Adopt offers it', async () => {
    agents = []
    onKehikko = []
    expect(await offered()).toMatchObject({ agent: null, choose: [], placed: false })
    expect(await press()).toMatchObject({ phase: 'failed', why: START_SAYS.noAgent })
    agents = [ONE]
    expect(await offered()).toMatchObject({ agent: { module: ONE.module }, placed: false })
  })

  test('not running: brought up for it, and why not in words', async () => {
    await press()
    expect(woken).toEqual([ONE.module])
    wakes = { ok: false, why: 'One is stopped. Press Start on it in the Kehikko modules menu, then try again.' }
    expect(await press({ ...BODY, title: 'b' })).toMatchObject({ phase: 'failed', why: wakes.why })
    expect(posted.length).toBe(1)
  })

  test('every answer a provider may give is said in words, and none is taken for a start', async () => {
    const cases: [string, () => Response, 'failed' | 'unknown', string][] = [
      ['declines', () => Response.json({ outcome: 'declined', session: null, why: 'One Code is not installed.' }), 'failed', 'One didn’t start it: One Code is not installed.'],
      ['refuses', () => Response.json({ ok: false, error: 'It takes no more today.' }, { status: 403 }), 'failed', 'One didn’t start it: It takes no more today.'],
      ['garbled', () => new Response('<html>'), 'unknown', 'One may not have started it: It answered with something that cannot be read'],
      ['nameless', () => Response.json({ outcome: 'started', session: null }), 'unknown', 'not which conversation that is'],
      ['elsewhere', () => Response.redirect('http://127.0.0.1:1/', 307), 'unknown', 'It did not answer'],
      ['oversized', () => Response.json({ outcome: 'started', session: 's', more: 'x'.repeat(70 * 1024) }), 'unknown', 'more than can be taken'],
    ]
    for (const [title, answered, phase, why] of cases) {
      answers = answered
      expect(await press({ ...BODY, title })).toMatchObject({ phase, why: expect.stringContaining(why) })
    }
  })

  test('one that answers after the start’s wait is not known to have started', async () => {
    /* The start's wait is the module's check of the pass and then the protocol's own (`START_LIMITS.relayMs`, #721).
       Answered here, once the wait is over, and under a name of its own: an answer on a timer came in a
       later test on a slow machine and took that test's `h-1`. */
    let late: (answer: Response) => void = () => {}
    answers = () => new Promise<Response>((done) => (late = done))
    const said = await press()
    /* The page is answered first (`ANSWER_WITHIN_MS`), still starting; the rest is news. */
    for (let waited = 0; calls.state(project.id, said.id)?.phase === 'starting' && waited < START_LIMITS.relayMs + 1000; waited += 50) await Bun.sleep(50)
    expect(calls.state(project.id, said.id)).toMatchObject({ phase: 'unknown', why: expect.stringContaining('did not answer in time') })
    late(Response.json({ outcome: 'started', session: 'h-late', pending: true }))
    await Bun.sleep(1)
    expect(calls.state(project.id, said.id)).toMatchObject({ phase: 'unknown' })
  }, START_LIMITS.relayMs + 5000)

})

describe('from a server: a conversation’s start', () => {
  test('in the conversation’s own project and place, with no dialog; the caller is not told which conversation it is', async () => {
    const of = conversation(1)
    expect(await asServer(of)).toEqual({ outcome: 'answered', why: '', answer: { outcome: 'started', pending: true, why: '' } })
    expect(posted[0]!.body).toEqual({ project: project.path, ...BODY, place: { epic: 'methods', parts: ['login'], kehikko: 'wide', space: ['methods', 'login'] }, asker: { module: PLANNER, session: 'c-1' } })
    expect(lists.at(-1)).toEqual([
      expect.objectContaining({ id: 'start:1', state: 'done', priority: 'low', label: 'Started “Wire it up” with One', detail: 'Asked for by a conversation of One (c-1), through Planner.', place: { epic: 'methods', parts: ['login'], kehikko: 'wide' } }),
    ])
    expect(startOfItem('start:1')).toBe(1)
    expect(startOfItem('start:0')).toBeNull()
    expect(startOfItem('offer:1')).toBeNull()
  })

  test('no token, an unknown one, one whose module has no record, and another project are declined in words', async () => {
    expect(await asServer(undefined)).toEqual(declined(SERVICE_CALL_SAYS.noPlace))
    expect(await asServer(token('unknown'))).toEqual(declined(SERVICE_CALL_SAYS.noPlace))
    const silent = conversation(2)
    records.delete(silent)
    expect(await asServer(silent)).toEqual(declined(SERVICE_CALL_SAYS.noPlace))
    const nameless = conversation(3, { conversation: null })
    expect(await asServer(nameless)).toEqual(declined(START_SAYS.unnamed))
    const of = conversation(4)
    expect(await asServer(of, BODY, PLANNER, { named: true, project: elsewhere.path })).toEqual(declined(START_SAYS.elsewhere))
    expect(await asServer(of, BODY, PLANNER, { named: true, project: null })).toEqual(declined(START_SAYS.elsewhere))
    expect(posted).toEqual([])
    /* A token of a conversation in the other project starts there, whatever project is on screen here. */
    const far = conversation(5, { in: elsewhere, kehikko: 'far' })
    expect(await asServer(far, BODY, PLANNER, { named: true, project: elsewhere.path })).toMatchObject({ outcome: 'answered' })
    expect(posted.map((one) => one.body.project)).toEqual([elsewhere.path])
  })

  test('two agents and none primary: told to ask the person; none: unavailable', async () => {
    const of = conversation(1)
    agents = FIVE.slice(0, 2)
    onKehikko = agents.map((one) => one.module)
    /* #632: who they are, which kehikko, and where the person chooses — a place in the header they can find. */
    const placed = await asServer(of)
    expect(placed).toEqual(declined(chooseSaid('Journey', ['One', 'Two'], true)))
    expect(placed).toEqual(declined('Nothing was started: One and Two can start work on the kehikko “Journey”, and none of them is its primary agent. The person chooses one in ' + PRIMARY_AT + '. Then ask again.'))
    expect(PRIMARY_AT).toContain('“kehikko settings…”')
    /* None of them is on that kehikko: it can have no primary, so the person is told to put one on it, not to choose one. */
    onKehikko = []
    const installed = await asServer(of)
    expect(installed).toEqual(declined(chooseSaid('Journey', ['One', 'Two'], false)))
    expect((installed as { why: string }).why).toContain('no agent module is on the kehikko “Journey”')
    expect((installed as { why: string }).why).toContain('“put it on this kehikko”')
    /* Said whole, not cut at the reason's limit, with five agents and a long kehikko name. */
    const long = 'k'.repeat(60)
    const five = ['Antigravity', 'Claude Code', 'Codex', 'OpenCode', 'Mistral Vibe']
    for (const placedThere of [true, false]) expect(chooseSaid(long, five, placedThere).length).toBeLessThanOrEqual(400)
    agents = []
    onKehikko = []
    expect(await asServer(of)).toEqual({ outcome: 'unavailable', why: START_SAYS.noAgent, answer: null })
    expect(db.query('select * from agent_starts').all()).toEqual([])
  })

  test('depth is 1: by the id it reported, by its handle, and by its token once its id changed', async () => {
    const parent = conversation('p')
    await asServer(parent)
    report(ONE.module, 'h-1', { conversation: 'child' })
    const child = conversation('child', { conversation: 'child' })
    expect(await asServer(child, { ...BODY, title: 'grandchild' })).toEqual(declined(START_SAYS.depth))
    /* Carried on under another id: its token is what it is known by. */
    records.set(child, { ...records.get(child)!, conversation: 'child-again' })
    expect(await asServer(child, { ...BODY, title: 'grandchild' })).toEqual(declined(START_SAYS.depth))
    /* Moved to another project: still one that was started. */
    issue(db, child, ONE.module, elsewhere.uid!, now)
    expect(await asServer(child, { ...BODY, title: 'grandchild' })).toEqual(declined(START_SAYS.depth))
    /* Started by a press of the person's: theirs, and it may. */
    await press({ ...BODY, title: 'by hand' })
    report(ONE.module, 'h-2', { conversation: 'hand' })
    expect(await asServer(conversation('hand', { conversation: 'hand' }), { ...BODY, title: 'from hand' })).toMatchObject({ outcome: 'answered' })
  })

  test('a late id: until its module says which conversation it became, one that may be it starts nothing', async () => {
    const parent = conversation('p')
    await asServer(parent)
    now += 1500
    const child = conversation('late', { conversation: 'real-id' })
    expect(await asServer(child, { ...BODY, title: 'x' })).toEqual(declined(START_SAYS.perhapsDepth))
    /* The parent's own token is older than the start, so it is no doubt of it. */
    expect(await asServer(parent, { ...BODY, title: 'y' })).toMatchObject({ outcome: 'answered' })
    report(ONE.module, 'h-1', { conversation: 'real-id' })
    expect(await asServer(child, { ...BODY, title: 'x' })).toEqual(declined(START_SAYS.depth))
    report(ONE.module, 'h-2', { conversation: 'real-id-2' })
    now += 1500
    expect(await asServer(conversation('unrelated'), { ...BODY, title: 'z' })).toMatchObject({ outcome: 'answered' })
  })

  test('one never reported: what was issued right after it may not start any, however much later', async () => {
    await asServer(conversation('p'))
    now += 1500
    const child = conversation('child', { conversation: 'never-said' })
    now += START_LIMITS.hourMs * 3
    expect(await asServer(child, { ...BODY, title: 'x' })).toEqual(declined(START_SAYS.perhapsDepth))
    expect(await asServer(conversation('muchlater'), { ...BODY, title: 'y' })).toMatchObject({ outcome: 'answered' })
  })

  /*
   * What may be a conversation that was started, whatever came in which order and whatever the clock said:
   * never answered as one that was not. Every order here is the test's own; nothing waits.
   */
  describe('never a no for one that was started', () => {
    /** Every conversation's token was issued, and nothing else was heard of it: by hand, at the time it is now. */
    const issued = (n: string, at = now, over: Partial<Omit<Recorded, 'projectUid'>> = {}): string => {
      expect(issue(db, token(n), ONE.module, project.uid!, at)).toBe(true)
      records.set(token(n), { epic: 'methods', parts: ['login'], kehikko: 'wide', conversation: `c-${n}`, ...over })
      return token(n)
    }
    /** What a report started is done: the module's records are read, with nothing to wait for. */
    const settled = async () => {
      for (let i = 0; i < 20; i += 1) await Promise.resolve()
    }
    const asks = (one: string, title = 'grandchild') => asServer(one, { ...BODY, title })

    test('its token issued in the same millisecond as its start', async () => {
      const parent = conversation('p')
      await asServer(parent)
      expect(await asks(issued('child'))).toEqual(declined(START_SAYS.perhapsDepth))
    })

    test('the clock set back between its start and its token, before it is reported and after', async () => {
      const parent = conversation('p')
      await asServer(parent)
      now -= 90_000
      const child = issued('child')
      expect(await asks(child)).toEqual(declined(START_SAYS.perhapsDepth))
      report(ONE.module, 'h-1', { outcome: 'failed', why: 'One Code has not taken the task.' })
      expect(await asks(child)).toEqual(declined(START_SAYS.perhapsDepth))
      /* The one that asked had its token before it started any, whatever the clock says now. */
      expect(await asks(parent, 'another')).toMatchObject({ outcome: 'answered' })
    })

    test('the clock set back before its report: the order of the tokens says what came first', async () => {
      await asServer(conversation('p'))
      const child = issued('child', now + 60_000)
      now -= 60_000
      report(ONE.module, 'h-1', { outcome: 'failed', why: 'no' })
      expect(await asks(child)).toEqual(declined(START_SAYS.perhapsDepth))
    })

    test('reported as failed while it runs on, under an id nobody said: it starts nothing, then or later', async () => {
      await asServer(conversation('p'))
      now += 1500
      const child = issued('child', now, { conversation: 'runs-on' })
      now += 120_000
      report(ONE.module, 'h-1', { outcome: 'failed', why: 'One Code has not taken the task. It may be asking you something first.' })
      expect(await asks(child)).toEqual(declined(START_SAYS.perhapsDepth))
      now += START_LIMITS.hourMs * 3
      expect(await asks(child)).toEqual(declined(START_SAYS.perhapsDepth))
      db.close()
      db = open(file)
      boot()
      expect(await asks(child)).toEqual(declined(START_SAYS.perhapsDepth))
      /* What was opened after it was said to have failed is not it. */
      expect(await asks(conversation('after'), 'mine')).toMatchObject({ outcome: 'answered' })
    })

    test('reported as failed with its id said: that one', async () => {
      await asServer(conversation('p'))
      report(ONE.module, 'h-1', { outcome: 'failed', conversation: 'runs-on', why: 'no' })
      now += 5000
      expect(await asks(issued('child', now, { conversation: 'runs-on' }))).toEqual(declined(START_SAYS.depth))
    })

    test('reported as failed while it runs on: it holds its place among the ones at work, until its module says it does not', async () => {
      writeStartsMost(db, { running: 1 })
      const parent = conversation('p')
      await asServer(parent)
      now += 1500
      const child = issued('child', now, { conversation: 'runs-on' })
      working.set(child, 'yes')
      report(ONE.module, 'h-1', { outcome: 'failed', why: 'One Code has not taken the task.' })
      expect(await asks(parent, 'second')).toEqual(declined(START_SAYS.running(1)))
      working.delete(child)
      expect(await asks(parent, 'second')).toEqual(declined(START_SAYS.running(1)))
      working.set(child, 'no')
      expect(await asks(parent, 'second')).toMatchObject({ outcome: 'answered' })
    })

    test('a start that failed with no conversation begun holds no place and puts no doubt on any other', async () => {
      writeStartsMost(db, { running: 1 })
      const parent = conversation('p')
      await asServer(parent)
      report(ONE.module, 'h-1', { outcome: 'failed', why: 'One Code is not installed.' })
      now += 10
      expect(await asks(conversation('mine'), 'second')).toMatchObject({ outcome: 'answered' })
      /* Declined at once, and never sent: the same, with a token issued in the same moment. */
      report(ONE.module, `h-${nextHandle}`, { outcome: 'failed', why: 'no' })
      answers = () => Response.json({ outcome: 'declined', session: null, why: 'no' })
      expect(await asks(parent, 'third')).toMatchObject({ answer: { outcome: 'declined' } })
      wakes = { ok: false, why: 'One is stopped.' }
      expect(await asks(parent, 'fourth')).toMatchObject({ outcome: 'unavailable' })
      wakes = { ok: true }
      answers = accepted
      expect(await asks(issued('mine-too'), 'fifth')).toMatchObject({ outcome: 'answered' })
    })

    test('reported under its handle, and another id before it was heard of: its record was read at the report', async () => {
      await asServer(conversation('p'))
      const child = issued('child', now, { conversation: 'h-1' })
      report(ONE.module, 'h-1')
      await settled()
      records.set(child, { ...records.get(child)!, conversation: 'its-own-id' })
      expect(await asks(child)).toEqual(declined(START_SAYS.depth))
    })

    test('another id by the time its report is read: it may be that one', async () => {
      await asServer(conversation('p'))
      const child = issued('child', now, { conversation: 'its-own-id' })
      report(ONE.module, 'h-1')
      await settled()
      expect(await asks(child)).toEqual(declined(START_SAYS.perhapsDepth))
      now += START_LIMITS.hourMs * 3
      expect(await asks(child)).toEqual(declined(START_SAYS.perhapsDepth))
      /* Its module's record names it after all. */
      records.set(child, { ...records.get(child)!, conversation: 'h-1' })
      expect(await asks(child)).toEqual(declined(START_SAYS.depth))
    })

    test('one in doubt is looked for again before another is refused over it', async () => {
      await asServer(conversation('p'))
      const child = issued('child', now, { conversation: 'late-id' })
      const mine = issued('mine')
      records.delete(child)
      report(ONE.module, 'h-1', { conversation: 'late-id' })
      await settled()
      expect(await asks(mine, 'mine')).toEqual(declined(START_SAYS.perhapsDepth))
      records.set(child, { epic: 'methods', parts: ['login'], kehikko: 'wide', conversation: 'late-id' })
      expect(await asks(mine, 'mine')).toMatchObject({ outcome: 'answered' })
    })

    test('carried on under a new id, and that under a new token: still one that was started', async () => {
      await asServer(conversation('p'))
      report(ONE.module, 'h-1', { conversation: 'child' })
      const child = issued('child', now, { conversation: 'child' })
      expect(await asks(child)).toEqual(declined(START_SAYS.depth))
      records.set(child, { ...records.get(child)!, conversation: 'again' })
      expect(await asks(child)).toEqual(declined(START_SAYS.depth))
      now += 5000
      const anew = issued('anew', now, { conversation: 'again' })
      expect(await asks(anew)).toEqual(declined(START_SAYS.depth))
      records.set(anew, { ...records.get(anew)!, conversation: 'and-again' })
      records.set(child, { ...records.get(child)!, conversation: 'elsewhere' })
      expect(await asks(anew)).toEqual(declined(START_SAYS.depth))
      expect(await asks(child)).toEqual(declined(START_SAYS.depth))
    })

    test('a report before the answer, between the answer and the next question, and after the relay gave up', async () => {
      const parent = conversation('p')
      answers = async () => {
        /* Its token and its report, with the answer not given yet. */
        const child = issued('early', now, { conversation: 'early' })
        expect(await asks(child, 'x')).toEqual(declined(START_SAYS.perhapsDepth))
        report(ONE.module, 'h-e', { conversation: 'early' })
        expect(await asks(child, 'x')).toEqual(declined(START_SAYS.perhapsDepth))
        return Response.json({ outcome: 'started', session: 'h-e', pending: true })
      }
      await asServer(parent)
      expect(await asks(token('early'))).toEqual(declined(START_SAYS.depth))
      answers = () => new Response('<html>')
      now += 10
      expect(await asks(parent, 'given up')).toMatchObject({ outcome: 'unavailable' })
      const unsaid = issued('unsaid')
      report(ONE.module, 'h-unsaid', { conversation: 'c-unsaid' })
      expect(await asks(unsaid)).toEqual(declined(START_SAYS.perhapsDepth))
    })

    test('a database from before: what had failed or started there is in doubt for what was issued right after it', async () => {
      await asServer(conversation('p'))
      const child = issued('child', now + 1000, { conversation: 'runs-on' })
      report(ONE.module, 'h-1', { outcome: 'failed', why: 'no' })
      for (const column of ['tokens_at', 'tokens_said']) db.exec(`alter table agent_starts drop column ${column}`)
      db.exec('drop table agent_start_names')
      db.close()
      db = open(file)
      boot()
      now += 5000
      expect(await asks(child)).toEqual(declined(START_SAYS.perhapsDepth))
      now += START_LIMITS.hourMs
      expect(await asks(conversation('muchlater'), 'mine')).toMatchObject({ outcome: 'answered' })
    })
  })

  test('its token is remembered as soon as the host hears from it', async () => {
    await asServer(conversation('p'))
    report(ONE.module, 'h-1', { conversation: 'child' })
    const child = conversation('child', { conversation: 'child' })
    const { here } = await resolveHere(db, child, null, async () => records.get(child)!)
    calls.saw(here, child)
    records.set(child, { ...records.get(child)!, conversation: 'renamed' })
    expect(await asServer(child, { ...BODY, title: 'x' })).toEqual(declined(START_SAYS.depth))
  })

  test('the same title and brief within ten minutes is refused, whichever conversation asks', async () => {
    const [a, b] = [conversation('a'), conversation('b')]
    await asServer(a)
    expect(await asServer(a)).toEqual(declined(START_SAYS.same))
    expect(await asServer(b)).toEqual(declined(START_SAYS.same))
    now += START_LIMITS.sameMs + 1
    report(ONE.module, 'h-1', { conversation: 'x' })
    expect(await asServer(b)).toMatchObject({ outcome: 'answered' })
    /* And two in the same moment are one. */
    const both = await Promise.all([asServer(a, { ...BODY, title: 'twice' }), asServer(b, { ...BODY, title: 'twice' })])
    expect(both.map((one) => one.outcome).sort()).toEqual(['answered', 'declined'])
    /* A press of the person's counts as the same too. */
    await press({ ...BODY, title: 'pressed' })
    expect(await asServer(a, { ...BODY, title: 'pressed' })).toEqual(declined(START_SAYS.same))
  })

  /** Four at work: each one reported, its token issued and its module asked of it. */
  async function four(): Promise<string> {
    const of = conversation('p')
    for (let i = 1; i <= STARTS_MOST_DEFAULT.running; i += 1) {
      expect(await asServer(of, { ...BODY, title: `step ${i}` })).toMatchObject({ outcome: 'answered' })
      report(ONE.module, `h-${nextHandle}`, { conversation: `w-${i}` })
      now += 10
      working.set(conversation(`w${i}`, { conversation: `w-${i}` }), 'yes')
    }
    return of
  }

  test('four at work in a project, and no more until one is known not to be; not known counts; a restart forgets none', async () => {
    const of = await four()
    const fifth = () => asServer(of, { ...BODY, title: 'fifth' })
    expect(await fifth()).toEqual(declined(START_SAYS.running(4)))
    working.set(token('w2'), 'unknown')
    expect(await fifth()).toEqual(declined(START_SAYS.running(4)))
    db.close()
    db = open(file)
    boot()
    expect(await fifth()).toEqual(declined(START_SAYS.running(4)))
    /* Another project has its own. */
    expect(await asServer(conversation('far', { in: elsewhere, kehikko: 'far' }))).toMatchObject({ outcome: 'answered' })
    /* Four asked at once when there is room for one: one. */
    working.set(token('w2'), 'no')
    const rush = await Promise.all(['a', 'b', 'c', 'd'].map((title) => asServer(of, { ...BODY, title })))
    expect(rush.filter((one) => one.outcome === 'answered').length).toBe(1)
    expect(rush.filter((one) => one.why === START_SAYS.running(4)).length).toBe(3)
  })

  test('one that may not have started at all holds its place for an hour, not for the day', async () => {
    const of = conversation('p')
    answers = () => new Response('<html>')
    for (let i = 1; i <= STARTS_MOST_DEFAULT.running; i += 1) expect(await asServer(of, { ...BODY, title: `n ${i}` })).toMatchObject({ outcome: 'unavailable' })
    expect(await asServer(of, { ...BODY, title: 'more' })).toEqual(declined(START_SAYS.running(4)))
    now += START_LIMITS.hourMs + 1
    expect(await asServer(of, { ...BODY, title: 'more' })).toMatchObject({ outcome: 'unavailable' })
    expect(posted.length).toBe(STARTS_MOST_DEFAULT.running + 1)
  })

  test('twelve an hour in a project, failed ones too, through a restart; a person’s press is not counted or held', async () => {
    const of = conversation('p')
    answers = () => Response.json({ outcome: 'declined', session: null, why: 'no' })
    for (let i = 1; i <= STARTS_MOST_DEFAULT.hour; i += 1) expect(await asServer(of, { ...BODY, title: `n ${i}` })).toMatchObject({ outcome: 'answered', answer: { outcome: 'declined' } })
    const more = () => asServer(of, { ...BODY, title: 'more' })
    expect(await more()).toEqual(declined(START_SAYS.hour(12)))
    db.close()
    db = open(file)
    boot()
    expect(await more()).toEqual(declined(START_SAYS.hour(12)))
    answers = accepted
    expect(await press({ ...BODY, title: 'by hand' })).toMatchObject({ phase: 'starting' })
    now += START_LIMITS.hourMs + 1
    expect(await more()).toMatchObject({ outcome: 'answered' })
  })

  test('two modules, and a forger with other conversations’ tokens, share the project’s one limit', async () => {
    const of = [1, 2, 3, 4, 5].map((n) => conversation(n))
    for (let i = 0; i < STARTS_MOST_DEFAULT.running; i += 1) expect(await asServer(of[i], { ...BODY, title: `t ${i}` }, i % 2 ? OTHER : PLANNER)).toMatchObject({ outcome: 'answered' })
    expect(await asServer(of[4], { ...BODY, title: 'fifth' }, OTHER)).toEqual(declined(START_SAYS.running(4)))
    /* Made-up conversations of a module that vouches for them: still the same four. */
    for (let n = 0; n < 5; n += 1) expect(await asServer(conversation(`fake${n}`, { module: 'stand.hostile' }), { ...BODY, title: `fake ${n}` })).toEqual(declined(START_SAYS.running(4)))
  })

  test('Never: nothing is started, whoever asks; the person’s own press still is', async () => {
    rule = 'never'
    expect(await asServer(conversation(1))).toEqual(declined(START_SAYS.never))
    expect(posted).toEqual([])
    expect(await press()).toMatchObject({ phase: 'starting' })
  })

  test('an agent that did not come up: nothing was sent, said so, and it may be asked again', async () => {
    const of = conversation(1)
    wakes = { ok: false, why: 'One is not running and did not answer within 3 s of being started.' }
    expect(await asServer(of)).toMatchObject({ outcome: 'unavailable', why: expect.stringContaining('did not come up in time') })
    wakes = { ok: true }
    expect(await asServer(of)).toMatchObject({ outcome: 'answered' })
    expect(posted.length).toBe(1)
  })
})

describe('what is kept', () => {
  test('a restart between the acceptance and the report: the report finds its row, and a failure is said', async () => {
    const first = await press()
    const of = conversation(1)
    await asServer(of, { ...BODY, title: 'asked' })
    db.close()
    db = open(file)
    boot()
    expect(calls.state(project.id, first.id)).toMatchObject({ phase: 'starting' })
    expect(report(ONE.module, 'h-1', { outcome: 'failed', why: 'One Code asks whether to trust the folder' })).toBe(true)
    expect(failures).toEqual(['One couldn’t start “Wire it up”: One Code asks whether to trust the folder.'])
    expect(report(ONE.module, 'h-2', { outcome: 'failed', why: 'no' })).toBe(true)
    expect(lists.at(-1)![0]).toMatchObject({ label: 'One couldn’t start “asked”', detail: expect.stringContaining('One couldn’t start') })
    /* Said once where it is listed: not a notice beside it. */
    expect(failures.length).toBe(1)
  })

  test('a report that comes before the answer is not lost; another module’s, or of another session, is nothing to it', async () => {
    answers = () => {
      report(ONE.module, 'h-early', { conversation: 'c-early' })
      report('stand.two', 'h-early', { outcome: 'failed', why: 'not mine' })
      return Response.json({ outcome: 'started', session: 'h-early', pending: true })
    }
    expect(await press()).toMatchObject({ phase: 'started', session: 'c-early' })
    expect(report('stand.two', 'h-early')).toBe(false)
    expect(report(ONE.module, 'h-other')).toBe(false)
    expect(calls.state(project.id, 1)).toMatchObject({ phase: 'started' })
    expect(calls.state(elsewhere.id, 1)).toBeNull()
  })

  test('the brief is not kept, and whether one works is not', async () => {
    await press({ title: 't', brief: 'a secret of mine' })
    const row = db.query<Record<string, unknown>, []>('select * from agent_starts').get()!
    expect(JSON.stringify(row)).not.toContain('a secret of mine')
    expect(Object.keys(row).sort()).toEqual([
      'agent',
      'agent_name',
      'asker_module',
      'asker_session',
      'at',
      'checkout',
      'conversation',
      'depth',
      'draft',
      'folder',
      'handle',
      'id',
      'maker',
      'module',
      'outcome',
      'parent',
      'place',
      'prepare',
      'project',
      'same',
      'space',
      'step',
      'stop_said',
      'stopped',
      'title',
      'token',
      'tokens_at',
      'tokens_said',
      'tree',
      'why',
      'works',
    ])
  })
})

describe('the five', () => {
  for (const one of FIVE)
    test(`${one.name}: started at its own route, with its own name in the words`, async () => {
      agents = [one]
      onKehikko = [one.module]
      expect(await press()).toMatchObject({ agent: { module: one.module, name: one.name }, phase: 'starting' })
      expect(await asServer(conversation(1, { module: one.module }), { ...BODY, title: 'b' })).toMatchObject({ outcome: 'answered' })
      expect(posted.map((each) => each.path)).toEqual([one.tasks.start, one.tasks.start])
      report(one.module, 'h-' + (nextHandle - 1), { outcome: 'failed', why: 'x' })
      expect(failures).toEqual([`${one.name} couldn’t start “Wire it up”: x.`])
    })
})

describe('with the protocol’s own stand-in provider, which asks the host whether it vouched', () => {
  let provider: FakeServiceProvider
  let host: ReturnType<typeof Bun.serve>
  beforeEach(async () => {
    host = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (request) => Response.json({ ok: true, minted: spendServerPass(new URL(request.url).searchParams.get('pass')) }) })
    provider = await fakeServiceProvider({ hosts: () => `http://127.0.0.1:${host.port}` })
    agents = [{ ...ONE, tasks: provider.tasks }]
    server.stop(true)
    server = { port: Number(new URL(provider.origin).port), stop: () => {} } as never
  })
  afterEach(async () => {
    await provider.close()
    host.stop(true)
  })

  test('a press and a conversation’s call are vouched for, each with who asked; a refusal is in its own words', async () => {
    expect(await press()).toMatchObject({ phase: 'starting' })
    expect(await asServer(conversation(1), { ...BODY, title: 'b' })).toMatchObject({ outcome: 'answered' })
    expect(provider.started.map((one) => one.asker)).toEqual([{ module: PLANNER }, { module: PLANNER, session: 'c-1' }])
    expect(provider.refused).toEqual([])
    provider.behaviour = 'refuses'
    const no = await press({ ...BODY, title: 'c' })
    expect(no).toMatchObject({ phase: 'failed' })
    expect(no.why).toBe('One didn’t start it: It takes no more tasks today. Ask tomorrow.')
    expect(JSON.stringify(no)).not.toContain('127.0.0.1')
  })
})

describe('the routes', () => {
  const desk = () => serviceCallDesk({ calls, hasProject: (id) => id === project.id })
  const post = async (path: string, body: unknown) => {
    const url = new URL(`http://127.0.0.1:4180${path}`)
    const response = (await desk().route(new Request(url, { method: 'POST', body: JSON.stringify(body) }), url))!
    return { status: response.status, body: (await response.json()) as Record<string, any> }
  }
  test('offer, start and how it stands; what is not a call is refused, and a method of another kind is not this desk’s', async () => {
    const got = await post(SERVICE_CALL_ROUTES.offer.path, page())
    expect(got.body.offer).toMatchObject({ title: 'Wire it up' })
    const started = await post(SERVICE_CALL_ROUTES.start.path, { ...page(), from: { epic: 'methods', parts: [], space: ['methods', 'deep', 'er'] }, agent: ONE.module })
    expect(started.body.start).toMatchObject({ phase: 'starting', id: 1 })
    expect(posted[0]!.body.place).toEqual({ epic: 'methods', parts: [], kehikko: 'wide', space: ['methods', 'deep', 'er'] })
    const url = new URL(`http://127.0.0.1:4180${SERVICE_CALL_ROUTES.state.path}?project=${project.id}&id=1`)
    expect(await (await desk().route(new Request(url), url))!.json()).toMatchObject({ ok: true, start: { id: 1 } })
    expect((await post(SERVICE_CALL_ROUTES.offer.path, { module: PLANNER, project: 999, params: {} })).status).toBe(400)
    expect((await post(SERVICE_CALL_ROUTES.start.path, 'x')).status).toBe(400)
    expect((await post(SERVICE_CALL_ROUTES.start.path, { ...page(), params: { service: 'agent.tasks' } })).body.start).toMatchObject({ phase: 'failed', why: SERVICE_CALL_SAYS.malformed })
    const del = new URL(`http://127.0.0.1:4180${SERVICE_CALL_ROUTES.start.path}`)
    expect(await desk().route(new Request(del, { method: 'DELETE' }), del)).toBeNull()
  })
})

describe('whether a started conversation is at work', () => {
  const said = async (place: unknown, status = 200): Promise<AtWork> => {
    const answering = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => Response.json({ ok: true, place }, { status }) })
    try {
      return await atWork({ originOf: async () => `http://127.0.0.1:${answering.port}` }, { module: 'stand.one', token: token(1), project: '/p' })
    } finally {
      answering.stop(true)
    }
  }
  const place = { conversation: 'c', epic: null, parts: [], kehikko: null }
  test('only its module’s no is a no; silence is not known', async () => {
    expect(await said({ ...place, facts: { running: true } })).toBe('yes')
    expect(await said({ ...place, facts: { running: true, working: true } })).toBe('yes')
    expect(await said({ ...place, facts: { running: true, working: false } })).toBe('no')
    expect(await said({ ...place, facts: { running: false } })).toBe('no')
    expect(await said(null)).toBe('no')
    expect(await said(place)).toBe('unknown')
    expect(await said(place, 500)).toBe('unknown')
    expect(await atWork({ originOf: async () => null }, { module: 'x', token: token(1), project: '/p' })).toBe('no')
    expect(await atWork({ originOf: async () => 'http://127.0.0.1:1' }, { module: 'x', token: token(1), project: '/p' })).toBe('unknown')
  })
})

describe('Settings: agents may start agents', () => {
  test('within limits unless the person says never; a row that cannot be read is never', () => {
    expect(readStartsRule(db)).toBe('limits')
    writeStartsRule(db, 'never')
    expect(readStartsRule(db)).toBe('never')
    writeStartsRule(db, 'limits')
    expect(readStartsRule(db)).toBe('limits')
    for (const value of ['{"rule":"always"}', 'not json', '{}']) {
      db.query("update settings set value = ? where key = 'agents-start-agents'").run(value)
      expect(readStartsRule(db)).toBe('never')
    }
    for (const bad of [null, {}, { rule: 'yes' }, { rule: 'limits', more: 1 }, 'never', ['never']]) expect(startsRuleChange(bad)).toBeNull()
  })
  test('read and changed at the settings route', async () => {
    const route = settingsRoute({ db, status: () => ({ at: null, running: false, modules: [], problems: [] }), skillsAt: () => '', hook: () => ({ file: '', on: null }) })
    const url = new URL('http://127.0.0.1:4180/host/settings')
    const post = async (starts: unknown) => (await route(new Request(url, { method: 'POST', body: JSON.stringify({ starts }) }), url))!
    const most = STARTS_MOST_DEFAULT
    expect(((await (await route(new Request(url), url))!.json()) as { starts: unknown }).starts).toEqual({ rule: 'limits', most })
    expect(((await (await post({ rule: 'never' })).json()) as { starts: unknown }).starts).toEqual({ rule: 'never', most })
    expect((await post({ rule: 'ask' })).status).toBe(400)
    expect(readStartsRule(db)).toBe('never')
  })
})

describe('Settings: how many agents may start', () => {
  const MOST_KEY = 'agents-start-agents-most'
  const kept = () => db.query<{ value: string }, [string]>('select value from settings where key = ?').get(MOST_KEY)?.value ?? null
  const store = (value: string) => db.query('insert into settings (key, value) values (?, ?) on conflict (key) do update set value = excluded.value').run(MOST_KEY, value)
  const route = () => settingsRoute({ db, status: () => ({ at: null, running: false, modules: [], problems: [] }), skillsAt: () => '', hook: () => ({ file: '', on: null }) })
  const url = new URL('http://127.0.0.1:4180/host/settings')
  const post = async (starts: unknown) => {
    const response = (await route()(new Request(url, { method: 'POST', body: typeof starts === 'string' ? starts : JSON.stringify({ starts }) }), url))!
    return { status: response.status, body: (await response.json()) as { starts?: { rule: StartsRule; most: StartsMost }; why?: string } }
  }
  const read = async () => ((await (await route()(new Request(url), url))!.json()) as { starts: { rule: StartsRule; most: StartsMost } }).starts

  test('four and twelve unless the person says others, within 1 to 10 and 1 to 60', async () => {
    expect(STARTS_MOST).toEqual({ running: { min: 1, max: 10, default: 4 }, hour: { min: 1, max: 60, default: 12 } })
    expect(await read()).toEqual({ rule: 'limits', most: { running: 4, hour: 12 } })
    expect(kept()).toBeNull()
    for (const most of [{ running: 1, hour: 1 }, { running: 10, hour: 60 }]) {
      expect((await post({ most })).body.starts).toEqual({ rule: 'limits', most })
      expect(readStartsMost(db)).toEqual(most)
    }
  })

  test('hostile values are refused in words and change nothing', async () => {
    await post({ most: { running: 6, hour: 30 } })
    const before = kept()
    const numbers = [0, -1, 11, 1.5, 1e9, '6', null, true, [6], { valueOf: 6 }, '']
    const bodies: unknown[] = [
      ...numbers.map((running) => ({ most: { running } })),
      ...[0, 61, -5, 12.5, '12', null, false, [12]].map((hour) => ({ most: { hour } })),
      { most: {} },
      { most: null },
      { most: 6 },
      { most: [6, 12] },
      { most: { running: 6, depth: 2 } },
      { most: { sameMs: 0 } },
      { most: { running: 5 }, rule: 'limits' },
      { most: { running: 5 }, more: 1 },
      { running: 5 },
      { rule: 'limits', most: { running: 5 } },
      {},
      null,
      [],
      6,
    ]
    for (const body of bodies) {
      const got = await post(body)
      expect([body, got.status]).toEqual([body, 400])
      expect(got.body.why).toContain('1 to 10')
      expect(startsMostChange(body)).toBeNull()
    }
    /* As it comes over the wire: what JSON can say and an object literal cannot. */
    for (const raw of ['{"starts":"limits"}', '{"starts":{"most":{"__proto__":{"running":9}}}}', '{"starts":{"__proto__":{"most":{"running":9}}}}', '{"starts":{"most":{"running":1e400}}}', '{"starts":{"most":{"running":9,"running":99}}}', '{"starts":{"most":{"constructor":4}}}']) expect((await post(raw)).status).toBe(400)
    expect(kept()).toBe(before)
    expect(await read()).toEqual({ rule: 'limits', most: { running: 6, hour: 30 } })
  })

  test('a number that cannot be read is its default, the other one is kept, and the rule is as it was', () => {
    for (const [value, most] of [
      ['not json', STARTS_MOST_DEFAULT],
      ['', STARTS_MOST_DEFAULT],
      ['null', STARTS_MOST_DEFAULT],
      ['[]', STARTS_MOST_DEFAULT],
      ['7', STARTS_MOST_DEFAULT],
      ['"x"', STARTS_MOST_DEFAULT],
      ['{"running":99,"hour":"12"}', STARTS_MOST_DEFAULT],
      ['{"running":0,"hour":0}', STARTS_MOST_DEFAULT],
      ['{"running":1e400,"hour":-1}', STARTS_MOST_DEFAULT],
      ['{"running":2}', { running: 2, hour: 12 }],
      ['{"running":"2","hour":5}', { running: 4, hour: 5 }],
      ['{"__proto__":{"running":9}}', STARTS_MOST_DEFAULT],
    ] as const) {
      store(value)
      for (const rule of ['limits', 'never'] as const) {
        writeStartsRule(db, rule)
        expect([value, readStartsMost(db), readStartsRule(db)]).toEqual([value, most, rule])
      }
    }
    db.exec('drop table settings')
    expect(readStartsMost(db)).toEqual(STARTS_MOST_DEFAULT)
    expect(readStartsRule(db)).toBe('never')
    /* What is written over one that cannot be read is whole. */
    ensureSettings(db)
    store('not json')
    writeStartsMost(db, { hour: 7 })
    expect(JSON.parse(kept()!)).toEqual({ running: 4, hour: 7 })
  })

  test('Never stays Never: no change of a number turns it, and no number gets past it', async () => {
    writeStartsRule(db, 'never')
    expect((await post({ most: { running: 10, hour: 60 } })).body.starts).toEqual({ rule: 'never', most: { running: 10, hour: 60 } })
    rule = readStartsRule(db)
    expect(await asServer(conversation('p'))).toEqual(declined(START_SAYS.never))
    /* And turning the rule changes no number. */
    expect((await post({ rule: 'limits' })).body.starts).toEqual({ rule: 'limits', most: { running: 10, hour: 60 } })
    expect((await post({ rule: 'never' })).body.starts).toEqual({ rule: 'never', most: { running: 10, hour: 60 } })
    /* An unreadable rule is Never whatever the numbers are. */
    db.query("update settings set value = 'x' where key = 'agents-start-agents'").run()
    expect(await read()).toEqual({ rule: 'never', most: { running: 10, hour: 60 } })
  })

  test('Never said while the ones at work are asked about starts none', async () => {
    const of = conversation('p')
    await atWorkNow(of, ['first'])
    const looked: string[] = []
    const look = calls as unknown as { deps: { atWork(one: { token: string }): Promise<AtWork> } }
    look.deps.atWork = async (one) => {
      looked.push(one.token)
      rule = 'never'
      return 'no'
    }
    const got = await asServer(of, { ...BODY, title: 'second' })
    expect(looked).toEqual([token('first')])
    expect(got).toEqual(declined(START_SAYS.never))
    expect(posted).toHaveLength(1)
  })

  test('two windows: each changes one number, and neither undoes the other', async () => {
    const [one, two] = [await read(), await read()]
    expect(one).toEqual(two)
    await post({ most: { running: 7 } })
    expect((await post({ most: { hour: 20 } })).body.starts!.most).toEqual({ running: 7, hour: 20 })
    await Promise.all([post({ most: { running: 2 } }), post({ most: { hour: 3 } }), post({ rule: 'never' })])
    expect(await read()).toEqual({ rule: 'never', most: { running: 2, hour: 3 } })
    /* Both change the same one: the last holds. */
    await post({ most: { running: 5 } })
    await post({ most: { running: 6 } })
    expect((await read()).most.running).toBe(6)
  })

  /** Started by conversations, reported, and at work as their module says. */
  async function atWorkNow(of: string, names: readonly string[]): Promise<void> {
    for (const name of names) {
      expect(await asServer(of, { ...BODY, title: name })).toMatchObject({ outcome: 'answered' })
      report(ONE.module, `h-${nextHandle}`, { conversation: name })
      now += 10
      working.set(conversation(name, { conversation: name }), 'yes')
    }
  }

  test('a larger number lets more start at once, a smaller one fewer, with no restart; the words say it', async () => {
    const of = conversation('p')
    await atWorkNow(of, ['a', 'b', 'c', 'd'])
    const next = (title: string) => asServer(of, { ...BODY, title })
    expect(await next('e')).toEqual(declined(START_SAYS.running(4)))
    writeStartsMost(db, { running: 6 })
    await atWorkNow(of, ['e', 'f'])
    expect(await next('g')).toEqual(declined(START_SAYS.running(6)))
    const before = posted.length
    writeStartsMost(db, { running: 1 })
    expect(await next('g')).toEqual(declined(START_SAYS.running(1)))
    /* Nothing running was ended, asked or told: nothing was sent to its module, and each is as it was. */
    expect(posted).toHaveLength(before)
    expect(db.query<{ n: number }, []>("select count(*) as n from agent_starts where outcome = 'started'").get()!.n).toBe(6)
    expect(lists.at(-1)!.map((one) => one.state)).toEqual(Array(6).fill('done'))
    /* Down to the one that is left, there is still no room; with none, there is. */
    for (const name of ['a', 'b', 'c', 'd', 'e']) working.set(token(name), 'no')
    expect(await next('g')).toEqual(declined(START_SAYS.running(1)))
    working.set(token('f'), 'no')
    expect(await next('g')).toMatchObject({ outcome: 'answered' })
  })

  test('an hour’s number too, and a restart forgets neither', async () => {
    const of = conversation('p')
    answers = () => Response.json({ outcome: 'declined', session: null, why: 'no' })
    const next = (title: string) => asServer(of, { ...BODY, title })
    writeStartsMost(db, { hour: 2 })
    for (const title of ['a', 'b']) expect(await next(title)).toMatchObject({ outcome: 'answered' })
    expect(await next('c')).toEqual(declined(START_SAYS.hour(2)))
    db.close()
    db = open(file)
    boot()
    expect(readStartsMost(db)).toEqual({ running: 4, hour: 2 })
    expect(await next('c')).toEqual(declined(START_SAYS.hour(2)))
    writeStartsMost(db, { hour: 3 })
    expect(await next('c')).toMatchObject({ outcome: 'answered' })
    expect(await next('d')).toEqual(declined(START_SAYS.hour(3)))
    writeStartsMost(db, { hour: 1 })
    expect(await next('d')).toEqual(declined(START_SAYS.hour(1)))
    /* The person's own press is held by neither. */
    expect(await press({ ...BODY, title: 'by hand' })).toMatchObject({ phase: 'failed' })
    now += START_LIMITS.hourMs + 1
    expect(await next('d')).toMatchObject({ outcome: 'answered' })
  })

  test('unreadable numbers hold as the defaults, never as none', async () => {
    store('{"running":1000000,"hour":null}')
    const of = conversation('p')
    for (let i = 1; i <= 4; i += 1) expect(await asServer(of, { ...BODY, title: `n ${i}` })).toMatchObject({ outcome: 'answered' })
    expect(await asServer(of, { ...BODY, title: 'n 5' })).toEqual(declined(START_SAYS.running(4)))
  })

  test('many of a day are asked about so many at a time, the newest first, and no more once there is no room', async () => {
    const of = conversation('p')
    const rows = ASKED_AT_ONCE * 2 + 5
    const insert = db.query("insert into agent_starts (project, module, asker_module, asker_session, agent, agent_name, title, same, folder, handle, conversation, token, outcome, at) values (?, 'm', 'stand.one', 's', 'stand.one', 'One', 't', ?, '/', ?, ?, ?, 'started', ?)")
    for (let i = 0; i < rows; i += 1) insert.run(project.id, `same-${i}`, `o-${i}`, `o-${i}`, `tok-${i}`, now - START_LIMITS.hourMs * 2 + i)
    let out = 0
    let most = 0
    let asked: string[] = []
    let say: AtWork = 'no'
    const look = calls as unknown as { deps: { atWork(one: { token: string }): Promise<AtWork> } }
    look.deps.atWork = async (one) => {
      asked.push(one.token)
      most = Math.max(most, (out += 1))
      await Bun.sleep(1)
      out -= 1
      return say
    }
    expect(await asServer(of, { ...BODY, title: 'x' })).toMatchObject({ outcome: 'answered' })
    expect([asked.length, most]).toEqual([rows, ASKED_AT_ONCE])
    expect(asked[0]).toBe(`tok-${rows - 1}`)
    /* A few of the newest at work, under the person's number: the older ones are asked too, and there is room. */
    asked = []
    const busy = new Set([`tok-${rows - 1}`, `tok-${rows - 2}`])
    const plain = look.deps.atWork
    look.deps.atWork = async (one) => (await plain(one), busy.has(one.token) ? 'yes' : 'no')
    expect(await asServer(of, { ...BODY, title: 'z' })).toMatchObject({ outcome: 'answered' })
    expect(asked.length).toBe(rows)
    look.deps.atWork = plain
    asked = []
    say = 'unknown'
    expect(await asServer(of, { ...BODY, title: 'y' })).toEqual(declined(START_SAYS.running(4)))
    expect(asked.length).toBeLessThanOrEqual(ASKED_AT_ONCE)
  })

  test('the words say the person’s numbers, everywhere they say one', () => {
    expect(STARTS_WORDS.rules.limits({ running: 7, hour: 33 })).toContain('at most 7 at work at once and 33 an hour in a project')
    expect(START_SAYS.running(7)).toBe('Nothing was started: 7 conversations started by agents are at work in this project, and the person said at most 7 at once (Settings › Conversations). Wait for one, or ask the person.')
    expect(START_SAYS.running(1)).toContain('a conversation started by an agent is at work')
    expect(START_SAYS.hour(33)).toContain('agents have started 33 conversations in this project within the hour, and the person said at most 33 an hour')
    expect(START_SAYS.hour(1)).toContain('agents have started a conversation in this project')
    for (const said of [START_SAYS.running(7), START_SAYS.hour(7)]) expect(said).not.toMatch(/\b(4|12|four|twelve)\b/)
  })

  test('what is typed: clamped to the bounds, or nothing', () => {
    for (const [text, running, hour] of [['3', 3, 3], ['0', 1, 1], ['-4', 1, 1], ['999', 10, 60], ['2.6', 3, 3], [' 5 ', 5, 5], ['1e1', 10, 10]] as const) expect([startsCountFromInput('running', text), startsCountFromInput('hour', text)]).toEqual([running, hour])
    for (const text of ['', ' ', 'ten', 'NaN', 'Infinity', '5; 6']) expect(startsCountFromInput('running', text)).toBeNull()
  })

  test('no agent changes them: the page’s alone, and no tool of the host’s door names them', () => {
    expect(PAGE_ONLY).toContain('/host/settings')
    const self = own({}, 4171, ['http://127.0.0.1:4170'])
    const asked = (headers: Record<string, string>) => refusal({ method: 'POST', pathname: '/host/settings', headers: new Headers({ host: '127.0.0.1:4171', 'content-type': 'application/json', ...headers }) }, self)
    expect(asked({})?.status).toBe(403)
    expect(asked({ origin: 'http://127.0.0.1:9999' })?.status).toBe(403)
    expect(asked({ origin: 'null' })?.status).toBe(403)
    expect(asked({ origin: 'http://127.0.0.1:4170', 'sec-fetch-site': 'same-origin' })).toBeNull()
    /* Everything that writes the row, in the whole server: the settings route, and nothing under the door. */
    const writers = [...new Bun.Glob('**/*.ts').scanSync(join(import.meta.dir, '../server'))].filter((path) => /writeStarts(?:Most|Rule)|agents-start-agents/.test(readFileSync(join(import.meta.dir, '../server', path), 'utf8')))
    expect(writers.sort()).toEqual(['settings/agentSettings.ts', 'settings/startsRule.ts'])
    /* The project orchestrator's start_in_space (protocol 2.122.0) is its own and answers it alone, through its own limits; it reaches no page route and no setting. */
    expect(TOOL_NAMES.filter((name) => /(^|_)start|limit/.test(name) && name !== 'start_in_space')).toEqual([])
  })
})

test('a long title and a long name fit the Inbox’s line, whatever became of it', () => {
  for (const phase of ['started', 'failed', 'unknown', 'starting'] as const) {
    const label = startLabel({ agent: { module: 'm', name: 'N'.repeat(200) }, title: 't'.repeat(200), phase })
    expect(label.length).toBeLessThanOrEqual(120)
    expect(label).toContain('“t')
  }
  expect(hereOf(db, { projectUid: 'nobody', epic: null, parts: [], kehikko: null }, 'token')).toBeNull()
})

describe('a start’s token, for whose turn a step is (`tokenOf`)', () => {
  /** A start whose module answered with a handle and has issued no token the row knows. */
  const startRow = (handle: string): number => {
    const { lastInsertRowid } = db
      .query(
        `insert into agent_starts (project, module, agent, agent_name, title, same, folder, outcome, handle, at, tokens_at)
         values (?, ?, ?, ?, 'Wire it up', 'same', ?, 'accepted', ?, ?, (select coalesce(max(rowid), 0) from door_tokens))`,
      )
      .run(project.id, PLANNER, ONE.module, ONE.name, project.path, handle, now)
    return Number(lastInsertRowid)
  }
  const rowToken = (id: number) => db.query<{ token: string | null }, [number]>('select token from agent_starts where id = ?').get(id)!.token

  test('found as the relay finds it — a token its module issued since, whose record is that conversation — and bound to the row', async () => {
    const id = startRow('h-7')
    conversation('other', { conversation: 'someone-else' })
    const its = conversation('mine', { conversation: 'h-7' })
    expect(await calls.tokenOf(id)).toBe(its)
    expect(rowToken(id)).toBe(its)
    /* Bound: asked again, the row's own, with nothing looked up. */
    records.clear()
    expect(await calls.tokenOf(id)).toBe(its)
  })
  test('none found: null, and the row is left as it was; no such start: null', async () => {
    const id = startRow('h-8')
    conversation('other', { conversation: 'someone-else' })
    expect(await calls.tokenOf(id)).toBeNull()
    expect(rowToken(id)).toBeNull()
    expect(await calls.tokenOf(999_999)).toBeNull()
  })
})

describe('agent.tasks.stop (protocol 2.125.0): only what this module started, relayed to the agent’s stop route', () => {
  const STOPS = { ...ONE, tasks: { ...ONE.tasks, stop: '/api/tasks/stop' } }
  /** A start in this host's record: by `module`, its conversation `session`, for a step when given. */
  const startedBy = (module: string, session: string, step: { epic: string; id: string } | null = null) =>
    db
      .query(
        `insert into agent_starts (project, module, agent, agent_name, title, same, folder, outcome, handle, conversation, at, step)
         values (?, ?, ?, ?, 'Wire it up', 'same', ?, 'started', ?, ?, ?, ?)`,
      )
      .run(project.id, module, ONE.module, ONE.name, project.path, session, session, now, step ? JSON.stringify({ module, ...step }) : null)
  const stopAsServer = (of: string, body: Record<string, unknown>, module = PLANNER) => calls.server(module, { service: 'agent.tasks', op: 'stop', body, token: of }, { named: false, project: null })
  const stopPage = (body: Record<string, unknown>) => ({ ...page(BODY), params: { service: 'agent.tasks', op: 'stop', body } })

  test('the happy path: the host’s project, session and reason go to the stop route; the answer is told as stopped', async () => {
    agents = [STOPS]
    startedBy(PLANNER, 'run-1', { epic: 'methods', id: 'wire' })
    answers = (path) => (path === '/api/tasks/stop' ? Response.json({ outcome: 'stopped' }) : accepted())
    const said = await stopAsServer(conversation(1), { forStep: { epic: 'methods', id: 'wire' } })
    expect(said).toEqual({ outcome: 'answered', why: '', answer: { outcome: 'stopped', why: 'Its conversation was stopped.' } })
    expect(posted).toHaveLength(1)
    expect(posted[0]!.path).toBe('/api/tasks/stop')
    expect(posted[0]!.body).toMatchObject({ project: project.path, session: 'run-1', why: 'The module that started it asked for it to stop.', asker: { module: PLANNER } })
    expect(posted[0]!.body).not.toHaveProperty('forStep')
  })

  test('another module’s conversation, a person-started one and a step nobody started for: notYours, nothing relayed', async () => {
    agents = [STOPS]
    startedBy(OTHER, 'theirs')
    const notYours: ServicesCallResult = { outcome: 'answered', why: '', answer: { outcome: 'notYours', why: 'Nothing was stopped: Kehikot did not start that conversation for this module. A module stops only what it started itself.' } }
    expect(await stopAsServer(conversation(1), { session: 'theirs' })).toEqual(notYours)
    /* A conversation the person started in its agent has no row at all. */
    expect(await stopAsServer(conversation(2), { session: 'c-2' })).toEqual(notYours)
    expect(await stopAsServer(conversation(3), { forStep: { epic: 'methods', id: 'never-started' } })).toEqual(notYours)
    expect(posted).toEqual([])
  })

  test('an agent with no stop route: cannot, in words, nothing relayed', async () => {
    startedBy(PLANNER, 'run-1')
    const said = await stopAsServer(conversation(1), { session: 'run-1' })
    expect(said).toEqual({ outcome: 'answered', why: '', answer: { outcome: 'cannot', why: 'Nothing was stopped: the agent in use cannot stop a conversation yet.' } })
    expect(posted).toEqual([])
  })

  test('stops count against no start limit, and the person’s Never on starts does not hold a stop', async () => {
    agents = [STOPS]
    startedBy(PLANNER, 'run-1')
    rule = 'never'
    answers = () => Response.json({ outcome: 'gone' })
    const said = await stopAsServer(conversation(1), { session: 'run-1' })
    expect(said.answer).toEqual({ outcome: 'stopped', why: 'Its conversation was no longer running.' })
    expect(db.query<{ n: number }, []>('select count(*) as n from agent_starts').get()!.n).toBe(1)
  })

  test('from a page: the dialog on a fresh press says which conversation and why, and Stop relays it', async () => {
    agents = [STOPS]
    startedBy(PLANNER, 'run-1')
    answers = () => Response.json({ outcome: 'stopped' })
    const got = await calls.offer(stopPage({ session: 'run-1' }))
    if (!('offer' in got)) throw new Error(got.result.why)
    expect(got.offer).toMatchObject({ op: 'stop', title: 'Wire it up', brief: 'The module that started it asked for it to stop.', agent: { module: ONE.module } })
    expect(posted).toEqual([])
    const refused = await calls.offer(stopPage({ session: 'nobody' }))
    expect('result' in refused && refused.result.answer).toEqual({ outcome: 'notYours', why: expect.any(String) })
    const state = await calls.start({ ...stopPage({ session: 'run-1' }), from: { epic: 'methods', parts: [] }, agent: null, again: false })
    expect(state.stop).toEqual({ outcome: 'stopped', why: 'Its conversation was stopped.' })
    expect(posted.map((one) => one.path)).toEqual(['/api/tasks/stop'])
    expect(startSaid(state)).toBe('Its conversation was stopped.')
  })

  test('the dialog’s words cover a stop', async () => {
    const { askedSaid, START_DIALOG } = await import('../src/canvas/StartDialog.tsx')
    expect(askedSaid({ op: 'stop', from: { module: PLANNER, name: 'Planner' } })).toBe('Planner asks Kehikot to stop a conversation it started.')
    expect(askedSaid({ op: 'start', from: { module: PLANNER, name: 'Planner' } })).toBe('Planner asks Kehikot to start a conversation with an agent.')
    expect(START_DIALOG.stopTitle).toBe('Stop a conversation?')
  })
})

/* ---------------------------------------------------------------- protocol 2.126.0: a conversation that only reads */

describe('preparing: a start that only reads, for a module’s draft', () => {
  const READER: AgentTasks = { ...ONE.tasks, takes: ['prepare'], reads: 'One Code runs in its read-only mode.' }
  const DRAFTING = { ...BODY, prepare: true, draft: { id: 'd-1' } }
  const startedRow = () => starts.since(project.id, 0).at(-1)!

  test('to an agent that cannot be held to reading, nothing is sent and the person is told why, before any dialog', async () => {
    const got = await calls.offer(page(DRAFTING))
    expect(got).toMatchObject({ result: { outcome: 'declined', why: PREPARE_SAYS.cannot('One') } })
    const pressed = await press(DRAFTING)
    expect(pressed.phase).toBe('failed')
    const one = conversation(1)
    expect((await asServer(one, DRAFTING)).outcome).toBe('declined')
    expect(posted).toHaveLength(0)
  })

  test('to one that can, it is sent with the draft as the calling module’s own, and the row says so', async () => {
    agents = [{ ...ONE, tasks: READER }]
    const pressed = await press(DRAFTING)
    expect(pressed.phase).not.toBe('failed')
    expect(posted[0]!.body).toMatchObject({ prepare: true, draft: { module: PLANNER, id: 'd-1', epic: null } })
    expect(posted[0]!.body).not.toHaveProperty('folder')
    expect(startedRow()).toMatchObject({ prepare: true, draft: { module: PLANNER, id: 'd-1', epic: null } })
    const one = conversation(2)
    expect((await asServer(one, { ...DRAFTING, draft: { id: 'd-2', epic: 'methods' } })).outcome).toBe('answered')
    expect(startedRow()).toMatchObject({ prepare: true, draft: { module: PLANNER, id: 'd-2', epic: 'methods' } })
  })

  test('an ordinary start is not marked', async () => {
    agents = [{ ...ONE, tasks: READER }]
    await press()
    expect(startedRow()).toMatchObject({ prepare: false, draft: null })
  })

  test('the open drafts are listed for the page, and closing one stops it and takes it off at once', async () => {
    agents = [{ ...ONE, tasks: { ...READER, stop: '/api/tasks/stop' } }]
    await press(DRAFTING)
    await press()
    expect(calls.drafts(project.id)).toEqual([{ id: startedRow().id - 1, module: PLANNER, draft: { module: PLANNER, id: 'd-1', epic: null }, agent: { module: ONE.module, name: 'One' }, session: 'h-1' }])
    answers = (path) => (path === '/api/tasks/stop' ? Response.json({ outcome: 'stopped', why: '' }) : accepted())
    const stopped = await calls.start({ ...page(undefined, { params: { service: 'agent.tasks', op: 'stop', body: { forDraft: 'd-1' } } }), from: { epic: null, parts: [] }, agent: null, again: false })
    expect(stopped.stop?.outcome).toBe('stopped')
    expect(calls.drafts(project.id)).toEqual([])
    /* Another module's draft of the same id is not this one's to close. */
    const theirs = await calls.start({ ...page(undefined, { module: OTHER, params: { service: 'agent.tasks', op: 'stop', body: { forDraft: 'd-1' } } }), from: { epic: null, parts: [] }, agent: null, again: false })
    expect(theirs.stop?.outcome).not.toBe('stopped')
  })

  test('the drafts route answers a project it holds', async () => {
    agents = [{ ...ONE, tasks: READER }]
    await press(DRAFTING)
    const desk = serviceCallDesk({ calls, hasProject: (id) => id === project.id })
    const url = new URL(`http://127.0.0.1:4171${SERVICE_CALL_ROUTES.drafts.path}?project=${project.id}`)
    const said = (await (await desk.route(new Request(url), url))!.json()) as { drafts: unknown[] }
    expect(said.drafts).toHaveLength(1)
    const none = new URL(`http://127.0.0.1:4171${SERVICE_CALL_ROUTES.drafts.path}?project=999`)
    expect((await desk.route(new Request(none), none))!.status).toBe(404)
  })
})
