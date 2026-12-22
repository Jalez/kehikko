import { Objectives, type Inputs } from '../../server/agents/objectives.ts'
import { sendRepair, stackReport } from '../../server/agents/objectiveWiring.ts'
import { setObjectiveFollows } from '../../server/agents/orchestrator/runFollow.ts'
import { startSpace } from '../../server/agents/agentStarts.ts'
import { Fixture, root } from './fixture.ts'

export class Stack extends Fixture {
  reviewing = true
  coordinator = root.session
  notifications = 0
  objectives = this.connect()

  override restart() {
    super.restart()
    this.objectives = this.connect()
  }

  connect() {
    const { db, starts, store, messages, parent } = this.host
    // A changed snapshot identity invalidates reconciliation, even when both snapshots are empty.
    const rows = [] as const
    const inputs: Inputs = {
      ready: async () => {}, rows: () => rows, owners: () => new Map(), evaluate: async () => null,
      sessions: async () => [
        { ...root, session: this.coordinator, place: { epic: null, parts: [], space: [] }, facts: { running: true, working: false } },
        { module: root.module, session: 'reviewer', place: { epic: 'review', parts: [], space: ['review'] },
          facts: { running: true, working: this.reviewing } },
      ],
      capacity: () => Number(this.capacity), started: Date.now(), now: Date.now,
      coordinator: () => root,
      follow: (spaces, state) => setObjectiveFollows(db, 1, spaces, state),
      report: (to, space, since, run) => stackReport(messages.all(1), to, space, since, run),
      run: (_, space, since) => {
        const matches = (ids: string[]) => JSON.stringify(ids) === JSON.stringify(space)
        const last = starts.treeRows(1, parent.id, since).filter(row => matches(startSpace(row))).at(-1)
        return {
          id: last?.id, since: last?.at, agent: last?.agent.module, session: last?.conversation ?? undefined,
          queued: store.queued(parent.id).some(q => matches(q.start.space)),
        }
      },
      send: (to, space, body) => sendRepair(messages, 1, to, space, body),
      shown: (to, id) => messages.shown(1, to, id),
      notify: () => { this.notifications++ },
      refresh: () => {}, changed: () => {},
    }
    return new Objectives(db, () => inputs)
  }

  async check() {
    await this.objectives.look(1)
    return this.objectives.stack(1)
  }

  repairs() {
    return this.host.messages.all(1).filter(m => m.from.module === 'kehikko')
  }
}
