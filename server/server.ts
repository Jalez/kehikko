#!/usr/bin/env bun
/* First: the host's own log captures everything after it (`hostLogStart.ts`). */
import { cpus, homedir, release as osRelease, totalmem } from 'node:os'
import { hostLog } from './base/hostLogStart.ts'
import { LateDoors } from './mcp/lateDoors.ts'
import { closingAfter } from './mcp/doorConnections.ts'
import { editSpaces, type SpaceEdit, type SpaceEdited, type SpaceLifeEdit, type SpaceOwnEdit } from './projects/spaces.ts'
import { isOwnEdit } from './projects/spaceEdit.ts'
import { spacesSectionsBy } from './projects/spaceSections.ts'
import { homeEdit, spaceEditPath } from './projects/spaceParents.ts'
import { spacesDescribeAt } from './projects/spaceSummary.ts'
import { previewOf, spaceLifeDesk, type PreviewDeps } from './projects/spaceLifecycle.ts'
import { deletePreviewSaid } from '../src/shared/spaceLifecycle.ts'
import { setSpaceChanges } from './projects/spaceChanges.ts'
import { repositoryOf, SpaceCheckouts, spaceCheckoutDesk } from './projects/spaceCheckout.ts'
import { askKeeper, checkoutCareDesk, FINISH_SESSIONS_MS, FinishedSpaces, readCare } from './projects/checkoutCare.ts'
import { MergedWorktrees } from './projects/clearMerged.ts'
import { pullOf } from './projects/finishWorktrees.ts'
import { SpacePlanKeys } from './projects/spacePlanKeys.ts'
import { Reorganizations } from './agents/orchestrator/reorganize.ts'
import { Steer } from './agents/orchestrator/steer.ts'
import { spaceFollowers } from './projects/followSpaces.ts'
import { LinkMarks } from './projects/linkMarks.ts'
import { SpaceMap } from './answers/spaceMap.ts'
import { spaceMapDesk } from './answers/spaceMapRoutes.ts'
import { agentViews, agentViewsDesk } from './agents/agentViews.ts'
import { runOwnGit } from './git/ownGit.ts'
import { SpaceCheckoutRows } from './projects/spaceCheckoutRows.ts'
import { SpaceKehikot } from './projects/spaceKehikot.ts'
import { Arranging, arrangingRoute } from './page/arranging.ts'
import { existsSync, writeFileSync } from 'node:fs'
import { AGENT_DELIVERY, AGENT_TASKS, CONTENT_HOST, installsSkills, JOURNEYS_MODULE, LIMITS, moduleFolder, PACKAGE_VERSION, PROTOCOL, SERVER_ASK_PATH, NEWS_PATH, TRAFFIC_HOST_BY, WELL_KNOWN } from 'kehikot-module-protocol'
import type { PartsEdit } from '../src/shared/parts.ts'
import { undeclaredLine } from '../src/shared/grants.ts'
import { answerCall } from './answers/answers.ts'
import { serverAskDesk } from './answers/serverAsk.ts'
import { newsDesk } from './page/newsRoute.ts'
import { isReadOnlyRoot } from './base/projectRoot.ts'
import { projectsMine } from './projects/projectsMine.ts'
import { deliveryKnocker } from './messages/doorMessages.ts'
import { providersOf } from './modules/services.ts'
import { epicPlacesByRef, epicsByRef, Trackers } from './trackers/reading.ts'
import { Nudges } from './trackers/nudge.ts'
import { refsOf } from './trackers/spaceRefs.ts'
import { desks, json } from './base/routes.ts'
import { logDesk } from './page/logRoutes.ts'
import { trackerDesk } from './trackers/trackerRoutes.ts'
import { updateDesk, type Phase } from './modules/updateRoutes.ts'
import { restartDesk } from './modules/restartRoutes.ts'
import { canvasDesk } from './projects/canvasRoutes.ts'
import { kehikkoDesk } from './projects/kehikkoRoutes.ts'
import { projectDesk } from './projects/projectRoutes.ts'
import { spaceDesk } from './projects/spaceRoutes.ts'
import { branchesOfChanges, checkoutDesk } from './trackers/checkouts.ts'
import { PressPasses, pressPassDesk } from './page/pressPasses.ts'
import { Worktrees } from './git/worktrees.ts'
import { workOf } from './notices/workFacts.ts'
import { ANSWERS_WITHIN_UPDATE_MS } from './supervisor/restarts.ts'
import { Sweeper } from './supervisor/sweep.ts'
import { isInstalled, supervisorWiring } from './supervisorWiring.ts'
import { MODULE_HOST_ID, trafficWorkers } from './supervisor/shared.ts'
import { agentsWiring, factsReaders } from './agentsWiring.ts'
import { inboxWiring } from './inboxWiring.ts'
import { moduleDesk } from './modules/moduleRoutes.ts'
import { callDesk } from './answers/callRoutes.ts'
import { personDesk } from './settings/personRoutes.ts'
import { settingsRouteDesk } from './settings/settingsRoutes.ts'
import { developmentRouteDesk } from './modules/developmentRoutes.ts'
import { agentDesk } from './agents/agentRoutes.ts'
import { hostDesk } from './page/hostRoutes.ts'
import { mcpDesk } from './mcp/mcpRoutes.ts'
import type { Door as McpDoor, ReloadSeen } from './mcp/door.ts'
import { nameFromId } from '../src/shared/skills.ts'
import { loadsSkillsHere, providesHere, skillLoaders } from '../src/shared/providers.ts'
import { runsAgents, type ConnectionModule } from '../src/shared/connections.ts'
import { forgetFormerName } from './projects/formerName.ts'
import { ensureKnown, known } from './projects/known.ts'
import {
  databaseFile,
  epicFromKehikot,
  listCanvases,
  open,
  readSubject,
  spaceOfSubject,
  setSubject,
  type Canvas,
} from './projects/canvases.ts'
import { adopt, followProjects, knowFolders, listProjects, projectAt, projectPaths, projectById } from './projects/projects.ts'
import { HOST_ID, keep, syncEvery, syncProject } from './projects/kehikot.ts'
import { epicsIn, listEpics, readStepsAnswer } from './projects/holdings.ts'
import { partsSetBy } from './projects/partsAsSpaces.ts'
import type { PartsSetResult, SpacesCreateResult, SpacesSectionsResult, StatusStep } from 'kehikot-module-protocol'
import { agentKnowsRead } from './agents/agents.ts'
import { surveyor, type Survey } from './agents/survey.ts'
import { look, type FramedModule, type Presence } from './modules/discover.ts'
import { HOLD_CHECK_MS, HOLD_SAFETY_MS, holdTick, overSaid, RestartEnv, takeRestartReason, writeRestartReason, type RestartHold, type RestartWhy } from './modules/restartHold.ts'
import { keyOf, keyOf as nodeKey } from '../src/shared/spaces.ts'
import { ManifestCache } from './modules/manifests.ts'
import { gone, hostEnv, Nursery, originEnv, setHostOrigin, setPageOrigins, setRestartEnv } from './modules/launch.ts'
import { ModuleBook, portOfUrl } from './modules/moduleBook.ts'
import { versionRunsFor } from './modules/versionHosting.ts'
import { own as ownAddress } from './guard.ts'
import { openLaunch } from './hostLaunch.ts'
import { launchRule } from './base/launchSecret.ts'
import { takesAnyPort } from './base/anyPort.ts'
import { ModuleProxy, moduleSockets, SOCKET_BUFFER_MOST, type SocketData, type Upgrader } from './modules/moduleProxy.ts'
import { ProbeWatch } from './modules/probeWatch.ts'
import { frameOriginFor, sameVersion, stableDoorUrl } from '../src/shared/moduleAddress.ts'
import { addressesOn, moduleAddresses } from './modules/moduleAddresses.ts'
import { generationsOf, proveListener, systemProcesses, within } from './modules/takeover.ts'
import { answersAs } from './modules/portTaken.ts'
import { headersDesk } from './page/headers.ts'
import { Inbox } from './inbox/inbox.ts'
import { adoptionDoor } from './agents/adoptionDoor.ts'
import { heldMessages } from './messages/heldMessages.ts'
import { decidingDesk, unshownTeller } from './messages/decisionAnswers.ts'
import { conversationAsker, orchestratorWatching, runsAgentsOf } from './agents/orchestrator/wiring.ts'
import { readOnce } from './agents/orchestrator/lookReads.ts'
import { ghostKey } from './projects/spaceStates.ts'
import { spaceTree } from './projects/spaces.ts'
import { spaceStepsOf } from './projects/spaceSteps.ts'
import { DECISIONS_MODULE, PlanDecisions } from './agents/planDecisions.ts'
import { StepNews, StepStatus, hasStepRuns } from './agents/stepStatus.ts'
import { ParentsNews, parentsViewOf } from './agents/orchestrator/routes.ts'
import { StepRecords, placeStepOf, startOfToken, startedInOf, stepPageDesk } from './agents/stepRecord.ts'
import { anyPreparing, prepareOfToken } from './agents/prepareStarts.ts'
import { CONTENT_MESSAGES, CONTENT_SPACES, CONTENT_SPACES_EVERYWHERE, CONTENT_STEP_RECORD, nodeAt, type ParentMark } from 'kehikot-module-protocol'
import { spacesMovedBy } from './agents/orchestrator/spacesMoved.ts'
import { readStartsRule } from './settings/startsRule.ts'
import { STARTS_MODULE } from '../src/shared/serviceCalls.ts'
import { answerLogged, failedAnswer } from './routeFailure.ts'
import { BY as HOST_BY, RETIRED_INBOX_MODULE, RETIRED_ITEM, retiredOffer, retiredStill } from './modules/retired.ts'
import { machineHome, sayOnce } from './inbox/machineHome.ts'
import { runCleanUp, uninstallDesk } from './modules/uninstall.ts'
import { agentUninstallsDesk, refusedStop, retiredStops } from './modules/uninstallWiring.ts'
import { placeDesk } from './agents/placeRoutes.ts'
import { storedDoors } from './agents/storedDoors.ts'
import { changesOfCopy, hostChangesWhenRead } from './agents/agentChanges.ts'
import { lookForNews } from './agents/agentNews.ts'
import { UPDATED_FROM } from './messages/updateNews.ts'
import { moduleDir, summaryRefusal, withoutForAgents } from 'kehikot-module-protocol'
import { movedIntoTree } from 'kehikot-module-protocol/serve'
import { AgentMessages } from './messages/agentMessages.ts'
import { MessageKeys } from './messages/messageKeys.ts'
import { messageDesk } from './messages/messageRoutes.ts'
import { noticeDesk } from './notices/noticeRoutes.ts'
import { Notices } from './notices/notices.ts'
import { branchesThere } from './git/branches.ts'
import { NOTICES_BY, NOTICES_FROM, NOTICES_MODULE, proposalItem } from '../src/shared/noticeBoard.ts'
import { PersonGrants } from './settings/personGrants.ts'
import { AgentReloads, agentReloadDesk, agentRestartDesk } from './modules/agentReloads.ts'
import { AgentRestarts, type Built, type RestartOutcome } from './modules/agentRestarts.ts'
import { PLACE_PARAM, doorToken, tokensOf } from './messages/doorPlaces.ts'
import { restartModuleDesk } from './modules/restartModule.ts'
import { stopModuleDesk } from './modules/stopModule.ts'
import { anywayDesk, Arms, type AnywayWorld } from './modules/anyway.ts'
import { doorWaking } from './modules/doorWaking.ts'
import { Idleness } from './modules/idleness.ts'
import { ensureKeepRunning } from './modules/keepRunning.ts'
import { ensurePickerOrder, visitsRoute } from './projects/pickerOrder.ts'
import { readGithubShare } from './git/githubShare.ts'
import { holdsShells } from '../src/shared/autoUpdates.ts'
import { buildBun } from './modules/moduleBuilds.ts'
import { readRegistrations, registryDir, type Registration } from './modules/registrations.ts'
import {
  doorFor,
  hostDoor,
  type Door,
  type NoDoor,
} from './agents/register.ts'
import { everywhereFor } from './agents/skills.ts'
import { ownSkillAt, ownSkillDeclarations } from './agents/ownSkills.ts'
import { ensureSettings, readSettings } from './settings/agentSettings.ts'
import { setupWiring } from './agents/setupWiring.ts'
import { automatic } from '../src/shared/agentSettings.ts'
import { holdsStaleList, mcp } from './mcp/mcp.ts'
import { doorPaces } from './mcp/paces.ts'
import { chainAt } from './mcp/chainWords.ts'
import { Openness } from './page/open.ts'
import { Wakes } from './page/wake.ts'
import { moved, SETTLE_MS, watchRegistry } from './modules/registryWatch.ts'
import { TrackerNotices } from './inbox/trackerNotices.ts'
import { REF_WATCH, RefWatches } from './answers/refWatches.ts'
import { TRACKER_NOTICES_MODULE } from '../src/shared/trackerNotices.ts'
import { Contents, ContentWatch, folderSource } from './projects/content.ts'
import { spaceStore } from './base/spaceStore.ts'
import { epicFile } from './base/hostData.ts'
import { connectWiring } from './connect/connectWiring.ts'
import { filedUnder, treeSwitched } from './base/hostTree.ts'
import { spaceTreeView, treeWrites } from './projects/spaces.ts'
import { hearTreeNotices } from './projects/treeMigration.ts'
import { treeOfferDesk } from './inbox/treeOffer.ts'
import { hostNeedsRestart, readCheckout, update } from './modules/updates.ts'
import type { Place } from './modules/updatePlaces.ts'
import { isBundle } from './modules/moduleBundles.ts'
import { describeFolder, readMine } from './modules/myModules.ts'
import { feedbackDesk, githubRepo, spawnRunner } from './git/feedback.ts'
import { APP_REPO, listedIn, releaseNotesDesk } from './git/releaseNotes.ts'
import { notesInCopy } from './git/copyNotes.ts'
import { ForgeLogins } from './trackers/forgeLogins.ts'
import { mentionsDesk } from './inbox/whatsNewMentions.ts'
import { APP_ITEM } from '../src/shared/whatsNew.ts'
import { githubGateway } from './git/github.ts'
import { githubAccount, pressed, pressedRequest } from './git/githubAccount.ts'
import { PageLog } from './base/pageLog.ts'
import { answerOf, heardRead, questionOf, RepeatWatch, repeatLine } from './base/repeats.ts'
import { frontOf } from './base/front.ts'
import { because, fromThePage, needsLookup, noteFree, noteHeld, receivedRow, recordThisProcess, routeReason, tag, tagOf, TrafficRecord } from './base/traffic.ts'
import { FIND_MS, HOLD_MS, placeSaid, trafficWiring } from './modules/trafficWiring.ts'
import { readLogs } from './base/readLogs.ts'
import { HOST_LINES, type DiagnosticFacts } from './git/feedbackDiagnostics.ts'
import { parsePs, programsUnder, runQuiet } from './base/processTable.ts'
import { exeName, type Found } from './base/callers.ts'
import { HOST_REPO } from './modules/official.ts'
import { catalogOf } from './modules/catalog.ts'
import { githubAccountFile, githubCacheFile, installsDir, logsDir, myModulesFile, versionsDir } from './base/machineDirs.ts'
import { run as runQuietly, remoteOf, TagLister } from './git/versions.ts'
import { BundleMaterialiser, FactsStore, SourceMaterialiser } from './modules/versionRuns.ts'
import { pinSummary, Pins } from './modules/pins.ts'
import { resolve } from 'node:path'
import { embeddedPage, servePage } from './page/page.ts'
import { moduleSettingsDesk, Passes, type SettingsModule } from './modules/moduleSettings.ts'
import { ensureKehikkoSettings, readKehikkoSettings, takesNewsAt } from './projects/kehikkoSettings.ts'
import { agentOnWire, choiceDue, shownPrimary } from '../src/shared/kehikkoSettings.ts'
import { ensureOnboarding } from './settings/onboarding.ts'
import { moduleIntros } from './modules/moduleIntros.ts'
import { ensurePinnedPlaces } from './projects/pinnedPlaces.ts'
import { forgetWhatsNew } from './settings/whatsNew.ts'
import { appVersionsIn } from '../src/shared/worksWith.ts'
import pkg from '../package.json' with { type: 'json' }
import { JobSteps } from './base/jobSteps.ts'
import { StartupTimeline } from './base/startupTimeline.ts'
import { inFlight, lastReason } from './base/trafficContext.ts'
import { askGit } from './base/projectIdentity.ts'
import { askOriginDefaults } from './git/baseBranch.ts'
import { LoopStalls, doingSaid } from './base/loopStalls.ts'
import { armedClock } from './base/armedClock.ts'
import { whenFolderGone } from './projects/describedWatch.ts'
import { perfRecorder } from './base/perfRecorder.ts'
import { heardRoots } from './base/kehikotEvents.ts'
import { perfDesk } from './page/perfRoutes.ts'

/* When each step of this start happened, from the process's own start: `startupTimeline.ts`. What it does next is
   said on stdout (`NEXT_SAID`), for the desktop app's waiting room. */
const startup = new StartupTimeline(undefined, undefined, undefined, (line) => console.log(line))
startup.mark('server code loaded')
/* When the timeline is written anyway; after the open kehikko is up, `TIMELINE_AFTER_UP_MS` (`supervisor/supervisor.ts`). */
setTimeout(() => startup.write('two minutes passed'), 120_000).unref?.()

/**
 * The whole of the host's server. Four jobs and no fifth.
 *
 *   1. Say which modules are registered and what the host concluded about each.
 *   2. Answer the questions a framed module asks.
 *   3. Keep the canvases: their names, and what is arranged on each.
 *   4. Tell a browser pointed at this port where the page actually is.
 *
 * The database is the one piece of state and it is deliberately small — see the
 * essay at the top of `canvases.ts` for what is in it and, more usefully, for
 * what is not. Nothing about a module is stored: every fact about a program
 * comes from asking the program, on every sweep.
 */

/**
 * Whether this host is the desktop app's compiled sidecar, with the page inside
 * it, or a development host beside Vite. Decided by whether a page was handed
 * over at all — see `page.ts` — and never by a variable somebody must set.
 */
const PAGE = embeddedPage()
const BUNDLED = PAGE !== null

/*
 * The record of traffic (protocol 2.20.0): every call this process makes,
 * through `fetch` and `Bun.spawn`, from here on — so it is put in place before
 * anything else runs. In memory only. See `traffic.ts`.
 */
const traffic = new TrafficRecord()
recordThisProcess(traffic)
/* A read answered the same again and again, by whoever asked it: one line in the log a minute (#384, #548). `repeats.ts`.
   Hashing every answer is a guard, not a product: on only under the scratch drive (`KEHIKOT_WATCH_REPEATS=1`) or while recording. */
const repeats = new RepeatWatch((repeat) => console.warn(`[host] ${repeatLine(repeat)}`))
const WATCH_REPEATS = process.env.KEHIKOT_WATCH_REPEATS === '1'

/* Every call to GitHub as the person goes through their signed-in `gh`, and
   through this: Kehikot keeps to a share of their account's limit, leaves a
   floor alone, and waits when GitHub says to. A held call is filed in the
   record of traffic with the sentence why. See `githubAccount.ts`. */
const account = githubAccount({
  run: spawnRunner,
  file: githubAccountFile(),
  share: () => readGithubShare(db) / 100,
  log: (line) => console.log(line),
  held: (argv, why) => noteHeld(traffic, argv, why),
})

/* 4170 bundled, so the app's host and a development host on 4180 can run side
   by side on one machine without either claiming the other's port. */
const PORT = Number(process.env.PORT ?? (BUNDLED ? 4170 : 4180))
/* Behind the desktop shell's front, this host listens on a private port and `PORT` stays the public one (`base/front.ts`). */
const FRONT = frontOf(process.env, PORT)
/* Where this host's own page is, so a module it starts allows exactly that
   page in its `frame-ancestors` as well as the defaults — see `originEnv`. */
const PAGE_ORIGINS = [`http://127.0.0.1:${BUNDLED ? PORT : PORT + 1}`, `http://localhost:${BUNDLED ? PORT : PORT + 1}`]
setPageOrigins(PAGE_ORIGINS)
/* This host itself, where its doors and every module's stable address are: told to each module it starts (`KEHIKOT_HOST`), so it asks this host alone. */
setHostOrigin(`http://127.0.0.1:${PORT}`)
/* What a request must say about where it came from before any route below is
   chosen: the page's own origins and this host's own addresses. See `guard.ts`. */
const OWN = ownAddress(process.env, PORT, PAGE_ORIGINS)
/* The launch secret, kept for this port, and the gate every request passes (`hostLaunch.ts`). */
const LAUNCH = await openLaunch(PORT, OWN, (url) => (BUNDLED ? '' : `http://${url.hostname}:${PORT + 1}`), launchRule(process.env, BUNDLED))

/* `HOST_ID` — what this host calls itself at its own MCP door, and what its
   folder under a project's `.kehikot/` is named for — comes from `kehikot.ts`,
   so the door and the folder cannot drift apart. */
const HOST_VERSION: string = pkg.version

/* The page's log (`pageLog.ts`), written at `POST /host/log`. */
const pageLog = new PageLog()

/** What "Copy recent diagnostics" says first: which app, host, protocol and process this is. */
function diagnosticFacts(): Record<string, string | number | boolean | null> {
  return {
    app: process.env.KEHIKKO_APP_VERSION ?? null,
    host: HOST_VERSION,
    protocol: PACKAGE_VERSION,
    runtime: `bun ${Bun.version}`,
    platform: `${process.platform} ${process.arch}`,
    pid: process.pid,
    port: PORT,
    bundled: BUNDLED,
    logs: logsDir(),
  }
}

/** How often a missing project's bookmark is asked where its folder went. */
/* Followed when a described project's folder is heard gone (`whenFolderGone`) and when a page reads the projects; this
   is the slow net under both, for a project no watch holds. */
const FOLLOW_SAFETY_MS = 60_000

/* `HOST_REPO` — the repository feedback on the host itself is filed in when
   there is no checkout to ask, and where the published module list is read
   from — comes from `official.ts`. */

/**
 * The canvases, opened once for the life of the process.
 *
 * Opened eagerly rather than on the first request that needs it, so that a
 * database this host cannot open is a startup failure with a stack trace and
 * not a page that loads, looks fine, and cannot save anything.
 */
const db = open()
/* Why the modules this host starts were started again (protocol 2.110.0): the app's restart the last
   host saved, for the first minutes, or this host's own update or restart of one module. */
const restartEnv = new RestartEnv(takeRestartReason(db), Date.now())
setRestartEnv((id) => restartEnv.envFor(id))
startup.mark('database open')
/* Before anything reads or writes a project: the guard in `projectRoot.ts`
   learns which folder each project is, so a ghost an older host left at a
   project's path is missing rather than written into. */
knowFolders(db)

/* What git tracks in each project and origin's default branch there, asked of every project at once and without holding
   the loop, so the migrations, ids and the list of projects below are answered from it instead of three `spawnSync`s per
   project, one after another (`askGit`, `projectIdentity.ts`; `askOriginDefaults`, `baseBranch.ts`). */
const opening = [...projectPaths(db), ...(process.env.KEHIKOT_SEED_PROJECT ? [process.env.KEHIKOT_SEED_PROJECT] : [])]
await because('opening the projects', () => Promise.all([askGit(opening), askOriginDefaults(opening)]))
startup.mark('git asked about the projects')

/**
 * The projects, settled before a single request is served.
 *
 * Once, at startup, and never again on demand: `adopt` seeds the first project
 * from `KEHIKOT_SEED_PROJECT` and files every kehikko written before projects
 * existed into it. Doing that lazily, on the first request that noticed, would
 * mean two requests arriving together both deciding to migrate, and the whole
 * point of a migration is that it happens once and is then simply true.
 */
const settled = adopt(db)
startup.mark('projects adopted')
/* Kehikot from before projects existed remembered epics of their own, and had
   no project to hand them to when `open()` moved epics onto projects. Now they
   have one. See `epicFromKehikot`. */
if (settled.adopted > 0 && settled.seeded) epicFromKehikot(db, settled.seeded.id)
ensureKnown(db)
/* What the modules said they are doing and what a person did with it, per project. `inbox.ts`. */
const inbox = new Inbox(db)
/* Messages between agent sessions (protocol 2.41.0): one record per project, beside the Inbox. `agentMessages.ts`. */
/* News to a place goes to the primary agent module's sessions on a kehikko that has one chosen (`kehikkoSettings.ts`). */
ensureKehikkoSettings(db)
const agentMessages = new AgentMessages(db, undefined, (project, reader) => takesNewsAt(db, project, reader.kehikko, reader.module, agentModulesOn))
/* The worktree each space has, made when work starts in it. What is kept of it follows the space. `spaceCheckout.ts`. */
const spaceCheckoutRows = new SpaceCheckoutRows(db)
/* The kehikko each space uses follows the space too. `spaceKehikot.ts`. */
const spaceKehikot = new SpaceKehikot(db)
/* The space made for each step a start was for follows the space too. `spacePlanKeys.ts`. */
const stepSpaces = new SpacePlanKeys(db)
/* Which agent conversation made each link between spaces (protocol 2.121.0). `linkMarks.ts`. */
const linkMarks = new LinkMarks(db)
/* The spaces the person finished, folded away until reopened, follow the space too. `checkoutCare.ts`. */
const finishedSpaces = new FinishedSpaces(db)
/* What is kept of a space by its path follows its moves and removals, whoever edits the tree. `followSpaces.ts`. */
setSpaceChanges(spaceFollowers(db, { checkouts: spaceCheckoutRows, kehikot: spaceKehikot, planKeys: stepSpaces, linkMarks, finished: finishedSpaces }))
const spaceCheckouts = new SpaceCheckouts({
  rows: spaceCheckoutRows,
  projectById: (id) => projectById(db, id),
  home: homedir(),
  log: (line) => console.log(line),
  changeBranches: async (root, main) => (await trackers.ready(root), branchesOfChanges(trackers.rowsHeld(root), main, spawnRunner)),
  /* Past the person's limit of folders a project has, they are asked before another is made. `checkoutCare.ts`. */
  care: { limit: () => readCare(db).folders, crowd: (project) => checkoutCare.crowd(project) },
  /* A space's worktree made, however asked (`my_worktree` included): its branch is news for the pages (protocol 2.166.0). */
  made: (project) => wakes.mapChanged(project),
})
/* Each project's notice board (protocol 2.114.0): what is true there for a while. `notices.ts`. */
const noticeBoard = new Notices(db)
/* Which modules the person allowed to send messages as them, as this host saw it (protocol 2.50.0). `personGrants.ts`. */
const personGrants = new PersonGrants(db)
/* What agents reloaded, and what the person lets them. `agentReloads.ts`. */
const agentReloads = new AgentReloads(db)
/* What happened on the person's issues and changes, told in the Inbox as the host's own items. `trackerNotices.ts`. */
const trackerNotices = new TrackerNotices(db, inbox)
/* The app-wide agent settings and the entries Kehikot made in the agent's MCP list. `agentSettings.ts`. */
ensureSettings(db)
ensureKeepRunning(db)
ensurePickerOrder(db)
ensureOnboarding(db)
/* "What's new" keeps nothing now: the row it kept goes. `settings/whatsNew.ts`. */
forgetWhatsNew(db)
/* The person's pinned places, across projects. `pinnedPlaces.ts`. */
ensurePinnedPlaces(db)

/* Leftovers from before the app was called Kehikot — registrations, project
   files and database rows under the old module ids — migrated once, before any
   registration is read or project file synced. `formerName.ts`; to be removed. */
forgetFormerName(db)
startup.mark('former names migrated')
startup.mark('projects settled')

/**
 * Every project's kehikot, read from the project's own file before anything is
 * served — see `kehikot.ts` for why the file is the record and this database
 * is its cache. A file that would not read is said in the terminal now and to
 * the page on every load; it is not a reason to refuse to start.
 */
const unreadable = syncEvery(db)

/**
 * Which kehikko each open page has, so the MCP door can answer a call that
 * named none. In memory, and it dies with this process — see `open.ts` for why
 * that is right rather than a shortcut.
 */
const openness = new Openness()

/**
 * The pages listening for a kehikko that changed under them.
 *
 * An agent's tool call changes what somebody is looking at, and the existing
 * sweep-on-focus in `App.tsx` cannot catch it: the tab stays focused the whole
 * time, so no event fires. See `wake.ts`.
 */
const wakes = new Wakes()

/* How far each install and update has got, step by step, for the page (`jobSteps.ts`): `/host/steps`. */
const jobSteps = new JobSteps({ changed: () => wakes.stepsChanged() })

/**
 * The shared tracker reading, one per project, for every module and every page.
 *
 * Told about each read that starts or lands, and says so to every page standing
 * in a project at that folder; the page puts it in `context.tracker`. Nothing
 * is read here at startup — see `server/trackers/reading.ts`.
 */
/* Bound once the messages desk exists (below): a reading that landed before then tells nothing. */
let tellNews: (project: number, place: { epic: string; parts?: string[] }, body: string) => void = () => {}
/* The notice board's desk, below, for the same reason: what a reading says closed ends the notices about it. */
let noticesOnRead: (project: number) => void = () => {}
/* Finish's desk, below: a reading that says a pull request merged removes its worktree when that is safe (`clearMerged.ts`). */
let mergedOnRead: (project: number) => void = () => {}
const trackers = new Trackers({
  run: account.run,
  /* Each probe one request in this process, not a `gh` or `glab` process (`peek.ts`); the CLI when that cannot be. */
  inProcess: true,
  told: (root, signal) => {
    /* A project read once is heard from then on: its own push or fetch reads it at once (`nudge.ts`). */
    void nudges.follow(root)
    for (const project of listProjects(db)) {
      if (project.path === root) wakes.trackerChanged(project.id, signal)
    }
  },
  landed: (root, rows, me) => {
    startup.mark('tracker first read landed')
    const here = listProjects(db).filter((project) => project.path === root)
    if (!here.length) return
    /* What a step's refs say may have moved: whose turn it is too (protocol 2.119.0). */
    stepNews.moved(root, null)
    const epics = epicsByRef(root)
    const places = epicPlacesByRef(root)
    for (const project of here) {
      const out = trackerNotices.landed(project.id, { rows, me, epics, places })
      wakes.inboxChanged(project.id, out.rev)
      /* Tracker news to agents: to the sessions at each epic, as the host's own (`src/shared/trackerNews.ts`). */
      for (const one of out.news) tellNews(project.id, one.place, one.body)
      noticesOnRead(project.id)
      mergedOnRead(project.id)
    }
    /* Who the person is on each forge, kept for "You're mentioned in What's new". */
    forgeLogins.learned(me)
  },
})
/* A project's own push or fetch, heard in its repository's remote reflog: its sources read at once (`nudge.ts`). */
const nudges = new Nudges({ run: account.run, nudge: (root) => because('tracker refresh: the repository moved', () => trackers.nudged(root)) })
/* The person's login per forge, machine-wide: what tracker reads learned, else
   asked once through the reading's own adapter and kept. `forgeLogins.ts`. */
const forgeLogins = new ForgeLogins(db, (tracker, host) => trackers.me(tracker, host))
/* The schedule: a project somebody looked at in the last half hour is read
   whole once its `every` minutes have passed. A minute tick that decides
   nothing for a project nobody is looking at. */
setInterval(() => because('tracker refresh: on its schedule', () => trackers.tick()), 60_000).unref?.()

/**
 * What has changed in the material kept for each project's epics, and the
 * news of it to every page standing in that project. See `server/projects/content.ts`.
 */
const contents = new Contents({
  providesSteps: (source) => providesSteps(source),
  told: (root, changes) => {
    for (const project of listProjects(db)) {
      if (project.path === root) wakes.contentChanged(project.id, changes)
    }
  },
  /* An epic's steps moved: whose turn a step is may have too (protocol 2.119.0). */
  stepsMoved: (root, epic) => stepNews.moved(root, epic),
})

/**
 * Whose turn each step of an epic is (`steps.status`, protocol 2.119.0): worked out on every ask from the plans,
 * the rows of what this host started for a step, what the agent modules say of those conversations now and the
 * tracker reading; kept nowhere. `stepNews` tells every page standing in the project when an input moved — a plan, a
 * start's row, a turn of the Inbox where a step was started, a tracker read — at most once a second. `server/agents/stepStatus.ts`.
 */
const stepNews = new StepNews((root, source, epic) => {
  /* What moved may be a start, an `aside` or a `marked`: the host's own rows of the step's record (protocol 2.124.0). */
  stepRecords.sync(root, epic)
  void contents.announce(root, source, epic)
  /* `spaces.states` says the loose steps' turns too (protocol 2.138.0). */
  spacesNews.moved(root, null)
  planDecisions.look(root)
}, Date.now)
/**
 * A step's record (protocol 2.124.0, `record.add` / `record.read`): kept in `frame.sqlite`, per project; a row with a
 * token only for the step this host's own record of that conversation's start names. Told at most once a second per
 * project (`CONTENT_STEP_RECORD`). `server/agents/stepRecord.ts`.
 */
const recordNews = new StepNews((root, source, epic) => void contents.announce(root, source, epic), Date.now, CONTENT_STEP_RECORD)
const stepRecords = new StepRecords({
  db,
  projectOf: (root) => listProjects(db).find((one) => one.path === root)?.id ?? null,
  stepsOf: (root, epic) => {
    const dir = epicsIn(root)
    const said = dir ? readStepsAnswer(dir, epic) : null
    if (said === null) return null
    return Array.isArray(said.steps) ? (said.steps as StatusStep[]) : []
  },
  epicsOf: (root) => {
    const dir = epicsIn(root)
    return dir ? listEpics(dir).map((one) => one.slug) : []
  },
  /* The token's start, from this host's own record: by the token, or by the conversation its module says it is. `placeRoutes` is made below; asked only later. */
  callerOf: async (token) => {
    const found = startOfToken(db, token)
    if (found) return found
    const here = (await placeRoutes.resolve(token, null).catch(() => ({ here: null }))).here
    return here?.via === 'token' ? startOfToken(db, token, { module: here.module, conversation: here.conversation }) : null
  },
  moved: (root, epic) => recordNews.moved(root, epic),
  /* Protocol 2.138.0: the record is one per space; a step a start made a space of is that space's (its plan key). */
  spaceOf: (root, step) => {
    const uid = listProjects(db).find((one) => one.path === root)?.uid
    const space = uid ? stepSpaces.get(uid, step) : null
    return space && nodeAt(spaceTreeView(root), space) ? space : null
  },
  stepOf: (root, space) => {
    const uid = listProjects(db).find((one) => one.path === root)?.uid
    return uid ? stepSpaces.stepOf(uid, space) : null
  },
  spaceThere: (root, space) => space.length === 0 || nodeAt(spaceTreeView(root), [...space]) !== null,
  callerSpaceOf: async (token) => {
    const here = (await placeRoutes.resolve(token, null).catch(() => ({ here: null }))).here
    if (here?.via !== 'token') return null
    const space = startedInOf(db, here)
    return space ? { space, session: here.conversation ?? null, project: here.project.id } : null
  },
})
/**
 * What the agent modules say of their conversations, asked through one cache that holds an answer until the module's
 * own Inbox report says that conversation moved (`factsCache.ts`): whose turn a step is and the parents' watcher both
 * read through it, so a reread on news that moved nothing asks no module.
 */
/* Protocol 2.179.0: which modules push their conversations' moves, and which moved. Shared by every reader of facts. */
const { pushes: factsPushes, cache: factsCache } = factsReaders(async (module) => (await readRegistrations()).registrations.find((r) => r.id === module)?.url ?? null)
const stepStatus = new StepStatus({
  db,
  projectOf: (root) => listProjects(db).find((one) => one.path === root)?.id ?? null,
  /* Protocol 2.138.0: the loose steps of a space's plans, at any depth. */
  stepsOf: (root, space) => spaceStepsOf(root, space),
  refStates: (root, refs) => trackers.statesAmong(root, refs),
  facts: (one, ms) => factsCache.facts(one, ms),
  /* A start whose row has no token yet: looked for and bound as the relay of a call does. `serviceCalls` is made below; asked only later. */
  bind: (start) => serviceCalls.tokenOf(start),
  moved: (root, epic) => stepNews.moved(root, epic),
})
/* The open decisions of a project's plans that are the person's, said to the one record of the Inbox (`planDecisions.ts`): when `stepNews` says a plan may have moved, and once on start. */
const planDecisions = new PlanDecisions(
  { db, tree: spaceTreeView, stepsOf: spaceStepsOf, refStates: (root, refs) => trackers.statesAmong(root, refs) },
  (root) => listProjects(db).find((one) => one.path === root)?.id ?? null,
  (project, items) => wakes.inboxChanged(project, inbox.report(project, DECISIONS_MODULE, 'Kehikot', items, { origin: 'host' }).rev),
)

/**
 * The `.kehikot/` of every project a screen is standing in, watched for the
 * writes nothing tells this host about: a module's server answering its own
 * MCP door, an agent or a person editing a file.
 */
const contentWatch = new ContentWatch({
  changed: (root, source, epic, said) => void contents.announce(root, source, epic, said),
  stateChanged: (root) => trackers.stateChanged(root),
  /* The registered module whose folder this is; the folder drops the id's
     prefix, so the registry is asked rather than the name rebuilt. A folder
     no registered module claims is named the way a module of today would be. */
  sourceOf: (folder) => {
    for (const id of callers.keys()) {
      try {
        /* Under the name it has now: a module registered from before the
           rename reports as the same one, and must be the same source. */
        if (moduleFolder(id) === folder) return id
      } catch {
        /* An id that names no folder keeps none. */
      }
    }
    return folderSource(folder)
  },
  log: (line) => console.warn(line),
})

/** The folders of the projects these kehikot are in. */
function rootsOf(kehikot: readonly number[]): string[] {
  const open = new Set(kehikot)
  const roots = new Set<string>()
  for (const canvas of listCanvases(db)) {
    const root = open.has(canvas.id) && canvas.project !== null ? projectById(db, canvas.project)?.path : undefined
    if (root) roots.add(root)
  }
  return [...roots]
}
/** Watch the projects that have a screen, and stop watching the ones that lost theirs. */
function watchOpenProjects(): void {
  contentWatch.watching(rootsOf(openness.every()))
}
/* A page that moved to another project without reopening its stream is caught
   here rather than never. */
setInterval(() => watchOpenProjects(), 60_000).unref?.()
/* While a page's stream is open on a project, its trackers are peeked at once a minute, in-process (`Trackers.peek`). */
setInterval(() => because('tracker peek: somebody is looking', () => rootsOf(openness.streaming()).forEach((root) => void trackers.peek(root).catch(() => {}))), 60_000).unref?.()

/**
 * A project folder renamed or moved while this host runs is followed by
 * itself, through its bookmark (`followProjects`, `bookmarks.ts`): the same
 * relink as "Locate…", then the same news to every page. Checked when a
 * watched project folder is heard gone, whenever a page reads the projects,
 * and once a minute under both; a pass with no project missing is one `stat`
 * per project and asks CoreFoundation nothing.
 */
function followMoved(): void {
  const followed = followProjects(db)
  for (const { id } of followed) {
    const project = projectById(db, id)
    if (project) syncProject(db, project)
  }
  if (followed.length) {
    watchOpenProjects()
    wakes.projectsChanged()
  }
}
/* A folder heard gone is followed a moment later, once, however many went at once: a move is a remove here and a make there. */
let followQueued = false
whenFolderGone(() => {
  if (followQueued) return
  followQueued = true
  setTimeout(() => {
    followQueued = false
    followMoved()
  }, 250).unref?.()
})
setInterval(() => followMoved(), FOLLOW_SAFETY_MS).unref?.()

/* Protocol 2.136.0, the tree: the host's own writes of space folders are noted, so the watcher does not hear itself. */
treeWrites.noted = (root, path) => contentWatch.noted(root, path)

/* A project that waits for its move (git tracks its `.kehikot`, or its move was refused): its Inbox line, the person's press (`treeOffer.ts`). */
const treeOffer = treeOfferDesk({ inbox, projectById: (id) => projectById(db, id), changed: (project, rev) => wakes.inboxChanged(project, rev), by: HOST_BY.name })
/* What the moves at start met is said now, once there is an Inbox to say it in (`hearTreeNotices`): an older Kehikot that
   changed the old files after a project moved to the tree, said once in that project's Inbox by the host, and a project
   that waits for its move (`treeWait`), its line. */
hearTreeNotices({
  tell: (root, sentence) => {
    const project = listProjects(db).find((one) => one.path === root)
    if (!project) return
    const out = inbox.notice(project.id, HOST_BY.module, HOST_BY.name, { epic: '', message: sentence, level: 'attention', refs: [] }, undefined, 'normal', 'host')
    wakes.inboxChanged(project.id, out.rev)
  },
  waits: (root) => {
    const project = listProjects(db).find((one) => one.path === root)
    if (project) treeOffer.say(project)
  },
})
startup.mark('projects moved to the tree')

/*
 * Every known project's tree of spaces, read once, asynchronously, into memory (`spaceStore.ts`): from here every
 * reader reads it from there, this host's writes patch it and the watch of `.kehikot/` keeps it true. A project
 * asked about later (added, or not known yet) is loaded on its first ask.
 */
spaceStore.log = (line) => console.warn(line)
spaceStore.autoLoad = true
await because('reading the trees of spaces', () => spaceStore.loadAll(listProjects(db).filter((one) => !one.missing).map((one) => one.path)))
startup.mark('trees of spaces read')

/**
 * The host wrote an epic itself: every container showing it is told, and the
 * watcher is told too, so it does not announce the same write a second time
 * when the file event arrives.
 */
function epicWritten(root: string, slug: string): void {
  contentWatch.noted(root, epicFile(root, slug))
  contents.announce(root, CONTENT_HOST, slug)
}

/** One edit of an epic's parts from a module's `parts.set`, made by the one writer and told like every other (`partsAsSpaces.ts`). */
function partsSet(project: { id: number; path: string }, epic: string, edit: PartsEdit): PartsSetResult {
  return partsSetBy(project, epic, edit, spacesEdited)
}

/** A new space from a module's `spaces.create` (protocol 2.144.0): the same create `edit_space` makes, by the one writer, told like every edit; (2.159.0) only with a summary. */
function spacesCreate(project: { id: number; path: string }, asked: { space: string[]; name: string; after?: string | null; summary?: string }): SpacesCreateResult {
  const summaryWhy = summaryRefusal(asked.summary)
  if (summaryWhy) return { outcome: 'declined', space: null, why: `${summaryWhy} Nothing was made.` }
  const done = spacesEdited(project, { create: { parent: [...asked.space], name: asked.name, summary: asked.summary!, ...(asked.after !== undefined ? { after: asked.after } : {}) } })
  if (done.outcome === 'changed' && done.path) return { outcome: 'changed', space: [...done.path], why: '' }
  return { outcome: 'declined', space: null, why: done.outcome === 'changed' ? 'The space was made, but its path was not said.' : done.why || 'Nothing was made.' }
}

/** One edit of a space's sections from a module's page or server (protocol 2.158.0), by the one writer, told like every edit. */
function spacesSections(root: string, params: unknown): SpacesSectionsResult {
  const project = spaceMap.projectAt(root)
  if (!project) return { outcome: 'declined', why: 'This host holds no project at that folder.', section: null, sections: [] }
  return spacesSectionsBy(project, params, spacesEdited)
}

/**
 * One edit of a project's spaces (`server/projects/spaces.ts`), made and told: every page in the project reads
 * its spaces again (`epicsChanged`), every container showing the top-level space is told (as for an
 * epic), and a project standing in a space that was removed moves up to what holds it.
 */
function spacesEdited(project: { id: number; path: string }, asked: SpaceEdit | SpaceLifeEdit | SpaceOwnEdit): SpaceEdited {
  const before = spaceTree(project.path)
  /* Either path of a space listed under several parents names it: its home from here on (`spaceParents.ts`). */
  const edit = homeEdit(before, asked)
  const done = editSpaces(project.path, edit)
  /* The first press of Delete space…: what is filed under it, counted per kind (`spaceLifecycle.ts`). */
  if (done.outcome === 'confirm' && 'remove' in edit) {
    const known = projectById(db, project.id)
    const preview = known ? previewOf(previewDeps, known, edit.remove.path) : null
    return preview ? { ...done, why: `${deletePreviewSaid(preview)} Press again to delete it.` } : done
  }
  if (done.outcome !== 'changed') return done
  /* The person's own edit on the page: the spaces it changed are told at once (`reorganize.ts`). */
  if (!('restore' in edit) && !('purge' in edit) && !isOwnEdit(edit)) reorganizations.edited(project, null, edit, before)
  const about = 'create' in edit ? (done.path ?? edit.create.parent) : spaceEditPath(edit)
  if ('remove' in edit) {
    const now = readSubject(db, project.id)
    const here = now ? spaceOfSubject(now) : null
    const gone = edit.remove.path
    if (here && gone.every((id, at) => here.ids[at] === id)) {
      const up = gone.slice(0, -1)
      setSubject(db, project.id, up.length ? { space: { ids: up } } : { epic: null })
      keep(db, project.id)
    }
  }
  wakes.epicsChanged(project.id)
  if (about[0]) epicWritten(project.path, about[0])
  return done
}

/** What a preview of a space reads besides its files: its live conversations, its worktrees, and the modules keeping files. `spaceLifecycle.ts`. */
const previewDeps: PreviewDeps = {
  liveIn: (project, space) => orchestration.liveIn(project, space),
  checkouts: (project) => (project.uid ? spaceCheckoutRows.of(project.uid) : []),
  keepers: (project) =>
    [...(book.lastRegistry ?? [])]
      .filter((id) => {
        const dir = moduleDir(project.path, id)
        /* A module that moved its data into the tree keeps nothing outside it (protocol 2.136.0). */
        return dir !== null && existsSync(dir) && !movedIntoTree(project.path, id)
      })
      .map((id) => spokenName(id))
      .sort((a, b) => a.localeCompare(b)),
  filed: (project, path) => {
    if (!treeSwitched(project.path)) return []
    const named = new Map([...(book.lastRegistry ?? [])].flatMap((id) => {
      try {
        return [[moduleFolder(id), spokenName(id)] as const]
      } catch {
        return []
      }
    }))
    return [...filedUnder(project.path, path)].map(([folder, files]) => ({ name: named.get(folder) ?? folder, files })).sort((a, b) => a.name.localeCompare(b.name))
  },
  refsOf: (root, ids, tree) => refsOf(root, ids, tree),
}

/**
 * What this host holds of the registered modules as the last sweep read them: who may call, the
 * registrations, the presences, what each declared (`moduleBook.ts`). The sweep writes it.
 */
const book = new ModuleBook()
const { callers, registered, lastPresences, declared, registrationOf } = book
/** Look again at the retired modules still installed (`retired.ts`); set once the offer exists. */
let offerRetired: () => void = () => {}
/** Say what an update changed for agents, after a sweep (`agentNews.ts`); set once the messages can be sent. */
let tellUpdates: (presences: readonly { id: string; name?: string | null; module?: { name?: string } | null }[]) => void = () => {}

/** Where the desktop shell watches for a restart request, when it started this host. */
const RESTART_FILE = process.env.KEHIKKO_RESTART_FILE?.trim() || null

/**
 * Where this host's own code lives: the checkout `run.sh` was started in.
 *
 * Null when bundled. A compiled binary's `import.meta.dir` is inside its own
 * virtual filesystem, not a checkout, and there is nothing there to read or
 * update: the desktop app's own updater replaces the whole binary.
 */
const HOST_DIR: string | null = BUNDLED ? null : resolve(import.meta.dir, '..')

/* Every read of GitHub's API goes through this one door: the person's `gh`
   when it is logged in, otherwise anonymously within an hourly budget, with
   conditional requests and the last good answers kept. See `github.ts`. */
const github = githubGateway({
  file: githubCacheFile(),
  log: (line) => console.log(line),
  held: (url) => noteFree(traffic, url, 'refused'),
  gh: async (path) => {
    const ran = await account.run(['gh', 'api', path])
    /* Held by the account's budget: not gh's fault, so it is not left alone; the anonymous budget may read it. */
    if (ran.held) return { ok: false, status: null, usable: true }
    if (ran.code === 0) {
      try {
        return { ok: true, value: JSON.parse(ran.out) as unknown }
      } catch {
        return { ok: false, status: null, usable: true }
      }
    }
    const status = /HTTP (\d{3})/.exec(ran.err)?.[1]
    /* Not installed, not logged in, or no network: gh is left alone for a while. */
    return { ok: false, status: status ? Number(status) : null, usable: ran.missing !== true && status !== undefined }
  },
})

/*
 * The modules this host can offer and run releases of (`modules/catalog.ts`): the official list, "My
 * modules", installs, Kehikko development, proposals, the update feed, bundles, the release follower,
 * the app releases' protocols, the storage overview, and the places updates are read at. What is made
 * further down (`tagLister`, `builds`, `restarts`, `lastPresences`) is reached through functions, read
 * when it is used.
 */

/**
 * Where a line about this COMPUTER is said, once (`sayOnce`): the projects the person is looking at
 * (`settingsProjects`, from the agent setup's wiring below), and before that is made, the first project there is.
 */
let machineWhere = (): readonly number[] => {
  const first = listProjects(db).find((one) => !one.missing)
  return first ? [first.id] : []
}

const {
  updatePlaces,
  spokenName,
  knownName,
  placeOf,
  installedCopies,
  follower,
  entryOf,
  feed,
  bundles,
  gitCopyOf,
  tellSteppedBack,
  appProtocols,
  official,
  storage,
  installs,
  mine,
  development,
  proposals,
} = catalogOf({
  db,
  where: () => machineWhere(),
  hostDir: HOST_DIR,
  registered,
  presenceOf: (id) => lastPresences.get(id),
  isInstalled: (dir) => isInstalled(dir),
  portOf: (url) => portOfUrl(url),
  account,
  github,
  tags: { tags: (url, fresh) => tagLister.tags(url, fresh) },
  buildPlace: (place) => buildPlace(place),
  build: (copy) => builds.build(copy),
  move: (id, dir, how) => restarts.moveModule(id, dir, how),
  stop: (id) => halt(id),
  inbox,
  wakes,
  jobSteps,
  startup,
})


/* Feedback on a module, filed as an issue in its repository. The repository is
   read from the registration here, never taken from the request — see
   `feedback.ts`. The version is the module's manifest, when it is answering. */
const feedback = feedbackDesk({
  run: account.run,
  /* The last sweep's map first, and the disk when it has not seen the id yet —
     the reason `/host/start` reads the directory at the press: a menu opened
     before the first sweep answered "not registered" for a module that is. */
  registration: async (id) =>
    /* `host` is this program itself: feedback on Kehikot goes to the
       repository this host is running from, found the same way as a module's. */
    id === 'host'
      ? HOST_DIR
        ? { id: 'host', dir: HOST_DIR }
        : /* Bundled: no checkout to read a remote from, so the repository is
             named, and the stamp carries the version without a commit. */
          { id: 'host', repo: HOST_REPO }
      : (registered.get(id) ?? (await readRegistrations()).registrations.find((r) => r.id === id) ?? null),
  /* Where an installed module came from: its list entry, never its folder (a bundle has no git). */
  listed: (id) => (id === 'host' ? null : entryOf(id)),
  installed: (dir) => isInstalled(dir),
  /* The diagnostics a person may add, shown to them first (`feedbackDiagnostics.ts`). */
  diagnose: (id) => feedbackFacts(id),
  scrubbing: () => ({ home: homedir(), projects: listProjects(db).map((project) => ({ name: project.name, path: project.path })) }),
  fromPage: (request) => fromThePage(request, OWN.origins),
  version: async (id) => {
    if (id === 'host') return HOST_VERSION
    const registration = registered.get(id)
    if (!registration) return null
    return (await look(registration)).module?.version ?? null
  },
})

/** This computer's macOS version, asked once (`sw_vers`); the platform and kernel where that cannot say. */
let systemSaid: Promise<string> | null = null
function systemVersion(): Promise<string> {
  systemSaid ??= spawnRunner(['sw_vers', '-productVersion'], { timeout: 3_000 })
    .then((ran) => (ran.code === 0 && ran.out ? `macOS ${ran.out} (${process.arch})` : `${process.platform} ${osRelease()} (${process.arch})`))
    .catch(() => `${process.platform} ${osRelease()} (${process.arch})`)
  return systemSaid
}

/**
 * What the diagnostics a person may add to feedback on a module say, unscrubbed (`feedbackDiagnostics.ts`
 * scrubs every line): versions, the module's state here, and the log lines that name it. Null for an id
 * that is not registered.
 */
async function feedbackFacts(id: string): Promise<DiagnosticFacts | null> {
  const registration = registered.get(id) ?? (await readRegistrations()).registrations.find((r) => r.id === id)
  if (!registration) return null
  const module = await look(registration).then((seen) => seen.module ?? null).catch(() => null)
  const host = readLogs({ which: 'host', grep: id, lines: HOST_LINES })
  const page = readLogs({ which: 'page', grep: id, lines: 100 })
  return {
    app: process.env.KEHIKKO_APP_VERSION ?? null,
    host: HOST_VERSION,
    hostProtocol: PACKAGE_VERSION,
    module: { id, version: module?.version ?? null, protocol: module?.declares.protocol ?? null },
    os: await systemVersion(),
    state: lastPresences.get(id)?.line ?? null,
    restarts: states.exitRestarts.recent(id),
    lastError: failures.get(id)?.line ?? null,
    hostLog: host.ok ? host.lines : [],
    /* The page's warnings and errors that name this module: what its frame reported. */
    frameLog: page.ok ? page.lines.filter((line) => /\b(WARN|ERROR)\b/.test(line)) : [],
  }
}

/** What a sweep answers (`agents/survey.ts`). */
type Swept = Survey

/**
 * The host's own door, at the port this process was told to bind.
 *
 * `PORT` rather than `server.port`, because a sweep may run before `server`
 * exists and because the two are the same number by construction: `run.sh`
 * claims a pair, exports the API half as `PORT`, and `Bun.serve` below is given
 * exactly that. If they ever differed the host would have failed to start.
 */
const own: Door = hostDoor(PORT)
/** This host's own origin: where its door is, and where its own skills are served. */
const ownOrigin = `http://127.0.0.1:${PORT}`

/**
 * Which door an id names: the host's own, or one found in the registry.
 *
 * The one place the two are told apart, used by both `/host/tools` and
 * `/host/agent`, so that the question "what does this id refer to" has one
 * answer. `HOST_ID` is answered here and never looked up on disk; every other id
 * goes through `doorFor` and its rule that an address comes from a registration
 * the person wrote. A module registered under the host's own id would be
 * shadowed at these two endpoints, which `hostDoor` says out loud.
 */
async function doorOf(id: string): Promise<{ ok: true; door: Door } | NoDoor> {
  if (id === HOST_ID) return { ok: true, door: own }
  const found = await doorFor(id, lastPresences)
  return found.ok ? { ok: true, door: { ...found.door, url: agentDoorUrl(id, found.door.url) } } : found
}

/**
 * Sweep the registry and ask every registered program what it is, into the book (`agents/survey.ts`).
 * `manifests` is made further down, so it is handed over as a getter, read at each sweep.
 */
let sourcesTold: ReturnType<typeof setTimeout> | null = null
const survey = surveyor({
  db,
  book,
  startup,
  get manifests() {
    return manifests
  },
  official,
  mine: () => readMine(myModulesFile()).modules,
  describe: (dir) => describeFolder(dir),
  own,
  doorUrl: (id, url) => agentDoorUrl(id, url),
  /* Where a module runs from, read again beside a sweep, changed: the pages look again, once for a burst. */
  sourcesMoved: () => {
    if (sourcesTold) return
    sourcesTold = setTimeout(() => {
      sourcesTold = null
      /* With the reading itself, as the host's wait sends its news: no page asks for it again (`registryIn`). */
      void because('where a module runs from was read again', async () => {
        const view = await sweep({ kept: true })
        wakes.registryChanged(await pageView(view))
      }).catch(() => wakes.registryChanged())
    }, 250)
  },
  saw: (presences) => {
    /* The retired modules still installed: one Inbox item, put up or taken down. `retired.ts`. */
    offerRetired()
    /* What an update of Kehikot or of a module changed for agents, said once. `agentNews.ts`. */
    tellUpdates(presences)
    /* Whether anything the agent sync cares about moved. It runs only when so. `agentSync.ts`. */
    agentSync.saw(seenOf(presences))
  },
})

/**
 * The sweep (`supervisor/sweep.ts`): one at a time, shared by whoever asks meanwhile, and the last
 * one kept (`seen`) so the reaper never needs one. The first sweep is also when "Keep modules up to
 * date automatically" reads the copies (`BootWindow.firstLook`).
 */
const sweeper = new Sweeper<Swept>({
  survey,
  refresh: () => manifests.refresh(),
  began: (running) => {
    if (boot.waiting) void because('auto-update’s first look', () => boot.firstLook(running))
  },
})

/**
 * `fresh`: every manifest asked again, not read from `manifests` — for a person's press (`Sweeper.sweep`).
 */
function sweep(how: boolean | { kept: true } = false): Promise<Swept> {
  return sweeper.sweep(how)
}

/** A sweep that began at or after `at`: see `sweepAfter.ts`. What a start reads once its module answered. */
function sweepSince(at: number): Promise<Swept> {
  return sweeper.sweepSince(at)
}

/**
 * The programs the host started, and when.
 *
 * The only thing in this process that can name a process. See the essay on
 * `Nursery` in `launch.ts` for why stopping is a lookup in a map this file
 * writes exactly once, and not a rule about ports.
 */
const nursery = new Nursery()

/**
 * Each module's manifest as it was last read, so a sweep asks only the modules whose process may
 * have changed. Forgotten when this host starts or stops one (`run`, `halt`), when a process ends
 * (`ended`), and when the liveness check sees one go, come back or answer from another build
 * (`watch`). See `manifests.ts`.
 */
const manifests = new ManifestCache((registration) => look(registration).then((presence) => strangerNotHeld(presence, registration)))

/**
 * A module started on any port (`anyPort.ts`) whose registration still names the port of the process
 * before, where another program now answers: that program is not holding anything of the module's,
 * which binds wherever it is given. So it is not "reached" for the rules that will not start a
 * module into a taken port. Only when what answered is plainly not the module (`served`) and this
 * host holds no process for it, so a module of its own that is still booting is never started twice.
 */
function strangerNotHeld(presence: Presence, registration: Registration): Presence {
  if (!ADDRESSES || presence.module || !presence.reached || !presence.served || nursery.holds(presence.id)) return presence
  return takesAnyPort(registration.dir) ? { ...presence, reached: false } : presence
}

/** When each module was last on a kehikko somebody had open. */
const idleness = new Idleness()

/* ------------------------------------------------------------------ *
 * Module versions: a container pinned to a tag runs that tag, beside the
 * module's own checkout. See `versions.ts`, `versionRuns.ts` and `pins.ts`.
 * ------------------------------------------------------------------ */

const VERSIONS = versionsDir()
/* A version of a module installed as a bundle is its release's bundle, unpacked under the versions
   directory; a module installed from git is a worktree at the tag, as before. */
const materialiser = new BundleMaterialiser(VERSIONS, new SourceMaterialiser(VERSIONS), async (id, tag, into) => {
  const source = bundles.sourceOf(id)
  if (!source) return { ok: false, why: `${id} is on no module list, so where its releases are is not known.` }
  const staged = await bundles.stage(source, tag, null, undefined, into)
  return staged.ok ? { ok: true, dir: staged.dir } : { ok: false, why: staged.why, ...(staged.none ? { none: true } : {}) }
})
const facts = new FactsStore(VERSIONS)
const tagLister = new TagLister()
/** The version processes this host started, keyed `<module>@<tag>`. Separate from `nursery`, whose keys are module ids. */
const versionNursery = new Nursery()

/* Who calls this host and what it calls, for the record of traffic: the sampler, the caller lookup and
   the door `traffic.read`/`traffic.note` answer (`modules/trafficWiring.ts`). */
const { portListeners, peers, receivedFrom, trafficReading } = trafficWiring({
  traffic,
  port: FRONT.listen,
  front: FRONT.deps,
  pageOrigins: OWN.origins,
  book,
  nursery,
  versionNursery,
  knownName: (id) => knownName(id),
  account,
  github,
  /* Bound below, once the supervisor holds the module host. */
  workers: () => trafficWorkers(workersNow()),
})

/* A container pinned to a tag runs that tag beside the module's checkout, as `versionHosting.ts` runs it. */
const versionRuns = versionRunsFor({
  db,
  versions: VERSIONS,
  materialiser,
  book,
  nursery: versionNursery,
  changed: () => wakes.registryChanged(),
  log: (line) => console.log(line),
})

/* The origins the launch secret is carried to (`launchingFetch`): every registered module's, and every running version's. */
LAUNCH.carryTo(() => [...[...registered.values()].map((one) => one.url), ...versionRuns.all().flatMap((one) => (one.origin ? [one.origin] : []))])

/* Release notes from GitHub, for the app's own version and a module's tags —
   only for repositories this host knows: the app's, the official list's, and
   each registered module's own remote. See `releaseNotes.ts`. */
const remotesByDir = new Map<string, { at: number; repo: string | null }>()
/** Whether a registered module's folder is `repo` (lower case): its list entry, else its remote. */
async function inRepo(registration: Registration & { dir: string }, asked: string): Promise<boolean> {
  /* A copy installed from the person's own list is that entry's repository: a bundle has no remote to read. */
  if (listedIn(asked, entryOf(registration.id))) return true
  let kept = remotesByDir.get(registration.dir)
  if (!kept || Date.now() - kept.at > 60_000) {
    const remote = await remoteOf(registration.dir, runQuietly)
    kept = { at: Date.now(), repo: remote ? githubRepo(remote) : null }
    remotesByDir.set(registration.dir, kept)
  }
  return kept.repo?.toLowerCase() === asked
}
const releaseNotes = releaseNotesDesk({
  gateway: github,
  /* What a module's release says to agents is theirs (protocol 2.61.0): people read the notes without it. */
  shown: (body) => appVersionsIn(withoutForAgents(body), appProtocols.apps()),
  allowed: async (repo) => {
    const asked = repo.toLowerCase()
    if (official.current().some((one) => one.repo.toLowerCase() === asked)) return true
    for (const registration of registered.values()) {
      if (registration.dir && (await inRepo({ ...registration, dir: registration.dir }, asked))) return true
    }
    return false
  },
  /* The lines under an update's row, from an installed copy of the repository that has them (`copyNotes.ts`). */
  local: async (repo, tag) => {
    const asked = repo.toLowerCase()
    for (const registration of registered.values()) {
      if (!registration.dir || !isInstalled(registration.dir) || !(await inRepo({ ...registration, dir: registration.dir }, asked))) continue
      const body = await notesInCopy(registration.dir, tag)
      if (body !== null) return body
    }
    return null
  },
})

/* "You're mentioned in What's new": the releases the page names, read for the
   person's GitHub login and told once each in the Inbox. `whatsNewMentions.ts`. */
const mentions = mentionsDesk({
  inbox,
  login: () => because('who you are on GitHub', () => forgeLogins.login('github', 'github.com')),
  resolve: async (item) => {
    if (item === APP_ITEM) return { repo: APP_REPO, name: 'Kehikot' }
    const registration = registered.get(item)
    if (!registration?.dir || !isInstalled(registration.dir)) return null
    const place = placeOf(registration.id, registration.dir)
    const reading = await readCheckout(place, false).catch(() => null)
    const repo = reading && !('error' in reading) ? reading.release?.repo : null
    return repo ? { repo, name: place.name } : null
  },
  notes: async (repo, tag) => {
    const got = await releaseNotes.release(repo, tag)
    return got.ok ? got.value.body : null
  },
})

const pins = new Pins({
  db,
  runs: versionRuns,
  facts,
  tags: tagLister,
  materialiser,
  runner: runQuietly,
  registration: registrationOf,
  latest: (id) => lastPresences.get(id) ?? null,
  look: (id, origin) => look({ id, url: origin, file: `version of ${id}` }),
  wake: (canvas) => wakes.woke(canvas),
  keep: (project) => keep(db, project),
  released: (repo) => releaseNotes.released(repo),
  /* The releases that carry a bundle, for a module installed as one (it has no git checkout to list tags from). */
  bundled: async (id, fresh) => {
    const registration = await registrationOf(id)
    const source = bundles.sourceOf(id)
    if (!registration?.dir || !isBundle(registration.dir) || !source) return null
    const got = await bundles.bundled(source, fresh)
    return { repo: source.repo, ...got }
  },
  /* The release an installed module's copy runs, and the newest it can. */
  release: async (id) => {
    const registration = await registrationOf(id)
    if (!registration?.dir || !isInstalled(registration.dir)) return null
    /* Asks the remote at most once a minute, through `tagLister`'s cache. */
    const reading = await readCheckout(placeOf(id, registration.dir), true)
    return 'error' in reading ? null : (reading.release ?? null)
  },
})

/**
 * The modules this host has seen say they run agent sessions (`declares.agentSessions`), remembered
 * for the process's life so one that is asleep is still known as one. Never named: read off manifests.
 */
const agentRunners = new Set<string>()
/** The agent modules placed on one kehikko, in the order they are placed. See `src/shared/kehikkoSettings.ts`. */
function agentModulesOfCanvas(canvas: Canvas): string[] {
  for (const presence of lastPresences.values()) if (presence.module && runsAgents(presence.module)) agentRunners.add(presence.id)
  /* And one that has not answered since the host started, when it was one the last time it did. */
  for (const one of restingAgents()) agentRunners.add(one.module)
  return [...new Set(canvas.placements.map((one) => one.i))].filter((id) => agentRunners.has(id))
}
/** What the person calls a module, running or not. */
const personName = (id: string): string => lastPresences.get(id)?.module?.name ?? lastPresences.get(id)?.name ?? knownName(id) ?? nameFromId(id)
/** Whether a module answered as itself at the last look. */
const answering = (id: string): boolean => lastPresences.get(id)?.condition === 'ready' && Boolean(lastPresences.get(id)?.module)
/** The installed agent modules that take a task (`agent.tasks`) and are not answering now. */
const restingAgents = (): { module: string; name: string }[] =>
  [...known(db)].flatMap(([id, one]) => (one.services?.includes(AGENT_TASKS) && registered.has(id) && !answering(id) ? [{ module: id, name: personName(id) }] : []))
function agentModulesOn(project: number, key: string): string[] {
  const canvas = listCanvases(db).find((one) => one.project === project && one.key === key)
  return canvas ? agentModulesOfCanvas(canvas) : []
}
/** What `GET /host/kehikko-settings` answers for one kehikko: its settings, its agent modules, who is primary, and whether to ask. */
function kehikkoSettingsAnswer(canvas: Canvas, project: number) {
  const agents = agentModulesOfCanvas(canvas)
  const settings = readKehikkoSettings(db, project, canvas.key)
  const choices = agents.map((id) => {
    const presence = lastPresences.get(id)
    return { id, name: presence?.module?.name ?? presence?.name ?? knownName(id) ?? nameFromId(id), icon: presence?.icon ?? null }
  })
  const primary = shownPrimary(agents, settings)
  return {
    settings,
    agents: choices,
    primary,
    due: choiceDue(agents, settings),
    /* What the modules on this kehikko are told of its agent (`context.agent`): read off the primary's manifest. */
    agent: agentOnWire(primary, choices, (id) => lastPresences.get(id)?.module ?? null),
  }
}
/* Where a module's introduction is read from when the page asks (`moduleIntros.ts`). The
   repository comes from a list on this side, never from the request. */
const intros = moduleIntros({
  running: (id) => lastPresences.get(id)?.module ?? null,
  dir: (id) => registered.get(id)?.dir ?? null,
  repo: (id) => {
    const listed = official.current().find((one) => one.id === id)
    if (listed) return listed.repo
    const mine = readMine(myModulesFile()).modules.find((one) => one.id === id)
    return mine && (!mine.host || mine.host === 'github.com') ? mine.repo : null
  },
  run: runQuietly,
})
/** Every answering module's manifest, as the last sweep read it. */
const lastManifests = () => [...lastPresences.values()].flatMap((presence) => (presence.module ? [presence.module] : []))
/**
 * The modules that load kehikko-bound skills into the agent sessions they run (protocol 2.21.0,
 * `declares.agentSessions`), by name: where such a skill is routed. See `src/shared/providers.ts`.
 */
const skillLoaderNames = (): string[] => skillLoaders(lastManifests()).map((id) => knownName(id) ?? nameFromId(id))
/**
 * Whether a source's material is an epic's steps (protocol 2.21.0): a module that says it provides
 * them, or Journeys from before 2.21.0, whose old file this host still reads as a provider.
 */
const providesSteps = (source: string): boolean => {
  const manifest = lastPresences.get(source)?.module
  return manifest ? providesHere(manifest).includes('steps') : source === JOURNEYS_MODULE
}

/*
 * A module's settings (protocol 2.15.0), read and changed at the module's own door on a person's
 * press in the page; the module writes. See `moduleSettings.ts`.
 */
const settingsPasses = new Passes()
const settingsModuleOf = (presence: Presence | undefined): SettingsModule | null =>
  presence?.condition === 'ready' && presence.module
    ? { id: presence.id, name: presence.module.name, origin: presence.at, fields: presence.module.declares.settings ?? [] }
    : null
/** Every registered module, and the settings it declared when it is running: each module’s settings window and `module_settings`. */
async function settingsListed() {
  return (await sweep()).presences.map((presence) => ({
    id: presence.id,
    name: presence.module?.name ?? presence.name ?? presence.id,
    icon: presence.icon ?? null,
    ready: presence.condition === 'ready',
    fields: presence.module?.declares.settings ?? [],
  }))
}
const moduleSettings = moduleSettingsDesk({
  passes: settingsPasses,
  moduleOf: async (id) => settingsModuleOf(lastPresences.get(id)) ?? settingsModuleOf((await sweep()).presences.find((one) => one.id === id)),
})

/** The app is stopping this host, and the host is stopping what it started. Nothing is started from here on. */
let going = false

/*
 * The module supervisor and everything around it (`supervisorWiring.ts`): what it believes about each
 * module, the processes, the held app restart, the press path, a module's update, releases, automatic
 * updates, the first moments, the builds and the pass over the installed copies. What is made further
 * down (`ADDRESSES`, `anywayWorld`, `servicesHere`) is reached through functions.
 */
const {
  states,
  starting,
  sleeping,
  stoppedByPerson,
  failures,
  working,
  inHand,
  theirs,
  progress,
  updateCancels,
  staleness,
  processes,
  restartHold,
  moduleInFlight,
  restarts,
  moduleUpdate,
  supervisor,
  standings,
  begin,
  govern,
  startable,
  auto,
  boot,
  builds, buildProblems,
  buildPlace,
  copiesPass,
  halt,
  workerStats,
  workersNow,
} = supervisorWiring({
  db,
  book,
  nursery,
  addresses: () => ADDRESSES,
  startup,
  manifests,
  idleness,
  /* Read when a stop happens, long after the proxy below exists. */
  stopping: (id) => moduleProxy.forget(id),
  /* A restart of a module that runs sessions ends the runs started before it: the watcher looks, and drains what that frees (#790). */
  moduleStarted: (id) => {
    if (holdsShells({ id, holds: lastPresences.get(id)?.module?.holds ?? sweeper.holdsSaid.get(id) })) for (const one of listProjects(db)) if (!one.missing) watching?.watcher.soon(one.id, `${id} started`)
  },
  restartEnv,
  wakes,
  jobSteps,
  openness,
  sweeper,
  sweep,
  sweepSince,
  pageView,
  going: () => going,
  tellInboxes,
  anyway: () => anywayWorld,
  servicesHere: (service, root, kehikko) => servicesHere(service, root, kehikko),
  versionRuns,
  materialiser,
  versions: VERSIONS,
  development,
  bundles,
  follower,
  gitCopyOf,
  spokenName,
  knownName,
  official,
  tellSteppedBack,
})

/*
 * The app going away takes the modules this host started with it.
 *
 * Only for a host the desktop app started (`RESTART_FILE` is how it says so),
 * and only on the signal the app stops it with — quitting, "Restart to
 * update", and the restart this host asks for itself all end in the same
 * `SIGTERM` to this process. The modules are in process groups of their own
 * (`start` spawns them detached), so that signal never reached them: they
 * went on running under the next host, which found them answering, had not
 * started them, and so could neither restart them nor say what code they were
 * on. Stopped here, the next host starts each one itself, on its checkout as
 * it is then.
 *
 * Never a module this host did not start — the nursery holds nothing for one —
 * and never one whose registration says `keep`. A host run from a terminal is
 * not the app, and its modules outlive it as before.
 */
if (RESTART_FILE) {
  const leave = (signal: NodeJS.Signals) => {
    if (going) return
    going = true
    void processes.leave(signal, (id) => registered.get(id)?.keep === true).finally(() => process.exit(0))
  }
  process.on('SIGTERM', () => leave('SIGTERM'))
  process.on('SIGHUP', () => leave('SIGHUP'))
}

/*
 * Writes held back (`server/base/quietWrites.ts`: when a token was last used, a tracker reading, the GitHub
 * answers) are made on `exit`. A stopping signal nothing above handles would end the process without one,
 * so it exits instead: the same end, with what was held written.
 */
for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]] as const) {
  if (process.listenerCount(signal) === 0) process.on(signal, () => process.exit(code))
}

/**
 * A registration rewritten on disk — a module that moved itself off a taken
 * port — is followed at once: the pages are pointed at the new address without
 * waiting for a focus or a reload. See `registryWatch.ts`. And a module started on any port writes its
 * registration as it listens, so every change at once wakes the host's waits to ask (`ManifestCache.nudge`).
 */
watchRegistry(registryDir(), () => {
  void because('a registration changed on disk', async () => {
    try {
      const now = await readRegistrations()
      const known = new Map([...registered].map(([id, registration]) => [id, registration.url]))
      if (!moved(known, new Map(now.registrations.map((registration) => [registration.id, registration.url])))) return
      console.log('kehikko: a registration changed on disk — the host looked again')
      const view = await sweep()
      govern(view.presences)
      wakes.registryChanged()
    } catch {
      /* Nothing found out; the next sweep reads the registry anyway. */
    }
  })
}, SETTLE_MS, (file) => manifests.nudge(file?.endsWith('.json') ? file.slice(0, -'.json'.length) : null))

/**
 * What `/host/modules` answers, from a sweep in hand: the host's words on it (`told`) and what each
 * pinned version is doing. Also what the host's wait for a module it started sends with its news.
 */
/** One watch of how modules answer the host's checks, the door's and the sweep's: one host-wide line when they all go silent. */
const hostChecks = new ProbeWatch((line) => console.log(line))

async function pageView(view: Swept, press = false): Promise<Swept & { pins: Awaited<ReturnType<typeof pins.views>> }> {
  const open = new Set(openness.every())
  pins.recordLatest(open, view.presences)
  /* The pinned versions' manifests are kept as the registered modules' are (`Pins`): this
     answer is read on every look, and every look used to ask every running version. */
  /* Every module silent at once is the host's, said once and on each container (#685, `probeWatch.ts`). */
  const page = hostChecks.view(view.presences, supervisor.told(view))
  const pinned = await pins.views(open, press)
  return {
    ...page,
    presences: page.presences.map((presence) => addressed(presence)),
    pins: pinned.map((pin) => (pin.presence ? { ...pin, presence: addressed(pin.presence, pin.version) } : pin)),
  }
}

/* The reaper and the watch, on one timer: `Supervisor.start`. */
supervisor.start()

/** How long a pressed start waits for an answer before saying it has not come yet. */
const ANSWERS_WITHIN_PRESS_MS = 6_000

/** What `anyway.ts` may know about, and do to, running programs: the nursery, and the proof in `takeover.ts`. */
const anywayWorld: AnywayWorld = {
  ours: (id) => nursery.pidOf(id),
  stopOurs: (id) => halt(id),
  os: systemProcesses,
  answersAs: (url) => answersAs(url),
}

/** Said by the host, ONCE (`sayOnce`: about this computer): a new version did not start and the one before runs again; a held restart goes. */
function tellInboxes(sentence: string): void {
  sayOnce({ inbox, where: () => machineWhere(), changed: (project, rev) => wakes.inboxChanged(project, rev) }, HOST_BY, sentence)
}

/** The modules whose registration says `keep` and that answered the last sweep. */
/**
 * The running modules set to keep running that this host can restart: the ones whose row offers
 * "Restart now". Held by this host, or proven to be the module (`proveListener`, its folder or the
 * generation before it) — a copy somebody runs from their own folder is not, and "Restart now" would
 * only be refused there: that one is `outside`. Asks the system only about kept modules this host does not hold.
 */
async function keptAndRunning(): Promise<{ kept: string[]; outside: string[] }> {
  const presences = sweeper.seen ? ((await sweeper.seen.catch(() => null))?.presences ?? []) : []
  const out: string[] = []
  const outside: string[] = []
  for (const presence of presences) {
    const registration = registered.get(presence.id)
    if (!presence.reached || registration?.keep !== true) continue
    if (nursery.holds(presence.id)) {
      out.push(presence.id)
      continue
    }
    const can = startable(registration)
    const proof = can.ok ? await proveListener(can.run, systemProcesses) : null
    if (!can.ok || proof?.kind !== 'proven') {
      /* Answering as the module, from somewhere this host cannot prove: somebody's own copy. */
      if (presence.module && proof?.kind === 'unproven') outside.push(presence.id)
      continue
    }
    out.push(presence.id)
    /* Proven, and running from the folder an update moved aside: the version before, said as stale
       (`Staleness.leftBehind`), which the row shows with "Restart now". Forgotten at its next start. */
    const pid = can.run.port === null ? null : await systemProcesses.listenerOf(can.run.port).catch(() => null)
    const cwd = pid === null ? null : await systemProcesses.cwdOf(pid)
    const before = generationsOf(can.run.dir)[1]
    if (cwd !== null && before !== undefined && within(cwd, before) && staleness.staleness(presence.id) === null) {
      staleness.leftBehind(presence.id, `${spokenName(presence.id)} still runs the version from before its last update, from ${before}.`)
    }
  }
  return { kept: out, outside }
}

/*
 * The person's agent, kept set up (`agents/setupWiring.ts`): the skills a module offers, the agent
 * sync and what it reads of every module, whose choice it acts on, and the agent Settings.
 */
const { skillDesk, seenOf, settingsProjects, setupDeps, agentTold, agentSync, settingsDesk } = setupWiring({
  db,
  book,
  inbox,
  trackerNotices,
  own,
  ownOrigin,
  hostVersion: HOST_VERSION,
  openness,
  wakes,
  servicesHere: (service, root, kehikko) => servicesHere(service, root, kehikko),
  moduleSettings,
  seen: () => sweeper.seen,
  sweep: () => sweep(),
  govern: (presences) => govern(presences),
  autoTurned: (on) => void auto.turned(on),
  knownName,
  loaders: skillLoaderNames,
  doorUrl: (id, url) => agentDoorUrl(id, url),
})
machineWhere = settingsProjects

const visitsDesk = visitsRoute({ db })

/* Whether the person has a hand in a kehikko's arrangement, for `arrange_modules`. `arranging.ts`. */
const arranging = new Arranging()
/* What the MCP door remembers between calls for its paces (`arrange_modules`, `jump`): one for the life of the host. */
const paces = doorPaces()

const headerDesk = headersDesk({
  hears: (page) => wakes.hears(page),
  send: (order) => wakes.press(order),
  sendAddress: (order) => wakes.address(order),
  sendJump: (order) => wakes.jump(order),
  sendFrame: (order) => wakes.frame(order),
})

/*
 * The Inbox (`inboxWiring.ts`): which modules are not running, the desk the page posts to with the
 * host's own questions it answers, and an agent's clearing of items. What is made further down is
 * reached through functions.
 */
const { moduleQuiet, inboxRoutes, clearing } = inboxWiring({
  db,
  reported: (module, items) => factsCache.reported(module, items as unknown as Record<string, unknown>[]),
  book,
  inbox,
  wakes,
  trackers,
  trackerNotices,
  agentMessages,
  versionRuns,
  treeOffer,
  moduleInFlight,
  sleeping,
  stoppedByPerson,
  failures,
  checkoutCare: () => checkoutCare,
  agentRestarts: () => agentRestarts,
  retiredOffers: () => retiredOffers,
  agentUninstalls: () => agentUninstalls,
})

/*
 * The agents' work (`agentsWiring.ts`): tasks an agent module accepted, waking an agent's module for
 * one, adopting tracker items, a module's call of another module's service, and parent spaces running
 * their sub-spaces. What is made further down is reached through functions.
 */
const { taskReported, wakeAgent, adoption, adoptDesk, agentStarts, runningSaid, serviceCalls, worktreeOnDemand, orchestratorStore, orchestration, planning, orchestratorRoutes, spaceRuns, serviceCallRoutes, refiles, refileRoutes } = agentsWiring({
  db,
  book,
  inbox,
  wakes,
  trackerNotices,
  trackers,
  agentMessages,
  spaceKehikot,
  stepNews,
  spaceCheckouts,
  spaceCheckoutRows,
  stepSpaces,
  idleness,
  sweepSince,
  personName,
  answering,
  restingAgents,
  agentModulesOfCanvas,
  servicesHere: (service, root, kehikko) => servicesHere(service, root, kehikko),
  placeRoutes: () => placeRoutes,
  messageRoutes: () => messageRoutes,
  spaceMap: () => spaceMap,
  watching: () => watching,
  watchedMessages,
  drainSoon,
  restarts: { startedAt: (id) => nursery.startedAt(id), endsSessions: (id) => holdsShells({ id, holds: lastPresences.get(id)?.module?.holds ?? sweeper.holdsSaid.get(id) }) },
  supervisor,
  begin,
  startable,
  theirs,
  stoppedByPerson,
  spokenName,
  knownName,
})
/* What wakes a parent space's conversation, and every space's notes: made once the messages desk is, below. `orchestrator/wiring.ts`. */
let watching: ReturnType<typeof orchestratorWatching> | null = null
/** A start's row moved: a limit may have freed, a run of its tree ended. The watcher looks, and drains the queue; the parents' acts say what came of it again (#721). */
function drainSoon(project: number): void {
  watching?.watcher.soon(project, 'a start moved')
  orchestration.sayInbox(project)
}

const registryMoved = async (): Promise<void> => void (await sweepSince(Date.now()).catch(() => null), wakes.registryChanged())
/* Uninstall, for any module, on a person's press (`/host/uninstall`) or their word (`uninstall_module`): everything
   Kehikot put on this computer for it, its own clean-up run, and a summary in words. See `uninstall.ts`. */
const uninstalling = uninstallDesk({
  db,
  installed: installsDir(),
  versions: versionsDir(),
  logs: logsDir(),
  registry: registryDir(),
  registered: async () => (await readRegistrations()).registrations.map((r) => ({ id: r.id, url: r.url, dir: r.dir })),
  nameOf: (id) => knownName(id) ?? known(db).get(id)?.name ?? nameFromId(id),
  projects: () => listProjects(db).filter((one) => !one.missing).map((one) => ({ id: one.id, name: one.name, path: one.path })),
  busy: (id) => inHand.has(id) || working.has(id),
  /* By its handle, as Stop does; what this host did not start is refused before anything is touched.
     A registration's `keep` does not hold against Uninstall: the person asked for the module to go. */
  stop: async (id) => {
    stoppedByPerson.stop(id)
    starting.delete(id)
    failures.delete(id)
    const registration = registered.get(id) ?? (await readRegistrations()).registrations.find((r) => r.id === id) ?? null
    if (!nursery.holds(id)) return registration && (await look(registration)).reached ? refusedStop(spokenName(id), registration, systemProcesses) : { ok: true }
    halt(id)
    if (registration) await gone(registration.url, WELL_KNOWN)
    return { ok: true }
  },
  stopVersions: (id) => versionRuns.stopModule(id),
  cleanUp: (dir) => {
    const own = buildBun()
    return runCleanUp(dir, own.bun, { ...process.env, ...originEnv(process.env), ...own.env, ...hostEnv() })
  },
  agentModule: (id) => declared(id, 'agents:message'),
  registryChanged: () => registryMoved(),
  /* The host's own entries in the agent for a module no longer registered: removed by the agent sync,
     and what it said is said with the summary. */
  agentTidy: async () => {
    const told: string[] = []
    agentTold.push(told)
    try {
      await agentSync.settle()
    } finally {
      agentTold.splice(agentTold.indexOf(told), 1)
    }
    return told
  },
  forgetInbox: (id) => {
    for (const changed of inbox.forgetAll(id, '')) wakes.inboxChanged(changed.project, changed.rev)
    noticeRoutes.moduleGone(id)
  },
  log: (line) => console.log(line),
})

/* The retired modules still installed: ONE Inbox item, "… are retired and still installed. Uninstall
   them?", answered with one press. See `retired.ts`. */
const retiredOffers = retiredOffer({
  inbox,
  where: settingsProjects,
  changed: (project, rev) => wakes.inboxChanged(project, rev),
  still: async () => (book.lastRegistry ? retiredStill(official.retired(), [...book.lastRegistry], (id) => knownName(id)) : null),
  uninstall: (id) => uninstalling.uninstall(id),
  tell: (line) => {
    /* About this computer: said once, where the offer is (`machineHome`). */
    const project = machineHome(inbox.openIn(RETIRED_INBOX_MODULE, RETIRED_ITEM), settingsProjects())
    if (project === null) return
    const out = inbox.notice(project, RETIRED_INBOX_MODULE, HOST_BY.name, { epic: '', message: line, level: 'done', refs: [] }, undefined, 'normal', 'host')
    wakes.inboxChanged(project, out.rev)
  },
  ...retiredStops((id) => lastPresences.get(id)?.reached ?? null, (id) => registered.get(id), systemProcesses),
})
const agentUninstalls = agentUninstallsDesk({
  db, inbox, where: settingsProjects, registry: registryDir(), registryChanged: registryMoved, changed: (project, rev) => wakes.inboxChanged(project, rev),
  registrations: readRegistrations, nameOf: spokenName, uninstalling, official: (id) => installs.install(id), own: (id) => mine.install(id),
})
offerRetired = () => void retiredOffers.offer().catch(() => undefined)
offerRetired()

/*
 * A conversation's place (protocol 2.4.0): the token a session carries on every
 * Kehikot door's URL, and the asks in the Inbox. See `placeRoutes.ts`.
 */
/*
 * What an update changed for agents (#578): Kehikot's own from FOR_AGENTS.md, a module's from the copy it
 * runs, said once as the host's message to every session of the projects it concerns. `agentNews.ts`.
 */
const hostChangesNow = hostChangesWhenRead()
tellUpdates = (presences) => {
  try {
    lookForNews({
      db,
      host: hostChangesNow,
      modules: () =>
        presences.map((presence) => ({ id: presence.id, name: presence.module?.name ?? presence.name ?? knownName(presence.id) ?? presence.id, ...changesOfCopy(registered.get(presence.id)?.dir) })),
      projects: () => listProjects(db).map((one) => one.id),
      canvases: () => listCanvases(db),
      send: (project, body) => {
        const sent = agentMessages.send(project, { ...UPDATED_FROM, session: '', epic: null, parts: [], kehikko: null }, body, { project: true }, null, { kind: 'report' })
        if (sent.ok) wakes.messagesChanged(project)
        return sent
      },
    })
  } catch (error) {
    console.error(`[kehikko] what an update changed for agents was not said: ${error instanceof Error ? error.message : String(error)}`)
  }
}

const placeRoutes = placeDesk({
  db,
  inDoubt: (one) => agentStarts.inDoubt(one),
  inbox,
  hostUrl: () => own.url,
  doorHeaders: () => LAUNCH.doorHeaders(),
  /* What is kept of each module's door, never a sweep: an agent module waits 1.5 s for this answer (#691, `storedDoors.ts`). */
  doors: async () => storedDoors(db, (await readRegistrations()).registrations, agentDoorUrl),
  /* The last sweep that ended, never one waited for (#691); before the first has ended, not said. */
  modules: async () => {
    const seen = sweeper.seen
    if (!seen) return null
    return (await seen).presences.map((presence) => ({
      id: presence.id,
      name: presence.module?.name ?? presence.name ?? null,
      summary: presence.module?.summary ?? presence.summary,
      /* What it says to agents where it is and where it is not (protocol 2.36.0); absent lines only from the official list. */
      ...(presence.module?.agentSays ? { agentSays: presence.module.agentSays } : {}),
      ...(presence.module?.absentSays ? { absentSays: presence.module.absentSays } : {}),
      /* The shell commands it guards where it is placed (protocol 2.61.0). */
      ...(presence.module?.guards?.length ? { guards: presence.module.guards } : {}),
      official: official.current().some((one) => one.id === presence.id),
      skills: presence.module?.declares.skills ?? [],
      /* What a skill's needs are matched against (protocol 2.21.0). */
      ...(presence.module ? { manifest: presence.module } : {}),
    }))
  },
  /* What the Settings sync keeps installed for every conversation, told to a module that installs skills for its own agent (2.23.0). The last sweep that ended, as `modules`. */
  everywhere: async (asker) => {
    const seen = sweeper.seen
    if (!seen) return null
    const settings = readSettings(db)
    const presences = (await seen).presences
    return everywhereFor(
      asker,
      [
        { id: HOST_ID, origin: ownOrigin, skills: ownSkillDeclarations(), agent: false },
        ...presences.map((presence) => ({
          id: presence.id,
          origin: registered.get(presence.id)?.url ?? '',
          skills: presence.module?.declares.skills ?? [],
          agent: presence.module ? loadsSkillsHere(presence.module) || installsSkills(presence.module) : false,
        })),
      ],
      (module) => automatic(settings, 'skills', module),
    )
  },
  known: () => agentKnowsRead(),
  open: () => {
    const open = openness.open()
    return open.ok ? open.id : null
  },
  changed: (project, rev) => wakes.inboxChanged(project, rev),
  originOf: async (module) => (await readRegistrations()).registrations.find((r) => r.id === module)?.url ?? null,
  /* A session's unread messages, for its notes (protocol 2.41.0). */
  messagesFor: (here, token) => {
    serviceCalls.saw(here, token)
    return messageRoutes.forNotes(here, token)
  },
  /* The project's notice board for a session (protocol 2.114.0); its module is knocked on when the board changes. */
  noticesFor: (here, token, module) => {
    noticeBoard.says(module)
    return noticeRoutes.boardFor(here, token)
  },
})

/*
 * Messages between agent sessions (protocol 2.41.0): sent and read by the
 * module that runs a session, through its server; read whole by the person.
 * See `messageRoutes.ts`.
 */
/* What a sender's message keys became: `send_message` called again after a reset never sends twice (#795). */
const messageKeys = new MessageKeys(db)
const messageRoutes = messageDesk({
  keys: messageKeys,
  db,
  /* Stop of a parent space holds its tree's messages (protocol 2.128.0, `heldMessages.ts`); one to a conversation at the person's decision answers it (#694, `decisionAnswers.ts`). */
  ...decidingDesk(heldMessages(agentMessages, (project, module, session) => orchestration.withheld(project, module, session)), inbox, (project, rev) => wakes.inboxChanged(project, rev)),
  resolve: (token) => placeRoutes.resolve(token, null),
  nameOf: (module) => {
    const presence = lastPresences.get(module)
    return presence?.module?.name ?? presence?.name ?? null
  },
  changed: (project, whom) => {
    wakes.messagesChanged(project)
    /* The modules that deliver to sessions there are knocked on (protocol 2.95.0, `agent.delivery`): only for the sessions a message is for (2.162.0). */
    knocker.knock(project, 'messages', whom)
  },
  hasProject: (project) => projectById(db, project) !== null,
  known: (module) => callers.has(module),
  may: (module, capability) => declared(module, capability),
  granted: (module) => personGrants.granted(module),
  projectIdAt: (root) => listProjects(db).find((one) => one.path === root)?.id ?? null,
  /* Whether a session is in a turn now (#557): the Inbox's latest word on its conversation, the one record of what modules are doing. */
  working: (project, session) => {
    const entry = inbox
      .all(project)
      .filter((one) => one.module === session.module && one.session === session.session && one.closed === null)
      .sort((a, b) => b.entered - a.entered)[0]
    return entry ? entry.state === 'working' : null
  },
})
/* kehikot-polling: allow a message to one session still unshown after UNSHOWN_TELL_MS: its sender hears it once (#965, `decisionAnswers.ts`). Nothing pushes "no tool call happened", so it is looked for on the minute: one indexed query. */
const tellUnshownNow = unshownTeller({ db, messages: agentMessages, inbox, nameOf: spokenName, say: (project, to, body) => messageRoutes.hostSay(project, to, body), changed: (project, rev) => wakes.inboxChanged(project, rev) })
setInterval(() => void because('messages: the unshown told to their senders', async () => tellUnshownNow()).catch(() => undefined), 60_000).unref?.()
/* Telling spaces of a reorganization of the tree: held for the conversation making it until it says it is complete or its turn ends; the page's own edits at once. `orchestrator/reorganize.ts`. */
const reorganizations = new Reorganizations({
  store: orchestratorStore,
  tree: (root) => spaceTree(root),
  liveIn: (project, space) => orchestration.liveIn(project, space),
  /* Folded per conversation in the minute's window, whoever made the edits (#544). */
  say: (project, to, body) => messageRoutes.hostNote(project, to, body),
})
/* Sub-space-driven work (#579): a turn that touched what a sub-space holds is told so, once, in words. `orchestrator/steer.ts`. */
const askConversation = conversationAsker({
  tokens: (project) => (project.uid ? tokensOf(db, project.uid) : []),
  resolve: (token) => placeRoutes.resolve(token, null),
  facts: (one, ms) => factsCache.facts(one, ms),
})
const steer = new Steer({
  projectById: (id) => projectById(db, id),
  find: (project, module, session) => askConversation(project, module, session),
  say: (project, to, body) => void messageRoutes.hostNote(project, to, body),
  refsOf: (root, ids, tree) => refsOf(root, ids, tree),
})
inbox.onTurnEnded = (project, module, session) => {
  void reorganizations.turnEnded(project, module, session)
  void steer.turnEnded(project, module, session)
  /* A Plan sub-spaces request the conversation had read is proposed: its turn ended. */
  planning.turnEnded(project, module, session)
}
tellNews = (project, place, body) => void messageRoutes.hostTell(project, place, body)
const connect = connectWiring({ db, inbox, inboxChanged: (project, rev) => wakes.inboxChanged(project, rev), tell: messageRoutes.hostTell, address: () => `http://127.0.0.1:${server.port}`, starter: { liveIn: (project, space) => orchestration.liveIn(project, space), never: () => readStartsRule(db) === 'never', limits: (project) => orchestratorStore.settings(project), start: (ask) => serviceCalls.byHost({ ...ask, kehikko: null, brief: () => ask.brief }) } })
/* The watch reads a project's messages for every parent of every look, each read parsing every row (#625): kept while
   no message is newer and none was cleared. What it reads of one (its kind, who sent it, from where, when, its thread)
   does not change after it is sent. Shared: never change what this returns. */
const watchMessages = new Map<number, { said: string; all: ReturnType<AgentMessages['all']> }>()
function watchedMessages(project: number): ReturnType<AgentMessages['all']> {
  const said = `${agentMessages.newestId(project)}:${agentMessages.count(project)}`
  const had = watchMessages.get(project)
  if (had && had.said === said) return had.all
  const all = agentMessages.all(project)
  watchMessages.set(project, { said, all })
  return all
}
watching = orchestratorWatching({
  db,
  store: orchestratorStore,
  starts: agentStarts,
  runningSaid,
  orchestration,
  status: (root, epic) => stepStatus.status(root, [epic]),
  facts: (one, ms) => factsCache.facts(one, ms),
  messages: (project) => watchedMessages(project),
  shown: (project, session, id) => agentMessages.shown(project, session, id),
  entries: (project) => inbox.open(project),
  runsAgents: runsAgentsOf(() => servicesHere(AGENT_DELIVERY, null, null)),
  nameOf: spokenName,
  say: (project, to, body) => messageRoutes.hostSay(project, to, body),
  moduleUp: answering,
  wakeModule: async (module) => (await wakeAgent(module, 'a space’s conversation is told of its sub-spaces')).ok,
  resolve: (token) => placeRoutes.resolve(token, null),
  inbox: (project, items) => orchestration.lines(project, items),
  /* Each parent's next up, read as my_place reads it (`chainAt`); async, so a read before the map is made only fails. */
  /* The spaces' states are read once per top-level space per look (`reads`), not once per parent (#611): each read works
     out every space of the project, and a look asked it of every parent, on every move of a live conversation. A chain
     reads only which sub-spaces are done, which depends on nothing else of the space asked. */
  chain: async (project, space, reads) => {
    const states = { states: (root: string, asked?: readonly string[]) => readOnce(reads, `states\n${root}\n${asked?.[0] ?? ''}`, () => spaceMap.states(root, asked)) }
    return chainAt({ spaceLinks: spaceMap, spaceStates: states }, project.path, space)
  },
  projectById: (id) => projectById(db, id),
  rule: () => readStartsRule(db),
  changed: (project) => wakes.mapChanged(project),
  log: (line) => console.info(line),
  /* Questions its sub-spaces meant for the person, while the person lets a parent answer them (`orchestrator/questions.ts`). */
  tokens: (project) => (project.uid ? tokensOf(db, project.uid) : []),
  answered: (project, module, id, entered, text, space) => {
    const done = inbox.answerBySpace(project, module, id, entered, text, space)
    if (done) wakes.inboxChanged(project, done.rev)
    return done !== null
  },
})
/* Its triggers: only what may be its business, a burst looked at once (`watch.ts`). Never a stream of everything to it: the rule is `concernsOf`.
   The Inbox is its business when it turned (`inbox.onTurned`), never when an agent's words alone moved (#548). */
wakes.listen((news) => {
  const said = news as { map?: number; epics?: number; messages?: number; tracker?: number; refreshing?: boolean }
  const project = said.map ?? said.epics ?? said.messages ?? (said.tracker !== undefined && said.refreshing === false ? said.tracker : undefined)
  if (typeof project === 'number') watching?.watcher.soon(project, 'news')
})
watching.watcher.start()
/* Each project's once, a moment apart, after the start's own reads. */
listProjects(db).filter((one) => !one.missing).forEach((one, at) => setTimeout(() => because('inbox: the plans’ open decisions', () => planDecisions.look(one.path)), 5_000 + at * 500).unref?.())

/*
 * A project's notice board (protocol 2.114.0): what agent sessions, modules and the person say is true
 * there now. See `noticeRoutes.ts`.
 */
/* Protocol 2.179.0: what modules pushed of their sessions' moves, read by the board and the checkouts list alike. */
const noticeRoutes = noticeDesk({
  db,
  pushes: factsPushes,
  notices: noticeBoard,
  resolve: (token) => placeRoutes.resolve(token, null),
  nameOf: (module) => {
    const presence = lastPresences.get(module)
    return presence?.module?.name ?? presence?.name ?? null
  },
  known: (module) => callers.has(module),
  quiet: (module) => moduleQuiet.is(module),
  hasProject: (project) => projectById(db, project) !== null,
  projects: () => listProjects(db).map((one) => one.id),
  projectIdAt: (root) => listProjects(db).find((one) => one.path === root)?.id ?? null,
  closedRefs: (project, refs) => {
    const root = projectById(db, project)?.path
    return root ? trackers.closedAmong(root, refs) : []
  },
  branches: async (project, names) => {
    const root = projectById(db, project)?.path
    return root ? branchesThere(root, names) : null
  },
  changed: (project) => noticesChanged(project),
  rev: (project) => inbox.rev(project),
  messages: agentMessages,
  /* A message about a notice was kept (the person's reply, the host's own): as any message. */
  messagesChanged: (project) => {
    wakes.messagesChanged(project)
    knocker.knock(project)
  },
  projectOf: (project) => {
    const at = projectById(db, project)
    return at?.uid && !at.missing ? { uid: at.uid, path: at.path } : null
  },
  muted: (project) => messageRoutes.mutes.has(project, NOTICES_FROM.module),
  /* Who shares what, or which notice may be out of date: pages read it again, and no module is knocked on. */
  looked: (project) => {
    wakes.inboxChanged(project, inbox.touched(project))
    wakes.noticesChanged(project)
  },
  originOf: async (module) => (await readRegistrations()).registrations.find((r) => r.id === module)?.url ?? null,
  baseBranch: (project) => projectById(db, project)?.baseBranch ?? null,
  spelled: (project, ref) => {
    const root = projectById(db, project)?.path
    return root ? trackers.spelled(root, ref) : ref
  },
})
/** The board changed: the proposals the Inbox holds are what the board says, its revision moves, and the modules that say it are knocked on. */
function noticesChanged(project: number): void {
  proposalsSaid(project)
  wakes.inboxChanged(project, inbox.touched(project))
  /* Protocol 2.179.0: the board's own topic, so its readers read it again on this and not on every Inbox revision. */
  wakes.noticesChanged(project)
  knocker.knock(project, 'notices')
}
/** The notices proposed to be kept, as the board says them now. */
function proposalsSaid(project: number): void {
  inbox.report(project, NOTICES_MODULE, NOTICES_BY, noticeRoutes.proposals(project).map(proposalItem), { origin: 'host' })
}
/* What stands in these lists from before the host's own writes were marked (`hostIds.ts`) is said again,
   from what the host itself holds: only then is it the host's word. The other lists say themselves on start. */
for (const [list, say] of [
  [TRACKER_NOTICES_MODULE, (project: number) => void trackerNotices.restateOne(project)],
  [NOTICES_MODULE, proposalsSaid],
  [STARTS_MODULE, (project: number) => serviceCalls.restate(project)],
] as const) {
  for (const project of inbox.unverifiedIn(list)) {
    try {
      say(project)
      wakes.inboxChanged(project, inbox.rev(project))
    } catch (error) {
      console.warn(`kehikko: the Inbox's ${list} of project ${project} could not be said again: ${(error as Error).message}`)
    }
  }
}
noticesOnRead = (project) => noticeRoutes.trackersRead(project)
/* kehikot-polling: allow notices that end by themselves (a ref closed, a branch gone) are settled on the minute; module facts are pushed (protocol 2.179.0), and asked here only of a session that has not pushed, the 10-min safety net, and a WORKING session while a notice names paths, a branch or refs — its module tells a turn's ends, not each file it changes mid-turn, and tellMet tells it the notices its work meets as it works. Bounded to a working session plus such a notice. */
setInterval(() => void because('notices: what ends by itself', () => noticeRoutes.tick()).catch(() => undefined), 60_000).unref?.()

/* The knock on each delivering module after a message is kept (protocol 2.95.0). `doorMessages.ts`. */
const knocker = deliveryKnocker({
  deliverers: () => servicesHere(AGENT_DELIVERY, null, null),
  issuersIn: (project) => {
    const uid = projectById(db, project)?.uid
    return uid ? [...new Set(tokensOf(db, uid).map((one) => one.module))] : []
  },
  pathOf: (project) => projectById(db, project)?.path ?? null,
  originOf: async (module) => (await readRegistrations()).registrations.find((r) => r.id === module)?.url ?? null,
  saysNotices: (module) => noticeBoard.saysBoard(module),
})

/*
 * Who provides a service here (protocol 2.81.0): the modules answering at the
 * last sweep whose manifests say so, and whether each is placed on the kehikko
 * asked about (in the project the call stands in). See `services.ts`.
 */
const servicesHere = (service: string, root: string | null, kehikko: string | null) => {
  const project = root ? listProjects(db).find((one) => one.path === root) : undefined
  const canvas = project && kehikko ? listCanvases(db).find((one) => one.project === project.id && one.key === kehikko) : undefined
  const placedOn = canvas ? (module: string) => Boolean(db.query<{ one: number }, [number, string]>('select 1 as one from placements where canvas = ? and module = ?').get(canvas.id, module)) : null
  const ready = [...lastPresences.values()].flatMap((presence) => (presence.condition === 'ready' && presence.module ? [presence.module] : []))
  return providersOf(service, ready, kehikko ? (placedOn ?? (() => false)) : null)
}

/** Restart the app now for `why`: saved for the next host; a plain restart is this host's to do, an update the page's (it applies it). */
function restartFor(why: RestartWhy, released = false): { ok: true; page: boolean } | { ok: false; why: string } {
  writeRestartReason(db, why)
  if (why.reason === 'app-update') {
    /* Let go by the queue, nobody is waiting on an answer: the page is told, and applies it. Asked
       now, the page applies it on the answer itself. */
    if (released) {
      restartGo = { ...why, at: Date.now() }
      wakes.restartChanged()
    }
    return { ok: true, page: true }
  }
  if (!RESTART_FILE) return { ok: false, why: 'This host was not started by the Kehikot app, so nothing here can restart it. Quit and reopen it yourself.' }
  try {
    writeFileSync(RESTART_FILE, new Date().toISOString())
  } catch (error) {
    return { ok: false, why: `The restart could not be asked for: ${(error as Error).message}` }
  }
  return { ok: true, page: false }
}

/** An app update the queue let go, or this host did when the queue was gone, for the page to apply (it alone can): set until the page reads it. */
let restartGo: (RestartWhy & { at: number }) | null = null

function restartReleased(module: string, params: Parameters<RestartHold['release']>[1]) {
  const said = restartHold.release(module, params)
  if (said.outcome === 'cancelled') wakes.restartChanged()
  if (said.outcome === 'restarting' && said.restart) {
    const went = restartFor(said.restart, true)
    if (!went.ok) return { outcome: 'unknown' as const, why: went.why }
  }
  return { outcome: said.outcome, why: said.why }
}

/** A held restart whose holder is gone goes now, as when it is let go, and why is said in the Inbox: it is there after the restart. */
async function restartHoldOver(): Promise<void> {
  const over = going ? null : await restartHold.check()
  if (!over) return
  const went = restartFor(over.restart, true)
  const said = overSaid(over, went.ok ? null : went.why)
  console.log(`kehikko: ${said}`)
  tellInboxes(said)
  wakes.restartChanged()
}
/* Looked over every HOLD_CHECK_MS only while a restart is held: armed by the news that a hold moved (`restartChanged`), under a slow net. */
const holdClock = armedClock({
  everyMs: HOLD_CHECK_MS,
  safetyMs: HOLD_SAFETY_MS,
  wanted: () => restartHold.holder() !== null,
  tick: () => holdTick(restartHold, () => void because('is the holder of a held restart still there', restartHoldOver).catch(() => undefined)),
})
wakes.listen((news) => {
  if ('restart' in news) holdClock.arm()
})

/*
 * A module's server asking what its page would be told (protocol 2.19.0): the
 * tracker reading for its MCP door, with no page open. Held to the same grant
 * and answered by the page's own `answer`. See `serverAsk.ts`.
 */
/* Protocol 2.179.0: the feed a module's server follows news on (`/host/news`), behind the same pass as a question. */
const newsRoutes = newsDesk({
  ledger: wakes.news,
  known: (id) => callers.has(id),
  vouched: (module, pass) => serverAsk.vouched(module, pass),
  may: declared,
  reread: book.reread,
  projectIdAt: (folder) => {
    const at = projectAt(db, folder)
    if (!at || isReadOnlyRoot(at.path)) return null
    return listProjects(db).find((one) => one.path === at.path)?.id ?? null
  },
})
const serverAsk = serverAskDesk({
  known: (id) => callers.has(id),
  originOf: async (module) => (await readRegistrations()).registrations.find((r) => r.id === module)?.url ?? null,
  may: declared,
  undeclared: (module, method, capability) => console.warn(`[host] ${undeclaredLine(module, method, capability)}`),
  /* A folder nobody picked is not answered for: a module is told of no project there either. */
  projectAt: (folder) => {
    const at = projectAt(db, folder)
    return at && !isReadOnlyRoot(at.path) ? at.path : null
  },
  own: (root) => trackers.own(root),
  answer: (module, method, params, root, asker) =>
    answerCall(module, method, params, {
      knownModule: (id) => callers.has(id),
      keep: () => {},
      root,
      trackers,
      asker: asker ?? null,
      grants: { may: declared, undeclared: () => {} },
      /* The record of traffic (protocol 2.20.0): the Monitor's door reads it, a module's server notes into it. */
      traffic: { door: trafficReading, via: 'server' },
      /* The projects the module keeps its own folder in (protocol 2.76.0): what its server asks at start. */
      mine: (m) => projectsMine(listProjects(db), m),
      /* Who provides a service here (protocol 2.81.0). */
      services: servicesHere,
      /* Whose turn each step is (protocol 2.119.0), worked out on the ask. `stepStatus.ts`. */
      steps: stepStatus,
      /* A step's record (protocol 2.124.0). `stepRecord.ts`. */
      records: stepRecords,
      /* The worktrees this host made for a project's spaces (protocol 2.127.0). `checkoutCare.ts`. */
      checkouts: { list: (root) => checkoutCare.list(root) },
      /* The spaces' map, read (protocol 2.132.0), and its sections edited (2.158.0). `spaceMap.ts`. */
      spaces: spaceAnswers,
      /* Protocol 2.179.0: a module's server says what moved — its material, or a session's place and facts. */
      report: (from, at, epic, facts) => {
        if (facts !== undefined) return void (factsCache.told(from, facts), noticeRoutes.factsTold(from, facts))
        contentWatch.reported(at, from)
        contents.announce(at, from, epic)
      },
    }),
  messages: (module, method, params, root) => messageRoutes.serverAnswer(module, method, params, root ?? null),
  /* The notice board (protocol 2.114.0): a module's own notice, and the board for a session it runs. */
  notices: (module, method, params, root) => {
    if (method === 'notices.read') noticeBoard.says(module)
    return noticeRoutes.serverAnswer(module, method, params, root ?? null)
  },
  /* Where a session is filed (protocol 2.85.0): the records the door reads. */
  placeOf: (root, session) => placeRoutes.placeOfSession(root, session),
  /* What became of a task a module accepted (protocol 2.99.0). */
  tasks: taskReported,
  /* Another module's service, called for a conversation (protocol 2.116.0). */
  calls: (module, params, asked) => serviceCalls.server(module, params, asked),
  /* An agent's edit of the links between spaces, for the conversation a token names (protocol 2.132.0). */
  spaceLink: (params, asked) => spaceMap.fromServer(params, asked),
  /* A restart this host asked a work queue to hold may go, or was cancelled (protocol 2.110.0). */
  restart: (module, params) => restartReleased(module, params),
  /* A module that asked before this host read what it declares: its manifest, read now. */
  reread: book.reread,
})

/**
 * A module's server asking what its page would be told (`serverAsk.ts`), or following news by topic (protocol 2.179.0,
 * `newsRoute.ts`): null for any other path. Both know a module only after a sweep has seen one.
 */
async function moduleServerRoute(request: Request, url: URL): Promise<Response | null> {
  const desk = url.pathname === SERVER_ASK_PATH ? serverAsk : url.pathname.startsWith(NEWS_PATH) ? newsRoutes : null
  if (!desk) return null
  if (!callers.size) await sweep()
  return desk.route(request, url)
}

/*
 * "Restart anyway": the one way a module that is kept is stopped, and only by
 * a person pressing twice in the page. See `anyway.ts`.
 */
const anyway = anywayDesk({
  /* The disk at the press, as `/host/start` reads it. */
  registration: async (id) => (await readRegistrations()).registrations.find((r) => r.id === id) ?? null,
  startable,
  busy: (id) => inHand.has(id) || working.has(id),
  reached: async (registration) => (await look(registration)).reached,
  world: anywayWorld,
  arms: new Arms(),
  /* As long as an update waits for the module it restarted. */
  restart: (id, registration, runnable, armed) => restarts.restart(id, registration, runnable, ANSWERS_WITHIN_UPDATE_MS, { pid: armed }),
  patient: (request) => patient(request),
})

/* "Restart module", in every container's Container menu: the same `restart`, behind a person's press,
   held to the child this host started (`heldOnly`). `restartModule.ts`. */
const restartModuleDoor = restartModuleDesk({
  registration: async (id) => (await readRegistrations()).registrations.find((r) => r.id === id) ?? null,
  startable,
  busy: (id) => inHand.has(id) || working.has(id),
  held: (id) => nursery.holds(id),
  reached: async (registration) => (await look(registration)).reached,
  restart: (id, registration, runnable, within) => {
    /* A person's press on Restart starts it again, so it is no longer stopped. */
    stoppedByPerson.pressed(id)
    return restarts.restart(id, registration, runnable, within, undefined, true)
  },
  patient: (request) => patient(request),
})

/* An agent's restart of a module (`restart_module`): made through the same `run`, or asked of the person in the
   Inbox, and marked on its containers. `agentRestarts.ts`; the rules are `src/shared/agentRestart.ts`. */
async function builtOf(id: string): Promise<Built> {
  const dir = registered.get(id)?.dir
  const commit = dir ? await runQuiet(['git', '-C', dir, 'rev-parse', '--short', 'HEAD']) : null
  return { version: lastPresences.get(id)?.module?.version ?? null, commit: commit?.trim() || null }
}
const agentRestarts = new AgentRestarts({
  record: agentReloads,
  inbox,
  nameOf: (module) => spokenName(module),
  restart: async (module): Promise<RestartOutcome> => {
    const before = await builtOf(module)
    const began = performance.now()
    const out = await restartModuleDoor.run(module)
    const ms = Math.round(performance.now() - began)
    if (!out.body.ok) return { ok: false, why: out.body.why, detail: out.body.detail ?? [], ms, before }
    return { ok: true, ms, before, after: await builtOf(module) }
  },
  containers: (module) => listCanvases(db).filter((one) => one.placements.some((p) => p.i === module && !p.version)).map((one) => `kehikko ${one.id} (${one.name})`),
  say: (project, to, body) => messageRoutes.hostSay(project, to, body),
  changed: (project, rev) => wakes.inboxChanged(project, rev),
  marksChanged: () => wakes.agentRestartsChanged(),
})
/* What outlived a restart of the host is said again. */
agentRestarts.restate()
/* A conversation waiting for a change's CI (`watch` with about.ref, Jalez/kehikko#567): judged each minute, woken by the host's word. */
const refWatches = new RefWatches({ db, trackers: () => trackers, projectById: (id) => projectById(db, id), say: (project, to, body) => messageRoutes.hostSay(project, to, body) })
setInterval(() => because('ref watches: on their minute', () => refWatches.tick().catch(() => {})), REF_WATCH.EVERY_MS).unref?.()
/** Whether a module is this host's to restart (`restartModuleDesk().refusal`, the press's own judgment), and whether the person stopped it. */
async function restartOurs(id: string): Promise<{ notOurs: string | null; stopped: boolean }> {
  return { notOurs: (await restartModuleDoor.refusal(id))?.replace(/\.$/, '') ?? null, stopped: stoppedByPerson.has(id) }
}

/* "Stop", in the modules menu: the held child, by its handle, as Restart stops it; remembered until a press on Start. `stopModule.ts`. */
const stopModuleDoor = stopModuleDesk({
  registration: async (id) => (await readRegistrations()).registrations.find((r) => r.id === id) ?? null,
  busy: (id) => inHand.has(id) || working.has(id),
  held: (id) => nursery.holds(id),
  reached: async (registration) => (await look(registration)).reached,
  stop: async (id, registration) => {
    stoppedByPerson.stop(id)
    starting.delete(id)
    failures.delete(id)
    const was = halt(id)
    if (was === 'stopped') {
      console.log(`kehikko: stopped ${id} — a person pressed Stop; it stays stopped until they press Start`)
      await gone(registration.url, WELL_KNOWN)
    }
    void sweep()
      .then((view) => govern(view.presences))
      .catch(() => null)
      .finally(() => wakes.registryChanged())
  },
})

/** The host's own checkout: nothing here can restart this process, so it only says whether it must be. */
async function updateHost(place: Place, signal: AbortSignal, phase: Phase): Promise<unknown> {
  const done = await update(place, signal, { merged: () => phase('applying'), installing: () => phase('installing') })
  if (!done.ok) return { error: done.why }
  return { done: { ...done, restart: hostNeedsRestart(done.changed) ? 'host' : null, module: null } }
}

/**
 * Where the page is, which is not here.
 *
 * This server answers `/host/*` and nothing else. Vite serves the page, on its
 * own port, proxying `/host` back here — see `run.sh` for why, and for the
 * afternoon that taught us. Anything else arriving at this port is somebody
 * pointing a browser at the API rather than at the canvas, so it is told where
 * the canvas is rather than given a blank page or a 404 that reads like the
 * host is broken.
 */
function elsewhere(): Response {
  if (BUNDLED) {
    return new Response('There is nothing at this address.\n', {
      status: 404,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    })
  }
  return new Response(
    `This is the host's API and not its page. The canvas is on port ${PORT + 1}.\n` +
      'Both are started by ./run.sh — this one answers /host/modules and /host/call.\n',
    { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } },
  )
}

/*
 * Modules at stable addresses on this host (`moduleProxy.ts`, `src/shared/moduleAddress.ts`): a
 * frame's at `<label>.kehikot.localhost:<port>`, a program's at `/m/<id>/…`, and a pinned
 * version's at `at--<tag>.<label>…` and `/m/<id>@<tag>/…`. ON unless `KEHIKOT_MODULE_ADDRESSES=0`
 * (`moduleAddresses.ts`): agents' doors are written on the program's address, and the page frames
 * modules on theirs once its self-check reached this host there (`src/host/addressCheck.ts`).
 * With it off, every address is a module's own origin, as before.
 */
const ADDRESSES = addressesOn(process.env)
/** What this host answers on the self-check path under any frame name: this start's, and no other host's. */
const ADDRESS_CHECK = crypto.randomUUID()
const moduleProxy = new ModuleProxy({
  fetch: LAUNCH.relayingFetch,
  port: PORT,
  check: ADDRESS_CHECK,
  watch: hostChecks,
  async target(wanted, fresh) {
    if (wanted.version) {
      const tag = wanted.version
      const instance = versionRuns.all().find((one) => one.id === wanted.id && one.state === 'running' && one.origin && sameVersion(tag, one.tag))
      return instance?.origin ? { origin: instance.origin, token: versionNursery.tokenOf(instance.key) } : null
    }
    const registration = fresh ? ((await readRegistrations()).registrations.find((r) => r.id === wanted.id) ?? null) : await registrationOf(wanted.id)
    if (!registration) return null
    let origin: string
    try {
      origin = new URL(registration.url).origin
    } catch {
      return null
    }
    return { origin, token: nursery.tokenOf(wanted.id) }
  },
  /* An agent's request at a module's MCP door is held while this host brings the module up: a
     start, a restart or an update it is running, or somebody else's restart it gives time to. */
  starting: (id) => supervisor.isStarting(id, Date.now()) || theirs.has(id),
  /* Nothing answers at the door and nothing is bringing it up: one this host can start is started for
     the request (held until it answers); one the person stopped is refused in words. See `doorWake`. */
  wake: doorWaking({
    registered,
    registrationOf,
    personStopped: (id) => stoppedByPerson.has(id),
    failure: (id) => failures.get(id),
    startable,
    name: (id) => lastPresences.get(id)?.module?.name ?? lastPresences.get(id)?.name ?? knownName(id) ?? nameFromId(id),
    begin,
    isStarting: (id) => supervisor.isStarting(id, Date.now()),
  }),
  /* An agent using a module's tools keeps it from the idle stop, as an open kehikko does, for as long as its request is open. */
  using: (id) => idleness.began(id),
  /* A caller-step tool is listed through the door only to a conversation started for a step (protocol 2.124.0): the host's own record says. */
  callerPlace: async (token) => {
    if (!token) return null
    const here = (await placeRoutes.resolve(token, null).catch(() => ({ here: null }))).here
    if (here?.via !== 'token') return null
    /* Protocol 2.126.0: a caller that only reads, and its draft, from the same record. */
    const prepared = prepareOfToken(db, here)
    return { step: placeStepOf(db, here)?.step ?? null, startedIn: startedInOf(db, here), ...(prepared ? { prepare: true, draft: prepared.draft } : {}) }
  },
  preparing: () => anyPreparing(db),
  ownHeaders: () => LAUNCH.doorHeaders(), httpDoor: (id) => lastPresences.get(id)?.module?.mcp?.transport !== 'sse', // agents' door streams end here (doorStreams.ts)
})

/**
 * A module's door as an agent is given it (agentSync, the session's doors, `/host/agent`): on
 * the module's program address while the addresses are on, so an agent's entry outlives a port
 * change; its own origin otherwise.
 */
function agentDoorUrl(id: string, url: string): string {
  return ADDRESSES ? (stableDoorUrl(id, url, PORT) ?? url) : url
}

/** A framed module with its frame address, when it has one and the addresses are on (the page decides whether to use it; its code is asked at `POST /host/frame-code`). */
function addressed<T extends { id: string; module?: FramedModule }>(presence: T, tag?: string): T {
  if (!ADDRESSES || !presence.module) return presence
  const address = frameOriginFor(presence.id, PORT, tag)
  return address ? { ...presence, module: { ...presence.module, address } } : presence
}

/** A request for a module at one of its stable addresses (`ModuleProxy.handle`), or null: not one, or the addresses are off. */
async function forModule(request: Request, srv: Upgrader): Promise<Response | 'upgraded' | null> {
  if (!ADDRESSES) return null
  return moduleProxy.handle(request, srv, OWN.hosts, patient)
}

/** Every listener this host has: 127.0.0.1, and `::1` when the module addresses are on. */
const listeners: Array<{ timeout(request: Request, seconds: number): void }> = []

/** No idle timeout for this request, on whichever listener it arrived. */
function patient(request: Request): void {
  for (const one of listeners) {
    try {
      one.timeout(request, 0)
    } catch {
      /* Not this listener's request. */
    }
  }
}

/* The page's routes, desk by desk (`routes.ts`): each declares its methods and paths, and which are the page's alone. */
/* "Record performance": a window of the host's CPU profile, stalls and traffic, saved in the logs folder (`perfRecorder.ts`). */
const perfRoutes = perfDesk({
  recorder: perfRecorder,
  origins: OWN.origins,
  patient,
  reveal: (dir) => {
    try {
      Bun.spawn(process.platform === 'darwin' ? ['open', '-R', dir] : ['xdg-open', dir], { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' })
      return true
    } catch {
      return false
    }
  },
})
/* The host's logs and self-checks, and the performance recording beside them: one desk to `answerRequest`. */
const logRoutes = desks(
  logDesk({
    addresses: ADDRESSES,
    addressCheck: ADDRESS_CHECK,
    pageLog,
    origins: OWN.origins,
    diagnosticFacts,
  }),
  perfRoutes,
)
const trackerRoutes = trackerDesk({
  trackers,
  projectById: (id) => projectById(db, id),
  startup,
})
const updateRoutes = updateDesk({
  updatePlaces,
  placeOf,
  official,
  feed,
  appProtocols,
  auto,
  judgeStaleness: moduleUpdate.judgeStaleness,
  restartable: RESTART_FILE !== null,
  progress,
  staleness,
  updatePreviews: moduleUpdate.updatePreviews,
  pinned: () => pinSummary(listCanvases(db)),
  keptAndRunning,
  holds: () => [...registered.keys()].filter((id) => holdsShells({ id, holds: sweeper.holdsSaid.get(id) })),
  builds: buildProblems,
  registrationOf,
  isInstalled,
  buildOf: copiesPass.buildOf,
  jobSteps,
  updateCancels,
  patient,
  updateHost,
  updateModule: moduleUpdate.updateModule,
})
const canvasRoutes = canvasDesk({ db, official })
const kehikkoRoutes = kehikkoDesk({ db, wakes, agentModulesOfCanvas, kehikkoSettingsAnswer, spaceKehikot })
const projectRoutes = projectDesk({
  db,
  wakes,
  trackers: {
    forget: (root) => {
      trackers.forget(root)
      nudges.forget(root)
    },
  },
  followMoved,
  watchOpenProjects,
})
const spaceRoutes = spaceDesk({ db, wakes, listEpics, spacesEdited })
/* Deleted spaces: the list, the preview of what is filed under a space, Restore and Delete permanently. `spaceLifecycle.ts`. */
const spaceLifeRoutes = spaceLifeDesk({ ...previewDeps, projectById: (id) => projectById(db, id), edited: (project, edit) => spacesEdited(project, edit) })
/* Finish and Reopen (`checkoutCare.ts`), then deleted spaces: the routes of a space's lifecycle, asked in that order. */
const lifecycleRoutes = { route: async (request: Request, url: URL) => (await checkoutCare.route(request, url)) ?? spaceLifeRoutes.route(request, url) }
const parentRoutes = { route: async (request: Request, url: URL) => (await orchestratorRoutes.route(request, url)) ?? refileRoutes.route(request, url) }
/* Which agent modules' conversation view the page can frame (a draft's conversation, `DraftConversation.tsx`). */
const agentViewRoutes = agentViewsDesk(() => agentViews([...lastPresences.values()].flatMap((presence) => (presence.condition === 'ready' && presence.module ? [presence.module] : []))))
/* What the spaces' states are worked out from (protocol 2.121.0): on each read, from what the host holds. `spaceStates.ts`. */
const spaceSources = {
  db,
  entries: (project: number) => inbox.open(project),
  turns: (root: string, epic: string) => stepStatus.status(root, [epic]),
  nameOf: spokenName,
  mapChanged: (project: number) => wakes.mapChanged(project),
  /* Parent spaces' open watches, by the space each names. */
  watched: (project: number) => {
    const uid = projectById(db, project)?.uid ?? null
    const out = new Map<string, number>()
    for (const one of orchestratorStore.all(project).flatMap((row) => orchestratorStore.openWatches(row.id))) {
      const about = one.about
      const key = 'space' in about ? nodeKey(about.space) : nodeKey((uid ? stepSpaces.get(uid, about.step) : null) ?? []) || ghostKey(about.step.epic, about.step.module, about.step.id)
      out.set(key, (out.get(key) ?? 0) + 1)
    }
    return out
  },
  /* The parent spaces and whether each runs its sub-spaces: the person's switch (protocol 2.128.0). */
  parents: (project: number) => {
    const at = projectById(db, project)
    return at ? orchestration.marks(at) : new Map<string, ParentMark>()
  },
}
/*
 * The spaces' map for a module (protocol 2.132.0): the same sources, the links file's one writer, the door's link pace
 * (`paces.links`), and the parent spaces' switch. Read through `/host/call` and `/host/server-ask`; the person's edits on
 * `/host/spaces/edit` (page only), an agent's through a module's server for its conversation. `spaceMap.ts`.
 */
const spaceMap = new SpaceMap({
  ...spaceSources,
  rootParent: (project) => {
    const row = orchestratorStore.find(project.id, [])
    return row?.off ? 'off' : row?.stoppedAt != null ? 'stopped' : spaceTreeView(project.path).length ? 'on' : null
  },
  setOff: (project, space, off) => orchestration.setOff(project, space, off),
  paces: paces.links,
  resolve: (token) => placeRoutes.resolve(token, null),
  /* Protocol 2.138.0: the loose steps' turns of the space `spaces.states` is asked about, at any depth. */
  spaceTurns: (root, space) => stepStatus.status(root, space),
  /* A run of a stopped parent's tree acts on nothing; a parent's own link below it is logged, with Take back. */
  parentRefusal: (here) => orchestration.editRefusal(here),
  linkedBy: (here, link) => orchestration.linkedBy(here, link),
})
/* What a page and a module's server ask of the spaces: the map, read, and one edit of a space's sections (protocol 2.158.0) or summary
   (2.159.0); the runs spaces started (2.161.0, `spaceRuns.ts`), and the person's cancel of a waiting start on their press. */
const spaceAnswers = { tree: (root: string) => spaceMap.tree(root), links: (root: string) => spaceMap.links(root), states: (root: string, space?: readonly string[]) => spaceMap.states(root, space), sections: spacesSections, describe: spacesDescribeAt((root) => spaceMap.projectAt(root), spacesEdited), runs: (root: string, space?: readonly string[]) => spaceRuns.read(root, space), runsEverywhere: (root: string | null) => spaceRuns.everywhere(root) }
const spaceMapRoutes = spaceMapDesk({ map: spaceMap, unqueue: (project, params) => spaceRuns.unqueue(project, params), known: (id) => callers.has(id), may: declared, projectOf: (id) => projectById(db, id) })
/* What a module reading the spaces' map follows (`CONTENT_SPACES`), told at most once a second per project when what it is read
   from moved: a link or a parent (`map`), the tree (`epics`), which conversations are open where (`onTurned`), the steps' turns. */
const spacesNews = new StepNews((root, source, epic) => void contents.announce(root, source, epic), Date.now, CONTENT_SPACES)
/* Protocol 2.168.0: what a reader of every project's runs (`spaces.runs { everywhere: true }`) follows, `CONTENT_SPACES_EVERYWHERE`:
   moved in EVERY project's content whenever any project's runs move, so it is heard whichever project the reader stands in.
   At most once a second per project, as every topic; in memory only. */
const everywhereNews = new StepNews((root, source, epic) => void contents.announce(root, source, epic), Date.now, CONTENT_SPACES_EVERYWHERE)
/** A project's spaces moved: its own news, and every project's machine-wide one when that project's runs moved (`spacesMoved.ts`). */
const spacesMoved = spacesMovedBy({
  spaces: (root) => spacesNews.moved(root, null),
  everywhere: (root) => everywhereNews.moved(root, null),
  projects: () => listProjects(db).filter((one) => !one.missing).map((one) => one.path),
  runs: (root) => spaceRuns.read(root),
})
/* What a module reading `messages.mine` follows (`CONTENT_MESSAGES`, protocol 2.146.0): told wherever a message's writer tells the
   page (`wakes.messagesChanged`), at most once a second per project. In memory only, like every topic: nothing is written per event. */
const messagesNews = new StepNews((root, source, epic) => void contents.announce(root, source, epic), Date.now, CONTENT_MESSAGES)
/* The page's parents view (`reads` of `parents`): told only when what it reads moved (`ParentsNews`, `orchestrator/routes.ts`). */
const parentsNews = new ParentsNews(
  (project) => {
    const at = projectById(db, project)
    return at && !at.missing ? parentsViewOf(orchestration, planning, at) : null
  },
  (project) => wakes.readsChanged(project, 'parents'),
)
/* A turn of the Inbox, more than an agent's words: the parents' view, the spaces' map and, where a conversation was started for a
   step (whose facts the turn is read from), the steps' turns (protocol 2.119.0) are read from it. */
inbox.onTurned = (project) => {
  parentsNews.moved(project)
  watching?.watcher.soon(project, 'inbox')
  const root = projectById(db, project)?.path
  if (root) spacesMoved(root)
  /* Told only where whose turn a step is moved: `recheck` works it out again, and `status` compares (PERFORMANCE). */
  if (root && hasStepRuns(db, project)) void stepStatus.recheck(root)
}
wakes.listen((news) => {
  const said = news as { map?: number; epics?: number; messages?: number }
  const rootOf = (project: number | undefined) => (typeof project === 'number' ? projectById(db, project)?.path : undefined)
  if (typeof said.epics === 'number') parentsNews.moved(said.epics)
  /* Protocol 2.179.0: the page reads the parents' view on its own news only, so a change of the spaces works it out here. */
  if (typeof said.map === 'number') parentsNews.moved(said.map)
  const root = rootOf(said.map ?? said.epics)
  if (root) spacesMoved(root)
  const messagesRoot = rootOf(said.messages)
  if (messagesRoot) messagesNews.moved(messagesRoot, null)
})
const spaceCheckoutRoutes = spaceCheckoutDesk({ checkouts: spaceCheckouts, patient })
/* The module that keeps worktrees, asked as this host to remove one on the person's press (protocol 2.127.0). */
const keeperDeps = {
  providers: (service: string, root: string | null) => servicesHere(service, root, null),
  originOf: async (module: string) => (await readRegistrations()).registrations.find((r) => r.id === module)?.url ?? null,
}
/* Finish and Reopen on a space, the worktrees this host made (`checkouts.list`), and the Inbox line of quiet work. `checkoutCare.ts`. */
const checkoutCare = checkoutCareDesk({
  db,
  finished: finishedSpaces,
  rows: spaceCheckoutRows,
  projectById: (id) => projectById(db, id),
  projects: () => listProjects(db),
  mainOf: async (root, repository) => {
    const found = await repositoryOf(root, repository).catch(() => null)
    return found?.ok ? found.repository.main : null
  },
  trackers,
  /* What finishing reads a space's worktrees from, and removes the safe ones with (issue #611). `finishWorktrees.ts`. */
  worktreesOf: (project) => checkoutRoutes.factsOf(project, FINISH_SESSIONS_MS),
  clearing: (root) => ({ git: runOwnGit, pull: pullOf(runQuietly, () => trackers.rowsHeld(root)) }),
  keeper: keeperDeps,
  remake: async (project, space, repository) => {
    const made = await spaceCheckouts.spaceCheckout(project, space, { repository, by: 'person', beyond: true })
    return made.outcome === 'declined' ? { ok: false, why: made.why } : { ok: true, folder: made.checkout.folder }
  },
  inbox,
  changed: (project, rev) => wakes.inboxChanged(project, rev),
  news: (project) => wakes.epicsChanged(project),
  log: (line) => console.log(line),
})
/* A worktree whose pull request merged goes when the reading that says so lands (`clearMerged.ts`). */
const mergedWorktrees = new MergedWorktrees({
  projectById: (id) => projectById(db, id),
  worktreesOf: (project) => checkoutRoutes.factsOf(project, FINISH_SESSIONS_MS),
  clearing: (root) => ({ git: runOwnGit, pull: pullOf(runQuietly, () => trackers.rowsHeld(root)) }),
  removed: (project) => checkoutCare.sweepProject(project),
  log: (line) => console.log(line),
})
mergedOnRead = (project) => void mergedWorktrees.clear(project).catch(() => {})
/* The quiet folders, looked at on start and every six hours. */
setTimeout(() => checkoutCare.sweep(), 60_000).unref?.()
setInterval(() => checkoutCare.sweep(), 6 * 60 * 60_000).unref?.()
/* Once on start: where finished spaces still have worktrees, the Inbox offers to remove the merged ones. Removes nothing itself. */
setTimeout(() => void checkoutCare.offerTidyAll(), 90_000).unref?.()
/* Each space's own checkout and the project's other ones: read each time, kept nowhere. `trackers/checkouts.ts`. */
const workingIn = workOf({
  db,
  pushes: factsPushes,
  projectOf: (project) => {
    const at = projectById(db, project)
    return at?.uid && !at.missing ? { uid: at.uid, path: at.path } : null
  },
  asksOf: (module) => callers.has(module) && noticeBoard.saysBoard(module),
  originOf: async (module) => (await readRegistrations()).registrations.find((r) => r.id === module)?.url ?? null,
  now: Date.now,
})
/* Passes for the person's own presses of a module's run (`page/pressPasses.ts`). */
const pressPassRoutes = pressPassDesk(new PressPasses())
const checkoutRoutes = checkoutDesk({
  db,
  worktrees: new Worktrees(),
  owned: (project) => spaceCheckouts.ownedIn(project),
  trackers,
  run: spawnRunner,
  sessions: async (project) => (await workingIn(project)).map((one) => ({ ...one, space: one.space && keyOf(one.space) })),
})
/* Asked as one, so the request's road gains no turn (`desks`). */
const checkoutAndPressRoutes = desks(checkoutRoutes, pressPassRoutes)
const moduleRoutes = moduleDesk({
  startup,
  sweep,
  govern,
  pageView,
  pins,
  startable,
  stoppedByPerson,
  startOnce: (id, registration, runnable, within) => restarts.startOnce(id, registration, runnable, within),
  answersWithinPressMs: ANSWERS_WITHIN_PRESS_MS,
  frameCode: (id) => LAUNCH.frameCode(id),
})
const callRoutes = callDesk({
  patient,
  /* Protocol 2.179.0: a module's page said one of its sessions' place or facts moved. */
  factsTold: (module, token) => noticeRoutes.factsTold(module, token),
  db,
  callers,
  sweep,
  declared,
  messageRoutes,
  wakes,
  trackers,
  contentWatch,
  contents,
  partsSet,
  spacesCreate,
  trafficReading,
  servicesHere,
  steps: stepStatus,
  records: stepRecords,
  spaces: spaceAnswers,
})
/* A step's own page in the canvas (protocol 2.124.0): its record, the sections the modules contribute, its links read. `stepRecord.ts`. */
const stepPageRoutes = stepPageDesk({
  records: stepRecords,
  rootOf: (project) => {
    const at = projectById(db, project)
    return at && !at.missing ? at.path : null
  },
  stepsOf: (root, epic) => {
    const dir = epicsIn(root)
    const said = dir ? readStepsAnswer(dir, epic) : null
    if (said === null) return null
    return Array.isArray(said.steps) ? (said.steps as StatusStep[]) : []
  },
  modules: () => lastManifests(),
  /* Through the tracker reading, held to the project's own sources: a ref a module names is never a reason to read another repository. */
  links: async (root, refs) => {
    const reading = trackers.get(root, { refs: [...refs] }, 'summary', { by: 'server', own: await trackers.own(root) })
    const out: Record<string, { title: string; state: string }> = {}
    if ('refused' in reading) return out
    for (const row of reading.rows ?? []) out[row.ref] = { title: row.title, state: row.state }
    return out
  },
})
const personRoutes = personDesk({ db, intros, installedCopies, follower, progress, mentions, wakes })
const settingsRoutes = settingsRouteDesk({ db, storage, settingsListed, moduleSettings, personGrants, setupDeps, agentSync })
const developmentRoutes = developmentRouteDesk({
  uninstalling,
  development,
  /* To the Trash only through the module that keeps worktrees (protocol 2.127.0): this host moves nothing. */
  trash: async (dir) => {
    const done = await askKeeper(keeperDeps, null, { why: 'unused', folder: dir })
    return done.outcome === 'removed' ? { ok: true } : { ok: false, why: done.outcome === 'gone' ? 'it is not there any more' : done.why }
  },
})
/** The port each request in hand came from, for the process at its other end (`mcpDoor`'s `caller`). */
const clientPorts = new WeakMap<Request, number>()

/** What an agent's `reload_container` is judged by, of one module, now: see `ReloadFacts` in `src/shared/frameReload.ts`. */
async function reloadSeen(id: string): Promise<ReloadSeen> {
  const presence = (await sweep()).presences.find((one) => one.id === id) ?? null
  return {
    name: presence?.name ?? spokenName(id),
    runsAgents: servicesHere(AGENT_DELIVERY, null, null).some((one) => one.module === id),
    answers: presence?.reached === true && presence.condition === 'ready',
    busy: inHand.has(id) || working.has(id),
    restarting: restartHold.state() !== null,
    holds: holdsShells({ id, holds: presence?.module?.holds ?? sweeper.holdsSaid.get(id) }),
    programs: await programsOf(id),
  }
}

/** The programs a module's server is running now, by name; null when its process could not be found or read. */
async function programsOf(id: string): Promise<string[] | null> {
  /* A Worker's pid is the module host's, which runs every shared module: its programs are not this one's. */
  if (nursery.shares(id)) return null
  const held = nursery.pidOf(id)
  const port = portOfUrl(registered.get(id)?.url ?? '')
  const pid = held ?? (port === null ? null : ((await portListeners.read().catch(() => null))?.get(port) ?? null))
  if (pid === null) return null
  const listed = await runQuiet(['ps', '-A', '-o', 'pid=,ppid=,pgid=,ucomm='])
  const under = listed === null ? null : programsUnder(parsePs(listed), pid, held !== null)
  return under === null ? null : under.map((one) => exeName(one.name) || 'a program')
}

/*
 * What the host's own door is handed for one call (`mcpRoutes.ts`, `mcp.ts`): this host's state,
 * and the place the call is in — the token on the URL, or the binding of its MCP session.
 */
/* Module doors connected after a conversation started, relayed through this door until it restarts (`lateDoors.ts`, #773). */
const lateDoors = new LateDoors(db)

async function mcpDoor(request: Request, url: URL, body: Record<string, unknown>, session: string | null): Promise<McpDoor> {
  return {
    db,
    ...(await (async () => {
      /* A tool call from a connection with no place settles it in one, with nobody asked (`settle` in placeRoutes.ts). */
      /* The conversation's key: on the URL, or passed once as `placeToken` and bound to this connection (protocol 2.95.0, `doorToken`). */
      const args = body.method === 'tools/call' ? (body.params as { arguments?: unknown } | undefined)?.arguments : undefined
      const token = doorToken(db, url.searchParams.get(PLACE_PARAM), session, args)
      /* A list needs the place only to know whether its conversation only reads: never a module asked for it otherwise (#801). */
      const listing = body.method === 'tools/list' && !anyPreparing(db)
      const { here, unrecorded, settled } = listing ? { here: null, unrecorded: null, settled: false } : await placeRoutes.resolve(token, session, body.method === 'tools/call')
      /* Who is asking, for the record of traffic: a session its place token names is that module's, in that place. */
      const place = here ? placeSaid(here) : null
      if (here?.via === 'token' && here.module) {
        tag(request, { by: here.module, via: 'process', caller: { kind: 'session', name: `${receivedFrom.nameOf!(here.module)} session${place ? ` on ${place}` : ''}`.slice(0, LIMITS.TRAFFIC_CALLER), how: 'token', ...(place ? { place } : {}) } })
      } else if (place) tag(request, { place })
      /* Protocol 2.126.0: a conversation that only reads, as this host recorded its start. */
      const readsOnly = here?.via === 'token' && anyPreparing(db) && prepareOfToken(db, here) !== null
      return { here, unrecorded, settled: settled === true, readsOnly, placeToken: token }
    })()),
    session: session && /^[A-Za-z0-9_-]{16,64}$/.test(session) ? session : null,
    places: placeRoutes.places,
    late: lateDoors,
    messaging: {
      keys: messageKeys,
      serverAnswer: (module, method, params, into) => messageRoutes.serverAnswer(module, method, params, null, into ?? null),
      deliverers: () => servicesHere(AGENT_DELIVERY, null, null),
      outside: messageRoutes.outside,
      reach: messageRoutes.reach,
    },
    notices: { desk: noticeRoutes.door, deliverers: () => servicesHere(AGENT_DELIVERY, null, null) },
    which: () => openness.open(),
    watched: () => openness.every(),
    wake: (kehikko, folded, arranged) =>
      arranged ? wakes.arranged(kehikko, arranged) : folded ? wakes.folded(kehikko, folded) : wakes.woke(kehikko),
    arranging: (kehikko) => arranging.busy(kehikko),
    arranges: paces.arranges,
    jumps: paces.jumps,
    /* Parent spaces: the guard on what they started and their three tools (protocol 2.128.0). `orchestratorGuard.ts`. */
    orchestration,
    parentLog: orchestratorStore,
    refWatches,
    reorganizations,
    /* What a delete would take, and an agent's Finish (`spaceLifecycle.ts`, `checkoutCare.ts`). */
    spacePreview: (project, path) => previewOf(previewDeps, project, path),
    finishSpace: (project, path, module) => checkoutCare.finishBy(project, path, module ? spokenName(module) : 'A conversation'),
    tidyWorktrees: (project, within) => checkoutCare.tidy(project, within),
    worktree: worktreeOnDemand, // a space's worktree, made when its conversation asks (`my_worktree`)
    epicsChanged: (project) => wakes.epicsChanged(project),
    spaceKehikotChanged: () => wakes.spaceKehikotChanged(),
    epicWritten: (project, slug) => {
      const root = projectById(db, project)?.path
      if (root) epicWritten(root, slug)
    },
    dispositionsChanged: (project) => wakes.dispositionsChanged(project),
    storage: (fresh) => storage.read(fresh),
    moveToTree: (project) => treeOffer.ask(project),
    moduleSettings: {
      list: settingsListed,
      read: (module, project) => moduleSettings.read(module, project),
    },
    headers: headerDesk.door,
    restarts: { desk: agentRestarts, module: restartOurs },
    uninstalls: { desk: agentUninstalls, nameOf: spokenName },
    reloads: {
      record: agentReloads,
      module: reloadSeen,
      caller: async () => {
        const port = clientPorts.get(request)
        const found = port === undefined ? null : await peers.find(port).catch(() => null)
        return found ? (found.owner === TRAFFIC_HOST_BY ? null : found.owner) : undefined
      },
    },
    inbox,
    /* An agent closing its own conversation's Inbox items, or proposing clearing others to the person. `clearing.ts`. */
    clearing,
    /* Adopting at the door (`read_unadopted`, `adopt_item`, the `/kehikko-spaces` skill): the person undoes each from its line. `adoption.ts`. */
    adoption: adoptionDoor(adoption, (project, ref) => trackerNotices.idOfRef(project, ref)),
    /* A session re-filed under another space by its module, asked here: set_my_place's own, move_session's for a parent (#817). `refile.ts`. */
    refile: refiles, connections: connect.door,
    /* An agent's offer filed in a project's Inbox (`offer_jump`): every page reads it again. */
    inboxChanged: (project, rev) => wakes.inboxChanged(project, rev),
    /* How many messages between agent sessions a project keeps (protocol 2.41.0), for my_place. Never their words. */
    messages: agentMessages,
    trackers,
    checkouts: (project) => checkoutRoutes.of(project),
    /* Whose turn each step is (protocol 2.119.0), for read_canvas and my_place. `stepStatus.ts`. */
    stepTurns: stepStatus,
    spaceStates: { states: (root: string, space?: readonly string[]) => spaceMap.states(root, space) },
    spaceLinks: { links: (root) => spaceMap.links(root), edit: (project, raw, who) => spaceMap.edit(project, raw, who), byAgent: (project, params, who, here) => spaceMap.byAgent(project, params, who, here) },
    versions: {
      list: (module, kehikko) => pins.list(module, kehikko, true),
      pin: (kehikko, module, version) => pins.pin(kehikko, module, version),
    },
    /* A sweep, so that an agent reading a canvas is told which of the
       containers on it hold a program that is actually answering. It is
       the same sweep the page asks for on load — N requests to N
       localhost programs — and unlike `/host/tools` it handshakes with
       nobody's MCP server, so the objection in `tools.ts` does not
       apply. */
    seen: async () =>
      (await sweep()).presences.map((presence) => ({
        id: presence.id,
        name: presence.name ?? null,
        condition: presence.condition,
        summary: presence.module?.summary || undefined,
        guidance: presence.module?.guidance || undefined,
        /* Whether it can show "All epics" (protocol 2.9.0); absent is one epic at a time. */
        scopes: presence.module?.declares?.scopes,
        /* The scopes it can work at and the default (protocol 2.29.0). */
        modes: presence.module?.modes,
        /* It and this Kehikot do not fit (protocol 2.22.0): the protocol's words for which side is behind. */
        ...(presence.fit ? { fit: `${presence.fit.title}. ${presence.fit.line}` } : {}),
        /* What the connections between the modules on a kehikko are read from (`src/shared/connections.ts`). */
        ...(presence.module ? { manifest: presence.module as ConnectionModule } : {}),
      })),
  }
}
const agentRoutes = agentDesk({ db, doorOf, lastPresences })
const agentReloadRoutes = agentReloadDesk(agentReloads)
const agentRestartRoutes = agentRestartDesk(agentReloads, () => wakes.agentRestartsChanged())
const hostRoutes = hostDesk({
  hostVersion: HOST_VERSION,
  port: PORT,
  bundled: BUNDLED,
  addresses: ADDRESSES,
  startup,
  registered,
  manifests,
  sweep,
  govern,
  standings,
  pageView: (view) => pageView(view),
  wakes,
  versionRuns,
  moduleProxy,
  openness,
  headers: headerDesk,
  arranging,
  patient,
  watchOpenProjects,
})
const mcpRoutes = mcpDesk({ mcp, stale: holdsStaleList, door: mcpDoor, patient, about: { name: HOST_ID, version: HOST_VERSION } })
/* A late door's tools moved in a background read: the sessions it touches are told on their streams (#784). */
lateDoors.onMoved = (at) => mcpRoutes.streams.tell((session) => lateDoors.touched(at, session))
const restartRoutes = restartDesk({
  db,
  restartFile: RESTART_FILE,
  restartHold,
  restartChanged: () => wakes.restartChanged(),
  restartFor,
  takeRestartGo: () => {
    const go = restartGo
    restartGo = null
    return go
  },
})

const serving = {
  /* Long enough for a module that is slow to answer its manifest, short enough
     that a module that accepted a connection and went quiet does not hold one
     of the host's own sockets forever. */
  idleTimeout: 30,

  /* A module's WebSocket, relayed frame by frame. Nothing else here is a socket. */
  websocket: {
    /* Bounded both ways (`SOCKET_BUFFER_MOST`): a client that cannot keep up is closed, not fed. */
    backpressureLimit: SOCKET_BUFFER_MOST,
    closeOnBackpressureLimit: true,
    open: (socket: import('bun').ServerWebSocket<SocketData>) => moduleSockets.open(socket),
    message: (socket: import('bun').ServerWebSocket<SocketData>, message: string | Buffer) => {
      stalls.wake()
      moduleSockets.message(socket, message)
    },
    close: (socket: import('bun').ServerWebSocket<SocketData>, code: number, reason: string) => moduleSockets.close(socket, code, reason),
  },

  /* Every request is answered by `answerRequest`, and recorded as received
     (`traffic.ts`): who asked, which route, the status and the time. */
  async fetch(request: Request, srv: import('bun').Server<SocketData>): Promise<Response | undefined> {
    /* Somebody waits on this answer: the stall watch listens while they do (`loopStalls.ts`). */
    stalls.wake()
    const at = Date.now()
    const began = performance.now()
    /* Who is at the other end: looked up once the route has answered, and only when the route named nobody (`callers.ts`). */
    const client = srv.requestIP(request)
    if (client) clientPorts.set(request, client.port)
    /* A read, printed as it arrives, for the watch on reads answered the same again and again (`repeats.ts`): only under the scratch drive or a recording. */
    const question = WATCH_REPEATS || perfRecorder.state().state === 'recording' ? questionOf(request) : null
    const heard = async (response: Response) => {
      const ms = performance.now() - began
      const answer = question ? answerOf(response) : null
      /*
       * A request the route named — a module's server by its pass, the page, a place token — is never
       * looked up: a session its token named takes its process from what is already known of its
       * connection, if anything (`peek`), and asks nothing. Only a request nothing names is.
       *
       * The one wait: the first request on a connection nothing names is answered once its process
       * is found (a few milliseconds, at most `HOLD_MS`), because a program that has its answer may
       * exit before a lookup after it. A connection kept alive is looked up once; every other
       * request never waits.
       */
      const said = tagOf(request)
      const unnamed = !said.caller && !said.by && !said.skip
      const fresh = client !== null && !peers.known(client.port)
      const peeked = said.caller && client ? peers.peek(client.port) : undefined
      const finding: Promise<Found | null> | null = unnamed && needsLookup(request, receivedFrom, client) ? peers.find(client!.port).catch(() => null) : peeked !== undefined ? Promise.resolve(peeked) : null
      if (finding && fresh && unnamed) await Promise.race([finding, new Promise((done) => setTimeout(done, HOLD_MS))])
      void (async () => {
        const found = finding ? await Promise.race([finding, new Promise<undefined>((done) => setTimeout(() => done(undefined), FIND_MS))]) : client ? undefined : null
        const row = receivedRow(request, response, at, ms, receivedFrom, client, found)
        if (row) traffic.add(row)
        if (row && question && answer) heardRead(repeats, request, question, answer, row)
      })()
      /* An agent's door answers on a connection that ends with it, so a restart leaves no dead socket in its pool (#801). */
      return closingAfter(new URL(request.url).pathname, response)
    }
    try {
      /* A project's tree of spaces being read into memory (`spaceStore.ts`) is waited for, so no answer reads it off the disk. */
      const reading = spaceStore.loading()
      if (reading) await reading
      const proxied = await forModule(request, srv)
      if (proxied === 'upgraded') return undefined
      if (proxied) return heard(proxied)
      /* What a route sets out to do is the reason for every call it makes, unless a call names a nearer one. */
      const asked = new URL(request.url)
      const path = asked.pathname
      /* A person's press may spend past Kehikot's share of their GitHub limit (never past its floor). */
      const answer = () => answerRequest(request)
      const work = pressedRequest(request.method, asked) ? () => pressed(answer) : answer
      /* A route that threw or answered 5xx: one ERROR line, and a reason the page shows (`routeFailure.ts`). */
      return heard(await answerLogged(request.method, path, () => because(routeReason(path) ?? `answering ${path}`, work), hostLog))
    } catch (error) {
      /* What threw before a route was chosen (the module proxy): said the same way. */
      return heard(failedAnswer(error, request.method, new URL(request.url).pathname, hostLog))
    }
  },
}

const server = Bun.serve<SocketData>({ hostname: '127.0.0.1', port: FRONT.listen, ...serving })
startup.mark('listening')
/* From here on a request can wait on the loop: any time it is held past 100 ms is one line in the log, with what
   was last running (`loopStalls.ts`). Before this nothing is served, and that time is the start's own timeline.
   It listens only while somebody waits: each request and each relayed frame wakes it (`serving`), and it sleeps when
   none has come for a while. Work on the host's own clocks does not wake it: woken by every reason, a 10 s look and a
   30 s sweep kept it listening every 50 ms most of every idle minute, ~600-1,000 wake-ups of a host nobody uses. */
const stalls = new LoopStalls({ doing: () => doingSaid(lastReason(), startup.last(), inFlight(3)) }).start()
/* What a performance recording reads while it runs, and nothing while none does (`perfRecorder.ts`). */
perfRecorder.configure({
  dir: () => logsDir(),
  /* From a checkout, frames are absolute paths under it; a compiled binary's are already relative (its source map). */
  appRoot: resolve(import.meta.dir, '..'),
  stalls,
  traffic,
  roots: heardRoots,
  modules: () => nursery.ids.flatMap((id) => {
    /* A Worker's pid is the module host's: it is sampled once, under the module host's own id. */
    const pid = nursery.shares(id) ? null : nursery.pidOf(id)
    return pid === null ? [] : [{ id, pid }]
  }),
  /* …and each of them under it, by its own thread's CPU and heap from the watchdog's beat (H5). */
  workers: () => workerStats(),
  workersUnder: MODULE_HOST_ID,
  moduleOf: (host) => receivedFrom.moduleAt?.(`http://${host}`) ?? null,
  facts: () => ({ app: process.env.KEHIKKO_APP_VERSION ?? null, host: HOST_VERSION, protocol: PACKAGE_VERSION, runtime: `bun ${Bun.version}`, platform: `${process.platform} ${process.arch}`, cores: cpus().length, 'memory GB': Math.round(totalmem() / 1024 ** 3), bundled: BUNDLED }),
  hostBy: TRAFFIC_HOST_BY,
  log: (line) => console.info(line),
})
hostLog.started({ app: process.env.KEHIKKO_APP_VERSION ?? null, host: HOST_VERSION, protocol: PACKAGE_VERSION, pid: process.pid, port: PORT, bundled: BUNDLED, runtime: `bun ${Bun.version}, ${process.platform}` })
listeners.push(server)

/*
 * With the module addresses on, `::1` too. `*.localhost` resolves to `::1` FIRST on macOS, so a
 * frame's address reaches whatever listens on `::1` at this port before it tries 127.0.0.1. When
 * this host holds both, nothing else can answer a frame's address. When `::1` cannot be held,
 * frames are not given those addresses (`moduleAddresses`).
 */
/* Behind the front the shell holds `::1` at the public port too, and passes it on here. */
if (ADDRESSES && FRONT.deps) moduleAddresses.held(PORT)
else if (ADDRESSES) {
  try {
    listeners.push(Bun.serve<SocketData>({ hostname: '::1', port: PORT, ...serving }))
    moduleAddresses.held(PORT)
  } catch (error) {
    moduleAddresses.notHeld(PORT, (error as Error).message)
  }
}

async function answerRequest(request: Request): Promise<Response> {
    const url = new URL(request.url)

    /* Before anything is routed: where this request came from, and whether it carries the launch
       secret or the page's session; then the page's landing and its nonce (`hostLaunch.ts`). */
    const gated = LAUNCH.gate(request, url)
    if (gated) return gated

    /* The host's logs and self-checks: module addresses, the page's log, diagnostics (`logRoutes.ts`), and "Record performance" (`perfRoutes.ts`). */
    const logsAnswer = await logRoutes.route(request, url)
    if (logsAnswer) return logsAnswer

    /* What is registered, a module's versions, and Start. `moduleRoutes.ts`. */
    const modulesAnswer = await moduleRoutes.route(request, url)
    if (modulesAnswer) return modulesAnswer

    /* One question from one framed module, relayed by the page. `callRoutes.ts`. */
    const callAnswer = await callRoutes.route(request, url)
    if (callAnswer) return callAnswer

    /* The kehikot, their layouts and connections, and one kehikko by its id. `canvasRoutes.ts`. */
    const canvasAnswer = await canvasRoutes.route(request, url)
    if (canvasAnswer) return canvasAnswer

    /* One kehikko's own things: copied from another project, its skills, its settings. `kehikkoRoutes.ts`. */
    const kehikkoAnswer = await kehikkoRoutes.route(request, url)
    if (kehikkoAnswer) return kehikkoAnswer

    /* A module's introduction, the person's onboarding and pinned places, and What's new. `personRoutes.ts`. */
    const personAnswer = await personRoutes.route(request, url)
    if (personAnswer) return personAnswer

    /* The projects, what each is about, and the folders to pick one from. `projectRoutes.ts`. */
    const projectAnswer = await projectRoutes.route(request, url)
    if (projectAnswer) return projectAnswer

    /* One project's epics and spaces, and the marks on its refs. `spaceRoutes.ts`. */
    const spaceAnswer = await spaceRoutes.route(request, url)
    if (spaceAnswer) return spaceAnswer

    /* Which agent modules' conversation view the page can frame. `agentViews.ts`. */
    const agentViewAnswer = await agentViewRoutes.route(request, url)
    if (agentViewAnswer) return agentViewAnswer
    /* The person's edits of the spaces' map from a module's page (protocol 2.132.0). `spaceMapRoutes.ts`. */
    const spaceMapAnswer = await spaceMapRoutes.route(request, url)
    if (spaceMapAnswer) return spaceMapAnswer

    /* A step's own page: its record and the sections beside it. `stepRecord.ts`. */
    const stepPageAnswer = await stepPageRoutes.route(request, url)
    if (stepPageAnswer) return stepPageAnswer

    /* Parent spaces' limits, switches, Stop, Resume and Take back: the page's alone. `orchestrator/routes.ts`. */
    /* And the person's "Move to space…" for a session (#817): its module asked to re-file it. `agents/refile.ts`. */
    const orchestratorAnswer = await parentRoutes.route(request, url)
    if (orchestratorAnswer) return orchestratorAnswer

    /* A space's own worktree, made. `projects/spaceCheckout.ts`. */
    const spaceCheckoutAnswer = await spaceCheckoutRoutes.route(request, url)
    if (spaceCheckoutAnswer) return spaceCheckoutAnswer

    /* Finish and Reopen on a space, and which are finished. `projects/checkoutCare.ts`. */
    /* And deleted spaces, the preview of a delete, Restore and Delete permanently. `projects/spaceLifecycle.ts`. */
    const careAnswer = await lifecycleRoutes.route(request, url)
    if (careAnswer) return careAnswer

    /* Which git checkouts each space has (`trackers/checkouts.ts`), and a person's press, proven: a pass minted on the
       page's own press, vouched for any program (`page/pressPasses.ts`, protocol 2.170.0). */
    const checkoutsAnswer = await checkoutAndPressRoutes.route(request, url)
    if (checkoutsAnswer) return checkoutsAnswer

    /* A project's tracker reading, its sources, and Refresh all. `trackerRoutes.ts`. */
    const trackersAnswer = await trackerRoutes.route(request, url)
    if (trackersAnswer) return trackersAnswer

    /* The storage overview, a module's settings, and what a module's server checks of them. `settingsRoutes.ts`. */
    const moduleSettingsAnswer = await settingsRoutes.route(request, url)
    if (moduleSettingsAnswer) return moduleSettingsAnswer

    /* Whether the host and the modules are behind GitHub, catching them up, and how far each job has got. `updateRoutes.ts`. */
    const updatesAnswer = await updateRoutes.route(request, url)
    if (updatesAnswer) return updatesAnswer

    /* Restarting the whole app, now or once queued work lets it. `restartRoutes.ts`. */
    const restartAnswer = await restartRoutes.route(request, url)
    if (restartAnswer) return restartAnswer

    /* The issues this person opened on a module, and a new one. `feedback.ts`. */
    const feedbackAnswer = await feedback.route(request, url)
    if (feedbackAnswer) return feedbackAnswer

    /* Release notes, for the app's version and a module's tags. `releaseNotes.ts`. */
    const notesAnswer = await releaseNotes.route(request, url)
    if (notesAnswer) return notesAnswer

    /* Uninstall, Kehikko development, and unused folders. `developmentRoutes.ts`. */
    const developmentAnswer = await developmentRoutes.route(request, url)
    if (developmentAnswer) return developmentAnswer

    /* The official module list, installing from it, and proposing for it; and connected apps' doors (`connect/`). */
    const officialAnswer = (await installs.route(request, url)) ?? (await proposals.route(request, url)) ?? (await mine.route(request, url)) ?? (await connect.desk.route(request, url))
    if (officialAnswer) return officialAnswer

    /* Restarting a module that is kept, on a person's two presses. `anyway.ts`. */
    const anywayAnswer = await anyway.route(request, url)
    if (anywayAnswer) return anywayAnswer

    /* Restarting a module this host started, on a person's press. `restartModule.ts`. */
    const restartModuleAnswer = await restartModuleDoor.route(request, url)
    if (restartModuleAnswer) return restartModuleAnswer

    /* Stopping a module this host started, on a person's press. `stopModule.ts`. */
    const stopModuleAnswer = await stopModuleDoor.route(request, url)
    if (stopModuleAnswer) return stopModuleAnswer

    /* Messages between agent sessions, for the person's view, and their clearing. `messageRoutes.ts`. */
    const messagesAnswer = await messageRoutes.route(request, url)
    if (messagesAnswer) return messagesAnswer

    /* A project's notice board, and the person's acts on it. `noticeRoutes.ts`. */
    const noticesAnswer = await noticeRoutes.route(request, url)
    if (noticesAnswer) return noticesAnswer

    /* The inbox: what the modules said they are doing, held per project. `inbox.ts`. */
    const inboxAnswer = await inboxRoutes.route(request, url)
    if (inboxAnswer) return inboxAnswer
    /* The person's Undo of what an agent cleared. `clearing.ts`. */
    const clearingAnswer = await clearing.route(request, url)
    if (clearingAnswer) return clearingAnswer
    /* Adopting a tracker item no epic names, and this host's passes for the modules it calls. `adoptRoutes.ts`. */
    const adoptAnswer = await adoptDesk(request, url)
    if (adoptAnswer) return adoptAnswer

    /* A module's page calling another module's service: what its dialog shows, and Start in it. `serviceCallRoutes.ts`. */
    const serviceCallAnswer = await serviceCallRoutes.route(request, url)
    if (serviceCallAnswer) return serviceCallAnswer

    /* A module's server asking what its page would be told, or following news by topic. `moduleServerRoute`. */
    const asked = await moduleServerRoute(request, url)
    if (asked) return asked

    /* A conversation's place, and the person's answer to an ask. `placeRoutes.ts`. */
    const placeAnswer = await placeRoutes.route(request, url)
    if (placeAnswer) return placeAnswer

    /* What the page says its modules declared, and what came of a press it was handed. `headers.ts`. */
    const headersAnswer = await headerDesk.route(request, url)
    if (headersAnswer) return headersAnswer

    /* The page saying a drag or a resize started or ended, so no agent arranges under it. `arranging.ts`. */
    const arrangingAnswer = await arrangingRoute(request, url, arranging)
    if (arrangingAnswer) return arrangingAnswer

    /* A module's Claude Code skills: read, and installed, updated or removed on a press. `skills.ts`. */
    const skillsAnswer = await skillDesk(request, url)
    if (skillsAnswer) return skillsAnswer
    /* Kehikot's own skills, served where a module serves its: `skillPath(name)` on this origin. `ownSkills.ts`. */
    const ownSkill = request.method === 'GET' ? ownSkillAt(url.pathname) : null
    if (ownSkill !== null) return new Response(ownSkill, { headers: { 'content-type': 'text/markdown; charset=utf-8' } })
    /* The app-wide agent settings. `agentSettings.ts`; the POST is PAGE_ONLY. */
    const settingsAnswer = await settingsDesk(request, url)
    if (settingsAnswer) return settingsAnswer
    /* When each place was last visited, for the pickers' "Recent". `pickerOrder.ts`; the POST is PAGE_ONLY. */
    const visitsAnswer = await visitsDesk(request, url)
    if (visitsAnswer) return visitsAnswer

    /* Whether agents may reload a module's page: the person's rule. `agentReloads.ts`; the POST is PAGE_ONLY. */
    const agentReloadAnswer = await agentReloadRoutes.route(request, url)
    if (agentReloadAnswer) return agentReloadAnswer
    /* Whether agents may restart a module, and the marks of their restarts. `agentReloads.ts`; the POSTs are PAGE_ONLY. */
    const agentRestartAnswer = await agentRestartRoutes.route(request, url)
    if (agentRestartAnswer) return agentRestartAnswer

    /* What a module's door offers, and the press that tells the agent about it. `agentRoutes.ts`. */
    const agentAnswer = await agentRoutes.route(request, url)
    if (agentAnswer) return agentAnswer

    /* Who is on this port, whether it is up, its start, and a page's line to it: quiet, open, watch. `hostRoutes.ts`. */
    const hostAnswer = await hostRoutes.route(request, url)
    if (hostAnswer) return hostAnswer

    if (url.pathname.startsWith('/host/')) {
      return json({ ok: false, reason: 'unknown-method', error: 'No such endpoint.' }, 404)
    }

    /* The host's own door, for an agent: `POST /mcp`. `mcpRoutes.ts`. */
    const mcpAnswer = await mcpRoutes.route(request, url)
    if (mcpAnswer) return mcpAnswer

    /* Bundled, everything that is not the API is the page. */
    if (PAGE && !url.pathname.startsWith('/host/')) {
      if (url.pathname === '/' || url.pathname === '/index.html') startup.mark('page served')
      const page = servePage(PAGE, request, url.pathname)
      if (page) return page
    }

    return elsewhere()
}

/* The agent sync's first run, after the server is up and never awaited: it
   sweeps, and does nothing at all before the one-time question was answered. */
agentSync.poke()

console.log(`the canvas is at http://127.0.0.1:${server.port}`)
console.log(`registrations are read from ${registryDir()}`)
console.log(`canvases are kept in ${databaseFile()}`)
console.log(`this host speaks protocol ${PROTOCOL}`)
console.log(`this host's own MCP door is at http://127.0.0.1:${server.port}/mcp`)
if (!BUNDLED) LAUNCH.announce(`http://127.0.0.1:${server.port}`)
/* Said out loud at start, in the terminal somebody is looking at, for the same
   reason `run.sh` says where the epics come from: a host that migrated three
   kehikot into a project silently would be a host whose one irreversible-
   looking act left no trace anybody could find afterwards. */
if (settled.seeded) {
  console.log(
    `projects are folders; the first is ${settled.seeded.name} at ${settled.seeded.path}` +
      (settled.seeded.epics ? '' : ' (which holds no .kehikot/host/epics, so kehikot there have no epics to pick)'),
  )
}
if (settled.adopted) {
  console.log(`${settled.adopted} kehikko(t) written before projects existed were filed under it`)
}
console.log('each project keeps its kehikot in .kehikot/host/kehikot.json; that file is the record and the database is its cache')
for (const sentence of unreadable) console.log(sentence)
