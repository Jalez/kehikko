import { briefOnDemand } from '../../src/shared/worktreeOnDemand.ts'
import { Database } from 'bun:sqlite'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AgentStarts } from '../../server/agents/agentStarts.ts'
import { ParentStore } from '../../server/agents/orchestrator/store.ts'
import { Orchestration } from '../../server/agents/orchestrator/orchestration.ts'
import { AgentMessages } from '../../server/messages/agentMessages.ts'
import { ensureDoorPlaces, type Here } from '../../server/messages/doorPlaces.ts'
import type { ParentStart, ParentStarted } from '../../server/agents/serviceCalls.ts'

export const root = { module: 'test.agent', session: 'coordinator' }
export const revision = '411f4258'
export const excerpt = 'Reopen before acknowledging. Expect one repair.'
export const privateLine = 'Internal reviewer notes'
const project = { id: 1, name: 'Test', path: '/test', epics: true, git: false, shared: false,
  missing: false, uid: null, followed: null, baseBranch: null }
export const here: Here = { project, token: 't'.repeat(32), via: 'token', module: root.module,
  conversation: root.session, epic: null, parts: [], key: '12345678', canvas: null, space: [] }

export class Fixture {
  file = join(mkdtempSync(join(tmpdir(), 'handoff-')), 'frame.sqlite')
  turns: {session: string; brief: string}[] = []
  capacity = true
  session = 'reviewer'
  host = this.open()

  open() {
    const db = new Database(this.file, { create: true })
    db.exec('create table if not exists projects(id integer primary key); insert or ignore into projects values (1)')
    ensureDoorPlaces(db)
    const starts = new AgentStarts(db)
    const store = new ParentStore(db)
    const messages = new AgentMessages(db)
    const parent = store.of(1, [])
    const runs = new Orchestration({
      starts, store, projectById: () => project, rule: () => 'limits', entries: () => [],
      tree: () => ['review', 'fix'].map(id => ({ id, name: id, children: [] })),
      nameOf: () => 'Agent', changed: () => {},
      calls: { parent: ask => this.dispatch(ask), stopTree: async () => [], unstopTree: () => {} },
    })
    const caller = runs.who(here)
    return { db, starts, store, messages, parent: store.get(parent.id)!, runs, caller }
  }

  restart() {
    this.host.db.close()
    this.host = this.open()
  }

  async end() { this.host.db.close() }

  // Only the capacity gate and agent module are simulated. The host persists every accepted start.
  async dispatch(ask: ParentStart): Promise<ParentStarted> {
    if (!this.capacity) return { outcome: 'limit', limit: 'running', why: 'At capacity' }
    const { starts } = this.host
    const got = starts.byConversation({
      project: 1, module: root.module, asker: root, agent: { module: root.module, name: 'Agent' },
      title: ask.title, brief: ask.brief, folder: project.path, step: null,
      place: { epic: ask.space[0]!, parts: [], space: [...ask.space], kehikko: null },
      parent: { id: ask.parent, depth: 1 },
    }, new Map(), { running: 10, hour: 10, top: [] })
    if (!got.ok) throw new Error(got.why)
    starts.answered(got.row.id, this.session, false)
    this.turns.push({ session: this.session, brief: briefOnDemand(ask.brief, ask.space) })
    return { outcome: 'started', row: starts.get(got.row.id)!, why: '' }
  }

  async start(args: Record<string, unknown>) {
    const answer = await this.host.runs.startInSpace(here, this.host.caller, args)
    if (answer.failed) throw new Error(answer.text)
    return answer.text
  }

  report(session: string, body: string) {
    const sent = this.host.messages.send(1, { module: root.module, name: 'Agent', session, epic: 'review',
      space: ['review'], parts: [], kehikko: null }, body, { session: root }, 'review', { kind: 'report' })
    if (!sent.ok) throw new Error(sent.why)
    return sent.id
  }

  drain() { return this.host.runs.drain(project, this.host.parent.id) }
}
