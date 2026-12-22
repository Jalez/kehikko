import type { Database } from 'bun:sqlite'
import { randomBytes } from 'node:crypto'
import { LIMITS, readTrackerRef, type PipelineState, type TrackerRow } from 'kehikot-module-protocol'

import type { AgentTrackers } from './answers.ts'
import type { Here } from '../messages/doorPlaces.ts'
import { sessionIdOf } from '../messages/agentMessages.ts'
import type { Project } from '../projects/projects.ts'
import { runOf, sameRun, type Run, type RunNow } from '../trackers/headRun.ts'
import { AGENT_REFRESH_REFUSED, type Trackers } from '../trackers/reading.ts'
import { endedSaid, goingSaid, PIPELINE_SAID, titled } from './refWatchReport.ts'

/**
 * A conversation waiting for a change's CI (Jalez/kehikko#567): `watch` with `about: { ref }` and `when: 'checks'`.
 *
 * An agent that pushes a branch and has to act on what its pipeline says had two ways to wait, both bad: a shell
 * loop that polls the tracker (the work queue's guard refuses it, rightly: it is not work on this computer), or
 * ending its turn and hoping tracker news reaches it — which tells only of somebody ELSE's act, only while the
 * person leaves that news on, and never what the person's own session pushed.
 *
 * So any conversation — at Root, in any space, at any depth, in whichever agent program — asks the host once and
 * is woken once. The host already reads the trackers and already delivers its own word to one session
 * (`hostSay`: kept, then the delivering module is knocked on, and it types it in, resumes the session, or hands
 * it over between two tool calls, as it does every message). Nothing here is a second reading or a second
 * delivery: once a minute the watch asks GitHub's free conditional requests whether its ref moved (`ciMoved.ts`),
 * reads it when it did (`refresh` with the agent's named refs, out of the same budget as `read_tracker`'s refresh),
 * and judges what the reading holds.
 *
 * ## When it fires
 *
 * Once, then it ends (`judgeChecks`, pure):
 *
 *  - the change's head pipeline (GitHub's check rollup, in GitLab's words) is finished — passed, failed,
 *    canceled, skipped, or stopped at a manual job — AND it is one that ran after the watch was opened: the
 *    reading saw it pending or running since, or it says it moved after the watch began. A pipeline that had
 *    already finished when the agent asked is the previous push's, and does not fire it;
 *  - the change was merged or closed first;
 *  - the ref is an issue, which has no checks;
 *  - no CI has shown on it in `REF_WATCH.NO_CI_MS`, in a reading that could ask;
 *  - it ran out (`REF_WATCH.LASTS_MS`) with nothing finished: said, so the agent is never left waiting in silence.
 *
 * A push while a run goes moves the watch on to the new head's run, and the report says the older one was superseded.
 *
 * ## What it says of a finished run (`refWatchReport.ts`, Jalez/kehikko#1174)
 *
 * Which run it was (id, page, commit), the change's head and when both were read, and whether the run still counts:
 * current, superseded by a newer run or head, or unknown. All of it is what the reading held but one thing: GitHub's
 * rollup names no run, so its runs on that commit are asked for once, when a report is about to be said.
 *
 * ## Where it lives
 *
 * `frame.sqlite`, per project id: a watch outlives a restart of the host, which is when an agent most needs it.
 * Never in the project. The person sees the outcome as a message in the conversation like any other.
 */

/** What the door's watch answers (the door's `Answer`). */
export interface Answer {
  text: string
  failed: boolean
}

export const REF_WATCH = {
  /** How long a watch waits for a pipeline before it says it ran out. */
  LASTS_MS: 3 * 60 * 60_000,
  /** Open watches per conversation. */
  MOST: 5,
  /** A change that has shown no CI at all for this long has none: said, rather than waited on for hours. */
  NO_CI_MS: 30 * 60_000,
  /** How often the open watches are judged; the reading's own limit holds each ref to one read a minute. */
  EVERY_MS: 60_000,
} as const

/** The word `when` takes for a ref. */
export const REF_WATCH_WHEN = 'checks'

/** Where a pipeline stops moving on its own. */
const FINISHED: ReadonlySet<PipelineState> = new Set(['success', 'failed', 'canceled', 'skipped', 'manual'])
/** Runs a watch keeps of those it saw going: past it the oldest go. */
const RUNS_MAX = 5

export interface RefWatch {
  id: string
  project: number
  module: string
  session: string
  ref: string
  /** When it was opened, and when it runs out (ms). */
  at: number
  until: number
  /** The reading has shown its pipeline pending or running since it was opened. */
  saw: boolean
  /** The last pipeline state the reading showed, said when it runs out. */
  last: PipelineState | null
  /** The runs the reading showed going since then, each as last read: what a newer one superseded. */
  runs: Run[]
}

/** `ended`: a run finished, and its report is to be said (`endedSaid`). */
export type Judged = { fire: string } | { ended: RunNow } | { wait: true; saw: boolean; last: PipelineState | null; runs: Run[] }

/**
 * `#12` is GitLab's issue 12 as a reading spells it, and GitHub's number 12 as everybody writes it. Where the project is
 * on GitHub alone only the second can be meant, so it is read as `gh#12`.
 */
const BARE = /^#(\d+)$/
const onGithubAlone = (own: readonly { tracker: string }[]) => own.length > 0 && own.every((one) => one.tracker === 'github')

/**
 * The runs seen going, with the one this reading shows going: said again at the newest reading, a new one after the
 * others. One seen on the head commit keeps that head, which is how an older head's run is told from a merged result's.
 */
function withRun(runs: readonly Run[], now: RunNow | null): Run[] {
  if (!now || FINISHED.has(now.state)) return [...runs]
  const { state: _state, moved: _moved, ...run } = now
  const was = runs.find((one) => sameRun(one, run))
  const head = was?.head && was.head === run.sha ? was.head : run.head
  return [...runs.filter((one) => one !== was), { ...run, ...(head ? { head } : {}) }].slice(-RUNS_MAX)
}

/** What the watch does with the row the reading holds for its ref now. Pure. `asked`: the tracker answered at this look. */
export function judgeChecks(watch: Pick<RefWatch, 'id' | 'ref' | 'at' | 'until' | 'saw' | 'last' | 'runs'>, row: TrackerRow | undefined, now: number, asked = true): Judged {
  const head = `Your watch ${watch.id} on ${watch.ref} ended:`
  if (row && row.kind !== 'change') return { fire: `${head} it is an issue, which has no CI. Watch a merge request or pull request.` }
  const run = runOf(row)
  const state = run?.state ?? null
  const saw = watch.saw || state === 'running' || state === 'pending'
  if (row && run && FINISHED.has(run.state) && (watch.saw || (Number.isFinite(run.moved) && run.moved >= watch.at))) return { ended: run }
  const runs = withRun(watch.runs, run)
  const also = goingSaid(runs)
  if (row && (row.state === 'merged' || row.state === 'closed')) return { fire: `${head} ${watch.ref} was ${row.state} before a pipeline finished${titled(row)}.${also}` }
  if (row && asked && !run && !saw && !watch.last && now - watch.at >= REF_WATCH.NO_CI_MS) {
    return { fire: `${head} ${watch.ref} has shown no CI in ${Math.round((now - watch.at) / 60_000)} minutes${titled(row)}. Watch it again after the push that starts some.` }
  }
  if (now >= watch.until) {
    const last = state ?? watch.last
    return { fire: `${head} no pipeline finished in ${Math.round((watch.until - watch.at) / 60_000)} minutes since you asked${last ? ` (last read: ${PIPELINE_SAID[last].replace(/^CI /, '')})` : ''}. Watch it again if you still wait.${also}` }
  }
  return { wait: true, saw, last: state ?? watch.last, runs }
}

export function ensureRefWatches(db: Database): void {
  db.exec(`
    create table if not exists ref_watches (
      id      text    primary key,
      project integer not null references projects(id) on delete cascade,
      module  text    not null,
      session text    not null,
      ref     text    not null,
      at      integer not null,
      until   integer not null,
      saw     integer not null default 0,
      last    text,
      runs    text
    );
  `)
  const columns = db.query<{ name: string }, []>('pragma table_info(ref_watches)').all()
  if (!columns.some((one) => one.name === 'runs')) db.exec('alter table ref_watches add column runs text')
}

export interface RefWatchDeps {
  db: Database
  trackers: () => (Pick<AgentTrackers, 'get' | 'own' | 'refresh'> & { ci?: Pick<Trackers['ci'], 'of' | 'runs'> }) | null | undefined
  projectById: (id: number) => Project | null
  /** The host's word to one session (`hostSay`): kept, and its module knocked on. */
  say: (project: number, to: { module: string; session: string }, body: string) => unknown
  now?: () => number
}

type Row = { id: string; project: number; module: string; session: string; ref: string; at: number; until: number; saw: number; last: string | null; runs: string | null }
/** The runs kept with a watch; none on one from before they were, or that will not read. */
function runsOf(text: string | null): Run[] {
  try {
    const runs: unknown = JSON.parse(text ?? '[]')
    return Array.isArray(runs) ? (runs as Run[]) : []
  } catch {
    return []
  }
}
const ofRow = (row: Row): RefWatch => ({ ...row, saw: row.saw === 1, last: (row.last as PipelineState | null) ?? null, runs: runsOf(row.runs) })

/** Who a door call is, for a ref watch: a conversation an agent module keeps, which is what delivers the wake. */
function asker(here: Here | null | undefined): { project: Project; module: string; session: string } | null {
  if (!here || here.via !== 'token' || !here.module || !here.token) return null
  return { project: here.project, module: here.module, session: sessionIdOf(here.conversation, here.token) }
}

export class RefWatches {
  readonly #now: () => number
  #ticking = false

  constructor(private readonly deps: RefWatchDeps) {
    this.#now = deps.now ?? Date.now
    ensureRefWatches(deps.db)
  }

  /** The open watches of one conversation, or of every conversation. */
  open(of?: { project: number; module: string; session: string }): RefWatch[] {
    const rows = of
      ? this.deps.db.query<Row, [number, string, string]>('select * from ref_watches where project = ? and module = ? and session = ? order by at').all(of.project, of.module, of.session)
      : this.deps.db.query<Row, []>('select * from ref_watches order by at').all()
    return rows.map(ofRow)
  }

  /** Whether `about` names a ref: then the watch is this file's, whoever asks. */
  static asks(args: Record<string, unknown>): boolean {
    const about = args.about as { ref?: unknown } | null | undefined
    return typeof about === 'object' && about !== null && 'ref' in about
  }

  /** `watch` with `remove`: null when the id is none of this conversation's ref watches (a space's watch, perhaps). */
  remove(here: Here | null | undefined, id: string): Answer | null {
    const me = asker(here)
    if (!me) return null
    const done = this.deps.db.query('delete from ref_watches where id = ? and project = ? and module = ? and session = ?').run(id, me.project.id, me.module, me.session)
    return done.changes ? { text: `Watch ${id} was removed.`, failed: false } : null
  }

  /** `watch` with `about: { ref }`. */
  async watch(here: Here | null | undefined, args: Record<string, unknown>): Promise<Answer> {
    const me = asker(here)
    if (!me) {
      return { text: 'A watch on a ref wakes the conversation that asked, through the agent module that runs it: this call came from no conversation an agent module keeps (no place token). Nothing was watched.', failed: true }
    }
    const asked = typeof (args.about as { ref?: unknown }).ref === 'string' ? ((args.about as { ref: string }).ref).trim() : ''
    const trackers = this.deps.trackers()
    const own = trackers && BARE.test(asked) ? await trackers.own(me.project.path).catch(() => []) : []
    const ref = onGithubAlone(own) ? asked.replace(BARE, 'gh#$1') : asked
    const name = ref ? readTrackerRef(ref) : null
    if (!name) return { text: 'about.ref is one ref as read_tracker spells it (!12, gl!12, gh#41, gh:owner/repo#41). Nothing was watched.', failed: true }
    if (name.kind === 'issue') return { text: `${ref} is how a GitLab issue is spelled, and an issue has no CI. Watch a merge request (${ref.replace('#', '!')}) or a pull request${BARE.test(ref) ? ` (gh${ref})` : ''}. Nothing was watched.`, failed: true }
    if (args.when !== undefined && args.when !== REF_WATCH_WHEN) return { text: `A watch on a ref takes when: ${REF_WATCH_WHEN} (its CI finishing), or no when. Nothing was watched.`, failed: true }
    if (!trackers) return { text: 'This host has no tracker reading, so it cannot watch a ref. Nothing was watched.', failed: true }
    const mine = this.open({ project: me.project.id, module: me.module, session: me.session })
    const same = mine.find((one) => one.ref === ref)
    if (same) return { text: `Watch ${same.id} on ${ref} is open already, until ${new Date(same.until).toISOString()}. Nothing more was watched.`, failed: false }
    if (mine.length >= REF_WATCH.MOST) return { text: `This conversation has ${REF_WATCH.MOST} watches on refs open, the most it may. Remove one (remove: its id) first. Nothing was watched.`, failed: true }
    /* Read now, out of the agent's budget: a project the person reads only on a press (or not at all) is no project to wait in. */
    const read = await trackers.refresh(me.project.path, { refs: [ref], agent: true }, 'asked')
    const budget: readonly string[] = Object.values(AGENT_REFRESH_REFUSED)
    if (read.outcome === 'declined' && read.why && !budget.includes(read.why)) return { text: `${read.why} So a watch could not see ${ref}'s CI. Nothing was watched.`, failed: true }
    const now = this.#now()
    const watch: RefWatch = { id: `c${randomBytes(6).toString('base64url').replace(/[^A-Za-z0-9]/g, 'x')}`, project: me.project.id, module: me.module, session: me.session, ref, at: now, until: now + REF_WATCH.LASTS_MS, saw: false, last: null, runs: [] }
    const row = this.#row(me.project, ref, await trackers.own(me.project.path).catch(() => []), trackers)
    if (row && row.kind !== 'change') return { text: `${ref} is an issue, which has no CI. Watch a merge request or pull request. Nothing was watched.`, failed: true }
    const run = runOf(row)
    if (run && !FINISHED.has(run.state)) Object.assign(watch, { saw: true, last: run.state, runs: withRun([], run) })
    this.deps.db
      .query('insert into ref_watches (id, project, module, session, ref, at, until, saw, last, runs) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(watch.id, watch.project, watch.module, watch.session, watch.ref, watch.at, watch.until, watch.saw ? 1 : 0, watch.last, JSON.stringify(watch.runs))
    const reads = run ? ` Its CI reads ${PIPELINE_SAID[run.state].replace(/^CI /, '')} now${watch.saw ? '' : ' — that is the pipeline before your watch, so it waits for the next one'}.` : ''
    return {
      text: `Watch ${watch.id} is open until ${new Date(watch.until).toISOString()}: ${ref}, when its CI finishes (or it is merged or closed first).${reads} You will get one message when it does, whether your turn is still running, you are at your prompt or put away; end your turn rather than polling. remove: ${watch.id} takes it back.`,
      failed: false,
    }
  }

  #row(project: Project, ref: string, own: Awaited<ReturnType<AgentTrackers['own']>>, trackers: Pick<AgentTrackers, 'get'>): TrackerRow | undefined {
    const got = trackers.get(project.path, { refs: [ref], agent: true }, 'summary', { by: 'agent', own })
    return 'refused' in got ? undefined : got.rows[0]
  }

  /**
   * Judge every open watch: each project's watched refs are read once (the agent's budget), then each watch is
   * fired, or kept with what was seen. Called on a timer by the server; never two at once.
   */
  async tick(): Promise<void> {
    if (this.#ticking) return
    this.#ticking = true
    try {
      const trackers = this.deps.trackers()
      const byProject = new Map<number, RefWatch[]>()
      for (const one of this.open()) byProject.set(one.project, [...(byProject.get(one.project) ?? []), one])
      for (const [id, watches] of byProject) {
        const project = this.deps.projectById(id)
        if (!project) continue
        let own: Awaited<ReturnType<AgentTrackers['own']>> = []
        /* Refs whose reading is not known to be of now: a read held back or failed. */
        let unasked: readonly string[] = []
        if (trackers) {
          const refs = [...new Set(watches.map((one) => one.ref))].slice(0, LIMITS.TRACKER_ASK)
          own = await trackers.own(project.path).catch(() => [])
          /* Only those whose checks may have moved: the question is a 304, the read a GraphQL point each (`ciMoved.ts`). */
          const news = (await trackers.ci?.of(own, refs).catch(() => null)) ?? { refs, landed: () => {} }
          if (news.refs.length) {
            const read = await trackers.refresh(project.path, { refs: news.refs, agent: true }, 'asked').catch(() => null)
            if (read?.outcome === 'read') news.landed()
            else unasked = news.refs
          }
        }
        for (const watch of watches) await this.#judge(project, watch, trackers ? this.#row(project, watch.ref, own, trackers) : undefined, !unasked.includes(watch.ref), own)
      }
    } finally {
      this.#ticking = false
    }
  }

  async #judge(project: Project, watch: RefWatch, row: TrackerRow | undefined, asked: boolean, own: Awaited<ReturnType<AgentTrackers['own']>>): Promise<void> {
    const judged = judgeChecks(watch, row, this.#now(), asked)
    if ('wait' in judged) {
      const runs = JSON.stringify(judged.runs)
      if (judged.saw !== watch.saw || judged.last !== watch.last || runs !== JSON.stringify(watch.runs)) {
        this.deps.db.query('update ref_watches set saw = ?, last = ?, runs = ? where id = ?').run(judged.saw ? 1 : 0, judged.last, runs, watch.id)
      }
      return
    }
    const said = 'fire' in judged ? judged.fire : await this.#ended(watch, row!, judged.ended, asked, own)
    /* Taken back while GitHub was asked: nothing is said. */
    if (this.deps.db.query('delete from ref_watches where id = ?').run(watch.id).changes) {
      this.deps.say(project.id, { module: watch.module, session: watch.session }, said)
    }
  }

  /** The report of a finished run: GitHub is asked which of its runs that was, once, for this report. */
  async #ended(watch: RefWatch, row: TrackerRow, run: RunNow, asked: boolean, own: Awaited<ReturnType<AgentTrackers['own']>>): Promise<string> {
    const sha = row.tracker === 'github' ? run.sha : undefined
    const workflows = sha ? ((await this.deps.trackers()?.ci?.runs(own, watch.ref, sha).catch(() => null)) ?? null) : null
    return endedSaid({ id: watch.id, ref: watch.ref, row, run, seen: watch.runs, asked, workflows })
  }
}
