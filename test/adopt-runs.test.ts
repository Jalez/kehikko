import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ServiceProvider, TrackerRow } from 'kehikot-module-protocol'

import { Adoption, adoptionAsks, type AdoptionDeps } from '../server/agents/adoption.ts'
import { callerOf } from '../server/mcp/tools/proposeAdoption.ts'
import { askingEntry, goneToAsking } from '../src/app/Adopting.tsx'
import { ADOPT_SAYS, adoptRoutes } from '../server/agents/adoptRoutes.ts'
import { open } from '../server/projects/canvases.ts'
import { editEpicRef } from '../server/projects/holdings.ts'
import { Inbox } from '../server/inbox/inbox.ts'
import { addProject } from '../server/projects/projects.ts'
import { TrackerNotices } from '../server/inbox/trackerNotices.ts'
import { epicsByRef } from '../server/trackers/reading.ts'
import { CARD_LINGER_MS, adoptManyPrompt, batchOf, cardOf, cardShown, type AdoptRunView, type RunItemView } from '../src/shared/adoptRuns.ts'
import type { Entry } from '../src/shared/inbox.ts'
import { TRACKER_NOTICES_MODULE } from '../src/shared/trackerNotices.ts'

/**
 * Adopting several tracker items with ONE agent conversation (an adoption run, `src/shared/adoptRuns.ts`,
 * kept by `server/agents/adoptRuns.ts`, acted on by `server/agents/adoption.ts`): five items started once,
 * proposals per item, confirm, take out, a space of the person's own, Stop before and after a proposal, a
 * late proposal after Stop, two adoptions at once, a reload and a restart (a new host over the same
 * database), hostile titles, what the card says (one table), and that every act needs the person's press.
 * Scratch folders and databases; a fake agent module.
 */

const T0 = 1_800_000_000_000
const REFS = ['!1', '!2', '!3', '!4', '!5']

const row = (n: number, over: Partial<TrackerRow> = {}): TrackerRow => ({
  ref: `!${n}`,
  tracker: 'gitlab',
  host: 'gitlab.example.org',
  repo: 'group/app',
  number: n,
  kind: 'change',
  state: 'open',
  title: `Change ${n}`,
  url: `https://gitlab.example.org/group/app/-/merge_requests/${n}`,
  labels: [],
  assignees: [],
  links: [],
  authorLogin: 'me',
  myRoles: ['author'],
  reviewers: [{ login: 'mona', state: 'requested' }],
  updatedAt: new Date(T0 - 60_000).toISOString(),
  readAt: new Date(T0).toISOString(),
  ...over,
})

/** An agent module that takes a start: each a new session, `task-1`, `task-2`… */
function agentModule() {
  const starts: { brief: string; title: string }[] = []
  const tasks = { name: 'Agent', program: 'Agent CLI', start: '/api/tasks', view: '/app?session={session}' }
  const providers = (service: string): ServiceProvider[] => (service === 'agent.tasks' ? [{ module: 'kehikot.agent', name: 'Agent', descriptor: tasks, placed: null }] : [])
  const fetch = (async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname
    const body = JSON.parse(String(init.body))
    if (path === '/api/tasks') {
      starts.push({ brief: body.brief, title: body.title })
      return Response.json({ outcome: 'started', session: `task-${starts.length}` })
    }
    if (path === '/api/find') return Response.json({ conversations: [] })
    return new Response('{}', { status: 404 })
  }) as unknown as typeof globalThis.fetch
  return { starts, providers, fetch }
}

describe('one conversation for several items', () => {
  let db: Database
  let root: string
  let project: number
  let clock: number
  let inbox: Inbox
  let notices: TrackerNotices
  let ids: string[]
  const told: { to: { module: string; session: string }; body: string }[] = []
  const news: number[] = []
  let asked: string | null = null

  const titles = (n: number) => (n === 5 ? '<img src=x onerror=alert(1)> **bold** [link](https://evil.example)' : `Change ${n}`)

  beforeEach(() => {
    db = open(':memory:')
    root = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-runs-')))
    const dir = join(root, '.kehikot', 'kehikko', 'epics')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'results.json'), JSON.stringify({ title: 'Results', parts: [{ id: 'charts', name: 'Charts' }] }, null, 2))
    writeFileSync(join(dir, 'auth.json'), JSON.stringify({ title: 'Auth', parts: [] }, null, 2))
    const added = addProject(db, root, 'a project')
    if (!added.ok) throw new Error(added.why)
    project = added.project.id
    clock = T0
    inbox = new Inbox(db, () => clock)
    notices = new TrackerNotices(db, inbox, () => clock)
    const me = new Map([['gitlab|gitlab.example.org', 'me']])
    const rows = (changed: boolean) => [1, 2, 3, 4, 5].map((n) => row(n, { title: titles(n), ...(changed ? { reviewers: [{ login: 'mona', state: 'changes' as const }] } : {}) }))
    notices.landed(project, { rows: rows(false), me, epics: new Map() })
    clock += 60_000
    notices.landed(project, { rows: rows(true), me, epics: new Map() })
    ids = REFS.map((ref) => notices.idOfRef(project, ref)!)
    told.length = 0
    news.length = 0
    asked = null
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  /** A host: a new one over the same database is a restart. */
  const host = (agent = agentModule(), more: Partial<AdoptionDeps> = {}) =>
    new Adoption({
      db,
      notices,
      entry: (p, module, item) => inbox.entry(p, module, item),
      pathOf: () => root,
      epics: () => [
        { epic: 'results', title: 'Results', parts: [{ id: 'charts', name: 'Charts' }], refs: [] },
        { epic: 'auth', title: 'Auth', parts: [], refs: [] },
      ],
      rows: () => [],
      editRef: (r, epic, ref, parts, add) => editEpicRef(r, epic, ref, parts, add),
      providers: agent.providers,
      originOf: async () => 'http://127.0.0.1:9999',
      agentsOn: () => ({ agents: ['kehikot.agent'], primary: null }),
      kehikkoAt: (_p, key) => ({ id: 1, key: key ?? 'k1', name: 'Wide' }),
      changed: (p) => notices.restateOne(p, epicsByRef(root)),
      news: (p) => news.push(p),
      tell: (_p, to, body) => (told.push({ to, body }), { ok: true }),
      asking: () => asked,
      projectName: () => 'a project',
      fetch: agent.fetch,
      clock: () => clock,
      ...more,
    })

  /** The conversation the first adoption started, as the host resolves it from its place token. */
  const ME = { module: 'kehikot.agent', conversation: 'task-1' }
  const proposal = (epic: string, parts: string[] = []) => ({ epic, parts, conversations: [], why: `It is about ${epic}.` })
  const item = (run: AdoptRunView | null, id: string): RunItemView => run!.items.find((one) => one.id === id)!

  test('a group of five: ONE conversation for all of them, naming each; started once however often it is opened', async () => {
    const agent = agentModule()
    const adoption = host(agent)
    const got = await adoption.startRun(project, ids, 'k1')
    expect(got.task.phase).toBe('started')
    expect(agent.starts).toHaveLength(1)
    for (const ref of REFS) expect(agent.starts[0]!.brief).toContain(ref)
    expect(agent.starts[0]!.brief).toContain('propose_adoption once for EACH item')
    expect(agent.starts[0]!.title).toBe('Place 5 tracker items in spaces')
    expect(got.run!.items.map((one) => one.ref)).toEqual(REFS)
    expect(got.run!.phase).toBe('working')
    /* Opened again, from the group or any one of them: the same run, nothing started. */
    expect((await adoption.startRun(project, ids, 'k1')).run!.id).toBe(got.run!.id)
    expect((await adoption.startTask(project, TRACKER_NOTICES_MODULE, ids[2]!, 'k1')).phase).toBe('started')
    expect(agent.starts).toHaveLength(1)
    /* Each item's read names the run, and each item's Inbox line says the agent has it. */
    expect((await adoption.adoption(project, TRACKER_NOTICES_MODULE, ids[3]!, 'k1')).run).toBe(got.run!.id)
    expect(adoption.afters(project).filter((one) => one.said.includes('working out'))).toHaveLength(5)
  })

  test('items arriving join no run already going: a new adoption takes only them; one adopted leaves', async () => {
    const agent = agentModule()
    const adoption = host(agent)
    const first = await adoption.startRun(project, ids.slice(0, 3), 'k1')
    const second = await adoption.startRun(project, ids, 'k1')
    expect(second.run!.id).not.toBe(first.run!.id)
    expect(second.run!.items.map((one) => one.ref)).toEqual(['!4', '!5'])
    expect(agent.starts).toHaveLength(2)
    /* Two adoptions at once, each its own card. */
    expect(adoption.runs().map((one) => one.id)).toEqual([second.run!.id, first.run!.id])
    adoption.propose(project, ids[0]!, proposal('results'), ME)
    expect((await adoption.adopt(project, TRACKER_NOTICES_MODULE, ids[0]!, 'results', [], 'k1')).outcome).toBe('adopted')
    /* Adopted: no longer waiting — the Inbox's row loses it — and its run says where it went. */
    expect(inbox.open(project).find((one) => one.id === ids[0])?.place?.epic).toBe('results')
    expect(item(adoption.run(project, first.run!.id), ids[0]!)).toMatchObject({ state: 'adopted', into: 'Results' })
  })

  test('per item: confirm what is proposed, take one out, or choose a space yourself; all decided ends the run', async () => {
    const adoption = host()
    const { run } = await adoption.startRun(project, ids.slice(0, 3), 'k1')
    const id = run!.id
    expect(adoption.propose(project, ids[0]!, proposal('results', ['charts']), ME)).toEqual({ outcome: 'kept' })
    expect(adoption.propose(project, ids[1]!, proposal('results'), ME)).toEqual({ outcome: 'kept' })
    const proposed = adoption.run(project, id)!
    expect(item(proposed, ids[0]!).proposal).toMatchObject({ said: 'Results › Charts', real: true })
    expect(cardOf(proposed)).toMatchObject({ state: 'proposed', line: 'Agent proposes spaces for 2 of 3 items' })
    expect(news.length).toBeGreaterThan(0)
    /* Confirm the first as proposed. */
    expect((await adoption.adopt(project, TRACKER_NOTICES_MODULE, ids[0]!, 'results', ['charts'], 'k1')).outcome).toBe('adopted')
    /* Take the second out: not adopted, and its conversation is told. */
    expect(adoption.takeOut(project, id, ids[1]!)).toEqual({ outcome: 'done', why: '' })
    expect(told.at(-1)).toEqual({ to: { module: 'kehikot.agent', session: 'task-1' }, body: expect.stringContaining('took !2 out') })
    expect(adoption.propose(project, ids[1]!, proposal('auth'), ME)).toMatchObject({ outcome: 'ignored' })
    expect(inbox.open(project).find((one) => one.id === ids[1])?.place?.epic).toBeUndefined()
    /* The third into a space of the person's own, which the agent never proposed. */
    expect((await adoption.adopt(project, TRACKER_NOTICES_MODULE, ids[2]!, 'auth', [], 'k1')).outcome).toBe('adopted')
    const done = adoption.run(project, id)!
    expect(done.phase).toBe('done')
    expect(done.items.map((one) => one.state)).toEqual(['adopted', 'out', 'adopted'])
    expect(cardOf(done)).toMatchObject({ state: 'adopted', line: 'Adopted 2 items into Results › Charts and Auth.', actions: ['undo', 'close'] })
    /* The card's Undo takes back both. */
    expect((await adoption.undoRun(project, id)).outcome).toBe('done')
    expect(cardOf(adoption.run(project, id)!)).toMatchObject({ state: 'stopped', line: 'Nothing stays adopted.' })
  })

  test('Stop before a proposal: nothing adopted, the conversation told to stop, the run marked stopped in words', async () => {
    const adoption = host()
    const { run } = await adoption.startRun(project, ids, 'k1')
    const out = adoption.stop(project, run!.id)
    expect(out.outcome).toBe('stopped')
    expect(told).toHaveLength(1)
    expect(told[0]!.body).toContain('stopped this adoption')
    expect(out.run!.why).toBe('Agent’s conversation was told to stop, and is left in its container.')
    expect(cardOf(out.run!)).toMatchObject({ state: 'stopped', actions: ['close'] })
    expect(cardOf(out.run!).line).toContain('Nothing was adopted.')
    /* The items wait again, for another adoption; nothing was written. */
    expect(inbox.open(project).filter((one) => ids.includes(one.id) && one.place?.epic === undefined)).toHaveLength(5)
    expect(adoption.stop(project, run!.id).outcome).toBe('declined')
  })

  test('Stop after a proposal, and a late proposal after Stop: ignored, nothing shown, nothing adopted', async () => {
    const adoption = host()
    const { run } = await adoption.startRun(project, ids.slice(0, 2), 'k1')
    adoption.propose(project, ids[0]!, proposal('results'), ME)
    adoption.stop(project, run!.id)
    const late = adoption.propose(project, ids[1]!, proposal('auth'), ME)
    expect(late).toMatchObject({ outcome: 'ignored', why: expect.stringContaining('stopped by the person') })
    const read = await adoption.adoption(project, TRACKER_NOTICES_MODULE, ids[1]!, 'k1')
    expect(read.proposal).toBeNull()
    expect(read.run).toBeNull()
    expect((await adoption.adoption(project, TRACKER_NOTICES_MODULE, ids[0]!, 'k1')).proposal).toBeNull()
    expect(adoption.afters(project).filter((one) => one.said.includes('proposes'))).toEqual([])
    expect(adoption.run(project, run!.id)!.items.map((one) => one.state)).toEqual(['proposed', 'waiting'])
  })

  test('a proposal is taken only from the conversation the run started: stopped and adopted again, the old one is refused', async () => {
    const adoption = host()
    const old = (await adoption.startRun(project, ids.slice(0, 2), 'k1')).run!
    adoption.stop(project, old.id)
    const again = (await adoption.startRun(project, ids.slice(0, 2), 'k1')).run!
    expect(again.id).not.toBe(old.id)
    /* The old conversation (task-1), late: refused in words, and the new run shows nothing of it. */
    expect(adoption.propose(project, ids[0]!, proposal('results'), ME)).toMatchObject({ outcome: 'ignored', why: expect.stringContaining('only that conversation proposes') })
    /* A caller Kehikot cannot tell (no place token), or another module's conversation: refused too. */
    expect(adoption.propose(project, ids[0]!, proposal('results'), null)).toMatchObject({ outcome: 'ignored' })
    expect(adoption.propose(project, ids[0]!, proposal('results'), { module: 'kehikot.other', conversation: 'task-2' })).toMatchObject({ outcome: 'ignored' })
    expect(item(adoption.run(project, again.id), ids[0]!).state).toBe('waiting')
    /* The new one (task-2): taken. */
    expect(adoption.propose(project, ids[0]!, proposal('results'), { module: 'kehikot.agent', conversation: 'task-2' })).toEqual({ outcome: 'kept' })
    expect(item(adoption.run(project, again.id), ids[0]!).state).toBe('proposed')
  })

  test('closed and opened again, a reload, and a restart: the same run as it stands, from the record alone', async () => {
    const agent = agentModule()
    const before = host(agent)
    const { run } = await before.startRun(project, ids, 'k1')
    before.propose(project, ids[0]!, proposal('results'), ME)
    /* Reopened (and reloaded): read again, nothing started. */
    expect(before.runs().map((one) => one.id)).toEqual([run!.id])
    /* Restarted: a new host over the same database, nothing in memory. */
    const after = host(agent)
    const again = after.runs()
    expect(again).toHaveLength(1)
    expect(again[0]).toMatchObject({ id: run!.id, phase: 'working', view: '/app?session=task-1' })
    expect(item(again[0]!, ids[0]!).state).toBe('proposed')
    expect((await after.startRun(project, ids, 'k1')).run!.id).toBe(run!.id)
    expect(agent.starts).toHaveLength(1)
    /* Stop still reaches the conversation after the restart. */
    expect(after.stop(project, run!.id).outcome).toBe('stopped')
    expect(told.at(-1)!.to).toEqual({ module: 'kehikot.agent', session: 'task-1' })
    /* Its card stays for a while, then goes by itself; closed, at once. */
    expect(after.runs()).toHaveLength(1)
    clock += CARD_LINGER_MS + 1
    expect(after.runs()).toHaveLength(0)
  })

  test('a run its host never heard start from fails after a while, and may be tried again', async () => {
    const agent = agentModule()
    const hanging = host({ ...agentModule(), fetch: (async () => new Promise(() => {})) as unknown as typeof fetch })
    void hanging.startRun(project, ids.slice(0, 1), 'k1')
    await Bun.sleep(5)
    clock += 200_000
    const after = host(agent)
    expect(after.runs()[0]).toMatchObject({ phase: 'failed' })
    expect(cardOf(after.runs()[0]!).state).toBe('failed')
    expect((await after.startRun(project, ids.slice(0, 1), 'k1')).task.phase).toBe('started')
  })

  test('accepted, then reported failed: the run fails, the dialog says why, and another try starts anew', async () => {
    const agent = agentModule()
    const pending = { ...agent, fetch: (async (url: string, init: RequestInit) => (new URL(url).pathname === '/api/tasks' ? Response.json({ outcome: 'started', session: 'h-1', pending: true }) : agent.fetch(url, init))) as unknown as typeof fetch }
    const adoption = host(pending)
    const { run } = await adoption.startRun(project, ids.slice(0, 1), 'k1')
    expect(run!.phase).toBe('starting')
    adoption.reported('kehikot.agent', { session: 'h-1', outcome: 'failed', conversation: null, why: 'Agent CLI is not signed in.' })
    expect(adoption.run(project, run!.id)!.phase).toBe('failed')
    const read = await adoption.adoption(project, TRACKER_NOTICES_MODULE, ids[0]!, 'k1')
    expect(read.task).toMatchObject({ phase: 'failed', why: expect.stringContaining('not signed in') })
    expect(read.run).toBeNull()
    expect((await host(agent).startRun(project, ids.slice(0, 1), 'k1')).task.phase).toBe('started')
  })

  test('needs you: what the conversation asks, from the Inbox, never stored', async () => {
    const adoption = host()
    const { run } = await adoption.startRun(project, ids, 'k1')
    expect(cardOf(adoption.run(project, run!.id)!).state).toBe('working')
    asked = 'May I read the repository?'
    expect(cardOf(adoption.run(project, run!.id)!)).toMatchObject({ state: 'needs-you', line: 'Agent asks: May I read the repository?', actions: ['open', 'stop'] })
    asked = null
    expect(cardOf(adoption.run(project, run!.id)!).state).toBe('working')
    expect(JSON.stringify(db.query('select data from adopt_runs').all())).not.toContain('May I read')
  })

  test('the agent’s own question for the conversation is news (what pings), with no kehikko place too; needs you is exactly that item', async () => {
    const adoption = host(agentModule(), { asking: (p, module, sessions) => adoptionAsks(inbox.open(p), module, sessions) })
    const { run } = await adoption.startRun(project, ids, 'k1')
    /* The module's first list is the baseline, as every module's is: the conversation at work, as it reports it. */
    const working = { id: 'c-1', state: 'working', label: 'Placing 5 items', session: 'task-1', refs: [] }
    inbox.report(project, 'kehikot.agent', 'Agent', [working as never])
    /* As the agent module reports it: its own conversation (`session`), attention, at no place at all. */
    const told = inbox.report(project, 'kehikot.agent', 'Agent', [working as never, { id: 'q-1', state: 'attention', label: 'May I read the repository?', session: 'task-1', refs: [] } as never])
    expect(told.news.map((one) => one.id)).toEqual(['q-1'])
    expect(inbox.open(project).find((one) => one.id === 'q-1')).toMatchObject({ session: 'task-1', state: 'attention' })
    expect(cardOf(adoption.run(project, run!.id)!)).toMatchObject({ state: 'needs-you', line: 'Agent asks: May I read the repository?' })
    /* Answered in the conversation, the module takes it back: the card works on, and nothing was a second item. */
    inbox.report(project, 'kehikot.agent', 'Agent', [working as never])
    expect(cardOf(adoption.run(project, run!.id)!).state).toBe('working')
    expect(inbox.open(project).filter((one) => one.module !== TRACKER_NOTICES_MODULE).map((one) => one.id)).toEqual(['c-1'])
  })

  test('hostile titles are kept as text, clipped, and said as they are', async () => {
    const adoption = host()
    const { run } = await adoption.startRun(project, ids, 'k1')
    expect(item(run, ids[4]!).title).toBe(titles(5))
    expect(adoptManyPrompt({ project: root, kehikko: 'k1', items: [{ ref: '!5', title: titles(5), url: '', repo: '', host: '' }] })).toContain(`“${titles(5)}”`)
  })

  test('the routes: every act needs the person’s press, names a run of theirs, and the reads answer', async () => {
    const adoption = host()
    const route = adoptRoutes({ adoption, hasProject: (p) => p === project, untracked: () => [] })
    const call = async (path: string, body?: object) => {
      const url = new URL(`http://127.0.0.1${path}`)
      const response = await route(new Request(url, body ? { method: 'POST', body: JSON.stringify(body) } : {}), url)
      return { status: response!.status, body: (await response!.json()) as { ok: boolean; error?: string; result?: { outcome?: string; run?: AdoptRunView | null }; runs?: AdoptRunView[]; run?: AdoptRunView } }
    }
    expect((await call('/host/inbox/run-start', { project, items: ids, kehikko: 'k1' })).body.error).toBe(ADOPT_SAYS.noPress)
    const started = await call('/host/inbox/run-start', { project, items: ids, kehikko: 'k1', pressed: true })
    const id = started.body.result!.run!.id
    expect((await call('/host/adoptions')).body.runs!.map((one) => one.id)).toEqual([id])
    expect((await call(`/host/inbox/run?project=${project}&id=${id}`)).body.run!.id).toBe(id)
    for (const path of ['/host/inbox/run-out', '/host/inbox/run-stop', '/host/inbox/run-undo']) expect((await call(path, { project, run: id, item: ids[0] })).status).toBe(403)
    expect((await call('/host/inbox/adopt', { project, module: TRACKER_NOTICES_MODULE, id: ids[0], epic: 'results' })).status).toBe(403)
    expect((await call('/host/inbox/run-stop', { project: project + 7, run: id, pressed: true })).status).toBe(400)
    expect((await call('/host/inbox/run-dismiss', { project, run: id })).body.result!.outcome).toBe('declined')
    expect((await call('/host/inbox/run-out', { project, run: id, item: ids[0], pressed: true })).body.result!.outcome).toBe('done')
    expect((await call('/host/inbox/run-stop', { project, run: id, pressed: true })).body.result!.outcome).toBe('stopped')
    expect((await call('/host/inbox/run-dismiss', { project, run: id })).body.result!.outcome).toBe('done')
    expect((await call('/host/adoptions')).body.runs).toEqual([])
  })
})

describe('what the card says (`cardOf`): every state, one table', () => {
  const it = (state: RunItemView['state'], proposal: RunItemView['proposal'] = null, into?: string): RunItemView => ({ id: `i${Math.random()}`, ref: '!7', title: 't', state, proposal, said: '', ...(into ? { into } : {}) })
  const results = { epic: 'results', parts: [], conversations: [], why: '', said: 'Results', real: true }
  const run = (over: Partial<AdoptRunView>) => ({ agent: { module: 'kehikot.c', name: 'Claude' }, phase: 'working' as const, why: '', needs: null, items: [it('waiting'), it('waiting'), it('waiting'), it('waiting'), it('waiting')], ...over })
  const rows: [string, Parameters<typeof cardOf>[0], { state: string; badge: string; line: string; actions: string[] }][] = [
    ['starting', run({ phase: 'starting' }), { state: 'starting', badge: 'Starting', line: 'Starting Claude to adopt 5 items…', actions: ['open', 'stop'] }],
    ['working', run({}), { state: 'working', badge: 'Working', line: 'Adopting 5 items with Claude…', actions: ['open', 'stop'] }],
    ['one item', run({ items: [it('waiting')] }), { state: 'working', badge: 'Working', line: 'Adopting !7 with Claude…', actions: ['open', 'stop'] }],
    ['needs you, over a proposal', run({ needs: 'Allow edits?', items: [it('proposed', results)] }), { state: 'needs-you', badge: 'Needs you', line: 'Claude asks: Allow edits?', actions: ['open', 'stop'] }],
    ['proposed, one space for all', run({ items: [it('proposed', results), it('proposed', results)] }), { state: 'proposed', badge: 'Proposed', line: 'Claude proposes Results', actions: ['confirm', 'open', 'stop'] }],
    ['proposed, some', run({ items: [it('proposed', results), it('waiting'), it('adopted', null, 'Auth')] }), { state: 'proposed', badge: 'Proposed', line: 'Claude proposes spaces for 1 of 2 items', actions: ['confirm', 'open', 'stop'] }],
    ['a space the project lacks is not confirmable', run({ items: [it('proposed', { ...results, real: false })] }), { state: 'working', badge: 'Working', line: 'Adopting !7 with Claude…', actions: ['open', 'stop'] }],
    ['working, some adopted', run({ items: [it('waiting'), it('adopted', null, 'Auth')] }), { state: 'working', badge: 'Working', line: 'Adopting 2 items with Claude… · 1 adopted', actions: ['open', 'stop'] }],
    ['adopted', run({ phase: 'done', items: [it('adopted', null, 'Results'), it('out')] }), { state: 'adopted', badge: 'Adopted', line: 'Adopted !7 into Results.', actions: ['undo', 'close'] }],
    ['all taken out', run({ phase: 'done', items: [it('out')] }), { state: 'stopped', badge: 'Stopped', line: 'Nothing stays adopted.', actions: ['close'] }],
    ['stopped', run({ phase: 'stopped', why: 'Told.' }), { state: 'stopped', badge: 'Stopped', line: 'Stopped. Nothing was adopted. Told.', actions: ['close'] }],
    ['stopped after one', run({ phase: 'stopped', items: [it('adopted', null, 'Auth'), it('waiting')] }), { state: 'stopped', badge: 'Stopped', line: 'Stopped. !7 was adopted before.', actions: ['close'] }],
    ['failed', run({ phase: 'failed', why: 'Claude is not signed in.' }), { state: 'failed', badge: 'Failed', line: 'Claude is not signed in.', actions: ['open', 'close'] }],
  ]
  for (const [name, given, card] of rows) test(name, () => expect(cardOf(given)).toEqual(card as ReturnType<typeof cardOf>))

  test('shown while live, for a while after it ends, never once closed', () => {
    expect(cardShown({ phase: 'working', ended: null }, 0)).toBe(true)
    expect(cardShown({ phase: 'done', ended: 0 }, CARD_LINGER_MS)).toBe(true)
    expect(cardShown({ phase: 'done', ended: 0 }, CARD_LINGER_MS + 1)).toBe(false)
    expect(cardShown({ phase: 'working', ended: null, dismissed: true }, 0)).toBe(false)
  })
})

describe('what one Adopt… adopts, and what the conversation asks', () => {
  test('every item waiting in the project, newest first, the pressed one among them', () => {
    expect(batchOf([{ id: 'a', entered: 1 }, { id: 'b', entered: 3 }, { id: 'c', entered: 2 }], 'a')).toEqual(['b', 'c', 'a'])
    expect(batchOf([{ id: 'a', entered: 1 }], 'z')).toEqual(['z', 'a'])
    expect(batchOf([], 'z')).toEqual(['z'])
  })

  test('needs you is the conversation’s own open attention item, newest, by any id it goes by; never the host’s or another module’s', () => {
    const entry = (over: Partial<Entry>): Entry =>
      ({ module: 'kehikot.agent', name: 'Agent', id: 'q', state: 'attention', label: 'Needs a decision', priority: 'normal', refs: [], entered: 1, opened: 1, closed: null, how: null, seen: null, dismissed: null, session: 'task-1', ...over }) as Entry
    expect(adoptionAsks([entry({})], 'kehikot.agent', ['task-1'])).toBe('Needs a decision')
    expect(adoptionAsks([entry({ question: { text: 'Allow?', choices: [] } }), entry({ id: 'old', entered: 0, label: 'old' })], 'kehikot.agent', ['x', 'task-1'])).toBe('Allow?')
    expect(adoptionAsks([entry({ state: 'working' })], 'kehikot.agent', ['task-1'])).toBeNull()
    expect(adoptionAsks([entry({ session: 'other' })], 'kehikot.agent', ['task-1'])).toBeNull()
    expect(adoptionAsks([entry({ module: 'kehikot.other' })], 'kehikot.agent', ['task-1'])).toBeNull()
    expect(adoptionAsks([entry({ closed: 5 })], 'kehikot.agent', ['task-1'])).toBeNull()
  })

  test('a card’s Open goes to the very item needs you is derived from, by the Inbox’s Go to it; none, nothing', () => {
    const entry = (over: Partial<Entry>): Entry =>
      ({ module: 'kehikot.agent', name: 'Agent', id: 'q', state: 'attention', label: 'Allow?', priority: 'normal', refs: [], entered: 1, opened: 1, closed: null, how: null, seen: null, dismissed: null, session: 'c-1', ...over }) as Entry
    const run = { agent: { module: 'kehikot.agent', name: 'Agent' }, sessions: ['h-1', 'c-1'] }
    const list = [entry({ id: 'old', entered: 0 }), entry({ id: 'new', entered: 2 }), entry({ id: 'other', session: 'x', entered: 9 }), entry({ id: 'working', state: 'working', entered: 9 })]
    expect(askingEntry(list, run)?.id).toBe('new')
    expect(adoptionAsks(list, run.agent.module, run.sessions)).toBe('Allow?')
    const went: [string, number][] = []
    expect(goneToAsking(askingEntry(list, run), 4, (one, project) => went.push([one.id, project]))).toBe(true)
    expect(went).toEqual([['new', 4]])
    expect(goneToAsking(askingEntry([], run), 4, () => went.push(['none', 0]))).toBe(false)
    expect(went).toHaveLength(1)
  })
})

describe('who proposes: the calling conversation as the host resolved its place token', () => {
  const here = (over: Record<string, unknown>) => ({ here: { token: 't', via: 'token', module: 'kehikot.agent', conversation: 'c-1', ...over }, looking: null }) as never
  test('a token the host resolved names the module and its conversation; anything else names nobody', () => {
    expect(callerOf(here({}))).toEqual({ module: 'kehikot.agent', conversation: 'c-1' })
    expect(callerOf(here({ via: 'session', module: null }))).toBeNull()
    expect(callerOf(here({ conversation: null }))).toBeNull()
    expect(callerOf(undefined)).toBeNull()
    expect(callerOf({ here: null, looking: null })).toBeNull()
  })
})

describe('an adoption’s question sounds though its place is open', () => {
  test('the page knows the live adoptions’ conversations from the host’s list alone; a stopped one is not among them', async () => {
    const { aboutAdoption, fetchRuns } = await import('../src/host/adoptClient.ts')
    const was = globalThis.fetch
    const run = (phase: string, sessions: string[]) => ({ id: 1, project: 1, agent: { module: 'kehikot.agent', name: 'Agent' }, phase, sessions, items: [] })
    try {
      globalThis.fetch = (async () => Response.json({ ok: true, runs: [run('working', ['h-1', 'c-1']), run('stopped', ['old'])] })) as unknown as typeof fetch
      await fetchRuns()
      expect(aboutAdoption({ module: 'kehikot.agent', session: 'c-1' })).toBe(true)
      expect(aboutAdoption({ module: 'kehikot.agent', session: 'h-1' })).toBe(true)
      expect(aboutAdoption({ module: 'kehikot.agent', session: 'old' })).toBe(false)
      expect(aboutAdoption({ module: 'kehikot.other', session: 'c-1' })).toBe(false)
      expect(aboutAdoption({ module: 'kehikot.agent' })).toBe(false)
      /* At its place, with the person standing there: an ordinary item is held back, the adoption's question sounds. */
      const { inView } = await import('../src/canvas/useInbox.ts')
      const at = { epic: 'results', parts: [], kehikko: 'k1' }
      const asked = { module: 'kehikot.agent', session: 'c-1', place: { epic: 'results', kehikko: 'k1' } } as unknown as Entry
      expect(inView(asked, 1, 1, at)).toBe(false)
      expect(inView({ ...asked, session: 'someone-else' }, 1, 1, at)).toBe(true)
      expect(inView({ ...asked, session: 'someone-else' }, 2, 1, at)).toBe(false)
      globalThis.fetch = (async () => Response.json({ ok: true, runs: [] })) as unknown as typeof fetch
      await fetchRuns()
      expect(aboutAdoption({ module: 'kehikot.agent', session: 'c-1' })).toBe(false)
    } finally {
      globalThis.fetch = was
    }
  })
})
