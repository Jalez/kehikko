import type { Database } from 'bun:sqlite'
import { readFileSync } from 'node:fs'

import { AGENT_DELIVERY, skillPrefixOf, type AgentMessage } from 'kehikot-module-protocol'

import { PARENT_INBOX_BY, PARENT_INBOX_MODULE } from '../src/shared/orchestrator.ts'
import { STARTS_BY, STARTS_MODULE } from '../src/shared/serviceCalls.ts'
import { nameFromId } from '../src/shared/skills.ts'
import { keyOf } from '../src/shared/spaces.ts'
import type { SpaceMap } from './answers/spaceMap.ts'
import { FactsCache, KEEP_MS } from './agents/factsCache.ts'
import { askFactsAnswer } from './agents/stepStatus.ts'
import { FactsPushes } from './notices/factsPushes.ts'
import { RESTING_MS } from './notices/sessions.ts'
import { epicFile } from './base/hostData.ts'
import { isReadOnlyRoot } from './base/projectRoot.ts'
import { Adoption, kehikkoOf } from './agents/adoption.ts'
import { agentsOnIn, kehikkoAtIn, rolesOn } from './agents/kehikkoAgents.ts'
import { adoptRoutes } from './agents/adoptRoutes.ts'
import { AcceptedTasks, reportSaid } from './agents/agentSession.ts'
import { AgentStarts } from './agents/agentStarts.ts'
import { callModule } from './agents/agentSession.ts'
import { Refiles, refileDesk, refiledStarts } from './agents/refile.ts'
import { cutOffByRestart, RunningSaid, type RestartDeps } from './agents/restartRuns.ts'
import { wakeForTask } from './agents/agentWake.ts'
import { atWork } from './agents/atWork.ts'
import { Orchestration } from './agents/orchestrator/orchestration.ts'
import { outOfUsage } from './agents/orchestrator/outOfUsage.ts'
import { Plannings, aliveIn } from './agents/orchestrator/planning.ts'
import { orchestratorDesk } from './agents/orchestrator/routes.ts'
import { SpaceRuns } from './agents/orchestrator/spaceRuns.ts'
import { ParentStore } from './agents/orchestrator/store.ts'
import { heldReadsOf, type orchestratorWatching } from './agents/orchestrator/wiring.ts'
import type { placeDesk } from './agents/placeRoutes.ts'
import { serviceCallDesk } from './agents/serviceCallRoutes.ts'
import { ServiceCalls, taskAgentOn, type TaskAgentDeps } from './agents/serviceCalls.ts'
import { StepFolders } from './agents/stepFolders.ts'
import { WorktreeOnDemand } from './agents/worktreeOnDemand.ts'
import type { StepNews } from './agents/stepStatus.ts'
import { changedIn } from './git/ownCheckout.ts'
import { runOwnGit } from './git/ownGit.ts'
import { Batches } from './inbox/batches.ts'
import type { Inbox } from './inbox/inbox.ts'
import type { TrackerNotices } from './inbox/trackerNotices.ts'
import type { AgentMessages } from './messages/agentMessages.ts'
import type { messageDesk } from './messages/messageRoutes.ts'
import { retractUnshown } from './messages/retract.ts'
import type { catalogOf } from './modules/catalog.ts'
import type { Idleness } from './modules/idleness.ts'
import type { ModuleBook } from './modules/moduleBook.ts'
import { readRegistrations } from './modules/registrations.ts'
import type { providersOf } from './modules/services.ts'
import type { Wakes } from './page/wake.ts'
import { listCanvases, type Canvas } from './projects/canvases.ts'
import { editEpicRef, epicsIn, listEpics, readParts } from './projects/holdings.ts'
import { epicRefHeld } from './projects/epicRefHeld.ts'
import { listProjects, projectById } from './projects/projects.ts'
import type { SpaceCheckouts } from './projects/spaceCheckout.ts'
import type { SpaceCheckoutRows } from './projects/spaceCheckoutRows.ts'
import type { SpaceKehikot } from './projects/spaceKehikot.ts'
import type { SpacePlanKeys } from './projects/spacePlanKeys.ts'
import { spaceTreeView } from './projects/spaces.ts'
import { readStartsRule } from './settings/startsRule.ts'
import type { supervisorWiring } from './supervisorWiring.ts'
import { epicsByRef, type Trackers } from './trackers/reading.ts'
import { epicOwnRefs } from './trackers/spaceRefs.ts'

type Supervised = ReturnType<typeof supervisorWiring>
type Catalog = ReturnType<typeof catalogOf>

export interface AgentsWiringDeps
  extends Pick<Supervised, 'supervisor' | 'begin' | 'startable' | 'theirs' | 'stoppedByPerson'>,
    Pick<Catalog, 'spokenName' | 'knownName'> {
  db: Database
  book: Pick<ModuleBook, 'registered' | 'lastPresences' | 'declared'>
  /** Whether a module is registered here, one registered since the last sweep too (`modules/newcomers.ts`). */
  registeredNow(id: string): Promise<boolean>
  inbox: Inbox
  wakes: Wakes
  trackerNotices: TrackerNotices
  trackers: Trackers
  agentMessages: AgentMessages
  spaceKehikot: SpaceKehikot
  stepNews: StepNews
  spaceCheckouts: SpaceCheckouts
  spaceCheckoutRows: SpaceCheckoutRows
  stepSpaces: SpacePlanKeys
  idleness: Idleness
  sweepSince: (at: number) => Promise<unknown>
  /** What the person calls a module, and whether it answered as itself (`personName`, `answering` in `server.ts`). */
  personName: (id: string) => string
  answering: (id: string) => boolean
  /** The installed agent modules that take a task and are not answering now (`restingAgents` in `server.ts`). */
  restingAgents: () => { module: string; name: string }[]
  /** The agent modules placed on one kehikko (`agentModulesOfCanvas` in `server.ts`). */
  agentModulesOfCanvas: (canvas: Canvas) => string[]
  /** The kehikot the person's pages have open, by id (`openness.every()` in `server.ts`). */
  openKehikot: () => readonly number[]
  /** The modules that provide a service, by project and kehikko (`servicesHere` in `server.ts`), made further down. */
  servicesHere: (service: string, root: string | null, kehikko: string | null) => ReturnType<typeof providersOf>
  /** The place desk, the messages desk and the spaces' map, made further down in `server.ts`. */
  placeRoutes: () => ReturnType<typeof placeDesk>
  messageRoutes: () => ReturnType<typeof messageDesk>
  spaceMap: () => SpaceMap
  /** What wakes a parent space's conversation (`watching` in `server.ts`), made once the messages desk is; none before. */
  watching: () => ReturnType<typeof orchestratorWatching> | null
  /** The project's messages as the watch keeps them (`watchedMessages` in `server.ts`). */
  watchedMessages: (project: number) => readonly AgentMessage[]
  /** A start's row moved: the watcher looks, and drains the queue (`drainSoon` in `server.ts`). */
  drainSoon: (project: number) => void
  /** When this host started a module's running process, and whether a restart of it ends its sessions: what a restart ended (`restartRuns.ts`, #790). */
  restarts: Pick<RestartDeps, 'startedAt' | 'endsSessions'>
}

/**
 * The agents' work, wired: tasks an agent module accepted, waking an agent's module for one,
 * adopting tracker items, a module's call of another module's service, and parent spaces running
 * their sub-spaces (the orchestration, its plannings and their routes). Made at the point of the
 * host's start where it always was; what is made further down is reached through `deps`' functions.
 */
export function agentsWiring(deps: AgentsWiringDeps) {
  const { db, inbox, wakes, trackerNotices, trackers, agentMessages, spaceKehikot, stepNews, spaceCheckouts, spaceCheckoutRows, stepSpaces } = deps
  const { idleness, sweepSince, personName, answering, restingAgents, agentModulesOfCanvas, servicesHere, drainSoon } = deps
  const { supervisor, begin, startable, theirs, stoppedByPerson, spokenName, knownName } = deps
  const { registered, lastPresences, declared } = deps.book

  /*
   * Tasks an agent module accepted from `agent.tasks` and is still starting (protocol 2.99.0): what it
   * reports of one (`tasks.report`) is answered, and a failure goes in the person's Inbox in words.
   */
  const acceptedTasks = new AcceptedTasks()

  /** What became of an accepted task, from its module's server: a failure said in the project's Inbox, by the module's name. */
  function taskReported(module: string, report: import('kehikot-module-protocol').TasksReportParams): import('kehikot-module-protocol').TasksReportResult {
    /* And one started for a module that asked, whichever run of this host started it (`serviceCalls.ts`). */
    const called = serviceCalls.reported(module, report)
    const task = acceptedTasks.take(module, report.session)
    if (called && !task) return { outcome: 'told', why: '' }
    if (!task) return { outcome: 'unknown', why: 'This host started no such task with this module, or no longer waits for it.' }
    const message = reportSaid(task, report)
    const project = message ? (listProjects(db).find((one) => one.path === task.root) ?? null) : null
    if (message && project) {
      const out = inbox.notice(project.id, module, task.name, { epic: '', message, level: 'attention', refs: [] })
      wakes.inboxChanged(project.id, out.rev)
    }
    return { outcome: 'told', why: '' }
  }

  /** Bring an agent's module up for a task, when it is not running. `agentWake.ts`. */
  const wakeAgent = (module: string, why: string, within?: number) =>
    wakeForTask(
      {
        nameOf: personName,
        ready: answering,
        stoppedByPerson: (id) => stoppedByPerson.has(id),
        startable: (id) => startable(registered.get(id) ?? null),
        begin: (id) => {
          idleness.noted([id])
          begin(id, why)
        },
        starting: (id) => supervisor.isStarting(id, Date.now()) || theirs.has(id),
        look: async () => void (await sweepSince(Date.now())),
      },
      module,
      within,
    )

  /*
   * Adopting a tracker item no space names, and the conversations that worked on it (protocol 2.88.0): an
   * agent with the `/kehikko-spaces` skill, at the door (`read_unadopted`, `adopt_item`); the person's Undo,
   * from the page only. `adoption.ts`.
   */
  const adoptionEpics = (root: string) => {
    const dir = epicsIn(root)
    if (!dir) return []
    return listEpics(dir).map((one) => {
      let repo: string | undefined
      try {
        const own = JSON.parse(readFileSync(epicFile(root, one.slug), 'utf8')) as { repo?: unknown }
        if (typeof own.repo === 'string') repo = own.repo
      } catch {
        /* No repository named. */
      }
      return {
        epic: one.slug,
        title: one.title ?? one.slug,
        parts: (readParts(root, one.slug) ?? []).map((part) => ({ id: part.id, name: part.heading || part.id })),
        refs: epicOwnRefs(root, one.slug),
        ...(repo ? { repo } : {}),
      }
    })
  }
  /** Which kehikko a start is about (`kehikkoAtIn`): the one named, else the space's own. */
  const kehikkoAt = kehikkoAtIn(db, () => spaceKehikot.all(), deps.openKehikot)
  const adoption = new Adoption({
    db,
    notices: trackerNotices,
    entry: (project, module, id) => inbox.entry(project, module, id),
    open: (project) => inbox.open(project),
    pathOf: (project) => projectById(db, project)?.path ?? null,
    epics: adoptionEpics,
    tree: (root) => spaceTreeView(root),
    rows: (root) => trackers.rowsHeld(root),
    editRef: (root, epic, ref, parts, add) => editEpicRef(root, epic, ref, parts, add),
    providers: (service, root) => servicesHere(service, root, null),
    originOf: async (module) => (await readRegistrations()).registrations.find((r) => r.id === module)?.url ?? null,
    kehikkoAt,
    changed: (project, adopted) => {
      const root = projectById(db, project)?.path
      const out = trackerNotices.restateOne(project, root ? epicsByRef(root) : undefined, adopted)
      wakes.inboxChanged(project, out.rev)
      wakes.readsChanged(project, 'afters')
    },
  })
  /** Which agent does a task on a kehikko: the one service calls start (`taskAgentOn`); the secondary's while the primary is out of usage. */
  const outSince = outOfUsage(db)
  const agentsOn = agentsOnIn(db, agentModulesOfCanvas, (id) => lastPresences.get(id)?.module?.name ?? lastPresences.get(id)?.name ?? knownName(id) ?? nameFromId(id))
  const taskAgentDeps: TaskAgentDeps = {
    providers: (service, root) => servicesHere(service, root, null),
    agentsOn: (project, kehikko, space) => {
      const on = agentsOn(project, kehikko, space ?? [])
      const { primary, secondary } = rolesOn(on)
      return primary && secondary && outSince(primary) !== null && outSince(secondary) === null ? { ...on, primary: secondary } : on
    },
    resting: restingAgents,
  }
  /* Several refs moved to a space, or no longer tracked, as one act with one Undo (protocol 2.172.0). */
  const batches = new Batches({
    db,
    inbox,
    pathOf: (project) => projectById(db, project)?.path ?? null,
    epics: adoptionEpics,
    tree: (root) => spaceTreeView(root),
    held: (root, epic, ref) => epicRefHeld(root, epic, ref),
    editRef: (root, epic, ref, parts, add) => editEpicRef(root, epic, ref, parts, add),
    notices: trackerNotices,
    changed: (project) => {
      const root = projectById(db, project)?.path
      const out = trackerNotices.restateOne(project, root ? epicsByRef(root) : undefined)
      wakes.inboxChanged(project, out.rev)
      wakes.readsChanged(project, 'afters')
    },
    inboxChanged: (project, rev) => wakes.inboxChanged(project, rev),
  })
  batches.restate()
  const adoptDesk = adoptRoutes({
    adoption,
    batches,
    untracked: (project) => trackerNotices.untracked(project),
    hasProject: (project) => projectById(db, project) !== null,
  })

  /*
   * A module's call of another module's service, relayed (protocol 2.116.0): from a page on the person's
   * press and Start in the dialog, from a module's server for a conversation, within limits. `serviceCalls.ts`.
   */
  /* What conversations started, by whom: one store, what parent spaces started among it (protocol 2.128.0). */
  const agentStarts = new AgentStarts(db)
  /* What the agent modules said runs, as the parents' watcher looks (#835): a run its module's restart did not end. */
  const runningSaid = new RunningSaid()
  agentStarts.cutOff = (rows) => cutOffByRestart({ ...deps.restarts, entries: (project) => inbox.open(project), saidRunning: (id) => runningSaid.at(id) }, rows)
  const stepFolders = new StepFolders({ projectById: (id) => projectById(db, id), checkouts: spaceCheckouts, rows: spaceCheckoutRows, spaces: stepSpaces, changed: (folder) => changedIn(runOwnGit, folder) })
  const serviceCalls: ServiceCalls = new ServiceCalls({
    starts: agentStarts,
    /* A parent space's switch, stop and the person's limits for what it starts (protocol 2.128.0). `orchestrator/`. */
    parentOf: (parent) => orchestration.of(parent),
    known: deps.registeredNow,
    may: (module, capability) => declared(module, capability),
    nameOf: personName,
    pathOf: (project) => {
      const at = projectById(db, project)
      return at && !at.missing && !isReadOnlyRoot(at.path) ? at.path : null
    },
    kehikkoAt,
    taskAgent: (project, root, kehikko, asker, space) => taskAgentOn(taskAgentDeps, project, root, kehikko, asker, space),
    providers: (service, root) => servicesHere(service, root, null),
    originOf: async (module) => (await readRegistrations()).registrations.find((r) => r.id === module)?.url ?? null,
    wake: (module, within) => wakeAgent(module, 'it is being started for work a module asked for', within),
    resolve: (token) => deps.placeRoutes().resolve(token, null),
    uidOf: (project) => projectById(db, project)?.uid ?? null,
    rule: () => readStartsRule(db),
    /* A run said to work and quiet for too long frees its slot (#965, `quietRuns.ts`). */
    stalled: (project, start) => deps.watching()?.watcher.stalled(project, start) ?? false,
    atWork: (one) => atWork({ originOf: async (module) => (await readRegistrations()).registrations.find((r) => r.id === module)?.url ?? null }, one),
    list: (project, items) => wakes.inboxChanged(project, inbox.report(project, STARTS_MODULE, STARTS_BY, items, { origin: 'host' }).rev),
    failed: (row, why) => {
      const out = inbox.notice(row.project, row.agent.module, row.agent.name, { epic: row.place?.epic ?? '', message: why, level: 'attention', refs: [] }, row.place?.kehikko ?? undefined)
      wakes.inboxChanged(row.project, out.rev)
    },
    news: (project) => {
      /* A turn of the Inbox (`onTurned`): the parents' view, the spaces' map and the steps' turns are told it. */
      wakes.inboxChanged(project, inbox.touched(project))
      wakes.readsChanged(project, 'drafts')
      /* A start's row moved, one for a step among them: whose turn that step is may have too (protocol 2.119.0). */
      const root = projectById(db, project)?.path
      if (root) stepNews.moved(root, null)
      /* A run a parent started may have ended: what waits in its queue may start now. */
      drainSoon(project)
    },
    steps: stepFolders,
  })
  /* A space's worktree, made when its conversation first asks (`my_worktree`); stacked starts: a blocks link marked so starts on the blocker's unmerged branch. */
  const worktreeOnDemand = new WorktreeOnDemand({
    steps: stepFolders,
    starts: agentStarts,
    stackOn: (project, spaces) => deps.watching()?.watcher.stackedOn(project, spaces) ?? null,
    stacked: (project, start, blocker, branch) => deps.watching()?.watcher.stacked(project, start, blocker, branch),
  })
  /*
   * Parent spaces (protocol 2.128.0): a space's conversation runs its sub-spaces — the person's limits and switches,
   * the tools, its acts in the Inbox with Take back, Start and Stop, kept in frame.sqlite. Its writes are the page's alone. `server/agents/orchestrator/`.
   */
  const orchestratorStore = new ParentStore(db)
  const orchestration: Orchestration = new Orchestration({
    store: orchestratorStore,
    /* A kehikko act taken back (a swap, a rename, a removal): the pages read the kehikot and each space's again. */
    swapped: () => {
      wakes.spaceKehikotChanged()
      wakes.woke(0)
    },
    starts: agentStarts,
    calls: serviceCalls,
    /* Whose conversation hands out a space's work: the primary agent of its kehikko, or its secondary (`delegating.ts`). */
    agents: (project, space) => {
      const at = kehikkoAt(project, null, space)
      if (!at) return null
      const on = agentsOn(project, at.key, space)
      const roles = rolesOn(on)
      return { kehikko: { id: at.id, name: at.name }, primary: on.primary ?? roles.primary, secondary: roles.secondary, agents: on.agents }
    },
    out: outSince,
    projectById: (id) => projectById(db, id),
    rule: () => readStartsRule(db),
    /* Asked once per line of a view: the shared tree of this version, never a copy each time (`spaceTreeView`). */
    tree: (root) => spaceTreeView(root),
    entries: (project) => inbox.open(project),
    nameOf: spokenName,
    changed: (project) => wakes.mapChanged(project),
    log: (line) => console.info(line),
    /* read_orchestration's budget and reports, from held state: the watcher's last look and the kept messages (#689, #688). */
    held: heldReadsOf(() => deps.watching()?.watcher, (project) => deps.watchedMessages(project), () => servicesHere(AGENT_DELIVERY, null, null)),
    /* Its acts, with Take back, and the watcher's lines: ONE host list of the Inbox (`parentActItem`). */
    inbox: (project, items) => wakes.inboxChanged(project, inbox.report(project, PARENT_INBOX_MODULE, PARENT_INBOX_BY, items, { origin: 'host' }).rev),
    /* Start sub-spaces tells the space's conversation; the messages desk is made below, and this is called only after. */
    say: (project, to, body) => deps.messageRoutes().hostSay(project, to, body),
    /* How each space's sub-spaces are chained, from the one reading of `spaces.links` (made below; called only after). */
    edges: (project) => (deps.spaceMap().links(project.path)?.edges ?? []).filter((edge) => edge.kind === 'blocks'),
    /* Plan sub-spaces and Organize name the spaces skill as the conversation's program spells skills. */
    skillPrefixOf: (module) => skillPrefixOf(lastPresences.get(module)?.module),
    /* With no conversation in the space, they start one with the kehikko's agent: the person's own start. */
    startIn: (ask) => serviceCalls.byHost(ask),
  })
  /* Each project's parents' acts said once on start: what was said before this host ran is said as it stands now. */
  for (const one of listProjects(db)) orchestration.sayInbox(one.id)
  /* Plan sub-spaces and Organize requests in hand, until proposed, cancelled or failed. `orchestrator/planning.ts`. */
  const planning = new Plannings({
    ask: (project, raw, kind, kehikko) => orchestration.ask(project, raw, kind, kehikko),
    store: orchestratorStore,
    retract: (project, id, to) => retractUnshown(db, project, id, to),
    shown: (project, to, id) => agentMessages.shown(project, to, id) || agentMessages.claimState(project, to, id) === 'submitted',
    /* The messages desk is made below, and this is called only after. */
    say: (project, to, body) => deps.messageRoutes().hostSay(project, to, body),
    liveIn: (project, space) => orchestration.liveIn(project, space),
    alive: (project, to) => aliveIn(inbox.open(project), to),
    changed: (project) => wakes.mapChanged(project),
  })
  const orchestratorRoutes = orchestratorDesk({ db, orchestration, planning, limitsChanged: (project) => { drainSoon(project); deps.watching()?.watcher.poke(project, 'the limits changed') } })
  /* The runs spaces started, read by modules (`spaces.runs`), and the person's cancel of a waiting start (`spaces.unqueue`), protocol 2.161.0. */
  const spaceRuns = new SpaceRuns({
    store: orchestratorStore,
    starts: agentStarts,
    orchestration,
    /* At work as the parents' budget counts it (#712): by the watcher's last look, held in memory. */
    runState: (project, start) => deps.watching()?.watcher.runState(project, start),
    stalled: (project, start) => deps.watching()?.watcher.stalled(project, start) ?? false,
    projectAt: (root) => listProjects(db).find((one) => one.path === root && !one.missing) ?? null,
    projects: () => listProjects(db).filter((one) => !one.missing),
    nameOf: spokenName,
    changed: (project) => wakes.mapChanged(project),
  })
  const serviceCallRoutes = serviceCallDesk({ calls: serviceCalls, hasProject: (project) => projectById(db, project) !== null })
  /* A session re-filed under another space through the module that keeps its record (#817): itself, its parent, the person. `refile.ts`. */
  const refiles = new Refiles({
    providers: (service, root) => servicesHere(service, root, null),
    post: (module, path, body, ms) => callModule({ originOf: async (id) => (await readRegistrations()).registrations.find((r) => r.id === id)?.url ?? null }, module, path, body, ms),
    tree: (root) => spaceTreeView(root),
    entries: (project) => inbox.open(project),
    kehikkoOf: (project, space) => kehikkoOf(listCanvases(db), project, null, keyOf(space), spaceKehikot.all())?.key ?? null,
    refiled: (project, module, session, space) => refiledStarts(db, project, module, session, space),
    nameOf: spokenName,
    changed: (project) => {
      wakes.inboxChanged(project, inbox.rev(project))
      wakes.mapChanged(project)
    },
  })
  const refileRoutes = refileDesk({ db, refiles, tree: (root) => spaceTreeView(root) })

  return { taskReported, wakeAgent, adoption, batches, adoptDesk, agentStarts, runningSaid, serviceCalls, worktreeOnDemand, orchestratorStore, orchestration, planning, orchestratorRoutes, spaceRuns, serviceCallRoutes, refiles, refileRoutes }
}

/**
 * The host's two readers of what agent modules say of their conversations share one record of which modules push
 * their moves (protocol 2.179.0, `notices/factsPushes.ts`): the notice board's `Sessions` and `FactsCache`, which
 * step status, the parents' watcher and tracker re-reads ask through. A pushing module's answers stand until its push,
 * or for the notice board's safety net (`RESTING_MS`); one that does not push is read from its Inbox reports.
 */
export function factsReaders(originOf: (module: string) => Promise<string | null>): { pushes: FactsPushes; cache: FactsCache } {
  const pushes = new FactsPushes()
  const cache = new FactsCache((one, ms) => askFactsAnswer({ originOf }, one, ms), Date.now, KEEP_MS, { pushes: (module) => pushes.pushes(module), keepMs: RESTING_MS })
  return { pushes, cache }
}
