import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AGENT_TASKS, SERVER_ASK_PATH, SERVICE_CALL_SAYS, type ActivityItem, type AgentTasks, type ServicesCallResult } from 'kehikot-module-protocol'
import { mintServerPass, serverPassReply, spendServerPass } from 'kehikot-module-protocol/serve'
import { fakeServiceProvider, type FakeServiceProvider } from 'kehikot-module-protocol/testing'

import { Adoption } from '../server/agents/adoption.ts'
import { STARTING_MOST_MS } from '../server/agents/adoptTasks.ts'
import { AgentStarts } from '../server/agents/agentStarts.ts'
import { atWork, type AtWork } from '../server/agents/atWork.ts'
import { SERVICE_CALL_ROUTES, serviceCallDesk } from '../server/agents/serviceCallRoutes.ts'
import { ServiceCalls } from '../server/agents/serviceCalls.ts'
import { answer } from '../server/answers/answers.ts'
import { serverAskDesk } from '../server/answers/serverAsk.ts'
import { PAGE_ONLY, own, refusal } from '../server/guard.ts'
import { TOOL_NAMES } from '../server/mcp/mcp.ts'
import { ensureDoorPlaces, hereOf, issue, resolveHere, type Recorded } from '../server/messages/doorPlaces.ts'
import { open } from '../server/projects/canvases.ts'
import { addProject, type Project } from '../server/projects/projects.ts'
import { ensureSettings, settingsRoute } from '../server/settings/agentSettings.ts'
import { readStartsRule, writeStartsRule } from '../server/settings/startsRule.ts'
import { ANSWERED_BY_THE_VIEW, answeredFor } from '../src/shared/division.ts'
import { START_LIMITS, START_SAYS, startLabel, startOfItem, startsRuleChange, type StartsRule } from '../src/shared/serviceCalls.ts'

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
  const adoption = new Adoption({
    db,
    notices: { seen: () => null, track: () => null },
    pathOf: () => null,
    epics: () => [],
    rows: () => [],
    editRef: () => ({ outcome: 'declined', why: '' }),
    providers,
    originOf: async () => null,
    agentsOn: () => ({ agents: onKehikko, primary }),
    changed: () => {},
  })
  calls = new ServiceCalls({
    starts,
    known: (module) => module === PLANNER || module === OTHER,
    may: (module, capability) => module === PLANNER && capability === 'services:call',
    nameOf: (module) => ({ [PLANNER]: 'Planner', [OTHER]: 'Other' })[module] ?? FIVE.find((one) => one.module === module)?.name ?? module,
    pathOf: (id) => (id === project.id ? project.path : id === elsewhere.id ? elsewhere.path : null),
    kehikkoAt: (id, key) => (id === project.id && (key === null || key === 'wide') ? { id: 7, key: 'wide', name: 'Wide' } : id === elsewhere.id ? { id: 8, key: 'far', name: 'Far' } : null),
    taskAgent: (id, root, kehikko) => adoption.taskAgent(id, root, kehikko),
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
const offered = (body: unknown = BODY, over = {}) => {
  const got = calls.offer(page(body, over))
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
    expect(TOOL_NAMES.filter((name) => /service|start_/.test(name))).toEqual([])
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
  const closed: [string, string][] = [
    ['agent.tasks', 'stop'],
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
      expect(calls.offer(page(BODY, { params: ask(BODY, { service, op }) }))).toEqual({ result: declined(why) })
      expect(await calls.server(PLANNER, { ...ask(BODY, { service, op }), token: of }, { named: false, project: null })).toEqual(declined(why))
    }
    expect(posted).toEqual([])
  })

  test('what the host says is refused with any value, naming it', async () => {
    const of = conversation(1)
    for (const key of ['project', 'place', 'folder', 'branch', 'checkout', 'provider', 'asker']) {
      const why = `The body says ${key}, which is Kehikot’s to say. Leave it out.`
      for (const value of [null, '', '/etc', { module: 'stand.one' }]) {
        expect(calls.offer(page({ ...BODY, [key]: value }))).toEqual({ result: declined(why) })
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
    const offer = offered({ title: 'A ‮title', brief })
    expect(offer).toMatchObject({ title: 'A title', brief: said })
    await press({ title: 'A ‮title', brief })
    expect(posted[0]!.body).toMatchObject({ title: 'A title', brief: said })
    const of = conversation(1)
    expect(await asServer(of, { title: 't', brief: 'x'.repeat(8001) })).toEqual(declined('The body does not fit agent.tasks.start: brief.'))
    expect(calls.offer(page({ title: 't', brief: 'x'.repeat(8001) }))).toEqual({ result: declined('The body does not fit agent.tasks.start: brief.') })
    expect(calls.offer(page({ title: 'two\nlines', brief: 'b' }))).toMatchObject({ result: { outcome: 'declined' } })
    expect(posted.length).toBe(1)
    /* The longest there may be goes whole: a session's own cut at 2000 is not this. */
    await press({ title: 'long', brief: 'y'.repeat(8000) })
    expect((posted[1]!.body.brief as string).length).toBe(8000)
  })
})

describe('from a page: the person’s press on Start', () => {
  test('the offer says who asks, the agent, where it works and the whole text, and starts nothing', () => {
    expect(offered()).toEqual({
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
    expect(offered().had).toMatchObject({ id: a.id, phase: 'starting' })
    report(ONE.module, 'h-1', { outcome: 'failed', why: 'One Code is not signed in.' })
    expect(calls.state(project.id, a.id)).toMatchObject({ phase: 'failed', why: 'One couldn’t start “Wire it up”: One Code is not signed in.' })
    expect(failures).toEqual(['One couldn’t start “Wire it up”: One Code is not signed in.'])
    expect(offered().had).toBeNull()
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
    expect(offered()).toMatchObject({ agent: null, choose: FIVE.map(({ module, name }) => ({ module, name })) })
    expect(await press()).toMatchObject({ phase: 'failed' })
    expect(await press(BODY, { agent: 'stand.elsewhere' })).toMatchObject({ phase: 'failed', why: expect.stringContaining('Open it again to choose another') })
    expect(posted).toEqual([])
    expect(await press(BODY, { agent: 'stand.three' })).toMatchObject({ phase: 'starting', agent: { module: 'stand.three' } })
    primary = 'stand.four'
    expect(offered({ ...BODY, title: 'b' })).toMatchObject({ agent: { module: 'stand.four' }, choose: [] })
    expect(await press({ ...BODY, title: 'b' })).toMatchObject({ agent: { module: 'stand.four' } })
    expect(await press({ ...BODY, title: 'c' }, { agent: 'stand.one' })).toMatchObject({ phase: 'failed' })
  })

  test('no agent: said, nothing started; one not on the kehikko is offered as Adopt offers it', async () => {
    agents = []
    onKehikko = []
    expect(offered()).toMatchObject({ agent: null, choose: [], placed: false })
    expect(await press()).toMatchObject({ phase: 'failed', why: START_SAYS.noAgent })
    agents = [ONE]
    expect(offered()).toMatchObject({ agent: { module: ONE.module }, placed: false })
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

  test('one that answers after the protocol’s wait is not known to have started', async () => {
    answers = async () => {
      await Bun.sleep(3400)
      return accepted()
    }
    expect(await press()).toMatchObject({ phase: 'unknown', why: expect.stringContaining('did not answer in time') })
  }, 8000)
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
    expect(await asServer(of)).toEqual(declined(START_SAYS.choose))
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
    for (let i = 1; i <= START_LIMITS.running; i += 1) {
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
    expect(await fifth()).toEqual(declined(START_SAYS.running))
    working.set(token('w2'), 'unknown')
    expect(await fifth()).toEqual(declined(START_SAYS.running))
    db.close()
    db = open(file)
    boot()
    expect(await fifth()).toEqual(declined(START_SAYS.running))
    /* Another project has its own. */
    expect(await asServer(conversation('far', { in: elsewhere, kehikko: 'far' }))).toMatchObject({ outcome: 'answered' })
    /* Four asked at once when there is room for one: one. */
    working.set(token('w2'), 'no')
    const rush = await Promise.all(['a', 'b', 'c', 'd'].map((title) => asServer(of, { ...BODY, title })))
    expect(rush.filter((one) => one.outcome === 'answered').length).toBe(1)
    expect(rush.filter((one) => one.why === START_SAYS.running).length).toBe(3)
  })

  test('one that may not have started at all holds its place for an hour, not for the day', async () => {
    const of = conversation('p')
    answers = () => new Response('<html>')
    for (let i = 1; i <= START_LIMITS.running; i += 1) expect(await asServer(of, { ...BODY, title: `n ${i}` })).toMatchObject({ outcome: 'unavailable' })
    expect(await asServer(of, { ...BODY, title: 'more' })).toEqual(declined(START_SAYS.running))
    now += START_LIMITS.hourMs + 1
    expect(await asServer(of, { ...BODY, title: 'more' })).toMatchObject({ outcome: 'unavailable' })
    expect(posted.length).toBe(START_LIMITS.running + 1)
  })

  test('twelve an hour in a project, failed ones too, through a restart; a person’s press is not counted or held', async () => {
    const of = conversation('p')
    answers = () => Response.json({ outcome: 'declined', session: null, why: 'no' })
    for (let i = 1; i <= START_LIMITS.hour; i += 1) expect(await asServer(of, { ...BODY, title: `n ${i}` })).toMatchObject({ outcome: 'answered', answer: { outcome: 'declined' } })
    const more = () => asServer(of, { ...BODY, title: 'more' })
    expect(await more()).toEqual(declined(START_SAYS.hour))
    db.close()
    db = open(file)
    boot()
    expect(await more()).toEqual(declined(START_SAYS.hour))
    answers = accepted
    expect(await press({ ...BODY, title: 'by hand' })).toMatchObject({ phase: 'starting' })
    now += START_LIMITS.hourMs + 1
    expect(await more()).toMatchObject({ outcome: 'answered' })
  })

  test('two modules, and a forger with other conversations’ tokens, share the project’s one limit', async () => {
    const of = [1, 2, 3, 4, 5].map((n) => conversation(n))
    for (let i = 0; i < START_LIMITS.running; i += 1) expect(await asServer(of[i], { ...BODY, title: `t ${i}` }, i % 2 ? OTHER : PLANNER)).toMatchObject({ outcome: 'answered' })
    expect(await asServer(of[4], { ...BODY, title: 'fifth' }, OTHER)).toEqual(declined(START_SAYS.running))
    /* Made-up conversations of a module that vouches for them: still the same four. */
    for (let n = 0; n < 5; n += 1) expect(await asServer(conversation(`fake${n}`, { module: 'stand.hostile' }), { ...BODY, title: `fake ${n}` })).toEqual(declined(START_SAYS.running))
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
    expect(Object.keys(row).sort()).toEqual(['agent', 'agent_name', 'asker_module', 'asker_session', 'at', 'conversation', 'folder', 'handle', 'id', 'module', 'outcome', 'place', 'project', 'same', 'title', 'token', 'why'])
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
    expect(((await (await route(new Request(url), url))!.json()) as { starts: unknown }).starts).toEqual({ rule: 'limits' })
    expect(((await (await post({ rule: 'never' })).json()) as { starts: unknown }).starts).toEqual({ rule: 'never' })
    expect((await post({ rule: 'ask' })).status).toBe(400)
    expect(readStartsRule(db)).toBe('never')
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
