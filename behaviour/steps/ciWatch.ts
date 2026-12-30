/** `features/tracker.feature`: a conversation waits for a change's CI, and is told which run ended. Read by the host's own reader. */
import { expect } from 'bun:test'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import { RefWatches } from '../../server/answers/refWatches.ts'
import type { Here } from '../../server/messages/doorPlaces.ts'
import { open } from '../../server/projects/canvases.ts'
import { addProject, projectById } from '../../server/projects/projects.ts'
import { Trackers } from '../../server/trackers/reading.ts'
import { fixtureTracker, type Fixture } from '../../test/trackerFixture.ts'
import { MIN, START, type Tracked } from '../harness/tracked.ts'

const CHANGE = 15
const OLD = 'a'.repeat(40)
const NEW = 'b'.repeat(40)
const MERGED = 'c'.repeat(40)
const iso = (at: number) => new Date(at).toISOString()
type Fields = Record<string, unknown>
interface Workflow { id: number; conclusion: string | null; status: string; sha: string }

class CiWatch {
  readonly github: boolean
  readonly fixture: Fixture
  readonly db = open(':memory:')
  readonly here: Here
  readonly told: string[] = []
  readonly url: string
  readonly page: string
  clock = START
  head = OLD
  /** The run the tracker shows for the change, in GitLab's words. */
  run = { id: 501, sha: OLD, state: 'running' }
  workflows: Workflow[] | null = [{ id: 501, conclusion: null, status: 'in_progress', sha: OLD }]
  #trackers = this.#reader()
  #watches: RefWatches

  constructor(readonly world: Tracked, forge: string) {
    this.github = forge === 'GitHub'
    const host = this.github ? 'github.com' : 'gitlab.com'
    this.page = `https://${host}/acme/widgets/${this.github ? 'actions/runs' : '-/pipelines'}`
    this.url = `https://${host}/acme/widgets${this.github ? '/pull/' : '/-/merge_requests/'}${CHANGE}`
    this.fixture = fixtureTracker({ tracker: this.github ? 'github' : 'gitlab', host, repo: 'acme/widgets', size: 20, now: START })
    const added = addProject(this.db, world.folder)
    if (!added.ok) throw new Error(added.why)
    this.here = { via: 'token', token: 'a-place-token', module: 'agent', conversation: 'first', project: added.project } as unknown as Here
    this.#watches = this.#watching()
  }
  #reader() {
    return new Trackers({
      run: async (argv, options) => {
        if (argv.some((one) => one.includes('/actions/runs?'))) {
          this.fixture.asked.push(argv)
          return this.workflows ? { code: 0, out: JSON.stringify({ workflow_runs: this.#workflows(argv.join(' ')) }), err: '' } : { code: 1, out: '', err: 'gh: Not Found (HTTP 404)' }
        }
        const ran = await this.fixture.run(argv, options)
        return ran.out.startsWith('{"data"') ? { ...ran, out: JSON.stringify(JSON.parse(ran.out, (_, value) => this.#said(value))) } : ran
      },
      now: () => new Date(this.clock),
      log: () => {},
    })
  }
  #watching() {
    return new RefWatches({
      db: this.db, trackers: () => this.#trackers, projectById: (id) => projectById(this.db, id), now: () => this.clock,
      say: (_, to, body) => {
        expect(to.module).toBe('agent')
        this.told.push(body)
      },
    })
  }
  #workflows(asked: string): Fields[] {
    return this.workflows!.filter((one) => asked.includes(`head_sha=${one.sha}`)).map((one) => ({
      id: one.id, name: 'CI', head_sha: one.sha, run_number: one.id - 400, run_attempt: 1, workflow_id: 9, event: 'pull_request',
      status: one.status, conclusion: one.conclusion, html_url: `${this.page}/${one.id}`,
    }))
  }

  /** The one change under test, as its forge's GraphQL would say it now. */
  #said(value: unknown): unknown {
    const one = value as Fields | null
    if (typeof one !== 'object' || one === null) return value
    const { id, sha, state } = this.run
    if (one.number === CHANGE && 'latestReviews' in one) {
      const running = state === 'running'
      const check = { id: `check-${id}`, status: running ? 'IN_PROGRESS' : 'COMPLETED', conclusion: running ? null : state === 'canceled' ? 'CANCELLED' : 'SUCCESS' }
      const statusCheckRollup = { state: running ? 'PENDING' : state === 'canceled' ? 'FAILURE' : 'SUCCESS', contexts: { totalCount: 1, nodes: [check] } }
      return { ...one, headRefOid: this.head, commits: { nodes: [{ commit: { oid: sha, committedDate: iso(START), statusCheckRollup } }] } }
    }
    if (one.iid === String(CHANGE) && 'approvedBy' in one) {
      const headPipeline = { id: `gid://gitlab/Ci::Pipeline/${id}`, sha, path: `/acme/widgets/-/pipelines/${id}`, status: state.toUpperCase(), finishedAt: state === 'running' ? null : iso(this.clock), createdAt: iso(START) }
      return { ...one, diffHeadSha: this.head, headPipeline }
    }
    return value
  }

  async watch() {
    const said = await this.#watches.watch(this.here, { about: { ref: this.ref }, when: 'checks' })
    expect(said.failed, said.text).toBe(false)
    expect(said.text).toContain('running')
    expect(said.text).toMatch(/^Watch (\w+) until .*Cancel with remove: \1\.$/)
    await this.look()
    expect(this.told).toEqual([])
    this.fixture.reset()
  }
  async look() {
    this.clock += 2 * MIN
    await this.#watches.tick()
  }
  /** The app restarts: what a watch saw is what its record holds. */
  restart() {
    this.#trackers.flush()
    this.#trackers = this.#reader()
    this.#watches = this.#watching()
  }
  get ref() {
    return this.github ? `gh#${CHANGE}` : `!${CHANGE}`
  }
  get report() {
    expect(this.told).toHaveLength(1)
    return this.told[0]!
  }
  get asksForRuns() {
    return this.fixture.asked.filter((argv) => argv.some((one) => one.includes('/actions/runs?'))).length
  }
  cancel(newer: Workflow[] = []) {
    this.run.state = 'canceled'
    this.workflows = [...newer, { id: 501, conclusion: 'cancelled', status: 'completed', sha: OLD }]
  }
}

const watches = new WeakMap<Tracked, CiWatch>()
const of = (w: Tracked) => watches.get(w)!

export const ciWatchSteps = defineSteps<Tracked>((define) => {
  define('a conversation watches a change on {word} while its CI runs', async (w, forge) => {
    const one = new CiWatch(w, String(forge))
    watches.set(w, one)
    await one.watch()
  })
  define('a conversation watches a change on GitLab whose pipelines run on the merged result', async (w) => {
    const one = new CiWatch(w, 'GitLab')
    watches.set(w, one)
    one.run.sha = MERGED
    await one.watch()
  })

  define('that run is canceled', async (w) => {
    await of(w).look()
    expect(of(w).asksForRuns).toBe(0)
    of(w).cancel()
    await of(w).look()
    await of(w).look()
  })
  define('that run is canceled and GitHub does not say its runs', async (w) => {
    of(w).cancel()
    of(w).workflows = null
    await of(w).look()
  })
  define('that run is canceled by a newer one on the same commit', async (w) => {
    of(w).cancel([{ id: 502, conclusion: null, status: 'in_progress', sha: OLD }])
    await of(w).look()
  })
  define("a newer commit is pushed, the older run is canceled and the app restarts", async (w) => {
    of(w).head = NEW
    of(w).run = { id: 502, sha: NEW, state: 'running' }
    of(w).workflows = [{ id: 502, conclusion: null, status: 'in_progress', sha: NEW }, { id: 501, conclusion: 'cancelled', status: 'completed', sha: OLD }]
    await of(w).look()
    of(w).restart()
    await of(w).look()
  })
  define("the newer commit's run passes", async (w) => {
    of(w).run.state = 'success'
    of(w).workflows![0] = { id: 502, conclusion: 'success', status: 'completed', sha: NEW }
    await of(w).look()
  })
  define('a newer commit that starts no CI is pushed, and the older run is canceled', async (w) => {
    of(w).head = NEW
    await of(w).look()
    of(w).cancel()
    await of(w).look()
  })
  define('a second pipeline starts on the same commit and passes', async (w) => {
    of(w).run = { id: 502, sha: OLD, state: 'running' }
    await of(w).look()
    of(w).run.state = 'success'
    await of(w).look()
  })
  define('that pipeline passes', async (w) => {
    of(w).run.state = 'success'
    await of(w).look()
  })
})

export const ciWatchReportSteps = defineSteps<Tracked>((define) => {
  define('nothing is told yet', (w) => expect(of(w).told).toEqual([]))
  define('the conversation is told once, naming the run, its page and its commit', (w) => {
    expect(of(w).report).toContain(`CI was canceled on ${of(w).ref} —`)
    for (const part of [' 501', `${of(w).page}/501`, `on commit ${OLD}`]) expect(of(w).report).toContain(part)
  })
  define("the change's head and when it was read", (w) => expect(of(w).report).toMatch(new RegExp(`Head of ${of(w).ref}: ${OLD}, read at 2026-12-17T10:\\d\\d:00\\.000Z\\.`)))
  define('that the run is current, and that who canceled it is unknown', (w) => {
    expect(of(w).report).toContain('\nCurrent: no newer ')
    expect(of(w).report).toContain('Who canceled it, and why, is unknown.')
  })
  define('GitHub was asked for its runs only for that report', (w) => expect(of(w).asksForRuns).toBe(of(w).github ? 1 : 0))
  define('the report is of the newer run, and says the older one was superseded', (w) => {
    for (const part of [`CI passed on ${of(w).ref} —`, `${of(w).page}/502`, `Head of ${of(w).ref}: ${NEW}`, 'Current: no newer ']) expect(of(w).report).toContain(part)
    expect(of(w).report).toMatch(new RegExp(`Superseded before it: ${of(w).github ? 'a run' : 'pipeline 501'} on commit ${OLD} — https://`))
  })
  define('it does not say CI was canceled', (w) => expect(of(w).report).not.toContain('cancel'))
  define('the report names the older run and says a newer head superseded it', (w) => {
    for (const part of ['CI was canceled on a superseded run of !15, not its current one', `pipeline 501 on commit ${OLD} — ${of(w).page}/501`, `Head of !15: ${NEW}`, 'Superseded: !15 has a newer head']) expect(of(w).report).toContain(part)
  })
  define('the report names both runs and says the canceled one is superseded', (w) => {
    for (const part of ['CI was canceled on a superseded run of gh#15', `It was run 501 "CI" — ${of(w).page}/501`, `Superseded by a newer run on the same commit: run 502 "CI" — ${of(w).page}/502, now in progress.`]) expect(of(w).report).toContain(part)
  })
  define('the report is of the second pipeline, and says the first was superseded', (w) => {
    for (const part of ['CI passed on !15', `pipeline 502 on commit ${OLD}`, `Superseded before it: pipeline 501 on commit ${OLD}`]) expect(of(w).report).toContain(part)
  })
  define('the report says it is unknown whether a newer run took its place', (w) => {
    for (const part of [`a run on commit ${OLD} — ${of(w).url}/checks. Its id is unknown.`, 'Unknown whether a newer run took its place']) expect(of(w).report).toContain(part)
  })
  define('the report names it and says it is unknown whether it tested the head', (w) => {
    for (const part of [`pipeline 501 on commit ${MERGED}`, `Head of !15: ${OLD}`, 'Unknown whether it tested the head']) expect(of(w).report).toContain(part)
    expect(of(w).report).not.toContain('uperseded')
  })
})
