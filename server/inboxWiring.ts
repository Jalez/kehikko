import type { ActivityItem } from 'kehikot-module-protocol'
import type { Database } from 'bun:sqlite'

import { RESTARTS_MODULE } from '../src/shared/agentRestart.ts'
import { CLEARING_BY, CLEARING_MODULE } from '../src/shared/clearing.ts'
import { RECOVERY_MODULE } from '../src/shared/moduleRecovery.ts'
import { recoveryInboxFor, type RecoveryWiring } from './modules/recoveryInbox.ts'
import { CONNECT_INBOX_MODULE } from '../src/shared/connect.ts'
import { isHostQuestion } from '../src/shared/hostIds.ts'
import { SPACES_INBOX_MODULE } from '../src/shared/spaceLifecycle.ts'
import { DECISIONS_MODULE } from './agents/planDecisions.ts'
import { linkOf, TRACKER_NOTICES_MODULE } from '../src/shared/trackerNotices.ts'
import { because } from './base/traffic.ts'
import { clearingDesk } from './inbox/clearing.ts'
import type { Inbox } from './inbox/inbox.ts'
import { inboxDesk } from './inbox/inboxRoutes.ts'
import { ModuleQuiet } from './inbox/moduleQuiet.ts'
import type { TrackerNotices } from './inbox/trackerNotices.ts'
import { TREE_INBOX_MODULE, type treeOfferDesk } from './inbox/treeOffer.ts'
import { knownIn } from './messages/addresses.ts'
import type { AgentMessages } from './messages/agentMessages.ts'
import type { AgentRestarts } from './modules/agentRestarts.ts'
import { UNINSTALLS_MODULE, type AgentUninstalls } from './modules/agentUninstalls.ts'
import type { ModuleBook } from './modules/moduleBook.ts'
import { RETIRED_INBOX_MODULE, RETIRED_ITEM, type retiredOffer } from './modules/retired.ts'
import type { versionRunsFor } from './modules/versionHosting.ts'
import type { Wakes } from './page/wake.ts'
import { listCanvases } from './projects/canvases.ts'
import { QUIET_MODULE, type CheckoutCareDesk } from './projects/checkoutCare.ts'
import { epicSlugs } from './projects/holdings.ts'
import { listProjects, projectById } from './projects/projects.ts'
import { spaceTreeView } from './projects/spaces.ts'
import type { supervisorWiring } from './supervisorWiring.ts'
import { epicsByRef, epicPlacesByRef, type Trackers, type TrackersOptions } from './trackers/reading.ts'
import type { Entry } from '../src/shared/inboxEntry.ts'
import { trackerDecisionDetails, trackerDecisionRefs } from './inbox/trackerDecisions.ts'

type Supervised = ReturnType<typeof supervisorWiring>

export interface InboxWiringDeps extends Pick<Supervised, 'moduleInFlight' | 'sleeping' | 'stoppedByPerson' | 'failures'> {
  db: Database
  book: Pick<ModuleBook, 'registered' | 'lastPresences' | 'declared' | 'lastRegistry'>
  inbox: Inbox
  wakes: Wakes
  trackers: Trackers
  trackerNotices: TrackerNotices
  decisionAnswer: HostAnswer
  notifyRecipient(project: number, to: { module: string; session: string }): void
  agentMessages: AgentMessages
  versionRuns: Pick<ReturnType<typeof versionRunsFor>, 'all'>
  treeOffer: ReturnType<typeof treeOfferDesk>
  /** The host's own Inbox questions answered by what `server.ts` makes further down: reached when answered, never before. */
  checkoutCare: () => CheckoutCareDesk
  agentRestarts: () => AgentRestarts
  /** A module that keeps failing to come back: Try now / Open the log, the press's own start (`recoveryInbox.ts`). */
  recovery: Omit<RecoveryWiring, 'db' | 'inbox' | 'changed' | 'stoppedByPerson'>
  retiredOffers: () => ReturnType<typeof retiredOffer>
  agentUninstalls: () => Pick<AgentUninstalls, 'answer'>
  connectedApp(item: string, text: string): Promise<{ ok: true; said: string } | { ok: false; why: string }>
  /** A module reported its Inbox items: what it says of its conversations may have moved (`FactsCache.reported`). */
  reported?(module: string, items: readonly ActivityItem[]): void
}

type HostAnswer = NonNullable<Parameters<typeof inboxDesk>[0]['hostAnswer']>

/** The host's own questions (`isHostQuestion`), each answered by what asked it: one list of the Inbox, one answer. */
function hostAnswers(deps: InboxWiringDeps, clear: HostAnswer, recover: HostAnswer): Record<string, HostAnswer> {
  return {
    /* An agent's proposal to clear items: Clear them / Keep them. `clearing.ts`. */
    [DECISIONS_MODULE]: deps.decisionAnswer,
    [CLEARING_MODULE]: clear,
    /* The retired modules' "Uninstall them?". `retired.ts`. */
    [RETIRED_INBOX_MODULE]: (_, entry, text) => (entry.id === RETIRED_ITEM ? deps.retiredOffers().answer(text) : null),
    /* A quiet worktree's line: Keep, Finish or Remove folder. `checkoutCare.ts`. */
    [QUIET_MODULE]: (project, entry, text) => deps.checkoutCare().answer(project, entry.id, text),
    /* A space an agent finished: Reopen or Keep it finished. `checkoutCare.ts`. */
    [SPACES_INBOX_MODULE]: (project, entry, text) => deps.checkoutCare().answerFinished(project, entry.id, text),
    /* The move to the tree for a project whose `.kehikot` git tracks: Move it or Not now. `treeOffer.ts`. */
    [TREE_INBOX_MODULE]: (project, entry, text) => deps.treeOffer.answer(project, entry.id, text),
    /* An agent's ask to restart a module, or one agents' restarts did not bring back. `agentRestarts.ts`. */
    [RESTARTS_MODULE]: (project, entry, text) => deps.agentRestarts().answer(project, entry, text),
    /* An agent's uninstall: Reinstall or Keep it uninstalled. `agentUninstalls.ts` (#693). */
    [UNINSTALLS_MODULE]: (_, entry, text) => deps.agentUninstalls().answer(entry, text),
    /* An app an agent connected: Revoke or Keep it. `connectApp.ts`. */
    [CONNECT_INBOX_MODULE]: (_, entry, text) => deps.connectedApp(entry.id, text),
    /* A module that keeps failing to come back by itself: Try now or Open the log. `recoveryInbox.ts`. */
    [RECOVERY_MODULE]: recover,
  }
}

/**
 * The Inbox, wired: which modules are not running (for their items to say so), the desk the page
 * posts a module's list and the person's acts to, with the host's own questions it answers itself,
 * and an agent's clearing of items. Made at the point of the host's start where it always was.
 */
export function inboxWiring(deps: InboxWiringDeps) {
  const { db, inbox, wakes, trackers, trackerNotices, agentMessages, versionRuns } = deps
  const { moduleInFlight, sleeping, stoppedByPerson, failures } = deps
  const { registered, lastPresences, declared } = deps.book
  const book = deps.book

  /* Which modules are not running, for their items in the Inbox to say so; never what closes one. `moduleQuiet.ts`. */
  const moduleQuiet = new ModuleQuiet({
    modules: () => registered.keys(),
    /* The latest, or a version a container is pinned to. */
    answering: (id) => {
      const presence = lastPresences.get(id)
      if (!presence) return null
      return presence.condition !== 'silent' || versionRuns.all().some((one) => one.id === id && one.state === 'running')
    },
    inFlight: moduleInFlight,
    asleep: (id) => sleeping.has(id),
    stopped: (id) => stoppedByPerson.has(id) || failures.has(id),
    changed: (ids) => {
      for (const one of inbox.quietChanged(ids)) wakes.inboxChanged(one.project, one.rev)
    },
  })
  inbox.freshBy({
    quiet: (id) => moduleQuiet.is(id),
    trackersRead: (project) => {
      const root = projectById(db, project)?.path
      return root ? trackers.fullyReadAt(root) : null
    },
  })
  moduleQuiet.start()
  /* Its news: what it reads moves with the host's news of its modules (a start, a stop, an update, a sweep that found one silent). */
  wakes.listen((news) => {
    if ('registry' in news || 'restart' in news) moduleQuiet.soon()
  })

  /* A module that keeps failing to come back by itself: ONE item, while the host keeps trying. */
  const recoveryInbox = recoveryInboxFor({ ...deps.recovery, stoppedByPerson: deps.stoppedByPerson, db, inbox, changed: (project, rev) => wakes.inboxChanged(project, rev) })
  const answers = hostAnswers(deps, (...asked) => clearing.answer(...asked), (...asked) => recoveryInbox.answer(...asked))
  const inboxRoutes = inboxDesk({
    inbox,
    known: (project) => knownIn(db, projectById(db, project)?.uid ?? null),
    pathOf: (project) => projectById(db, project)?.path,
    /* What an entry's module and place are checked against: what is installed (as of the last
       sweep; nothing before one), the project's kehikot, its epics and its tree of spaces. */
    present: (project) => {
      const kehikot = listCanvases(db).filter((one) => one.project === project)
      const root = projectById(db, project)?.path
      return {
        modules: book.lastRegistry,
        kehikot: new Set(kehikot.map((one) => one.key)),
        epics: epicSlugs(root),
        placed: new Set(kehikot.flatMap((one) => one.placements.map((p) => p.i))),
        /* The spaces at every depth: a place naming one the project does not have is unknown (#561). */
        tree: spaceTreeView(root),
      }
    },
    /* What a module's items may name as an event: its manifest's, as last seen. */
    eventsOf: (module) => lastPresences.get(module)?.module?.events,
    /* A module that relays other sessions' questions may name their sessions in an item's question. */
    relays: (module) => declared(module, 'messages:as-person'),
    /* The person's answer from the Inbox goes to the session as their message (protocol 2.55.0). */
    messages: agentMessages,
    messagesChanged: (project, to) => { wakes.messagesChanged(project); deps.notifyRecipient(project, to) },
    changed: (project, rev) => wakes.inboxChanged(project, rev),
    reported: (module, items) => deps.reported?.(module, items),
    /* A tracker notice's ref and page: what pressing it picks on a kehikko, or opens. */
    linkOf: (project, module, id) => {
      if (module === TRACKER_NOTICES_MODULE) return trackerNotices.link(project, id)
      const entry = module === DECISIONS_MODULE ? inbox.entry(project, module, id) : null
      const root = projectById(db, project)?.path
      if (!root || !entry || entry.closed !== null || entry.origin !== 'host' || entry.action !== 'external') return null
      if (!entry.refs[0]) return null
      const ref = trackers.spelled(root, entry.refs[0])
      const rows = trackers.rowsHeld(root).filter(row => trackers.spelled(root, row.ref) === ref)
      return rows.length === 1 ? linkOf(rows[0]!) : null
    },
    hostAnswer: (project, entry, text) => (isHostQuestion(entry, 'answer') ? (answers[entry.module]?.(project, entry, text) ?? null) : null),
  })

  /*
   * An agent clearing Inbox items, in the two ways the person allowed: its own conversation's
   * (`close_my_items`), or a proposal the person answers (`propose_clearing`). `clearing.ts`.
   */
  const clearing = clearingDesk({
    db,
    inbox,
    nameOf: (module) => {
      const presence = lastPresences.get(module)
      return presence?.module?.name ?? presence?.name ?? null
    },
    changed: (project, rev) => wakes.inboxChanged(project, rev),
    /* The person's answer to a proposal, told to the conversation that proposed it alone, as Kehikot's report (#1112). */
    tell: (project, to, body) => {
      const sent = agentMessages.send(project, { module: CLEARING_MODULE, name: CLEARING_BY, session: '', epic: null, parts: [], kehikko: null }, body, { session: to }, null, { kind: 'report', notice: true })
      if (sent.ok) wakes.messagesChanged(project)
    },
  })
  /* What outlived a restart is said again; what is past its Undo leaves the list. */
  clearing.restate()
  // kehikot-polling: allow clearings past their undo leave the list; local database only, every ten minutes
  setInterval(() => because('inbox: clearings past their undo', () => clearing.restate()), 10 * 60_000).unref?.()

  return { moduleQuiet, inboxRoutes, clearing }
}

type Session = NonNullable<NonNullable<Entry['question']>['to']>

export function trackerInboxWiring(deps: {
  db: Database
  inbox: Inbox
  trackerNotices: TrackerNotices
  wakes: Wakes
  read(root: string): void
  look(project: number): void
  changed(project: number): void
  learned(me: ReadonlyMap<string, string>): void
  tell(project: number, place: { epic: string; parts?: string[] }, body: string): void
  tellDecision(project: number, to: Session, body: string): boolean
}): Pick<TrackersOptions, 'decisionRefs' | 'landed'> {
  const { db, inbox, trackerNotices, wakes } = deps
  const atRoot = (root: string) => listProjects(db).filter((project) => project.path === root)
  return {
    decisionRefs: (root) => atRoot(root).flatMap(({ id }) => trackerDecisionRefs(inbox.open(id))),
    landed: (root, rows, me, fresh) => {
      deps.read(root)
      const projects = atRoot(root)
      if (!projects.length) return
      const epics = epicsByRef(root)
      const places = epicPlacesByRef(root)
      for (const { id } of projects) {
        deps.look(id)
        const revision = inbox.reconcileTrackerDecisions(id, fresh, (entry) =>
          deps.tellDecision(id, entry.question!.to!, decisionNotice(entry)))
        if (revision !== null) wakes.inboxChanged(id, revision)
        const out = trackerNotices.landed(id, { rows, me, epics, places })
        wakes.inboxChanged(id, out.rev)
        for (const one of out.news) deps.tell(id, one.place, one.body)
        deps.changed(id)
      }
      deps.learned(me)
    },
  }
}

function decisionNotice(entry: Entry): string {
  const state = entry.closed === null ? 'The question still awaits a decision on its remaining items.' : 'The question moved to Inbox history.'
  return `Tracker update for "${entry.label}" (${entry.module}/${entry.id}). ${state} No approval was recorded.\n${trackerDecisionDetails(entry.question!.trackerTargets!)}`
}
