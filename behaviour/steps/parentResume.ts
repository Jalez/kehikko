import { Orchestration } from '../../server/agents/orchestrator/orchestration.ts'
import { attachedChat } from '../harness/attachedChat.ts'
import { ParentStore } from '../../server/agents/orchestrator/store.ts'
import { Database } from 'bun:sqlite'
import { expect } from 'bun:test'
import { AgentStarts } from '../../server/agents/agentStarts.ts'
import { closeRun } from '../../server/agents/runCloses.ts'
import { parentConversationOf, startConflict } from '../../server/agents/orchestrator/parentIdentity.ts'
import { Delegating, sameChat } from '../../server/agents/orchestrator/delegating.ts'

function fixture() {
  const db = new Database(':memory:')
  db.exec('create table projects(id integer primary key); insert into projects values (1); create table door_tokens(token text)')
  const starts = new AgentStarts(db)
  const start = (host: AgentStarts, title: string, space = 'child') => host.byConversation({
    project: 1, module: 'host', asker: { module: 'alpha', session: 'parent' },
    agent: { module: 'beta', name: 'Beta' }, title, brief: title,
    place: { epic: space, parts: [], kehikko: null, space: [space] }, folder: '/fixture',
    parent: { id: 1, depth: 1 },
  }, new Map(), { running: 10, hour: 20, top: [] })
  return { db, starts, start }
}

export function parentResumeSteps(define: (pattern: string, run: () => void | Promise<void>) => void) {
  define('a different brief cannot replace an unresolved start, even after restart and budget expiry', protectStart)
  define('concurrent start_in_space calls and a retry after restart dispatch only once', dispatchOnce)
  define('a shared display prefix or another module cannot receive parent work', matchParent)
  define('after restart a lone replacement cannot take the parent or its private queue', preserveQueue)
}

function protectStart() {
  const { db, starts, start } = fixture()
  const first = start(starts, 'first')
  if (!first.ok) throw new Error(first.why)
  expect(start(starts, 'second').ok).toBe(false)
  db.run("update agent_starts set outcome = 'started', conversation = 'original'")
  const restored = new AgentStarts(Database.deserialize(db.serialize()), () => Date.now() + 365 * 86400000)
  restored.cutOff = () => new Map([[first.row.id, Date.now()]])
  expect(start(restored, 'after restart')).toMatchObject({ ok: false, why: expect.stringContaining('close_run') })
  expect(start(starts, 'other', 'sibling').ok).toBe(true)
  closeRun(db, first.row.id, 1, Date.now())
  expect(start(starts, 'explicit replacement').ok).toBe(true)
}

async function dispatchOnce() {
  const { db } = fixture()
  const project = { id: 1, name: 'Test', path: '/test', epics: true, git: false, shared: false,
    missing: false, uid: null, followed: null, baseBranch: null }
  const here = { project, token: 'placed', via: 'token' as const, module: 'alpha', conversation: 'parent', epic: null, parts: [], key: null, canvas: null }
  const sent: string[] = []
  function boot(database: Database) {
    const starts = new AgentStarts(database)
    const host = new Orchestration({
      store: new ParentStore(database), starts, rule: () => 'limits', projectById: () => project,
      entries: () => [attachedChat({ module: 'alpha', session: 'parent' })],
      tree: () => [{ id: 'child', name: 'Child', children: [] }], nameOf: m => m, changed: () => {},
      calls: {
        stopTree: async () => [], unstopTree: () => {},
        parent: async ask => {
          await Promise.resolve()
          const result = starts.byConversation({
            project: 1, module: 'alpha', asker: { module: 'alpha', session: 'parent' },
            agent: { module: 'beta', name: 'Beta' }, title: ask.title, brief: ask.brief,
            place: { epic: 'child', parts: [], kehikko: null, space: [...ask.space] }, folder: '/test',
            parent: { id: ask.parent, depth: 1 },
          }, new Map(), { running: 10, hour: 20, top: [] }, () => ask.validate?.('beta'))
          if (!result.ok) return { outcome: 'declined', why: result.why }
          sent.push(ask.title)
          return { outcome: 'started', row: result.row, why: '' }
        },
      },
    })
    return (title: string) => host.startInSpace(here, host.who(here), { space: ['child'], title, brief: title })
  }
  const start = boot(db)
  const results = await Promise.all([start('one'), start('two')])
  expect(results.filter(result => !result.failed)).toHaveLength(1)
  expect((await boot(Database.deserialize(db.serialize()))('three')).text).toContain('close_run')
  expect(sent).toHaveLength(1)
}

function matchParent() {
  const row = { off: false, module: 'alpha', session: 'x'.repeat(512) + '1' }
  for (const other of [{ ...row, session: 'x'.repeat(512) + '2' }, { ...row, module: 'beta' }]) {
    expect(sameChat(row, other)).toBe(false)
    expect(parentConversationOf(row, [other], true)).toBeNull()
  }
  expect(parentConversationOf(row, [row])).toEqual(row)
}

function preserveQueue() {
  const { db } = fixture()
  const original = new ParentStore(db)
  const { id } = original.of(1, [])
  const owner = { module: 'alpha', session: 'original' }
  original.seen(id, owner.module, owner.session, 'old-token')
  original.known(id, 'alpha', 'replacement', 'new-token')
  original.enqueue(id, { owner: { project: 1, ...owner }, space: ['child'], title: 'work', brief: 'private' }, 1)
  const store = new ParentStore(Database.deserialize(db.serialize()))
  const other = { module: 'alpha', session: 'replacement' }
  const delegating = new Delegating({
    store, nameOf: module => module, attached: () => [other],
    agents: () => ({ kehikko: null, primary: 'alpha', secondary: null, agents: ['alpha'] }),
  })
  const row = delegating.settle(store.get(id)!)
  expect(row.session).toBe(owner.session)
  expect(store.ownQueue(row)).toHaveLength(1)
  expect(store.ownQueue({ id, ...other })).toHaveLength(0)
  const who = { module: 'alpha', conversation: owner.session, token: 'old-token' }
  const target = { recorded: { ...row, space: ['child'], session: 'child-id' }, space: ['child'], module: 'alpha', agent: 'Alpha', leftBehind: () => false }
  const check = (session: string) => startConflict(row, who, (_, space) => space.length ? [{ module: 'alpha', session }] : [owner], false, target)
  expect(check('other')).toContain('space’s header')
  expect(check('child-id')).toContain('session child-id')
}
