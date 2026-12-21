import { Database } from 'bun:sqlite'
import { expect } from 'bun:test'
import type { ActivityItem, TrackerRow } from 'kehikot-module-protocol'
import { Adoption } from '../../server/agents/adoption.ts'
import { TrackerNotices } from '../../server/inbox/trackerNotices.ts'
import { editEpicRef } from '../../server/projects/holdings.ts'
import { editSpaces, spaceTreeView } from '../../server/projects/spaces.ts'
import { epicsByRef } from '../../server/trackers/noticeOwners.ts'
import { planGo } from '../../src/host/goToPlace.ts'
import { EVENTS_MAX, itemId, TRACKER_NOTICES_MODULE } from '../../src/shared/trackerNotices.ts'
import { START, type Tracked } from '../harness/tracked.ts'

const row: TrackerRow = {
  ref: '!42', tracker: 'gitlab', host: 'gitlab.example.org', repo: 'group/app', number: 42, kind: 'change',
  state: 'open', title: 'Fix redirect', url: 'https://gitlab.example.org/group/app/-/merge_requests/42',
  labels: [], assignees: [], links: [], authorLogin: 'mona', myRoles: ['reviewer-asked'], reviewers: [],
  updatedAt: new Date(START).toISOString(), readAt: new Date(START).toISOString(),
}
const id = itemId(row)
const module = TRACKER_NOTICES_MODULE

export class Review {
  db = new Database(':memory:')
  items: readonly (ActivityItem & { action?: string })[] = []
  path: string[] = []
  notices = this.store()
  constructor(readonly world: Tracked) {
    this.db.run('create table projects (id integer primary key)')
    this.db.run('insert into projects values (1)')
    this.read({ ...row, myRoles: [] })
    this.read(row)
    expect(this.items[0]?.place).toBeUndefined()
    expect(this.items[0]?.action).toBe('review')
  }

  store() {
    return new TrackerNotices(this.db, {
      all: () => [],
      report: (_project, _module, _name, items) => {
        this.items = items
        return { rev: 1, open: [], earlier: 0, news: [] }
      },
    }, () => ++this.world.clock)
  }

  read(change: TrackerRow) {
    this.notices.landed(1, { rows: [change], me: new Map([['gitlab|gitlab.example.org', 'me']]), epics: epicsByRef(this.world.folder) })
  }

  async adopt() {
    const root = this.world.folder
    for (const name of ['Parent', 'Child', 'Leaf']) {
      const made = editSpaces(root, { create: { parent: this.path, name } })
      if (!made.path) throw Error(made.why)
      this.path = made.path
    }
    const adoption = new Adoption({
      db: this.db, notices: this.notices, entry: () => ({ module, id, origin: 'host' }),
      pathOf: () => root, tree: spaceTreeView, rows: () => [], editRef: editEpicRef,
      epics: () => [{ epic: this.path[0]!, title: 'Parent', refs: [], parts: [{ id: this.path[1]!, name: 'Child' }] }],
      providers: () => [], originOf: async () => null,
      changed: (project, adopted) => this.notices.restateOne(project, epicsByRef(root), adopted),
    })
    const answer = await adoption.adopt(1, module, id, this.path[0]!, [this.path[1]!], null, [], this.path)
    expect(answer.outcome).toBe('adopted')
    expect(this.items[0]?.place?.space).toEqual(this.path)
  }

  refresh() {
    this.notices = this.store()
    this.read(row)
    expect(this.items).toHaveLength(1)
    expect(this.items[0]).toMatchObject({ state: 'attention', action: 'review', place: { space: this.path } })
    expect(this.notices.link(1, id)).toMatchObject({ reviewRequested: true, url: row.url })
    const plan = planGo({ ...this.items[0]!, module, origin: 'host' },
      { project: 1, epic: this.path[0]!, parts: [], kehikko: null },
      { project: 1, epics: [this.path[0]!], tree: spaceTreeView(this.world.folder), kehikot: [] })
    expect(plan.steps).toEqual([{ kind: 'epic', epic: this.path[0]!, parts: [this.path[1]!], space: this.path }])
    // A long run of ordinary activity cannot answer a pending review.
    this.read({ ...row, reviewers: Array.from({ length: EVENTS_MAX }, (_, i) => ({ login: 'other' + i, state: 'commented' as const })) })
    expect(this.items[0]?.action).toBe('review')
  }

  finish() {
    this.read({ ...row, myRoles: ['reviewer-done'], reviewers: [{ login: 'other', state: 'changes' }] })
    expect(this.items[0]?.state).toBe('done')
    expect(this.items[0]?.action).toBeUndefined()
    expect(this.notices.link(1, id)?.reviewRequested).toBeUndefined()
    this.db.close()
  }
}
