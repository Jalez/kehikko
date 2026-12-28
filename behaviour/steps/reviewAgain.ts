/** `features/tracker.feature`: a review I gave comes back because the change was pushed to. Read by the host's own reader, told by its own Inbox and door. */
import { expect } from 'bun:test'
import { trackerRowSchema, type TrackerRow } from 'kehikot-module-protocol'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import { Inbox } from '../../server/inbox/inbox.ts'
import { readInboxText } from '../../server/inbox/inboxText.ts'
import { TrackerNotices } from '../../server/inbox/trackerNotices.ts'
import { call } from '../../server/mcp/mcp.ts'
import type { Door } from '../../server/mcp/door.ts'
import { listCanvases, open } from '../../server/projects/canvases.ts'
import { editEpicRef } from '../../server/projects/holdings.ts'
import { addProject } from '../../server/projects/projects.ts'
import { editSpaces } from '../../server/projects/spaces.ts'
import { epicPlacesByRef, epicsByRef, Trackers } from '../../server/trackers/reading.ts'
import { itemOf } from '../../src/host/inboxDoor.ts'
import type { Entry } from '../../src/shared/inbox.ts'
import { TRACKER_NOTICES_MODULE } from '../../src/shared/trackerNotices.ts'
import { fixtureTracker, type Fixture } from '../../test/trackerFixture.ts'
import { MIN, START, type Tracked } from '../harness/tracked.ts'

const CHANGE = 15
const REVIEWED = 'a'.repeat(40)
const PUSHED = 'b'.repeat(40)
const iso = (at: number) => new Date(at).toISOString()
type Forge = 'github' | 'gitlab'
type Fields = Record<string, unknown>

class ReReview {
  readonly forge: Forge
  readonly fixture: Fixture
  readonly db = open(':memory:')
  readonly inbox = new Inbox(this.db, () => this.clock)
  readonly notices = new TrackerNotices(this.db, this.inbox, () => this.clock)
  readonly project: number
  readonly trackers: Trackers
  readonly url: string
  clock = START
  head = { sha: REVIEWED, at: START - 60 * MIN, forced: false }
  review: { sha: string; at: number } | null = null
  ci = 'success'

  constructor(readonly world: Tracked, forge: string) {
    this.forge = forge === 'GitHub' ? 'github' : 'gitlab'
    const host = `${this.forge}.com`
    this.url = `https://${host}/acme/widgets${this.forge === 'github' ? '/pull/' : '/-/merge_requests/'}${CHANGE}`
    this.fixture = fixtureTracker({ tracker: this.forge, host, repo: 'acme/widgets', size: 20, now: START })
    const added = addProject(this.db, world.folder)
    if (!added.ok) throw new Error(added.why)
    this.project = added.project.id
    this.trackers = new Trackers({
      run: async (argv, options) => {
        const ran = await this.fixture.run(argv, options)
        return ran.out.startsWith('{"data"') ? { ...ran, out: JSON.stringify(JSON.parse(ran.out, (_, value) => this.#said(value))) } : ran
      },
      now: () => new Date(this.clock),
      log: () => {},
      landed: (root, rows, me) => void this.notices.landed(this.project, { rows, me, epics: epicsByRef(root), places: epicPlacesByRef(root) }),
    })
  }

  /** The one change under test, as its forge's GraphQL would say it now. */
  #said(value: unknown): unknown {
    const one = value as Fields | null
    if (typeof one !== 'object' || one === null) return value
    if (one.number === CHANGE && 'latestReviews' in one) return { ...one, ...this.#github() }
    if (one.iid === String(CHANGE) && 'approvedBy' in one) return { ...one, ...this.#gitlab() }
    return value
  }
  #github(): Fields {
    const page = (nodes: unknown[]) => ({ pageInfo: { hasNextPage: false }, nodes })
    const checks = [{ id: `run-${this.head.sha}-${this.ci}`, status: 'COMPLETED', conclusion: this.ci === 'canceled' ? 'CANCELLED' : 'SUCCESS' }]
    const alice = { login: 'alice' }
    const acts = [
      ...(this.review ? [{ __typename: 'PullRequestReview', state: 'APPROVED', submittedAt: iso(this.review.at), author: alice }] : []),
      this.head.forced
        ? { __typename: 'HeadRefForcePushedEvent', createdAt: iso(this.head.at), actor: { login: 'dave' } }
        : { __typename: 'PullRequestCommit', commit: { committedDate: iso(this.head.at), author: { user: { login: 'dave' } } } },
    ]
    return {
      headRefOid: this.head.sha,
      commits: { nodes: [{ commit: { oid: this.head.sha, committedDate: iso(this.head.at), statusCheckRollup: { state: 'SUCCESS', contexts: { totalCount: 1, nodes: checks } } } }] },
      reviewRequests: page(this.review ? [] : [{ requestedReviewer: alice }]),
      latestReviews: page(this.review ? [{ state: 'APPROVED', submittedAt: iso(this.review.at), commit: { oid: this.review.sha }, author: alice }] : []),
      timelineItems: { totalCount: acts.length, nodes: acts },
    }
  }
  #gitlab(): Fields {
    const note = (body: string, at: number, username: string) => ({ system: true, body, createdAt: iso(at), author: { username } })
    const approved = this.review !== null
    return {
      diffHeadSha: this.head.sha,
      headPipeline: { id: 'gid://gitlab/Ci::Pipeline/77', sha: this.head.sha, status: this.ci.toUpperCase(), finishedAt: iso(this.head.at) },
      reviewers: { pageInfo: { hasNextPage: false }, nodes: [{ username: 'alice', mergeRequestInteraction: { approved, reviewState: approved ? 'APPROVED' : 'UNREVIEWED' } }] },
      approvedBy: { pageInfo: { hasNextPage: false }, nodes: approved ? [{ username: 'alice' }] : [] },
      commits: { nodes: [{ committedDate: iso(this.head.at) }] },
      notes: {
        pageInfo: { hasPreviousPage: false },
        nodes: [note('added 1 commit', this.head.at, 'dave'), ...(this.review ? [note('approved this merge request', this.review.at, 'alice')] : [])].sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
      },
    }
  }

  async read() {
    this.clock += 15 * MIN
    this.fixture.touch(CHANGE, iso(this.clock - MIN))
    await this.trackers.refresh(this.world.folder, { space: [] }, 'schedule')
  }
  get ref() {
    return this.forge === 'github' ? `gh#${CHANGE}` : `!${CHANGE}`
  }
  row(): TrackerRow {
    return this.trackers.rowsHeld(this.world.folder).find((one) => one.number === CHANGE)!
  }
  reviewer() {
    return trackerRowSchema.parse(JSON.parse(JSON.stringify(this.row()))).reviewers!.find(one => one.login === 'alice')!
  }
  approve() {
    this.review = { sha: this.head.sha, at: this.clock + MIN }
  }
  push(forced = false) {
    this.head = { sha: PUSHED, at: this.clock + 5 * MIN, forced }
    this.ci = 'canceled'
  }

  hold() {
    for (const parent of [[], ['parent']]) expect(editSpaces(this.world.folder, { create: { parent, name: parent.length ? 'Child' : 'Parent' } }).path).toBeTruthy()
    expect(editEpicRef(this.world.folder, 'parent', this.ref, ['child'], true).outcome).not.toBe('declined')
  }
  entry(): Entry {
    const mine = this.inbox.open(this.project).filter((one) => one.module === TRACKER_NOTICES_MODULE && one.refs.includes(this.ref) && one.state === 'attention')
    expect(mine).toHaveLength(1)
    return mine[0]!
  }
  /** What the page that draws the Inbox is handed. */
  card() {
    const name = () => null
    return itemOf(this.entry(), { epic: name, part: name, kehikko: name }, { space: ['parent', 'child'] }, 'Widgets')
  }
  opens() {
    return this.notices.link(this.project, this.entry().id)?.url
  }
  async tracker() {
    const door = { db: this.db, trackers: this.trackers, which: () => ({ ok: true, id: listCanvases(this.db)[0]!.id }) } as unknown as Door
    const said = await call('read_tracker', { refs: [this.ref], project: this.world.folder }, door)
    expect(said.failed, said.text).toBe(false)
    return said.text
  }
}

export const reviewAgainSteps = defineSteps<Tracked>((define) => {
  const changes = new WeakMap<Tracked, ReReview>()
  const of = (w: Tracked) => changes.get(w)!

  define('a change on {word} in one of my spaces that I am asked to review', async (w, forge) => {
    const one = new ReReview(w, String(forge))
    changes.set(w, one)
    one.hold()
    await one.read()
    expect(one.reviewer()).not.toHaveProperty('reviewedSha')
  })
  define('I approve it and the app reads that', async (w) => {
    of(w).approve()
    await of(w).read()
    expect(of(w).reviewer().reviewedSha).toBe(REVIEWED)
    expect(of(w).row().myRoles).toContain('reviewer-done')
  })
  define('a newer commit is pushed and its CI is canceled', async (w) => {
    of(w).push()
    await of(w).read()
    expect(of(w).reviewer().reviewedSha).toBe(REVIEWED)
  })
  define('the push replaced the commit I reviewed', async (w) => {
    of(w).push(true)
    await of(w).read()
  })
  define('I approve it and a newer commit is pushed before the app reads again', async (w) => {
    of(w).approve()
    of(w).push()
    await of(w).read()
    expect(of(w).reviewer()).not.toHaveProperty('reviewedSha')
  })

  define('the card says there are new commits since I approved, not that a question waits', (w) => {
    const card = of(w).card()
    expect(card).toMatchObject({ by: 'Tracker', says: 'Needs your review again', state: 'attention', action: 'review' })
    expect(card.label).toContain('new commits since you approved')
    expect(card.label).not.toContain('review requested from you')
    expect(card.question).toBeUndefined()
    expect(card.asks).toBeUndefined()
  })
  define('it names the commit I reviewed and the head now', (w) => expect(of(w).card().detail).toContain('Reviewed aaaaaaaaaa, head now bbbbbbbbbb'))
  define('it says apart that CI was canceled', (w) => {
    expect(of(w).card().detail).toContain(' · CI canceled')
    expect(of(w).card().label).not.toMatch(/\bCI\b/)
  })
  define('opening the review shows what changed since mine', (w) =>
    expect(of(w).opens()).toBe(of(w).forge === 'github' ? `${of(w).url}/files/${REVIEWED}..${PUSHED}` : `${of(w).url}/diffs?start_sha=${REVIEWED}`))
  define('opening the review compares the two commits, which the change itself no longer can', (w) =>
    expect(of(w).opens()).toBe(`https://github.com/acme/widgets/compare/${REVIEWED}..${PUSHED}`))
  define('an agent in that space reads the same in the Inbox and in the tracker', async (w) => {
    const one = of(w)
    const canvas = listCanvases(one.db).find((c) => c.project === one.project)!
    const inbox = readInboxText(one.inbox, one.db, canvas, 'asked', { scope: 'here', earlier: 0, space: ['parent', 'child'] }, one.clock)
    for (const text of ['new commits since you approved', 'Reviewed aaaaaaaaaa, head now bbbbbbbbbb · CI canceled', 'Needs your review again']) expect(inbox).toContain(text)
    const tracker = await one.tracker()
    expect(tracker).toContain(`review again: new commits since you approved. Reviewed ${REVIEWED}, head now ${PUSHED} · CI canceled. What changed: ${one.opens()}`)
  })
  define('when I approve the new head, nothing asks me any more', async (w) => {
    of(w).approve()
    await of(w).read()
    expect(of(w).inbox.open(of(w).project).filter((one) => one.state === 'attention')).toEqual([])
    expect(await of(w).tracker()).not.toContain('review again')
  })
  define('the tracker says the reviewed commit is unknown and leads to the whole change', async (w) =>
    expect(await of(w).tracker()).toContain(`Reviewed an unknown commit, head now ${PUSHED} · CI canceled. What changed: ${of(w).url}/diffs`))
})
