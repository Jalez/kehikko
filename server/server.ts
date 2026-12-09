#!/usr/bin/env bun
/* Before any interval is made: the list of timers a performance recording reads (`timerBooks.ts`). */
import './base/timerBooksStart.ts'
/* First: the host's own log captures everything after it (`hostLogStart.ts`). */
import { readInstances } from './projects/instanceState.ts'
import { cpus, homedir, release as osRelease, totalmem } from 'node:os'
import { hostLog } from './base/hostLogStart.ts'
import { editSpaces, type SpaceEdit, type SpaceEdited, type SpaceLifeEdit } from './projects/spaces.ts'
import { previewOf, spaceLifeDesk, type PreviewDeps } from './projects/spaceLifecycle.ts'
import { deletePreviewSaid, SPACES_INBOX_MODULE } from '../src/shared/spaceLifecycle.ts'
import { setSpaceChanges } from './projects/spaceChanges.ts'
import { repositoryOf, SpaceCheckouts, spaceCheckoutDesk } from './projects/spaceCheckout.ts'
import { askKeeper, checkoutCareDesk, FINISH_SESSIONS_MS, FinishedSpaces, QUIET_MODULE, readCare } from './projects/checkoutCare.ts'
import { pullOf } from './projects/finishWorktrees.ts'
import { SpacePlanKeys } from './projects/spacePlanKeys.ts'
import { Reorganizations } from './agents/orchestrator/reorganize.ts'
import { Steer } from './agents/orchestrator/steer.ts'
import { followPaths } from './projects/followPaths.ts'
import { LinkMarks } from './projects/linkMarks.ts'
import { SpaceMap } from './answers/spaceMap.ts'
import { spaceMapDesk } from './answers/spaceMapRoutes.ts'
import { agentViews, agentViewsDesk } from './agents/agentViews.ts'
import { followSpaceLinks } from './projects/spaceLinks.ts'
import { StepFolders } from './agents/stepFolders.ts'
import { changedIn } from './git/ownCheckout.ts'
import { runOwnGit } from './git/ownGit.ts'
import { SpaceCheckoutRows } from './projects/spaceCheckoutRows.ts'
import { SpaceKehikot } from './projects/spaceKehikot.ts'
import { Arranging, arrangingRoute } from './page/arranging.ts'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { AGENT_DELIVERY, AGENT_SETUP, AGENT_TASKS, WORK_QUEUE, CONTENT_HOST, installsSkills, JOURNEYS_MODULE, LIMITS, moduleFolder, PACKAGE_VERSION, PROTOCOL, SERVER_ASK_PATH, TRAFFIC_HOST_BY, WELL_KNOWN } from 'kehikot-module-protocol'
import type { PartsEdit } from '../src/shared/parts.ts'
import { undeclaredLine } from '../src/shared/grants.ts'
import { answerCall } from './answers/answers.ts'
import { serverAskDesk } from './answers/serverAsk.ts'
import { isReadOnlyRoot } from './base/projectRoot.ts'
import { projectsMine } from './projects/projectsMine.ts'
import { deliveryKnocker } from './messages/doorMessages.ts'
import { providersOf } from './modules/services.ts'
import { epicPlacesByRef, epicsByRef, Trackers } from './trackers/reading.ts'
import { epicOwnRefs, refsOf } from './trackers/spaceRefs.ts'
import { desks, json } from './base/routes.ts'
import { logDesk } from './page/logRoutes.ts'
import { trackerDesk } from './trackers/trackerRoutes.ts'
import { updateDesk, type Phase, type UpdateStep } from './modules/updateRoutes.ts'
import { restartDesk } from './modules/restartRoutes.ts'
import { canvasDesk } from './projects/canvasRoutes.ts'
import { kehikkoDesk } from './projects/kehikkoRoutes.ts'
import { projectDesk } from './projects/projectRoutes.ts'
import { spaceDesk } from './projects/spaceRoutes.ts'
import { checkoutDesk } from './trackers/checkouts.ts'
import { Worktrees } from './git/worktrees.ts'
import { workOf } from './notices/workFacts.ts'
import { ModuleStates } from './supervisor/state.ts'
import { Processes } from './supervisor/processes.ts'
import { moduleUpdates } from './supervisor/moduleUpdate.ts'
import { ANSWERS_WITHIN_UPDATE_MS, Restarts } from './supervisor/restarts.ts'
import { Supervisor } from './supervisor/supervisor.ts'
import { Sweeper } from './supervisor/sweep.ts'
import { BootWindow } from './supervisor/boot.ts'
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
import { doorKept, ensureKnown, forgetDoor, forgetUnregistered, known, knownDoors, remember, settle, rememberDoor, rememberedMcp } from './projects/known.ts'
import { moduleIconFor } from '../src/shared/moduleIcon.ts'
import {
  databaseFile,
  epicFromKehikot,
  followSubjects,
  listCanvases,
  open,
  readKept,
  readState,
  readSubject,
  spaceOfSubject,
  setSubject,
  type Canvas,
} from './projects/canvases.ts'
import { adopt, followProjects, knowFolders, listProjects, projectAt, projectPaths, projectById } from './projects/projects.ts'
import { HOST_ID, keep, syncEvery, syncProject } from './projects/kehikot.ts'
import { editEpicRef, epicSlugs, epicsIn, listEpics, readParts, readStepsAnswer } from './projects/holdings.ts'
import { partsSetBy } from './projects/partsAsSpaces.ts'
import type { PartsSetResult, SpacesCreateResult, StatusStep } from 'kehikot-module-protocol'
import { agentKnows, awarenessOf, type AgentAwareness } from './agents/agents.ts'
import { look, type FramedModule, type Presence } from './modules/discover.ts'
import { AcceptedTasks, callModule, reportSaid } from './agents/agentSession.ts'
import { HOLD_CHECK_MS, HOLD_LOOK_MS, overSaid, RestartEnv, RestartHold, takeRestartReason, writeRestartReason, type RestartWhy } from './modules/restartHold.ts'
import { holderLook } from './modules/restartHolder.ts'
import { keptScope } from '../src/shared/scope.ts'
import { keyOf } from '../src/shared/spaces.ts'
import { ManifestCache } from './modules/manifests.ts'
import { answered, gone, hostEnv, Nursery, originEnv, setHostOrigin, setPageOrigins, setRestartEnv, start, startable as startableAsIs, type Startable } from './modules/launch.ts'
import { own as ownAddress, refusal } from './guard.ts'
import { takesAnyPort } from './base/anyPort.ts'
import { ModuleProxy, moduleSocketHandlers, type ProxyTarget, type SocketData, type Upgrader, type Wanted as ProxyWanted } from './modules/moduleProxy.ts'
import { peerOf, startRelay, type ModuleRelay } from './modules/relay.ts'
import type { RelayReceived, RoutingTable } from './modules/relayFront.ts'
import { frameOriginFor, idOfHost, sameVersion, stableDoorUrl } from '../src/shared/moduleAddress.ts'
import { addressesOn, moduleAddresses } from './modules/moduleAddresses.ts'
import { sourceOf } from './modules/source.ts'
import { systemProcesses, takeOver } from './modules/takeover.ts'
import { answersAs } from './modules/portTaken.ts'
import { headersDesk } from './page/headers.ts'
import { Inbox } from './inbox/inbox.ts'
import { inboxDesk } from './inbox/inboxRoutes.ts'
import { clearingDesk } from './inbox/clearing.ts'
import { CLEARING_MODULE } from '../src/shared/clearing.ts'
import { ModuleQuiet } from './inbox/moduleQuiet.ts'
import { Adoption, kehikkoOf } from './agents/adoption.ts'
import { wakeForTask } from './agents/agentWake.ts'
import { adoptRoutes } from './agents/adoptRoutes.ts'
import { AgentStarts } from './agents/agentStarts.ts'
import { heldMessages } from './messages/heldMessages.ts'
import { Orchestration } from './agents/orchestrator/orchestration.ts'
import { orchestratorDesk } from './agents/orchestrator/routes.ts'
import { ParentStore } from './agents/orchestrator/store.ts'
import { conversationAsker, orchestratorWatching } from './agents/orchestrator/wiring.ts'
import { ghostKey } from './projects/spaceStates.ts'
import { keyOf as nodeKey } from '../src/shared/spaces.ts'
import { PARENT_INBOX_BY, PARENT_INBOX_MODULE } from '../src/shared/orchestrator.ts'
import { spaceTree } from './projects/spaces.ts'
import { spaceStepsOf } from './projects/spaceSteps.ts'
import { atWork } from './agents/atWork.ts'
import { StepNews, StepStatus, askFacts, hasStepRuns } from './agents/stepStatus.ts'
import { StepRecords, placeStepOf, startOfToken, startedInOf, stepPageDesk } from './agents/stepRecord.ts'
import { anyPreparing, prepareOfToken } from './agents/prepareStarts.ts'
import { CONTENT_MESSAGES, CONTENT_SPACES, CONTENT_STEP_RECORD, CONTENT_STEP_STATUS, nodeAt, type ParentMark } from 'kehikot-module-protocol'
import { ServiceCalls, taskAgentOn, type TaskAgentDeps } from './agents/serviceCalls.ts'
import { serviceCallDesk } from './agents/serviceCallRoutes.ts'
import { readStartsRule } from './settings/startsRule.ts'
import { STARTS_BY, STARTS_MODULE } from '../src/shared/serviceCalls.ts'
import { answerLogged, failedAnswer } from './routeFailure.ts'
import { holderOf, refreshChoice, type SetupDeps } from './settings/agentSetup.ts'
import { BY as HOST_BY, noteOf, RETIRED_INBOX_MODULE, RETIRED_ITEM, retiredOffer, retiredStill } from './modules/retired.ts'
import { isOwnCheckout, runCleanUp, uninstallDesk, uninstalledModules } from './modules/uninstall.ts'
import { placeDesk } from './agents/placeRoutes.ts'
import { changesOfCopy, hostChanges } from './agents/agentChanges.ts'
import { lookForNews } from './agents/agentNews.ts'
import { UPDATED_FROM } from './messages/updateNews.ts'
import { moduleDir, skillPrefixOf, withoutForAgents } from 'kehikot-module-protocol'
import { free, modulePort, movedIntoTree } from 'kehikot-module-protocol/serve'
import { AgentMessages } from './messages/agentMessages.ts'
import { messageDesk } from './messages/messageRoutes.ts'
import { noticeDesk } from './notices/noticeRoutes.ts'
import { Notices } from './notices/notices.ts'
import { branchesThere } from './git/branches.ts'
import { NOTICES_BY, NOTICES_FROM, NOTICES_MODULE, proposalItem } from '../src/shared/noticeBoard.ts'
import { PersonGrants } from './settings/personGrants.ts'
import { AgentReloads, agentReloadDesk, agentRestartDesk } from './modules/agentReloads.ts'
import { AgentRestarts, type Built, type RestartOutcome } from './modules/agentRestarts.ts'
import { RESTARTS_MODULE } from '../src/shared/agentRestart.ts'
import { PLACE_PARAM, doorToken, tokensOf } from './messages/doorPlaces.ts'
import { restartModuleDesk } from './modules/restartModule.ts'
import { stopModuleDesk } from './modules/stopModule.ts'
import { anywayDesk, Arms, type AnywayWorld } from './modules/anyway.ts'
import {
  doorWake,
  personStoppedDoorLine,
  Idleness,
  namedLine,
  wanted,
  type Wanted,
  type Standing,
} from './modules/lifecycle.ts'
import { logFile, readyLog } from './base/moduleLog.ts'
import { ensureKeepRunning, keepingOf } from './modules/keepRunning.ts'
import { foundIn, ReleaseWaits } from './modules/releaseWait.ts'
import { ensurePickerOrder, visitsRoute } from './projects/pickerOrder.ts'
import { readGithubShare } from './git/githubShare.ts'
import { AutoUpdates, readAutoUpdates } from './modules/autoUpdates.ts'
import { holdsShells } from '../src/shared/autoUpdates.ts'
import { buildPass } from './modules/buildPass.ts'
import { builtAt, adoptedReadyBuilt, isUnder, ModuleBuilds, buildBun, runBuild, whyNoBuilds, withOwnBun } from './modules/moduleBuilds.ts'
import { Staleness } from './modules/stale.ts'
import { idOfFile, readRegistrations, registryDir, type Registration, type RegistrationSweep } from './modules/registrations.ts'
import {
  awarenessAt,
  doorFor,
  doorName,
  heldName,
  hostDoor,
  nameRefusal,
  type Door,
  type NoDoor,
} from './agents/register.ts'
import { claudeSkillsDir, everywhereFor, skillsRoute } from './agents/skills.ts'
import { ownSkillAt, ownSkillDeclarations, withHost } from './agents/ownSkills.ts'
import { ensureSettings, readSettings, settingsRoute } from './settings/agentSettings.ts'
import { automatic } from '../src/shared/agentSettings.ts'
import { AgentSync, settingsInbox, type ModuleSeen, type SyncDeps } from './agents/agentSync.ts'
import { mcp } from './mcp/mcp.ts'
import { doorPaces } from './mcp/paces.ts'
import { chainAt } from './mcp/chainWords.ts'
import { Openness } from './page/open.ts'
import { Wakes } from './page/wake.ts'
import { moved, watchRegistry } from './modules/registryWatch.ts'
import { TrackerNotices } from './inbox/trackerNotices.ts'
import { REF_WATCH, RefWatches } from './answers/refWatches.ts'
import { isHostQuestion } from '../src/shared/hostIds.ts'
import { TRACKER_NOTICES_MODULE } from '../src/shared/trackerNotices.ts'
import { Contents, ContentWatch, folderSource } from './projects/content.ts'
import { spaceStore } from './base/spaceStore.ts'
import { epicFile } from './base/hostData.ts'
import { filedUnder, treeSwitched } from './base/hostTree.ts'
import { spaceTreeView, treeWrites } from './projects/spaces.ts'
import { hearTreeNotices } from './projects/treeMigration.ts'
import { TREE_INBOX_MODULE, treeOfferDesk } from './inbox/treeOffer.ts'
import { headOf, hostNeedsRestart, LOCAL_AT_ONCE, readCheckout, update } from './modules/updates.ts'
import { mapAtOnce } from './base/atOnce.ts'
import type { Place } from './modules/updatePlaces.ts'
import { releaseFollower } from './modules/moduleReleases.ts'
import { bundleDesk, isBundle } from './modules/moduleBundles.ts'
import { describeFolder, readMine } from './modules/myModules.ts'
import { feedbackDesk, githubRepo, spawnRunner } from './git/feedback.ts'
import { APP_REPO, listedIn, releaseNotesDesk } from './git/releaseNotes.ts'
import { notesInCopy } from './git/copyNotes.ts'
import { ForgeLogins } from './trackers/forgeLogins.ts'
import { mentionsDesk } from './inbox/whatsNewMentions.ts'
import { APP_ITEM } from '../src/shared/whatsNew.ts'
import { githubGateway } from './git/github.ts'
import { anonymousBudget, budgetRows, githubAccount, pressed, pressedRequest } from './git/githubAccount.ts'
import { PageLog } from './base/pageLog.ts'
import { logsDir } from './base/machineDirs.ts'
import { AskedReads, Told } from './base/settled.ts'
import { answerOf, heardRead, questionOf, RepeatWatch, repeatLine } from './base/repeats.ts'
import { because, fromThePage, needsLookup, noteFree, noteHeld, receivedRow, recordThisProcess, routeReason, tag, tagOf, trafficDoor, TrafficRecord, type ReceivedFrom, type Unnumbered } from './base/traffic.ts'
import { readLogs } from './base/readLogs.ts'
import { HOST_LINES, type DiagnosticFacts } from './git/feedbackDiagnostics.ts'
import { parsePs, programsUnder, runQuiet } from './base/processTable.ts'
import { exeName, PeerLookup, type Found, type Root } from './base/callers.ts'
import { ListenerTable, ProcessSampler } from './base/trafficProcesses.ts'
import { installDesk } from './modules/installs.ts'
import { myModulesDesk } from './modules/myModules.ts'
import { HOST_REPO, OFFICIAL, RETIRED, type Official } from './modules/official.ts'
import { listUrl, officialSource } from './modules/officialSource.ts'
import { feedUrl, updateFeed } from './modules/updateFeed.ts'
import { proposalDesk } from './modules/proposals.ts'
import { developmentDesk, pointRegistrationAt } from './modules/development.ts'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { appProtocolsFile, githubAccountFile, githubCacheFile, installsDir, myModulesFile, officialListFile, updateFeedFile, versionsDir } from './base/machineDirs.ts'
import { appProtocolSource, appProtocolsOn } from './modules/appProtocols.ts'
import { run as runQuietly, remoteOf, TagLister } from './git/versions.ts'
import { BundleMaterialiser, FactsStore, SourceMaterialiser, VersionRuns, type Instance, type Tree } from './modules/versionRuns.ts'
import { pinSummary, pinsNeeded, pinUses, Pins } from './modules/pins.ts'
import { within } from './modules/takeover.ts'
import { resolve } from 'node:path'
import { embeddedPage, servePage } from './page/page.ts'
import { storageDesk } from './projects/storage.ts'
import { moduleSettingsDesk, Passes, type SettingsModule } from './modules/moduleSettings.ts'
import { ensureKehikkoSettings, readKehikkoSettings, takesNewsAt } from './projects/kehikkoSettings.ts'
import { agentOnWire, choiceDue, shownPrimary } from '../src/shared/kehikkoSettings.ts'
import { ensureOnboarding } from './settings/onboarding.ts'
import { moduleIntros } from './modules/moduleIntros.ts'
import { ensurePinnedPlaces } from './projects/pinnedPlaces.ts'
import { ensureWhatsNew } from './settings/whatsNew.ts'
import { steppedBackSaid, type ModuleRelease } from '../src/shared/moduleReleases.ts'
import { appVersionsIn } from '../src/shared/worksWith.ts'
import { readDataVersions, recordedFor } from './base/dataVersions.ts'
import pkg from '../package.json' with { type: 'json' }
import { JobSteps, SLOTS, type Job } from './base/jobSteps.ts'
import { StartupTimeline } from './base/startupTimeline.ts'
import { lastReason, whenWorkStarts } from './base/trafficContext.ts'
import { cpuBooks, cpuSaid } from './base/cpuAccounting.ts'
import { askGit } from './base/projectIdentity.ts'
import { askOriginDefaults } from './git/baseBranch.ts'
import { LoopStalls, doingSaid } from './base/loopStalls.ts'
import { takeSlowDisk } from './base/slowDisk.ts'
import { perfRecorder } from './base/perfRecorder.ts'
import { heardRoots } from './base/kehikotEvents.ts'
import { perfDesk } from './page/perfRoutes.ts'
import { readPerfAuto, writePerfAuto } from './base/perfAuto.ts'
import { SLOW } from './base/slowWatch.ts'
import { SLOW_INBOX_MODULE, slowOfferDesk } from './inbox/slowOffer.ts'

/* When each step of this start happened, from the process's own start: `startupTimeline.ts`. */
const startup = new StartupTimeline()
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
/* A read answered the same again and again, by whoever asked it: one line in the log a minute (#384, #548). `repeats.ts`. */
const repeats = new RepeatWatch((repeat) => console.warn(`[host] ${repeatLine(repeat)}`))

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
/* Where this host's own page is, so a module it starts allows exactly that
   page in its `frame-ancestors` as well as the defaults — see `originEnv`. */
const PAGE_ORIGINS = [`http://127.0.0.1:${BUNDLED ? PORT : PORT + 1}`, `http://localhost:${BUNDLED ? PORT : PORT + 1}`]
setPageOrigins(PAGE_ORIGINS)
/* This host itself, where its doors and every module's stable address are: told to each module it starts (`KEHIKOT_HOST`), so it asks this host alone. */
setHostOrigin(`http://127.0.0.1:${PORT}`)
/* What a request must say about where it came from before any route below is
   chosen: the page's own origins and this host's own addresses. See `guard.ts`. */
const OWN = ownAddress(process.env, PORT, PAGE_ORIGINS)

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
    /* Which of the host's reasons used its CPU over the last window (`cpuAccounting.ts`). */
    cpu: cpuSaid(cpuBooks.reading()),
  }
}

/** How often a missing project's bookmark is asked where its folder went. */
const FOLLOW_EVERY_MS = 5_000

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
setSpaceChanges((root, change) => {
  try {
    spaceCheckoutRows.follow(root, change)
  } finally {
    try {
      spaceKehikot.follow(root, change)
    } finally {
      try {
        stepSpaces.follow(root, change)
      } finally {
        /* The project's links between spaces follow too, and their marks with them. `spaceLinks.ts`. */
        const said = followSpaceLinks(root, change)
        const uid = listProjects(db).find((one) => one.path === root)?.uid
        if (uid && (said.removed.length || said.moved.length)) linkMarks.follow(uid, said)
        /* The spaces the person finished follow too. `checkoutCare.ts`. */
        if (uid) finishedSpaces.follow(uid, change)
        /* And a project standing in a moved space stands in it where it is now. `followSubjects` in `canvases.ts`. */
        for (const id of followSubjects(db, root, change)) keep(db, id)
        /* A parent space's row (its switches, log, limits) and the starts made in a space follow it too. `followPaths.ts`. */
        for (const one of listProjects(db).filter((project) => project.path === root)) {
          followPaths(db, 'space_parents', one.id, change, true)
          followPaths(db, 'agent_starts', one.id, change, false)
        }
      }
    }
  }
})
const spaceCheckouts = new SpaceCheckouts({
  rows: spaceCheckoutRows,
  projectById: (id) => projectById(db, id),
  home: homedir(),
  log: (line) => console.log(line),
  /* Past the person's limit of folders a project has, they are asked before another is made. `checkoutCare.ts`. */
  care: { limit: () => readCare(db).folders, crowd: (project) => checkoutCare.crowd(project) },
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
ensureWhatsNew(db)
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
const trackers = new Trackers({
  run: account.run,
  told: (root, signal) => {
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
    }
    /* Who the person is on each forge, kept for "You're mentioned in What's new". */
    forgeLogins.learned(me)
  },
})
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
 * tracker reading; kept nowhere. `stepNews` tells every page standing in the project when an input moved, at most
 * once a second. `server/agents/stepStatus.ts`.
 */
const stepNews = new StepNews(
  (root, source, epic) => void contents.announce(root, source, epic),
  Date.now,
  CONTENT_STEP_STATUS,
  /* Told only when what the readers read changed (#548, `server/base/settled.ts`). */
  async (root, epic) => {
    /* What moved may be a start, an `aside` or a `marked`: the host's own rows of the step's record (protocol 2.124.0). */
    stepRecords.sync(root, epic)
    return stepReads.print(root)
  },
)
/* The steps' turns every reader asked (`steps.status`, from a page or a module's server), read again by the host before it tells `stepNews`. */
const stepReads = new AskedReads()
const stepsAsked = { status: (root: string, space: readonly string[]) => stepReads.read(root, JSON.stringify(space), () => stepStatus.status(root, space)) }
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
const stepStatus = new StepStatus({
  db,
  projectOf: (root) => listProjects(db).find((one) => one.path === root)?.id ?? null,
  /* Protocol 2.138.0: the loose steps of a space's plans, at any depth. */
  stepsOf: (root, space) => spaceStepsOf(root, space),
  refStates: (root, refs) => trackers.statesAmong(root, refs),
  facts: (one, ms) => askFacts({ originOf: async (module) => (await readRegistrations()).registrations.find((r) => r.id === module)?.url ?? null }, one, ms),
  /* A start whose row has no token yet: looked for and bound as the relay of a call does. `serviceCalls` is made below; asked only later. */
  bind: (start) => serviceCalls.tokenOf(start),
  moved: (root, epic) => stepNews.moved(root, epic),
})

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

/** Watch the projects that have a screen, and stop watching the ones that lost theirs. */
function watchOpenProjects(): void {
  const open = new Set(openness.every())
  const roots = new Set<string>()
  for (const canvas of listCanvases(db)) {
    if (!open.has(canvas.id) || canvas.project === null) continue
    const root = projectById(db, canvas.project)?.path
    if (root) roots.add(root)
  }
  contentWatch.watching([...roots])
}
/* A page that moved to another project without reopening its stream is caught
   here rather than never. */
setInterval(() => watchOpenProjects(), 60_000).unref?.()

/**
 * A project folder renamed or moved while this host runs is followed by
 * itself, through its bookmark (`followProjects`, `bookmarks.ts`): the same
 * relink as "Locate…", then the same news to every page. Checked every few
 * seconds and whenever a page reads the projects; a pass with no project
 * missing is one `stat` per project and asks CoreFoundation nothing.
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
setInterval(() => followMoved(), FOLLOW_EVERY_MS).unref?.()

/* Protocol 2.136.0, the tree: the host's own writes of space folders are noted, so the watcher does not hear itself. */
treeWrites.noted = (root, path) => contentWatch.noted(root, path)

/* A project whose `.kehikot` git tracks is not moved by itself: its Inbox offers the move, the person's press (`treeOffer.ts`). */
const treeOffer = treeOfferDesk({ inbox, projectById: (id) => projectById(db, id), changed: (project, rev) => wakes.inboxChanged(project, rev), by: HOST_BY.name })
/* What the moves at start met is said now, once there is an Inbox to say it in (`hearTreeNotices`): an older Kehikot that
   changed the old files after a project moved to the tree, said once in that project's Inbox by the host, and a project
   whose `.kehikot` git tracks, offered the move. */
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

/** A new space from a module's `spaces.create` (protocol 2.144.0): the same create `edit_space` makes, by the one writer, told like every edit. */
function spacesCreate(project: { id: number; path: string }, asked: { space: string[]; name: string; after?: string | null }): SpacesCreateResult {
  const done = spacesEdited(project, { create: { parent: [...asked.space], name: asked.name, ...(asked.after !== undefined ? { after: asked.after } : {}) } })
  if (done.outcome === 'changed' && done.path) return { outcome: 'changed', space: [...done.path], why: '' }
  return { outcome: 'declined', space: null, why: done.outcome === 'changed' ? 'The space was made, but its path was not said.' : done.why || 'Nothing was made.' }
}

/**
 * One edit of a project's spaces (`server/projects/spaces.ts`), made and told: every page in the project reads
 * its spaces again (`epicsChanged`), every container showing the top-level space is told (as for an
 * epic), and a project standing in a space that was removed moves up to what holds it.
 */
function spacesEdited(project: { id: number; path: string }, edit: SpaceEdit | SpaceLifeEdit): SpaceEdited {
  const before = spaceTree(project.path)
  const done = editSpaces(project.path, edit)
  /* The first press of Delete space…: what is filed under it, counted per kind (`spaceLifecycle.ts`). */
  if (done.outcome === 'confirm' && 'remove' in edit) {
    const known = projectById(db, project.id)
    const preview = known ? previewOf(previewDeps, known, edit.remove.path) : null
    return preview ? { ...done, why: `${deletePreviewSaid(preview)} Press again to delete it.` } : done
  }
  if (done.outcome !== 'changed') return done
  /* The person's own edit on the page: the spaces it changed are told at once (`reorganize.ts`). */
  if (!('restore' in edit) && !('purge' in edit)) reorganizations.edited(project, null, edit, before)
  const about = 'create' in edit ? (done.path ?? edit.create.parent) : 'rename' in edit ? edit.rename.path : 'move' in edit ? edit.move.path : 'remove' in edit ? edit.remove.path : 'restore' in edit ? edit.restore.path : edit.purge.path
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
    [...(lastRegistry ?? [])]
      .filter((id) => {
        const dir = moduleDir(project.path, id)
        /* A module that moved its data into the tree keeps nothing outside it (protocol 2.136.0). */
        return dir !== null && existsSync(dir) && !movedIntoTree(project.path, id)
      })
      .map((id) => spokenName(id))
      .sort((a, b) => a.localeCompare(b)),
  filed: (project, path) => {
    if (!treeSwitched(project.path)) return []
    const named = new Map([...(lastRegistry ?? [])].flatMap((id) => {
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
 * Who may currently call. A `Map`, and the reason is the protocol package's.
 *
 * A module id is a string that arrived from somebody else's program, and
 * `constructor`, `toString` and `prototype` all match `MODULE_ID` — they are
 * ordinary lowercase letters and no rule about the shape of a name can exclude
 * them. On a plain object, `callers['constructor']` answers with a function:
 * truthy, so an unregistered module would pass the check and the lie would
 * surface somewhere else entirely. A Map has no prototype to fall through.
 */
const callers = new Map<string, string>()

/**
 * The last sweep's registrations, kept so a Start can find a module's directory.
 *
 * Rebuilt on every sweep rather than accumulated, for the same reason `callers`
 * is: a registration somebody deleted must stop being startable, and a map that
 * only ever grew would keep offering to run a program whose registration is
 * gone.
 */
const registered = new Map<string, import('./modules/registrations.ts').Registration>()
/** The module relay's thread, once it holds `::1` (`relay.ts`); null before, with the addresses off, or after it was lost. */
let relay: ModuleRelay | null = null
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

/**
 * The host (when it is a checkout), then every registered module that names a
 * directory. An installed module (`installed/<id>/`) runs its releases, so its
 * place carries the follower that reads them (`moduleReleases.ts`); a module
 * registered from somebody's own checkout follows its branch as before.
 */
function updatePlaces(): Place[] {
  const places: Place[] = HOST_DIR ? [{ id: 'host', name: 'kehikko host', dir: HOST_DIR }] : []
  for (const registration of registered.values()) {
    if (registration.dir) places.push(placeOf(registration.id, registration.dir))
  }
  return places
}

/** A module's name as a person reads it in a sentence: as it calls itself, else from its id ("Notes"), never the id. */
function spokenName(id: string): string {
  return knownName(id) ?? nameFromId(id)
}

/** A module's name as it calls itself, else as the official list does; null when neither knows it. */
function knownName(id: string): string | null {
  return lastPresences.get(id)?.name ?? lastPresences.get(id)?.module?.name ?? official.current().find((one) => one.id === id)?.name ?? null
}

/** One module's place: named as it calls itself when that is known, with its releases when it is installed. */
function placeOf(id: string, dir: string): Place {
  const name = knownName(id) ?? id
  return { id, name, dir, ...(isInstalled(dir) ? { releases: follower, build: buildPlace, bundles, gitCopy: gitCopyOf } : {}) }
}

/** Every installed module's copy as it is now (with `only`, that module's alone): no fetch, and none that could not be read. */
async function installedCopies(signal?: AbortSignal, only?: string): Promise<{ place: Place; release: ModuleRelease | undefined; commit: string }[]> {
  const places = [...registered.values()].flatMap((registration) =>
    registration.dir && isInstalled(registration.dir) && (only === undefined || registration.id === only) ? [placeOf(registration.id, registration.dir)] : [],
  )
  /* A few at once. What's new reads one module again when the host says it moved (`only`), and every copy only when it opens. */
  const read = await mapAtOnce(places, LOCAL_AT_ONCE, async (place) => {
    const reading = await readCheckout(place, false, signal).catch(() => null)
    return reading && !('error' in reading) ? [{ place, release: reading.release, commit: reading.commit }] : []
  })
  return read.flat()
}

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

/**
 * Which release each installed module runs. The tags come through the
 * person's own git (and so their credentials, for a private repository), cached
 * by `tagLister`; a list entry's `protocol` — official, or one of "My
 * modules" — still applies to every release of it.
 */
const follower = releaseFollower({
  run: runQuietly,
  tags: { tags: (url, fresh) => tagLister.tags(url, fresh) },
  entryProtocol: (id) =>
    official.current().find((one) => one.id === id)?.protocol ?? readMine(myModulesFile()).modules.find((one) => one.id === id)?.protocol,
  /* Which Kehikot each release works with ("Works with Kehikot 0.1.39 and later"). */
  apps: () => appProtocols.apps(),
  /* What a step back to an older release must respect: the data format recorded for the module
     in any project, the versions containers pin it to, and `keep`. See `pickStepBack`. */
  stepBack: (id) => ({
    recorded: listProjects(db).reduce<number | null>((high, project) => {
      const one = recordedFor(readDataVersions(project.path), id)
      return one !== null && (high === null || one > high) ? one : high
    }, null),
    pinned: pinSummary(listCanvases(db))[id]?.versions ?? [],
    kept: registered.get(id)?.keep === true,
  }),
})

/** An installed module's list entry, official first, then the person's own: where its repository is. */
function entryOf(id: string): (Official & { host?: string; mine?: boolean }) | null {
  return official.current().find((one) => one.id === id) ?? readMine(myModulesFile()).modules.find((one) => one.id === id) ?? null
}

/* The signed update feed: every official module's releases, pins and notes lines in one file,
   asked for only when somebody checks for updates. See `updateFeed.ts`, which also says what it trusts. */
const feed = updateFeed({ url: feedUrl(), cache: updateFeedFile(), log: (line) => console.log(line) })

/**
 * Ready-built bundles (`moduleBundles.ts`): installs and updates download the
 * release's bundle when it has one, from the repository the module's list
 * entry names — on GitHub only, never from a request.
 */
const bundles = bundleDesk({
  root: installsDir(),
  repoOf: (id) => {
    const entry = entryOf(id)
    return entry && (entry.host ?? 'github.com') === 'github.com' ? entry.repo : null
  },
  tags: { tags: (url, fresh) => tagLister.tags(url, fresh) },
  feed,
  entryProtocol: (id) => entryOf(id)?.protocol,
  apps: () => appProtocols.apps(),
  log: (line) => console.log(line),
})

/** A git copy of a release for an installed bundle whose release has no bundle (`Place.gitCopy`). */
function gitCopyOf(place: Place, tag: string, job: Job | null, signal?: AbortSignal) {
  const entry = entryOf(place.id)
  if (!entry) return Promise.resolve({ ok: false as const, why: `${place.name} is on no module list, so where its releases are is not known.` })
  return installs.gitCopy(entry, tag, job, signal)
}

/**
 * An installed copy was moved back on its own to a release this Kehikot runs: said once in every
 * project's Inbox, by the host, as done and low priority.
 */
function tellSteppedBack(name: string, to: string): void {
  const message = steppedBackSaid(name, to)
  for (const project of listProjects(db)) {
    const out = inbox.notice(project.id, HOST_BY.module, HOST_BY.name, { epic: '', message, level: 'done', refs: [] }, undefined, 'low', 'host')
    wakes.inboxChanged(project.id, out.rev)
  }
}

/* Which protocol each Kehikot app release shipped: the `app-v*` tags of this
   host's repository and each one's `package.json`, read at most daily, the last
   good mapping kept on disk. Asked here and when somebody checks for updates —
   never on a timer. See `appProtocols.ts`. */
const appProtocols = appProtocolSource({
  run: runQuietly,
  cache: appProtocolsFile(),
  on: appProtocolsOn(),
  gh: (path) => github.ghValue(path),
  fetch: (url, init) => github.raw(url, init),
  log: (line) => console.log(line),
})
void appProtocols.refresh().finally(() => startup.mark('app protocols read'))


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

/* The official module list as it stands now: the one this host was built with,
   under the one published on this repository's `main`. Asked for here, once,
   and again when somebody opens the list or checks for updates — never on a
   timer. Nothing waits for it and nothing fails with it. See
   `officialSource.ts`, which also says who that trusts. */
const official = officialSource({
  builtIn: OFFICIAL,
  builtInRetired: RETIRED,
  url: listUrl(),
  cache: officialListFile(),
  log: (line) => console.log(line),
})
void official.refresh().finally(() => startup.mark('official list read'))

/* The storage overview: what every module's data takes in every project, and
   this machine's own Kehikot data. Measured only when asked (the page's Storage
   view, the door's `storage` tool), never at startup; read-only. Modules are
   named by their registration first, then by the official list, so a folder
   left by a module no longer registered still has a name. See `storage.ts`. */
const storage = storageDesk({
  projects: () => listProjects(db).map((project) => ({ id: project.id, name: project.name, path: project.path, missing: project.missing })),
  modules: async () => {
    const remembered = known(db)
    const registeredIds = (await readRegistrations()).registrations.map((r) => r.id)
    return [
      ...registeredIds.map((id) => ({ id, name: remembered.get(id)?.name ?? official.current().find((one) => one.id === id)?.name ?? id })),
      ...official.current().map((one) => ({ id: one.id, name: one.name })),
    ]
  },
})

/* What is on that list, and installing one that is not on this machine yet.
   What is registered is read from the disk at the press, so an install never
   races a sweep's map. See `installs.ts`. */
const installs = installDesk({
  list: official.current,
  source: official,
  apps: () => appProtocols.apps(),
  run: runQuietly,
  root: installsDir(),
  registry: registryDir(),
  registered: async () =>
    (await readRegistrations()).registrations.map((r) => ({ id: r.id, port: portOfUrl(r.url), dir: r.dir })),
  installed: () => wakes.registryChanged(),
  /* A fresh clone is put on its newest release before it is installed. */
  releases: { settle: (place) => follower.settle(place) },
  /* And built at that release before it is registered (`moduleBuilds.ts`). */
  build: (copy) => builds.build(copy),
  /* Or, when its release has one, downloaded ready-built instead (`moduleBundles.ts`). */
  bundles,
  log: (line) => console.log(line),
  steps: jobSteps,
})

/* "My modules": what the person installs from a repository that is on no
   official list — through the same install path as the official list, from a
   list kept on this machine only. Every write is the page's alone (`PAGE_ONLY`)
   and no MCP tool reaches it. See `myModules.ts`. */
const mine = myModulesDesk({
  file: myModulesFile(),
  apps: () => appProtocols.apps(),
  official: official.current,
  desk: installs,
  run: account.run,
  git: runQuietly,
  root: installsDir(),
  registry: registryDir(),
  registered: async () => (await readRegistrations()).registrations.map((r) => ({ id: r.id, url: r.url, dir: r.dir })),
  stop: (id) => halt(id),
  changed: () => wakes.registryChanged(),
})
/* A checkout somebody put under `installed/` by hand, from a repository on no
   list, is said once at the start; the modules list offers to keep it. */
void mine
  .adoptable()
  .then((found) => {
    startup.mark('installs scanned')
    for (const one of found) {
      console.log(`kehikko: ${one.id} is installed from ${one.from}, which is on no list; the modules list offers to keep it as one of your modules`)
    }
  })
  .catch(() => {})

/* "Kehikko development": whether the official modules run from Kehikot's releases or from the
   person's own folders, and the one path that moves a module between the two. Every write is the
   page's alone (`PAGE_ONLY`). See `development.ts`. */
const development = developmentDesk({
  db,
  official: official.current,
  installsRoot: installsDir(),
  registrations: async () => (await readRegistrations()).registrations.map((r) => ({ id: r.id, dir: r.dir, keep: r.keep === true })),
  nameOf: (id) => knownName(id),
  copy: (entry) => installs.copy(entry),
  move: (id, dir, how) => restarts.moveModule(id, dir, how),
  point: async (id, dir) => {
    const found = (await readRegistrations()).registrations.find((r) => r.id === id)
    if (!found?.file) return { ok: false, why: `${spokenName(id)} is not registered on this computer any more.` }
    const pointed = pointRegistrationAt(found.file, dir)
    wakes.registryChanged()
    return pointed.ok ? { ok: true } : { ok: false, why: pointed.why }
  },
  tell: (message) => {
    for (const project of listProjects(db)) {
      const out = inbox.notice(project.id, HOST_BY.module, HOST_BY.name, { epic: '', message, level: 'done', refs: [] }, undefined, 'normal', 'host')
      wakes.inboxChanged(project.id, out.rev)
    }
  },
  changed: () => wakes.registryChanged(),
  home: homedir(),
  log: (line) => console.log(line),
})
/* Made once the official list has been read, so a module on the published list counts. */
void official
  .refresh()
  .catch(() => {})
  .then(() => development.boot())
  .catch((error: unknown) => console.log(`kehikko: Kehikko development could not be read: ${String(error)}`))

/* Proposing a registered module for that list, as an issue in this host's
   repository. See `proposals.ts`. */
const proposals = proposalDesk({
  list: official.current,
  run: account.run,
  repo: HOST_REPO,
  registration: async (id) => registered.get(id) ?? (await readRegistrations()).registrations.find((r) => r.id === id) ?? null,
  manifest: async (id) => {
    const registration = registered.get(id)
    return registration ? ((await look(registration)).module ?? null) : null
  },
  remembered: (id) => known(db).get(id) ?? null,
  mine: (id) => readMine(myModulesFile()).modules.find((one) => one.id === id) ?? null,
  installed: (dir) => isInstalled(dir),
})

/**
 * Sweep the registry and ask every registered program what it is.
 *
 * In parallel, because the slow case is a module that is not running and the
 * host waits `MANIFEST_TIMEOUT_MS` for each of those. Serially, five stopped
 * modules would be twelve seconds of a person watching an empty canvas, and the
 * one thing this host must not do is make "not running" look like "broken".
 */
/** Each sweep's number, so a page holding a newer reading can tell an older one that arrives after it. */
let sweeps = 0

async function survey(kept = false): Promise<{
  /** Which sweep this was (`sweeps`): a page takes a reading only over an older one (`newerReading`). */
  swept: number
  presences: (Presence & { state: string | null; agent: AgentAwareness })[]
  /** The host's own door and whether the agent has been told about it. See `hostDoor`. */
  host: { id: string; as: string; url: string; agent: AgentAwareness }
  sweep: RegistrationSweep
  /**
   * Whether this reading rests on the registry read whole: what lets the page say a module is not
   * installed here. False when the folder was there and could not be read (`unreadable`).
   */
  scanned: boolean
  removed: { id: string; name: string; at: number }[]
  protocol: number
}> {
  const swept = ++sweeps
  const found = await readRegistrations()
  startup.mark('registry read')
  /* From each module's kept manifest when it is fresh: see `manifests.ts`. `kept`: whatever is
     kept, however old — the sweep after the host's wait for one module, which changed nothing else. */
  manifests.keepOnly(found.registrations.map((registration) => registration.id))
  /* Copies: what follows writes names and icons onto them, and the kept one is what the module said. */
  const retiredNow = official.retired()
  const presences = await Promise.all(
    found.registrations.map(async (registration) => {
      const note = noteOf(retiredNow, registration.id, (id) => official.current().find((one) => one.id === id)?.name ?? null)
      /* Whose copy it is: the host's own under `installed/`, or a checkout somebody registered (Uninstall only unregisters that). */
      const own = isOwnCheckout(registration.dir, join(installsDir(), registration.id))
      return { ...(await manifests.read(registration, { kept })), ...(note ? { retired: note } : {}), ...(own ? { own: true as const } : {}) }
    }),
  )
  startup.mark('first sweep')
  const knows = agentKnows()

  callers.clear()
  registered.clear()
  for (const registration of found.registrations) {
    callers.set(registration.id, registration.url)
    registered.set(registration.id, registration)
  }
  /* The relay's thread reads where each module is from this, never by asking (`relayFront.ts`). */
  relay?.routes(routingTable())

  /*
   * A name for the ones that could not give one.
   *
   * A module's name comes from the manifest it serves, so a module that is
   * asleep has none, and the page falls back to the id — a canvas labelled
   * `kehikot.checklist` and `kehikot.paper`. That was invisible until modules
   * started sleeping; now it is most of them.
   *
   * What a module IS is remembered — its name, its one-line summary and its
   * tags — and only for a presence that has none. What it currently offers —
   * its tools, its guidance, its protocol range — is a claim about a running
   * program, and the host does not make those on behalf of something that is
   * not answering. See `known.ts`.
   */
  const remembered = known(db)
  const listed = official.current()
  let mineList: ReturnType<typeof readMine>['modules'] | undefined
  for (const presence of presences) {
    if (presence.name) {
      remember(db, presence.id, presence.name, {
        summary: presence.summary,
        tags: presence.tags,
        icon: presence.icon ?? null,
        ...(presence.module ? { reacts: presence.module.reacts, services: providedBy(presence.module) } : {}),
      })
    } else {
      const was = remembered.get(presence.id)
      /* Not answering: the official list, then the installed copy's manifest read as text, then
         what was remembered. A remembered row is as old as the last answer, so it comes last, and
         the row is brought level with what won (`settle`). */
      const entry = listed.find((one) => one.id === presence.id)
      const mine = (mineList ??= readMine(myModulesFile()).modules).find((one) => one.id === presence.id)
      const dir = registered.get(presence.id)?.dir
      const installed = dir ? describeFolder(dir) : null
      const said = settle({
        listed: entry ?? mine ?? null,
        installed: installed?.id === presence.id ? installed : null,
        was: was ?? mine ?? null,
      })
      if (said) {
        presence.name = said.name
        presence.summary = said.summary
        presence.tags = said.tags
        presence.icon = said.icon
        /* What is remembered of the icon is only ever the module's own (`own`), never the list's: the
           machine directory's last-known icon is what the module itself last declared. */
        const changed =
          !was || was.name !== said.name || was.summary !== said.summary || was.icon !== said.own || was.tags.join('\n') !== said.tags.join('\n')
        if (changed && (was || entry || installed)) remember(db, presence.id, said.name, { summary: said.summary, tags: said.tags, icon: said.own })
      }
    }
    /* The icon the page draws: the module's own (as it answered, or as it last
       did), else the official list's. Resolved here, after remembering, so
       what is remembered is only ever what the module itself declared. */
    presence.icon = moduleIconFor(presence.icon, listed.find((one) => one.id === presence.id)?.icon)
    /* `discover.ts` knows only the registration, so its sentences about a module that is not
       running begin with the id. A person reads the name: "Notes is registered at…". */
    presence.line = namedLine(presence.line, presence.id, presence.name ?? nameFromId(presence.id))
    /* What a module that is not answering reacts to: what it last said, else what the official list says. */
    if (!presence.module) {
      const reacts = remembered.get(presence.id)?.reacts ?? listed.find((one) => one.id === presence.id)?.reacts
      if (reacts?.length) presence.reactsKnown = [...reacts]
    }
  }
  /* Where each running module's door is, for keeping it connected while the
     module sleeps (`knownDoors`, `agentSync.ts`). A running module that
     declares none has none to keep. */
  for (const presence of presences) {
    if (!presence.module) continue
    const kept = presence.module.mcp ? doorKept(presence.module.mcp) : null
    if (kept) rememberDoor(db, presence.id, kept)
    else forgetDoor(db, presence.id)
  }
  forgetUnregistered(db, found.registrations.map((r) => r.id))
  /* What the registry held, files the host would not read included: a module
     whose file is there is not uninstalled. Null when the folder could not be
     read, which says nothing about what was removed. */
  lastRegistry = found.unreadable
    ? null
    : new Set([...found.registrations.map((r) => r.id), ...found.rejected.map((one) => idOfFile(one.file))])
  lastPresences.clear()
  for (const presence of presences) lastPresences.set(presence.id, presence)
  /* The retired modules still installed: one Inbox item, put up or taken down. `retired.ts`. */
  offerRetired()
  /* What an update of Kehikot or of a module changed for agents, said once. `agentNews.ts`. */
  tellUpdates(presences)
  /* Whether anything the agent sync cares about moved. It runs only when so. `agentSync.ts`. */
  agentSync.saw(seenOf(presences))
  /* What each module's manifest asks for, kept from the last sweep that READ
     one: a module that was slow to answer one sweep has not stopped having
     asked. Gone with the registration, or with a manifest this host refuses. */
  for (const id of [...lastDeclared.keys()]) {
    const now = lastPresences.get(id)
    if (!now || now.refused) lastDeclared.delete(id)
  }
  for (const presence of presences) {
    if (presence.module) lastDeclared.set(presence.id, presence.module.declares.uses)
  }

  /* What every door is called, so a module that ASKS for a name (`mcp.as`) can
     be told when it is another door's. See `nameRefusal` in `register.ts`. */
  const held = new Map<string, string | null>()
  for (const presence of presences) held.set(presence.id, heldName(presence, presence.id))
  const awareness = (presence: Presence): AgentAwareness => {
    const mcp = presence.module?.mcp ?? null
    const refusal = mcp ? nameRefusal(presence.id, mcp.as, held) : null
    if (refusal) return { kind: 'refused', why: refusal }
    return awarenessOf(mcp ? agentDoorUrl(presence.id, mcp.url) : null, presence.id, knows, mcp?.as)
  }

  return {
    swept,
    /*
     * Each module's kept state travels with its presence, because the page is
     * what greets a module and the greeting is where state has to be — a module
     * that had to ask for it afterwards would draw its defaults first and
     * correct them, which is the visible-flicker failure wearing a different
     * hat. This is the one thing the page carries that it does not read.
     */
    /* Whether the AGENT has been told about each module's MCP door, read from
       the agent's own configuration once per sweep. A module can be running
       perfectly and offering tools that no agent has been told exist; nothing
       errors, the tools are simply absent from the conversation. See
       `agents.ts`. */
    presences: await Promise.all(
      presences.map(async (presence) => {
        const registration = registered.get(presence.id)
        return {
          ...presence,
          state: readState(db, presence.id),
          /* Protocol 2.51.0: what it kept for each of its containers, by kehikko id. */
          kept: readKept(db, presence.id),
          /* Protocol 2.133.0: its instances, by project and space — what it kept and how its
             container is set up there, whatever kehikko shows it (`instanceState.ts`). */
          instances: readInstances(db, presence.id),
          agent: awareness(presence),
          /* Where the registration says the program lives, for the details under a
             row in the module list. Absent for a module somebody starts themselves. */
          dir: registration?.dir,
          /* Which folder and branch it is actually running from, for the
             container's header. See `source.ts`. */
          source: registration
            ? await sourceOf(presence.id, registration.url, registration.dir, presence.reached, systemProcesses)
            : null,
        }
      }),
    ),
    /* The host's own door, read against the same `knows` in the same sweep.
       This is the whole of what the page needs to draw the plug on the host's
       strip with the same states a container's plug has — and it is a READ of
       a file already read; nothing here handshakes with the door or writes
       anything. See `hostDoor` in `register.ts` for the name and the port. */
    host: {
      id: own.module,
      as: own.as,
      url: own.url,
      agent: awarenessAt(own, knows),
    },
    sweep: found,
    scanned: found.unreadable !== true,
    /* The modules uninstalled on this computer and not registered again: their containers say
       "Module removed" with Reinstall (`uninstall.ts`). */
    removed: uninstalledModules(db, new Set(found.registrations.map((r) => r.id))),
    protocol: PROTOCOL,
  }
}

type Swept = Awaited<ReturnType<typeof survey>>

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

/** Which process listens on which port, read once for a while and shared by the sampler and the caller lookup. */
const portListeners = new ListenerTable()

/*
 * Connections nobody reported, on this host's processes and each module's
 * process group, looked at only while a reader asks (`trafficProcesses.ts`).
 */
const sampler = new ProcessSampler({
  record: traffic,
  roots: async () => {
    const roots: Root[] = startedRoots()
    /* A module somebody started by hand: the process listening on its registered port, and what is under it. */
    const held = new Set(roots.map((root) => root.module))
    const unheld = [...registered.values()].filter((one) => !held.has(one.id) && one.url)
    if (unheld.length) {
      const listening = await portListeners.read()
      for (const one of unheld) {
        const port = portOfUrl(one.url!)
        const pid = port === null ? undefined : listening.get(port)
        if (pid && pid !== process.pid) roots.push({ module: one.id, pid, group: false })
      }
    }
    return roots
  },
})

/** Each module this host started, by the pid it started it as: the leader of the module's own process group. */
function startedRoots(): Root[] {
  const roots: Root[] = []
  for (const id of nursery.ids) {
    const pid = nursery.pidOf(id)
    if (pid) roots.push({ module: id, pid, group: true })
  }
  for (const key of versionNursery.ids) {
    const pid = versionNursery.pidOf(key)
    if (pid) roots.push({ module: key.split('@')[0]!, pid, group: true })
  }
  return roots
}

/*
 * Who sent each request this host receives, by the process at the other end of its connection
 * (`callers.ts`): looked up as the request arrives, filed when it has been answered.
 */
const peers = new PeerLookup({
  port: PORT,
  listeners: () => portListeners.read(),
  started: startedRoots,
  unstarted: () => {
    const held = new Set(startedRoots().map((root) => root.module))
    const out: Array<{ module: string; port: number }> = []
    for (const one of registered.values()) {
      const port = one.url && !held.has(one.id) ? portOfUrl(one.url) : null
      if (port !== null) out.push({ module: one.id, port })
    }
    return out
  },
})

/** What the record of what this host receives needs to know about this host: its page, the modules' pages, their names. */
const receivedFrom: ReceivedFrom = {
  pageOrigins: OWN.origins,
  moduleAt: (origin) => {
    /* A frame on its stable address names its module in its name. */
    try {
      const framed = idOfHost(new URL(origin).host)
      if (framed) return framed
    } catch {
      /* Not an address. */
    }
    for (const [id, url] of callers) {
      try {
        if (new URL(url).origin === origin) return id
      } catch {
        /* Not an address; not this one. */
      }
    }
    return null
  },
  nameOf: (id) => knownName(id) ?? nameFromId(id),
}

/** A conversation's place as a person reads it in a caller's name: "Wide · methods". */
function placeSaid(here: { canvas: { name: string } | null; key: string | null; epic: string | null }): string | null {
  return [here.canvas?.name ?? here.key, here.epic].filter(Boolean).join(' · ').slice(0, LIMITS.TRAFFIC_CALLER) || null
}

/** The most the first request on an unnamed connection waits for its process to be found. */
const HOLD_MS = 250

/** How long a row a place token already named waits for its process, to say which it was; it is filed without it after. */
const NAMED_MS = 500

/** How long a row of what was received waits for its caller's process to be found before it is filed without it. */
const FIND_MS = 3000

/** The record of traffic, as `traffic.read` and `traffic.note` answer it. */
const trafficReading = trafficDoor({
  record: traffic,
  budgets: () => budgetRows(account.account(), anonymousBudget(github.stats())),
  limits: () => ({
    github: { account: account.account(), anonymous: anonymousBudget(github.stats()) },
    ...(account.gitlabAccount() ? { gitlab: { account: account.gitlabAccount() } } : {}),
  }),
  read: () => account.watch(),
  processes: (wanted) => (wanted ? sampler.want() : sampler.last),
})

/** How long a freshly installed version gets to answer: a first Vite start optimises its dependencies. */
const VERSION_ANSWERS_WITHIN_MS = 90_000

/** Where a version last ran, so a host that restarted can find the process it left. */
function portFile(id: string, tag: string): string {
  return join(VERSIONS, id, `${tag}.port`)
}

/** The ports the registrations name: not handed to a module started on any port. */
function namedPorts(): Set<number> {
  const ports = new Set<number>()
  for (const registration of registered.values()) {
    const port = portOfUrl(registration.url)
    if (port !== null) ports.add(port)
  }
  return ports
}

function portOfUrl(url: string): number | null {
  try {
    const port = new URL(url).port
    return port ? Number(port) : null
  } catch {
    return null
  }
}

async function registrationOf(id: string) {
  return registered.get(id) ?? (await readRegistrations()).registrations.find((r) => r.id === id) ?? null
}

const versionRuns = new VersionRuns({
  materialiser,
  async source(id) {
    const registration = await registrationOf(id)
    if (!registration) return { why: `${id} is not registered on this computer` }
    if (!registration.dir) return { why: `${id} is registered without a directory, so there is no repository to read its versions from` }
    /* Installed as a bundle: no checkout, so its versions are its releases' bundles. */
    if (isBundle(registration.dir)) return { id, name: known(db).get(id)?.name ?? id, dir: registration.dir, remote: null, bundled: true }
    const remote = await remoteOf(registration.dir)
    if (!remote) return { why: `${registration.dir} has no remote to fetch versions from` }
    return { id, name: known(db).get(id)?.name ?? id, dir: registration.dir, remote }
  },
  /* A version's process outlives a host restart, as a module's does. It is
     taken back only when the process on its remembered port is proven, by its
     working directory, to be running from THIS version's tree — a tree this
     host made, under its own directory, which nothing else runs from. */
  async adoptable(id, tag, tree: Tree) {
    let port: number
    try {
      port = Number(readFileSync(portFile(id, tag), 'utf8').trim())
    } catch {
      return null
    }
    if (!Number.isInteger(port) || port <= 0) return null
    try {
      const pid = await systemProcesses.listenerOf(port)
      if (pid === null) return null
      const cwd = await systemProcesses.cwdOf(pid)
      return cwd && within(cwd, tree.dir) ? port : null
    } catch {
      return null
    }
  },
  /* Beside the module's own port: modules on this machine sit ten apart, so
     the five above a module's port are its own to use. Then any free port of the band. */
  async port(id, taken) {
    const registration = await registrationOf(id)
    const base = registration ? portOfUrl(registration.url) : null
    const candidates = base === null ? [] : [5, 6, 7, 8, 9].map((n) => base + n)
    /* `free` asks every address a port can be held on, not `127.0.0.1` alone; and the fallback is
       the protocol's band, never port 0 (`modulePorts.ts` says why). */
    for (const port of candidates) {
      if (!taken.has(port) && (await free(port))) return port
    }
    const named = namedPorts()
    return modulePort({ taken: (port) => taken.has(port) || named.has(port) })
  },
  spawn(key, tree, port, log) {
    const at = key.lastIndexOf('@')
    const id = key.slice(0, at)
    const tag = key.slice(at + 1)
    /* Its own registry: a module's dev server registers wherever it answers,
       and a version answering on its own port must not rewrite the
       registration that points at the module's checkout. */
    const registry = join(VERSIONS, id, `${tag}.registry`)
    mkdirSync(registry, { recursive: true })
    const url = `http://127.0.0.1:${port}`
    const ran = start({
      dir: tree.dir,
      script: tree.script,
      port,
      url,
      command: `PORT=${port} ${tree.script}`,
      env: { KEHIKOT_MODULES_DIR: registry },
      log,
    })
    if (!ran.ok || !ran.child) return { ok: false, why: ran.why ?? 'it could not be started' }
    versionNursery.keep(key, { child: ran.child, at: Date.now(), url, ...(ran.token ? { token: ran.token } : {}) })
    writeFileSync(portFile(id, tag), `${port}\n`)
    return { ok: true }
  },
  async answered(origin) {
    const until = Date.now() + VERSION_ANSWERS_WITHIN_MS
    while (Date.now() < until) {
      if (await answered(origin, [WELL_KNOWN])) return true
    }
    return false
  },
  stop(key, instance: Instance) {
    if (versionNursery.holds(key)) {
      versionNursery.stop(key)
      return
    }
    /* Adopted after a restart: stopped only through the same proof it was
       adopted by — see `takeOver`, which signals nothing unless the listener
       runs from the tree. */
    const tree = materialiser.prepared(instance.id, instance.tag)
    if (!tree || instance.port === null) return
    void takeOver(key, { dir: tree.dir, script: tree.script, port: instance.port, url: instance.origin ?? '', command: '' }, systemProcesses)
  },
  changed: () => wakes.registryChanged(),
  log: (line) => console.log(line),
})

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

/** Each module's presence from the last sweep, for the names and versions the picker shows. */
const lastPresences = new Map<string, Presence>()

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
/** The names of the services a module's manifest provides. */
const providedBy = (module: { services?: Record<string, unknown> }): string[] => Object.keys(module.services ?? {})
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
/** Every module id the registry held at the last sweep, or null when it could not be read. See `sweep`. */
let lastRegistry: ReadonlySet<string> | null = null

/** What each module's manifest asks for (`declares.uses`), as a sweep last read it. No call can write it. */
const lastDeclared = new Map<string, readonly string[]>()
/** Whether this module's manifest asks for the capability: what every method is held to. See `Grants`. */
const declared = (module: string, capability: string): boolean =>
  lastDeclared.get(module)?.includes(capability) === true

/** When each module's manifest was last read again outside a sweep (`rereadDeclared`). */
const rereadAt = new Map<string, number>()
/** At most this often per module: a module asking undeclared in a loop costs one manifest read every few seconds, no more. */
const REREAD_MS = 5000

/**
 * Read one module's manifest now, for a question about to be refused on the last sweep's reading of it:
 * a module that has just (re)started asks at once, before the next sweep has read what it declares,
 * and was told its manifest "does not ask for" a capability it names. True when what it declares changed.
 */
async function rereadDeclared(module: string): Promise<boolean> {
  const now = Date.now()
  if (now - (rereadAt.get(module) ?? 0) < REREAD_MS) return false
  rereadAt.set(module, now)
  const registration = (await readRegistrations()).registrations.find((r) => r.id === module)
  if (!registration) return false
  const presence = await look(registration).catch(() => null)
  if (!presence?.module || presence.refused) return false
  const was = lastDeclared.get(module)
  const uses = presence.module.declares.uses
  lastDeclared.set(module, uses)
  return !was || was.length !== uses.length || was.some((one, at) => one !== uses[at])
}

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

/**
 * What the supervisor believes about each module between one look and the next (`supervisor/state.ts`):
 * starting, asleep, the run whose end is news, its exit, stopped by the person, failed, in an update's
 * hand, somebody else's that went, each one's scope, its ends and the wait after one, and whose process
 * last answered. Named here as before; the operations that change several at once are on `states`.
 */
const states = new ModuleStates()
const { starting, sleeping, stoppedByPerson, failures, working, inHand, theirs, scopeRead, answeredBy } = states

/** What an update has reached, per checkout, for a page that was not there when it began. */
const progress = new Map<string, UpdateStep>()
/** The one way to stop a press's update before it merges: its own signal, never the request's (a closed page or panel is not a cancel). */
const updateCancels = new Map<string, AbortController>()

/** Which modules are running older code than their checkout. See `stale.ts`. */
const staleness = new Staleness()

/** The app is stopping this host, and the host is stopping what it started. Nothing is started from here on. */
let going = false

/**
 * The module processes this host runs (`supervisor/processes.ts`): the only place a module's script
 * is run, and the only writer of the nursery's children. An end that is news goes to `Supervisor.ended`.
 */
const processes = new Processes({
  states,
  nursery,
  addresses: () => ADDRESSES,
  namedPorts,
  startup,
  manifests,
  staleness,
  onEnded: (id, at, code) => void supervisor.ended(id, at, code),
})

/*
 * An app restart held behind queued work (protocol 2.110.0, `restartHold.ts`): "Restart to update"
 * asks the work queue that holds restarts, and the queue's server says when it may go. Looked over
 * below (`restartHoldOver`), so one whose queue is gone goes all the same.
 */
const restartHold = new RestartHold({
  providers: () => servicesHere(WORK_QUEUE, null, null).map((one) => ({ module: one.module, name: one.name, descriptor: one.descriptor })),
  call: (module, path, body, ms) => callModule({ originOf: async (id) => (await readRegistrations()).registrations.find((r) => r.id === id)?.url ?? null }, module, path, body, ms),
  look: holderLook({
    inHand: (id) => moduleInFlight(id) || working.has(id) || jobSteps.get(id)?.ended === false,
    stopped: (id) => stoppedByPerson.has(id) || failures.has(id),
    uninstalled: (id) => /* None said to be registered: what is, is the sweep's to forget. */ uninstalledModules(db, new Set()).some((one) => one.id === id),
    registration: async (id) => (await readRegistrations()).registrations.find((r) => r.id === id) ?? null,
    look: (registration) => look(registration, fetch, HOLD_LOOK_MS),
  }),
  bootAt: restartEnv.bootAt,
})

/** The host is starting, updating or restarting a module, or is about to. */
const moduleInFlight = (id: string): boolean =>
  supervisor.isStarting(id, Date.now()) || inHand.has(id) || restarts.pressedStarts.has(id) || theirs.has(id) || states.heldAfterEnd(id, Date.now())

/**
 * Which modules are on a kehikko that a live page says it has open.
 *
 * The whole activation rule, and it is one sentence: a module is needed when
 * somebody is looking at a canvas that has it — or when a container's scope,
 * which the person picked, keeps it (This computer always, Project while in
 * its project; see `wanted`). Two windows on two kehikot need
 * the union — `open.ts` refuses to collapse those into one answer for an agent
 * and hands them over uncollapsed here, because two screens is not an ambiguity
 * when the question is "is anybody looking at this".
 *
 * Local: a sqlite read and a map in memory, no network at all. That is what
 * lets the reaper run on a timer without the timer costing anything.
 */
function neededNow(now = Date.now()): Set<string> {
  return wantedNow(now).needed
}

/**
 * What is needed, and what is warm: every module on another kehikko of a
 * project a live page has open, in the order to start them — the project's
 * kehikot in their order, then each one's containers — unless the person
 * turned "Keep this project's modules running" off (`keepRunning.ts`). A
 * module on both is needed, not warm. Local, like `neededNow`.
 *
 * The module holding an app restart is needed too (`restartHold.ts`): stopped for being idle, it could
 * never let the restart go.
 */
function wantedNow(now = Date.now()): Wanted {
  const holder = restartHold.holder()
  const out = wanted(listCanvases(db), new Set(openness.every(now)), keepingOf(db), (placement) =>
    keptScope(scopeRead.get(placement.i), placement.scope),
  )
  if (holder !== null && registered.has(holder)) {
    out.needed.add(holder)
    out.warm.delete(holder)
  }
  return out
}

/**
 * The press path (`supervisor/restarts.ts`): a person's Start or Restart, an update's restart, the
 * start a module set to keep running moves at, and settling or rolling back a swapped-in version.
 * `releases`, `builds` and `anywayWorld` are made further down, so they are handed over as getters.
 */
const restarts: Restarts<Swept> = new Restarts<Swept>({
  states,
  processes,
  nursery,
  registered,
  manifests,
  development,
  get releases() {
    return releases
  },
  get builds() {
    return builds
  },
  bundles,
  restartEnv,
  wakes,
  get anyway() {
    return anywayWorld
  },
  addresses: () => ADDRESSES,
  startable,
  installedPlace,
  spokenName,
  knownName,
  firstPort: (id) => official.current().find((one) => one.id === id)?.port ?? null,
  tellRolledBack: tellInboxes,
  sweepSince,
  told: (view: Swept): Swept => supervisor.told(view),
})

/**
 * A module's update (`supervisor/moduleUpdate.ts`): a press's, an automatic one's, and the release put
 * in place while a module is down. `auto`, `releases` and `builds` are made further down, so they are
 * handed over as getters.
 */
const moduleUpdate = moduleUpdates({
  states,
  nursery,
  registered,
  manifests,
  staleness,
  restarts,
  restartEnv,
  jobSteps,
  progress,
  sweeper,
  wakes,
  get auto() {
    return auto
  },
  get releases() {
    return releases
  },
  get builds() {
    return builds
  },
  sweep,
  govern,
  neededNow,
  registrationOf,
  startable,
  installedPlace,
  readyBuilt,
})

/**
 * The module supervisor (`supervisor/supervisor.ts`): which module to start and stop, and when; what
 * a run that ended means; the tethers, the watch and the reaper. What it reads of the rest of the
 * host is handed over here. `releases`, `auto`, `builds`, `boot` and `copiesPass` are made further
 * down, so they are handed over as getters and functions, read when they are used.
 */
const supervisor: Supervisor<Swept> = new Supervisor<Swept>({
  states,
  processes,
  nursery,
  registered,
  lastPresences,
  manifests,
  idleness,
  staleness,
  holds: {
    get releases() {
      return releases
    },
    get builds() {
      return builds
    },
    get auto() {
      return auto
    },
  },
  boot: {
    holds: (id) => boot.holds(id),
    pump: () => boot.pump(),
    checkWhenUp: (place) => boot.checkWhenUp(place),
    runHeldChecks: () => boot.runHeldChecks(),
    backfilled: () => copiesPass.backfilled(),
    backfill: () => copiesPass.backfill(),
  },
  development,
  restarts,
  startup,
  wakes,
  sweep,
  seen: () => sweeper.seen,
  sweeping: () => sweeper.sweeping,
  pageView: (view) => pageView(view),
  going: () => going,
  wanted: wantedNow,
  startable,
  installedPlace,
  /* A module that is not registered (uninstalled; its containers say so) runs no pinned version. */
  reconcileVersions: (now, mayStart) => {
    const canvases = listCanvases(db).map((canvas) => ({ ...canvas, placements: canvas.placements.filter((p) => registered.has(p.i)) }))
    versionRuns.reconcile(pinUses(canvases), pinsNeeded(canvases, new Set(openness.every(now))), mayStart)
  },
  whileStopped: moduleUpdate.whileStopped,
  spokenName,
})

/** Every fact the policy is allowed to consider, gathered in one place (`Supervisor.standings`). */
function standings(presences: readonly Presence[], now: number): Standing[] {
  return supervisor.standings(presences, now)
}

/** Run one module's script because a kehikko somebody has open needs it (`Supervisor.begin`). */
function begin(id: string, why?: string): void {
  supervisor.begin(id, why)
}

/** Decide and act, from a sweep already in hand (`Supervisor.govern`). */
function govern(presences: readonly Presence[], mayStart = true): void {
  supervisor.govern(presences, mayStart)
}

/**
 * A module the app installed runs its repository's releases.
 *
 * Installed modules (`installs.ts`) live in a folder this host owns and nobody
 * works in. It runs the newest release this host can run — its tags fetched,
 * and the newer release's tag checked out — so what the app runs is what was
 * released (`moduleReleases.ts`). A repository with no release yet is brought
 * level with `main` instead, fast-forward only, as before releases.
 *
 * A start never waits for that. The copy starts as it is; the check runs beside
 * it (`releaseWait.ts`), and a newer release it finds is put in place when the
 * module next stops (`whileStopped`) or is restarted (`restart`), or when the
 * person presses Update. A module that is running is never changed under the
 * person using it. `update` refuses a copy with changes of its own, and then
 * the copy stays as it is and the log says why.
 */
const releases = new ReleaseWaits({
  check: async (place) => {
    startup.mark('first release check begins')
    const before = auto.mark()
    const reading = await readCheckout(place, true)
    startup.mark('first release check done')
    /* The same reading decides "Keep modules up to date automatically": no check of its own. */
    void auto.found([reading], before)
    return foundIn(reading)
  },
  apply: moduleUpdate.level,
  log: (line) => console.log(line),
})

/** `startable`, with an installed copy given the host's own Bun first on its PATH; a checkout is left as it is. */
function startable(registration: Registration | null): Startable {
  return withOwnBun(startableAsIs(registration), !!registration?.dir && isInstalled(registration.dir))
}

/** An installed copy, under `installsDir`: the only kind that runs releases and is built here. Never a checkout somebody edits. */
function isInstalled(dir: string): boolean {
  return isUnder(dir, installsDir())
}

/** An installed module's place, with the follower that reads its releases; null for anything else. */
function installedPlace(id: string): Place | null {
  const dir = registered.get(id)?.dir
  return dir && isInstalled(dir) ? { id, name: knownName(id) ?? id, dir, releases: follower, build: buildPlace, bundles, gitCopy: gitCopyOf } : null
}

/** Whether a registered module is an installed copy. */
function isInstalledId(id: string): boolean {
  const dir = registered.get(id)?.dir
  return !!dir && isInstalled(dir)
}

/**
 * "Keep modules up to date automatically" (`autoUpdates.ts`). Handed what the
 * checks that already run read; puts an update in place through the same
 * `updateModule` a press runs, so the restart rules are a press's. What it
 * waits for — off screen, stopped — is decided again whenever `act` runs.
 */
/** How many automatic updates go at once (`AutoUpdates`): as many as installs and updates have slots (`jobSteps.ts`). */
const AUTO_UPDATES_AT_ONCE = SLOTS
const auto = new AutoUpdates({
  on: () => readAutoUpdates(db),
  facts(id) {
    const registration = registered.get(id)
    if (!registration) return null
    return {
      name: knownName(id) ?? id,
      installed: isInstalledId(id),
      pinned: pinSummary(listCanvases(db))[id]?.versions ?? [],
      running: nursery.holds(id) || answeredBy.has(id),
      onScreen: neededNow().has(id),
      holdsShells: holdsShells({ id, holds: sweeper.holdsSaid.get(id) }),
      kept: registration.keep === true,
      busy: progress.has(id) || inHand.has(id) || releases.applying(id) || builds.busy(id),
    }
  },
  apply: (id) => because('auto-update puts a release in place', () => moduleUpdate.applyAutomatically(id)),
  changed: () => wakes.updatesChanged(),
  steppedBack: (_id, name, to) => tellSteppedBack(name, to),
  log: (line) => console.log(line),
  /* A restart that brings several modules along puts them on their releases side by side. */
  atOnce: AUTO_UPDATES_AT_ONCE,
})

/**
 * The host's first moments (`supervisor/boot.ts`): at host start, with "Keep modules up to date
 * automatically" on, an installed copy is held back until its own copy was read, those on screen
 * first; and a release check waits until the open kehikko is up, or `DEFER_FOR_MS` after this host
 * began.
 */
const boot = new BootWindow<Swept>({
  autoUpdates: readAutoUpdates(db),
  isInstalled: isInstalledId,
  registered: () => registered.keys(),
  installedPlace,
  readCheckout: (place) => readCheckout(place, false),
  /* Queued synchronously: from here `auto.pending` holds it back. */
  found: (reading) => void auto.found([reading]),
  wanted: () => wantedNow(),
  seen: () => sweeper.seen,
  notice: (presences, now) => supervisor.notice(presences, now),
  govern: (presences) => govern(presences),
  told: async (view) => wakes.registryChanged(await pageView(view)),
  check: (place) => void releases.started(place),
  startup,
})
boot.start()

/**
 * Installed modules are built once, here, at install and at update — never at
 * a start — and one at a time. See `moduleBuilds.ts`. A module somebody
 * registered from their own checkout is never built: it keeps Vite.
 */
const builds = new ModuleBuilds({
  build: (copy, options) => runBuild(copy, { ...options, log: buildLog(copy.id) }),
  head: (dir) => headOf(dir),
  stamp: (dir, commit) => builtAt(dir, commit),
  hasScript: (dir) => adoptedReadyBuilt(dir),
  async running(id) {
    if (nursery.holds(id)) return true
    const registration = registered.get(id)
    /* Through the kept manifests: the backfill asks this of every installed copy. */
    return registration ? (await manifests.read(registration)).reached : false
  },
  unable: () =>
    whyNoBuilds(async () => {
      const ran = await runQuietly(['bun', '--version'])
      return ran.ok ? ran.out : null
    }),
  logOf: (id) => logFile(id),
  log: (line) => console.log(line),
  changed: () => wakes.registryChanged(),
  /* A start put off while its module was being built happens now. */
  finished: (id) => {
    if (!registered.has(id)) return
    void sweep()
      .then((view) => govern(view.presences))
      .catch(() => null)
  },
})

/** The module's log, made ready to be appended to; null when it cannot be. */
function buildLog(id: string): string | null {
  const file = logFile(id)
  try {
    readyLog(file)
    return file
  } catch {
    return null
  }
}

/** An installed copy, built for the commit it is on now: the `build` of its `Place`. */
function buildPlace(place: Place) {
  return builds.build({ id: place.id, name: place.name, dir: place.dir })
}

/** Whether a module's page is served ready-built once it is updated: an installed copy with a `build` script. */
function readyBuilt(dir: string): boolean {
  return isInstalled(dir) && adoptedReadyBuilt(dir)
}

/**
 * The pass over the installed copies, once per start, and how a copy runs, for its details. See
 * `buildPass.ts`.
 */
const copiesPass = buildPass({
  registered,
  knownName,
  isInstalled,
  builds,
  nursery,
  starting,
  wantedNow,
  versionRuns,
  materialiser,
  pinned: () => new Set(pinUses(listCanvases(db)).keys()),
  versions: VERSIONS,
  installs: installsDir,
  run: runQuietly,
  startup,
})

/** Stop a module this host holds, on purpose: its exit is not news (`Processes.halt`). */
function halt(id: string): ReturnType<Nursery['stop']> {
  return processes.halt(id)
}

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
 * waiting for a focus or a reload. See `registryWatch.ts`.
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
})

/**
 * What `/host/modules` answers, from a sweep in hand: the host's words on it (`told`) and what each
 * pinned version is doing. Also what the host's wait for a module it started sends with its news.
 */
async function pageView(view: Swept, press = false): Promise<Swept & { pins: Awaited<ReturnType<typeof pins.views>> }> {
  const open = new Set(openness.every())
  pins.recordLatest(open, view.presences)
  /* The pinned versions' manifests are kept as the registered modules' are (`Pins`): this
     answer is read on every look, and every look used to ask every running version. */
  const page = supervisor.told(view)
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

/** Said in every project's Inbox, by the host: a new version did not start and the one before runs again; a held restart goes. */
function tellInboxes(sentence: string): void {
  for (const project of listProjects(db)) {
    const out = inbox.notice(project.id, HOST_BY.module, HOST_BY.name, { epic: '', message: sentence, level: 'done', refs: [] }, undefined, 'normal', 'host')
    wakes.inboxChanged(project.id, out.rev)
  }
}

/** The modules whose registration says `keep` and that answered the last sweep. */
async function keptAndRunning(): Promise<string[]> {
  const presences = sweeper.seen ? ((await sweeper.seen.catch(() => null))?.presences ?? []) : []
  return presences.filter((presence) => presence.reached && registered.get(presence.id)?.keep === true).map((presence) => presence.id)
}

/*
 * What the modules on an open kehikko declared for their headers, as the
 * pages say it, and the road an agent's `press_item` takes to a frame. See
 * `headers.ts`.
 */
/*
 * The Claude Code skills a module offers, and the person's presses on them. See
 * `skills.ts`. The module's origin is its registration's and its skills are
 * what its manifest says now; nothing about either comes from the request.
 */
const skillDesk = skillsRoute({
  nameOf: (id) => knownName(id) ?? nameFromId(id),
  loaders: skillLoaderNames,
  lookup: async (id) => {
    /* Kehikot's own skills: the host's, read from this host's own origin, never from the registry. */
    if (id === HOST_ID) return { ok: true, module: HOST_ID, name: 'Kehikot', origin: ownOrigin, skills: ownSkillDeclarations() }
    const registration = (await readRegistrations()).registrations.find((r) => r.id === id)
    if (!registration) return { ok: false, status: 404, why: `Nothing is registered as "${id}".` }
    const presence = await look(registration)
    if (!presence.module) {
      return {
        ok: false,
        status: 409,
        why: `${presence.name ?? id} is not answering, so this host cannot read the skills it offers. Start it and try again.`,
      }
    }
    return {
      ok: true,
      module: id,
      name: presence.module.name,
      origin: registration.url,
      skills: presence.module.declares.skills ?? [],
      installs: installsSkills(presence.module),
    }
  },
})

/*
 * Keeping every module's tools and skills set up in the person's agent, as the
 * app-wide Settings say. See `agentSync.ts` for when it runs and what it never
 * touches, and `agentSettings.ts` for where the settings are kept.
 */

/** Every registered module as the sync reads it, and the host's own door first. */
function seenOf(presences: readonly Presence[]): ModuleSeen[] {
  const doors = knownDoors(db)
  /* The door a module that is not running had when it last was, at the address
     its registration gives now. See `knownDoors`. */
  const remembered = (presence: Presence) =>
    presence.module ? null : rememberedMcp(doors.get(presence.id), registered.get(presence.id)?.url)
  const held = new Map<string, string | null>()
  for (const presence of presences) {
    const asleep = remembered(presence)
    held.set(presence.id, asleep ? doorName(presence.id, asleep.as) : heldName(presence, presence.id))
  }
  /* The host offers skills of its own (`ownSkills.ts`), fetched from its own origin like a module's. */
  const host: ModuleSeen = { id: own.module, name: 'Kehikot', answering: true, version: HOST_VERSION, door: own, refusal: null, origin: ownOrigin, skills: ownSkillDeclarations() }
  return [
    host,
    ...presences.map((presence): ModuleSeen => {
      const mcp = presence.module?.mcp ?? remembered(presence)
      const refusal = mcp ? nameRefusal(presence.id, mcp.as, held) : null
      return {
        id: presence.id,
        name: presence.module?.name ?? presence.name ?? presence.id,
        answering: Boolean(presence.module),
        version: presence.module?.version ?? null,
        door: mcp && !refusal ? { module: presence.id, as: doorName(presence.id, mcp.as), url: agentDoorUrl(presence.id, mcp.url), transport: mcp.transport } : null,
        refusal,
        origin: registered.get(presence.id)?.url ?? '',
        skills: presence.module?.declares.skills ?? [],
        installs: presence.module ? installsSkills(presence.module) : false,
      }
    }),
  ]
}

/**
 * Where the sync's Inbox lines go: the projects a page has open, else the
 * first project whose folder is there. The record is per project; these are
 * about the machine, so they go where the person is looking.
 */
function settingsProjects(): number[] {
  const open = new Set(openness.every())
  const canvases = listCanvases(db)
  const looking = [...new Set(canvases.filter((one) => open.has(one.id)).flatMap((one) => (one.project === null ? [] : [one.project])))]
  if (looking.length) return looking
  const first = listProjects(db).find((one) => !one.missing)
  return first ? [first.id] : []
}

/*
 * Whose choice the sync acts on: the agent module that provides `agent.setup` (protocol 2.91.0) and
 * holds it as its own settings, read at its door through the same desk as Settings › Modules; it is
 * changed only by the person's press in a form (`/host/module-settings/set`). `agentSetup.ts`.
 */
const setupDeps: SetupDeps = {
  db,
  providers: () => servicesHere(AGENT_SETUP, null, null).map((one) => ({ module: one.module, name: one.name, descriptor: one.descriptor })),
  read: async (module) => {
    const got = await moduleSettings.read(module, null)
    return got.ok ? { ok: true, values: got.values, problem: got.problem } : { ok: false, why: got.why }
  },
}

/** Whoever is waiting on what the agent sync says (an Uninstall, for its summary): each line goes to each, beside the Inbox. */
const agentTold: string[][] = []
function heardBy<T extends Pick<SyncDeps, 'tell' | 'trouble'>>(speech: T): T {
  return { ...speech, tell: (line: string) => {
    for (const told of agentTold) told.push(line)
    speech.tell(line)
  } }
}

const agentSync = new AgentSync({
  db,
  refresh: () => refreshChoice(setupDeps),
  /* The sweep it was poked by (`saw`), not one of its own: a sweep asks every module that is not
     answering, and at a cold start each module coming up poked it again. */
  modules: () => because('your agent’s setup', async () => seenOf((await (sweeper.seen ?? sweep())).presences)),
  known: () => agentKnows(),
  skillsRoot: () => claudeSkillsDir(),
  nameOf: knownName,
  loaders: skillLoaderNames,
  /* The host is never "no longer registered": its own skills are never tidied away. */
  registry: () => withHost(lastRegistry),
  ...heardBy(settingsInbox(inbox, settingsProjects, (project, rev) => wakes.inboxChanged(project, rev))),
})

const settingsDesk = settingsRoute({
  db,
  status: () => agentSync.status(),
  setup: () => holderOf(setupDeps.providers()),
  noticesChanged: () => {
    for (const one of trackerNotices.restate(listProjects(db).map((project) => project.id))) wakes.inboxChanged(one.project, one.rev)
  },
  /* On: the rest of the open project starts now. Off: it is no longer warm,
     and the reaper stops it after the grace period like anything unneeded. */
  projectKnown: (project) => listProjects(db).some((one) => one.id === project),
  modulesChanged: () => {
    void sweep()
      .then((view) => govern(view.presences))
      .catch(() => null)
  },
  /* On: what the last checks found is decided again, now. Off: nothing waits. */
  updatesChanged: (on) => void auto.turned(on),
  skillsAt: () => claudeSkillsDir(),
})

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

const inboxRoutes = inboxDesk({
  inbox,
  pathOf: (project) => projectById(db, project)?.path,
  /* What an entry's module and place are checked against: what is installed (as of the last
     sweep; nothing before one), the project's kehikot, its epics and its tree of spaces. */
  present: (project) => {
    const kehikot = listCanvases(db).filter((one) => one.project === project)
    const root = projectById(db, project)?.path
    return {
      modules: lastRegistry,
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
  messagesChanged: (project) => wakes.messagesChanged(project),
  changed: (project, rev) => {
    wakes.inboxChanged(project, rev)
    /* A module's report (an agent's activity among them) moved the Inbox: whose turn a step is may have too
       (protocol 2.119.0) — only where a conversation was started for a step, whose facts the turn is read from. */
    const root = projectById(db, project)?.path
    if (root && hasStepRuns(db, project)) stepNews.moved(root, null)
  },
  /* A tracker notice's ref and page: what pressing it picks on a kehikko, or opens. */
  linkOf: (project, module, id) => (module === TRACKER_NOTICES_MODULE ? trackerNotices.link(project, id) : null),
  /* The retired modules' "Uninstall them?": the host does it itself. `retired.ts`. */
  /* An agent's proposal to clear items: Clear them / Keep them, the host's own act. `clearing.ts`. */
  hostAnswer: (project, entry, text) =>
    isHostQuestion(entry, 'answer') && entry.module === CLEARING_MODULE
      ? clearing.answer(project, entry, text)
      : isHostQuestion(entry, 'answer') && entry.module === RETIRED_INBOX_MODULE && entry.id === RETIRED_ITEM
        ? retiredOffers.answer(text)
        : /* A quiet worktree's line: Keep, Finish or Remove folder, the person's press. `checkoutCare.ts`. */
          isHostQuestion(entry, 'answer') && entry.module === QUIET_MODULE
          ? checkoutCare.answer(project, entry.id, text)
          : /* A space an agent finished: Reopen or Keep it finished. `checkoutCare.ts`. */
            isHostQuestion(entry, 'answer') && entry.module === SPACES_INBOX_MODULE
            ? checkoutCare.answerFinished(project, entry.id, text)
            : /* The move to the tree for a project whose `.kehikot` git tracks: Move it or Not now. `treeOffer.ts`. */
              isHostQuestion(entry, 'answer') && entry.module === TREE_INBOX_MODULE
              ? treeOffer.answer(project, entry.id, text)
            : /* An agent's ask to restart a module, or one agents' restarts did not bring back. `agentRestarts.ts`. */
              isHostQuestion(entry, 'answer') && entry.module === RESTARTS_MODULE
              ? agentRestarts.answer(project, entry, text)
              : /* Kehikot has been slow: Record performance, Not now, Copy summary, Show folder, Done. `slowOffer.ts`. */
                isHostQuestion(entry, 'answer') && entry.module === SLOW_INBOX_MODULE
                ? slowOffer.answer(project, entry.id, text)
                : null,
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
})
/* What outlived a restart is said again; what is past its Undo leaves the list. */
clearing.restate()
setInterval(() => because('inbox: clearings past their undo', () => clearing.restate()), 10 * 60_000).unref?.()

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
const adoption = new Adoption({
  db,
  notices: trackerNotices,
  entry: (project, module, id) => inbox.entry(project, module, id),
  open: (project) => inbox.open(project),
  pathOf: (project) => projectById(db, project)?.path ?? null,
  epics: (root) => {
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
  },
  rows: (root) => trackers.rowsHeld(root),
  editRef: (root, epic, ref, parts, add) => editEpicRef(root, epic, ref, parts, add),
  providers: (service, root) => servicesHere(service, root, null),
  originOf: async (module) => (await readRegistrations()).registrations.find((r) => r.id === module)?.url ?? null,
  kehikkoAt: (project, key, space) => kehikkoOf(listCanvases(db), project, key, keyOf(space ?? []), spaceKehikot.all()),
  changed: (project) => {
    const root = projectById(db, project)?.path
    const out = trackerNotices.restateOne(project, root ? epicsByRef(root) : undefined)
    wakes.inboxChanged(project, out.rev)
  },
})
/** Which agent does a task on a kehikko: the one service calls start (`taskAgentOn`). */
const taskAgentDeps: TaskAgentDeps = {
  providers: (service, root) => servicesHere(service, root, null),
  agentsOn: (project, key) => {
    const canvas = listCanvases(db).find((one) => one.project === project && one.key === key)
    const agents = canvas ? agentModulesOfCanvas(canvas) : []
    const names = Object.fromEntries(agents.map((id) => [id, lastPresences.get(id)?.module?.name ?? lastPresences.get(id)?.name ?? knownName(id) ?? nameFromId(id)]))
    return { agents, primary: readKehikkoSettings(db, project, key).primary, names }
  },
  resting: restingAgents,
}
/*
 * What the page reads alongside a project's inbox: each item's line after an adopt (`/host/inbox/afters`) and the
 * conversations preparing a draft (`/host/service-calls/drafts`). Read again by the host on news of the inbox, and
 * told to the pages (`reads`) only when what they answer changed (#548, `server/base/settled.ts`). By project id.
 */
const pageReads = new AskedReads()
const pageReadsTold = new Told()
wakes.listen((news) => {
  /* The inbox moves whose conversations are live where; the epics, the tree of spaces: both move the parents' view. */
  const said = news as { inbox?: unknown; epics?: unknown }
  const project = typeof said.inbox === 'number' ? said.inbox : said.epics
  if (typeof project !== 'number') return
  void pageReads.print(String(project)).then((print) => {
    if (pageReadsTold.changed(String(project), print)) wakes.readsChanged(project, print)
  })
})
const adoptDesk = adoptRoutes({
  adoption,
  untracked: (project) => trackerNotices.untracked(project),
  hasProject: (project) => projectById(db, project) !== null,
  asked: pageReads,
})

/*
 * A module's call of another module's service, relayed (protocol 2.116.0): from a page on the person's
 * press and Start in the dialog, from a module's server for a conversation, within limits. `serviceCalls.ts`.
 */
/* What conversations started, by whom: one store, what parent spaces started among it (protocol 2.128.0). */
const agentStarts = new AgentStarts(db)
const serviceCalls: ServiceCalls = new ServiceCalls({
  starts: agentStarts,
  /* A parent space's switch, stop and the person's limits for what it starts (protocol 2.128.0). `orchestrator/`. */
  parentOf: (parent) => orchestration.of(parent),
  /* Stacked starts: a blocks link marked so lets a parent's next step start on the blocker's unmerged branch. */
  stackOn: (project, spaces) => watching?.watcher.stackedOn(project, spaces) ?? null,
  stacked: (project, start, blocker, branch) => watching?.watcher.stacked(project, start, blocker, branch),
  known: (module) => callers.has(module),
  may: (module, capability) => declared(module, capability),
  nameOf: personName,
  pathOf: (project) => {
    const at = projectById(db, project)
    return at && !at.missing && !isReadOnlyRoot(at.path) ? at.path : null
  },
  kehikkoAt: (project, key, space) => kehikkoOf(listCanvases(db), project, key, keyOf(space ?? []), spaceKehikot.all()),
  taskAgent: (project, root, kehikko) => taskAgentOn(taskAgentDeps, project, root, kehikko),
  providers: (service, root) => servicesHere(service, root, null),
  originOf: async (module) => (await readRegistrations()).registrations.find((r) => r.id === module)?.url ?? null,
  wake: (module, within) => wakeAgent(module, 'it is being started for work a module asked for', within),
  resolve: (token) => placeRoutes.resolve(token, null),
  uidOf: (project) => projectById(db, project)?.uid ?? null,
  rule: () => readStartsRule(db),
  atWork: (one) => atWork({ originOf: async (module) => (await readRegistrations()).registrations.find((r) => r.id === module)?.url ?? null }, one),
  list: (project, items) => wakes.inboxChanged(project, inbox.report(project, STARTS_MODULE, STARTS_BY, items, { origin: 'host' }).rev),
  failed: (row, why) => {
    const out = inbox.notice(row.project, row.agent.module, row.agent.name, { epic: row.place?.epic ?? '', message: why, level: 'attention', refs: [] }, row.place?.kehikko ?? undefined)
    wakes.inboxChanged(row.project, out.rev)
  },
  news: (project) => {
    wakes.inboxChanged(project, inbox.touched(project))
    /* A start's row moved, one for a step among them: whose turn that step is may have too (protocol 2.119.0). */
    const root = projectById(db, project)?.path
    if (root) stepNews.moved(root, null)
    /* A run a parent started may have ended: what waits in its queue may start now. */
    drainSoon(project)
  },
  steps: new StepFolders({ projectById: (id) => projectById(db, id), checkouts: spaceCheckouts, rows: spaceCheckoutRows, spaces: stepSpaces, changed: (folder) => changedIn(runOwnGit, folder) }),
})
/*
 * Parent spaces (protocol 2.128.0): a space's conversation runs its sub-spaces — the person's limits and switches,
 * the tools, its acts in the Inbox with Take back, Start and Stop, kept in frame.sqlite. Its writes are the page's alone. `server/agents/orchestrator/`.
 */
const orchestratorStore = new ParentStore(db)
const orchestration: Orchestration = new Orchestration({
  store: orchestratorStore,
  starts: agentStarts,
  calls: serviceCalls,
  projectById: (id) => projectById(db, id),
  rule: () => readStartsRule(db),
  /* Asked once per line of a view: the shared tree of this version, never a copy each time (`spaceTreeView`). */
  tree: (root) => spaceTreeView(root),
  entries: (project) => inbox.open(project),
  nameOf: spokenName,
  changed: (project) => wakes.mapChanged(project),
  log: (line) => console.info(line),
  /* An act of a parent's after a wake: its heartbeat does not back off. */
  acted: (parent) => watching?.watcher.acted(parent),
  /* Its acts, with Take back, and the watcher's lines: ONE host list of the Inbox (`parentActItem`). */
  inbox: (project, items) => wakes.inboxChanged(project, inbox.report(project, PARENT_INBOX_MODULE, PARENT_INBOX_BY, items, { origin: 'host' }).rev),
  /* Start sub-spaces tells the space's conversation; the messages desk is made below, and this is called only after. */
  say: (project, to, body) => messageRoutes.hostSay(project, to, body),
  /* How each space's sub-spaces are chained, from the one reading of `spaces.links` (made below; called only after). */
  edges: (project) => (spaceMapReads.links(project.path)?.edges ?? []).filter((edge) => edge.kind === 'blocks'),
  /* Plan sub-spaces and Organize name the spaces skill as the conversation's program spells skills. */
  skillPrefixOf: (module) => skillPrefixOf(lastPresences.get(module)?.module),
  /* With no conversation in the space, they start one with the kehikko's agent: the person's own start. */
  startIn: (ask) => serviceCalls.byHost(ask),
})
/* Each project's parents' acts said once on start: what was said before this host ran is said as it stands now. */
for (const one of listProjects(db)) orchestration.sayInbox(one.id)
const orchestratorRoutes = orchestratorDesk({ db, orchestration, asked: pageReads })
/* What wakes a parent space's conversation, and every space's notes: made once the messages desk is, below. `orchestrator/wiring.ts`. */
let watching: ReturnType<typeof orchestratorWatching> | null = null
/** A start's row moved: a limit may have freed, a run of its tree ended. The watcher looks, and drains the queue. */
function drainSoon(project: number): void {
  watching?.watcher.soon(project, 'a start moved')
}
const serviceCallRoutes = serviceCallDesk({ calls: serviceCalls, hasProject: (project) => projectById(db, project) !== null, asked: pageReads })

/* Uninstall, for any module, on a person's press (`/host/uninstall`): everything Kehikot put on this
   computer for it, its own clean-up run, and a summary in words. See `uninstall.ts`. */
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
    if (!nursery.holds(id)) {
      if (registration && (await look(registration)).reached) {
        return { ok: false, why: `${spokenName(id)} answers at ${registration.url} and Kehikot did not start it: stop it where it runs, then press Uninstall again` }
      }
      return { ok: true }
    }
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
  registryChanged: async () => {
    await sweepSince(Date.now()).catch(() => null)
    wakes.registryChanged()
  },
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
  still: async () => (lastRegistry ? retiredStill(official.retired(), [...lastRegistry], (id) => knownName(id)) : null),
  uninstall: (id) => uninstalling.uninstall(id),
  tell: (line) => {
    for (const project of settingsProjects()) {
      const out = inbox.notice(project, RETIRED_INBOX_MODULE, HOST_BY.name, { epic: '', message: line, level: 'done', refs: [] }, undefined, 'normal', 'host')
      wakes.inboxChanged(project, out.rev)
    }
  },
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
const HOST_CHANGES = hostChanges()
tellUpdates = (presences) => {
  try {
    lookForNews({
      db,
      host: () => HOST_CHANGES,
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
  inbox,
  hostUrl: () => own.url,
  doors: async () =>
    (await sweep()).presences.flatMap((presence) =>
      presence.module?.mcp
        ? [{ module: presence.id, declared: presence.module.mcp.as ?? null, url: agentDoorUrl(presence.id, presence.module.mcp.url), transport: presence.module.mcp.transport === 'sse' ? ('sse' as const) : ('http' as const) }]
        : [],
    ),
  /* Asked right after `doors`: that sweep's presences, not thirteen more requests. */
  modules: async () =>
    (await (sweeper.seen ?? sweep())).presences.map((presence) => ({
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
    })),
  /* What the Settings sync keeps installed for every conversation, told to a module that installs skills for its own agent (2.23.0). */
  everywhere: async (asker) => {
    const settings = readSettings(db)
    const presences = (await (sweeper.seen ?? sweep())).presences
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
  known: () => agentKnows(),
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
const messageRoutes = messageDesk({
  db,
  /* The person's Stop of a parent space holds its tree's messages (protocol 2.128.0). `heldMessages.ts`. */
  messages: heldMessages(agentMessages, (project, module, session) => orchestration.withheld(project, module, session)),
  resolve: (token) => placeRoutes.resolve(token, null),
  nameOf: (module) => {
    const presence = lastPresences.get(module)
    return presence?.module?.name ?? presence?.name ?? null
  },
  changed: (project, modules) => {
    wakes.messagesChanged(project)
    /* The modules that deliver to sessions there are knocked on (protocol 2.95.0, `agent.delivery`): only those a message is for. */
    knocker.knock(project, 'messages', modules)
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
  facts: (one, ms) => askFacts({ originOf: async (module) => (await readRegistrations()).registrations.find((r) => r.id === module)?.url ?? null }, one, ms),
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
}
tellNews = (project, place, body) => void messageRoutes.hostTell(project, place, body)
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
  orchestration,
  status: (root, epic) => stepStatus.status(root, [epic]),
  facts: (one, ms) => askFacts({ originOf: async (module) => (await readRegistrations()).registrations.find((r) => r.id === module)?.url ?? null }, one, ms),
  messages: (project) => watchedMessages(project),
  entries: (project) => inbox.open(project),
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
    const states = reads
      ? {
          states: (root: string, asked?: readonly string[]) => {
            const key = `states\n${root}\n${asked?.[0] ?? ''}`
            let held = reads.get(key) as ReturnType<typeof spaceMapReads.states> | undefined
            if (!held) reads.set(key, (held = spaceMapReads.states(root, asked)))
            return held
          },
        }
      : spaceMapReads
    return chainAt({ spaceLinks: spaceMapReads, spaceStates: states }, project.path, space)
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
/* Its triggers: only what may be its business, a burst looked at once (`watch.ts`). Never a stream of everything to it: the rule is `concernsOf`. */
wakes.listen((news) => {
  const said = news as { map?: number; epics?: number; inbox?: number; messages?: number; tracker?: number; refreshing?: boolean }
  const project = said.map ?? said.epics ?? said.inbox ?? said.messages ?? (said.tracker !== undefined && said.refreshing === false ? said.tracker : undefined)
  if (typeof project === 'number') watching?.watcher.soon(project, 'news')
})
watching.watcher.start()

/*
 * A project's notice board (protocol 2.114.0): what agent sessions, modules and the person say is true
 * there now. See `noticeRoutes.ts`.
 */
const noticeRoutes = noticeDesk({
  db,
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
  looked: (project) => wakes.inboxChanged(project, inbox.touched(project)),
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
setInterval(() => void because('is the holder of a held restart still there', restartHoldOver).catch(() => undefined), HOLD_CHECK_MS).unref?.()

/*
 * A module's server asking what its page would be told (protocol 2.19.0): the
 * tracker reading for its MCP door, with no page open. Held to the same grant
 * and answered by the page's own `answer`. See `serverAsk.ts`.
 */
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
      steps: stepsAsked,
      /* A step's record (protocol 2.124.0). `stepRecord.ts`. */
      records: stepRecords,
      /* The worktrees this host made for a project's spaces (protocol 2.127.0). `checkoutCare.ts`. */
      checkouts: { list: (root) => checkoutCare.list(root) },
      /* The spaces' map, read (protocol 2.132.0). `spaceMap.ts`. */
      spaces: spaceMapReads,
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
  reread: rereadDeclared,
})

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
/** Where a module (or a pinned version) answers and its start token: what the proxy forwards to, on this thread and the relay's. */
async function moduleTarget(wanted: ProxyWanted, fresh: boolean): Promise<ProxyTarget | null> {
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
}

/** `moduleTarget` for every registered module and running pinned version at once: the relay's routing table (`relayFront.ts`). */
function routingTable(): RoutingTable {
  const modules: RoutingTable['modules'] = {}
  for (const [id, registration] of registered) {
    try {
      modules[id] = { origin: new URL(registration.url).origin, token: nursery.tokenOf(id) }
    } catch {
      /* Not an address: asked of `moduleTarget` when wanted, which says none. */
    }
  }
  const versions = versionRuns
    .all()
    .flatMap((one) => (one.state === 'running' && one.origin ? [{ id: one.id, tag: one.tag, origin: one.origin, token: versionNursery.tokenOf(one.key) }] : []))
  return { modules, versions }
}

const moduleProxy = new ModuleProxy({
  port: PORT,
  check: ADDRESS_CHECK,
  target: moduleTarget,
  /* An agent's request at a module's MCP door is held while this host brings the module up: a
     start, a restart or an update it is running, or somebody else's restart it gives time to. */
  starting: (id) => supervisor.isStarting(id, Date.now()) || theirs.has(id),
  /* Nothing answers at the door and nothing is bringing it up: one this host stopped for being idle
     is started for the request (held until it answers); one the person stopped is refused in words. */
  wake: (id) => {
    const rule = doorWake({ personStopped: stoppedByPerson.has(id), idleStopped: sleeping.has(id), registered: registered.has(id), startable: startable(registered.get(id) ?? null).ok })
    if (rule === 'refuse') return { ok: false, why: personStoppedDoorLine(lastPresences.get(id)?.module?.name ?? lastPresences.get(id)?.name ?? knownName(id) ?? nameFromId(id)) }
    if (rule !== 'start') return null
    begin(id, 'an agent used its tools')
    return supervisor.isStarting(id, Date.now()) ? { ok: true } : null
  },
  /* An agent using a module's tools keeps it from the idle stop, as an open kehikko does. */
  used: (id) => idleness.noted([id]),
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
})

/**
 * A module's door as an agent is given it (agentSync, the session's doors, `/host/agent`): on
 * the module's program address while the addresses are on, so an agent's entry outlives a port
 * change; its own origin otherwise.
 */
function agentDoorUrl(id: string, url: string): string {
  return ADDRESSES ? (stableDoorUrl(id, url, PORT) ?? url) : url
}

/** A framed module with its frame address, when it has one and the addresses are on (the page decides whether to use it). */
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
function revealFolder(dir: string): boolean {
  try {
    Bun.spawn(process.platform === 'darwin' ? ['open', '-R', dir] : ['xdg-open', dir], { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' })
    return true
  } catch {
    return false
  }
}
/** Text onto this computer's clipboard, for the Inbox's Copy summary (the page copies its own). */
function toClipboard(text: string): boolean {
  if (process.platform !== 'darwin') return false
  try {
    const child = Bun.spawn(['pbcopy'], { stdin: 'pipe', stdout: 'ignore', stderr: 'ignore' })
    child.stdin.write(text)
    void child.stdin.end()
    return true
  } catch {
    return false
  }
}
const perfRoutes = perfDesk({
  recorder: perfRecorder,
  origins: OWN.origins,
  patient,
  reveal: revealFolder,
  auto: { read: () => readPerfAuto(db), write: (on) => writePerfAuto(db, on) },
})
/* The host's logs and self-checks, and the performance recording beside them: one desk to `answerRequest`. */
const logRoutes = desks(
  logDesk({
    addresses: ADDRESSES,
    addressCheck: ADDRESS_CHECK,
    pageLog,
    origins: OWN.origins,
    diagnosticFacts,
    cpu: () => cpuBooks.reading(),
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
  builds,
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
const projectRoutes = projectDesk({ db, wakes, trackers, followMoved, watchOpenProjects })
const spaceRoutes = spaceDesk({ db, wakes, listEpics, spacesEdited })
/* Deleted spaces: the list, the preview of what is filed under a space, Restore and Delete permanently. `spaceLifecycle.ts`. */
const spaceLifeRoutes = spaceLifeDesk({ ...previewDeps, projectById: (id) => projectById(db, id), edited: (project, edit) => spacesEdited(project, edit) })
/* Finish and Reopen (`checkoutCare.ts`), then deleted spaces: the routes of a space's lifecycle, asked in that order. */
const lifecycleRoutes = { route: async (request: Request, url: URL) => (await checkoutCare.route(request, url)) ?? spaceLifeRoutes.route(request, url) }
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
/* The map every reader asked, read again by the host before it tells `spacesNews` (#548, `server/base/settled.ts`). */
const spaceReads = new AskedReads()
const spaceMapReads = {
  tree: (root: string) => spaceReads.read(root, 'tree', () => spaceMap.tree(root)),
  links: (root: string) => spaceReads.read(root, 'links', () => spaceMap.links(root)),
  states: (root: string, space?: readonly string[]) => spaceReads.read(root, `states ${JSON.stringify(space ?? null)}`, () => spaceMap.states(root, space)),
}
const spaceMapRoutes = spaceMapDesk({ map: spaceMap, known: (id) => callers.has(id), may: declared, projectOf: (id) => projectById(db, id) })
/* What a module reading the spaces' map follows (`CONTENT_SPACES`): any news of the map, the epics or the Inbox, told at most once a second per project. */
const spacesNews = new StepNews((root, source, epic) => void contents.announce(root, source, epic), Date.now, CONTENT_SPACES, (root) => spaceReads.print(root))
/* What a module reading `messages.mine` follows (`CONTENT_MESSAGES`, protocol 2.146.0): told wherever a message's writer tells the
   page (`wakes.messagesChanged`), at most once a second per project. In memory only, like every topic: nothing is written per event. */
const messagesNews = new StepNews((root, source, epic) => void contents.announce(root, source, epic), Date.now, CONTENT_MESSAGES)
wakes.listen((news) => {
  const said = news as { map?: number; epics?: number; inbox?: number; messages?: number }
  const rootOf = (project: number | undefined) => (typeof project === 'number' ? projectById(db, project)?.path : undefined)
  const root = rootOf(said.map ?? said.epics ?? said.inbox)
  if (root) spacesNews.moved(root, null)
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
/* The quiet folders, looked at on start and every six hours. */
setTimeout(() => checkoutCare.sweep(), 60_000).unref?.()
setInterval(() => checkoutCare.sweep(), 6 * 60 * 60_000).unref?.()
/* Once on start: where finished spaces still have worktrees, the Inbox offers to remove the merged ones. Removes nothing itself. */
setTimeout(() => void checkoutCare.offerTidyAll(), 90_000).unref?.()
/* Each space's own checkout and the project's other ones: read each time, kept nowhere. `trackers/checkouts.ts`. */
const workingIn = workOf({
  db,
  projectOf: (project) => {
    const at = projectById(db, project)
    return at?.uid && !at.missing ? { uid: at.uid, path: at.path } : null
  },
  asksOf: (module) => callers.has(module) && noticeBoard.saysBoard(module),
  originOf: async (module) => (await readRegistrations()).registrations.find((r) => r.id === module)?.url ?? null,
  now: Date.now,
})
const checkoutRoutes = checkoutDesk({
  db,
  worktrees: new Worktrees(),
  owned: (project) => spaceCheckouts.ownedIn(project),
  trackers,
  run: spawnRunner,
  sessions: async (project) => (await workingIn(project)).map((one) => ({ ...one, space: one.space && keyOf(one.space) })),
})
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
})
const callRoutes = callDesk({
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
  steps: stepsAsked,
  records: stepRecords,
  spaces: spaceMapReads,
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
const personRoutes = personDesk({ db, intros, installedCopies, follower, progress, auto, mentions, wakes })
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
async function mcpDoor(request: Request, url: URL, body: Record<string, unknown>, session: string | null): Promise<McpDoor> {
  return {
    db,
    ...(await (async () => {
      /* A tool call from a connection with no place settles it in one, with nobody asked (`settle` in placeRoutes.ts). */
      /* The conversation's key: on the URL, or passed once as `placeToken` and bound to this connection (protocol 2.95.0, `doorToken`). */
      const args = body.method === 'tools/call' ? (body.params as { arguments?: unknown } | undefined)?.arguments : undefined
      const token = doorToken(db, url.searchParams.get(PLACE_PARAM), session, args)
      const { here, unrecorded, settled } = await placeRoutes.resolve(token, session, body.method === 'tools/call')
      /* Who is asking, for the record of traffic: a session its place token names is that module's, in that place. */
      const place = here ? placeSaid(here) : null
      if (here?.via === 'token' && here.module) {
        tag(request, { by: here.module, via: 'process', caller: { kind: 'session', name: `${receivedFrom.nameOf!(here.module)} session${place ? ` on ${place}` : ''}`.slice(0, LIMITS.TRAFFIC_CALLER), how: 'token', ...(place ? { place } : {}) } })
      } else if (place) tag(request, { place })
      /* Protocol 2.126.0: a conversation that only reads, as this host recorded its start. */
      const readsOnly = here?.via === 'token' && anyPreparing(db) && prepareOfToken(db, here) !== null
      return { here, unrecorded, settled: settled === true, readsOnly }
    })()),
    session: session && /^[A-Za-z0-9_-]{16,64}$/.test(session) ? session : null,
    places: placeRoutes.places,
    messaging: {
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
    refWatches,
    reorganizations,
    /* What a delete would take, and an agent's Finish (`spaceLifecycle.ts`, `checkoutCare.ts`). */
    spacePreview: (project, path) => previewOf(previewDeps, project, path),
    finishSpace: (project, path, module) => checkoutCare.finishBy(project, path, module ? spokenName(module) : 'A conversation'),
    tidyWorktrees: (project, within) => checkoutCare.tidy(project, within),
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
    adoption: {
      unadopted: (project) => adoption.unadopted(project),
      idOf: (project, ref) => trackerNotices.idOfRef(project, ref),
      adopt: (project, id, epic, parts, kehikko, also, space) => adoption.adopt(project, TRACKER_NOTICES_MODULE, id, epic, parts, kehikko, also, space),
      untrack: (project, id) => adoption.untrack(project, TRACKER_NOTICES_MODULE, id),
    },
    /* An agent's offer filed in a project's Inbox (`offer_jump`): every page reads it again. */
    inboxChanged: (project, rev) => wakes.inboxChanged(project, rev),
    /* How many messages between agent sessions a project keeps (protocol 2.41.0), for my_place. Never their words. */
    messages: agentMessages,
    trackers,
    checkouts: (project) => checkoutRoutes.of(project),
    /* Whose turn each step is (protocol 2.119.0), for read_canvas and my_place. `stepStatus.ts`. */
    stepTurns: stepStatus,
    spaceStates: { states: (root: string, space?: readonly string[]) => spaceMap.states(root, space) },
    spaceLinks: { links: (root) => spaceMap.links(root), edit: (project, raw, who) => spaceMap.edit(project, raw, who) },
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
  wakes,
  versionRuns,
  moduleProxy,
  openness,
  headers: headerDesk,
  arranging,
  patient,
  watchOpenProjects,
})
const mcpRoutes = mcpDesk({ mcp, door: mcpDoor, about: { name: HOST_ID, version: HOST_VERSION } })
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

  /* A module's WebSocket, relayed frame by frame. Nothing else here is a socket. Frames' addresses
     reach the relay's own thread on `::1` (`relayFront.ts`); this is for one that arrives here. */
  websocket: moduleSocketHandlers,

  /* Every request is answered by `answerRequest`, and recorded as received
     (`traffic.ts`): who asked, which route, the status and the time. */
  async fetch(request: Request, srv: import('bun').Server<SocketData>): Promise<Response | undefined> {
    const at = Date.now()
    const began = performance.now()
    /* Who is at the other end, looked up now, as it arrives: a short-lived program (curl) is gone soon after its answer.
       For a request the relay's thread forwarded, the client it accepted (`peerOf`). */
    const client = peerOf(request, srv, relay?.secret ?? null)
    if (client) clientPorts.set(request, client.port)
    const fresh = client !== null && !peers.known(client.port)
    const finding: Promise<Found | null> | null = needsLookup(request, receivedFrom, client) ? peers.find(client!.port).catch(() => null) : null
    /* A read, printed as it arrives, for the watch on reads answered the same again and again (`repeats.ts`). */
    const question = questionOf(request)
    const heard = async (response: Response) => {
      const ms = performance.now() - began
      const answer = question ? answerOf(response) : null
      /*
       * The one wait: the first request on a connection nothing else names — not the page, not a
       * module's page, not a route, not a place token — is answered once its process is found (a
       * few milliseconds, at most `HOLD_MS`), because a program that has its answer may exit before
       * a lookup after it. A connection kept alive is looked up once; every other request never waits.
       */
      const said = tagOf(request)
      if (finding && fresh && !said.caller && !said.by && !said.skip) await Promise.race([finding, new Promise((done) => setTimeout(done, HOLD_MS))])
      void (async () => {
        /* A session its token named is filed by its token, with its process if that is found soon. */
        const named = tagOf(request).caller !== undefined
        const found = finding ? await Promise.race([finding, new Promise<undefined>((done) => setTimeout(() => done(undefined), named ? NAMED_MS : FIND_MS))]) : client ? undefined : null
        const row = receivedRow(request, response, at, ms, receivedFrom, client, found)
        if (row) traffic.add(row)
        if (row && question && answer) heardRead(repeats, request, question, answer, row)
      })()
      return response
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

const server = Bun.serve<SocketData>({ hostname: '127.0.0.1', port: PORT, ...serving })
/* The module relay's thread, once this one holds its port (a host that cannot listen never leaves it holding `::1`); awaited where `::1` is held, below. */
const relayStarting = ADDRESSES
  ? startRelay({
      port: PORT,
      check: ADDRESS_CHECK,
      own: OWN.hosts,
      table: routingTable(),
      target: moduleTarget,
      heard: heardFromRelay,
      log: hostLog,
      lost: (why) => {
        relay = null
        console.log(`kehikko: module relay: ${why}; this thread relays modules' frames itself from now`)
        holdV6Here()
      },
    })
  : null
startup.mark('listening')
/* From here on a request can wait on the loop: any time it is held past 100 ms is one line in the log, with what
   was last running (`loopStalls.ts`). Before this nothing is served, and that time is the start's own timeline.
   It listens only while work runs: each piece of work given a reason wakes it, and it sleeps when none has for a while. */
const stalls = new LoopStalls({ doing: () => doingSaid(lastReason(), startup.last(), cpuBooks.inFlight(3), takeSlowDisk()) }).start()
whenWorkStarts(() => stalls.wake())
/* Which reasons use the CPU, in memory; a line every 10 min when over a fifth of a core (`cpuAccounting.ts`). */
cpuBooks.start()
/* What a performance recording reads while it runs, and nothing while none does (`perfRecorder.ts`). */
perfRecorder.configure({
  dir: () => logsDir(),
  /* From a checkout, frames are absolute paths under it; a compiled binary's are already relative (its source map). */
  appRoot: resolve(import.meta.dir, '..'),
  stalls,
  traffic,
  roots: heardRoots,
  modules: () => nursery.ids.flatMap((id) => {
    const pid = nursery.pidOf(id)
    return pid === null ? [] : [{ id, pid }]
  }),
  moduleOf: (host) => receivedFrom.moduleAt?.(`http://${host}`) ?? null,
  facts: () => ({ app: process.env.KEHIKKO_APP_VERSION ?? null, host: HOST_VERSION, protocol: PACKAGE_VERSION, runtime: `bun ${Bun.version}`, platform: `${process.platform} ${process.arch}`, cores: cpus().length, 'memory GB': Math.round(totalmem() / 1024 ** 3), bundled: BUNDLED }),
  hostBy: TRAFFIC_HOST_BY,
  log: (line) => console.info(line),
})
/* "Kehikot has been slow": the Inbox offers a recording, once a day per project; it records by itself only when the person turned that on (`slowOffer.ts`). */
const slowOffer = slowOfferDesk({
  inbox,
  open: () => {
    const open = new Set(openness.every())
    const ids = new Set<number>()
    for (const canvas of listCanvases(db)) if (open.has(canvas.id) && canvas.project !== null) ids.add(canvas.project)
    return [...ids].flatMap((id) => {
      const project = projectById(db, id)
      return project && !project.missing ? [{ id, name: project.name }] : []
    })
  },
  recorder: perfRecorder,
  auto: () => readPerfAuto(db),
  copy: toClipboard,
  reveal: revealFolder,
  changed: (project, rev) => wakes.inboxChanged(project, rev),
  by: HOST_BY.name,
  log: (line) => console.info(line),
})
stalls.listen((stall) => slowOffer.stall(stall.ms))
setInterval(() => because('performance: is Kehikot slow', () => slowOffer.tick()), SLOW.sampleMs).unref?.()
hostLog.started({ app: process.env.KEHIKKO_APP_VERSION ?? null, host: HOST_VERSION, protocol: PACKAGE_VERSION, pid: process.pid, port: PORT, bundled: BUNDLED, runtime: `bun ${Bun.version}, ${process.platform}` })
listeners.push(server)

/*
 * With the module addresses on, `::1` too. `*.localhost` resolves to `::1` FIRST on macOS, so a
 * frame's address reaches whatever listens on `::1` at this port before it tries 127.0.0.1. When
 * this host holds both, nothing else can answer a frame's address. When `::1` cannot be held,
 * frames are not given those addresses (`moduleAddresses`).
 *
 * `::1` is held by the module relay's own thread (`relayFront.ts`), so a module's terminal never
 * waits on this loop: every keystroke and echo goes through a thread that does nothing else. When
 * that thread cannot start, or ends, this thread holds `::1` itself, as before.
 */
/** `::1` at this port on this thread, as before the relay had a thread of its own. */
function holdV6Here(): void {
  try {
    listeners.push(Bun.serve<SocketData>({ hostname: '::1', port: PORT, ...serving }))
    moduleAddresses.held(PORT)
  } catch (error) {
    moduleAddresses.notHeld(PORT, (error as Error).message)
  }
}

/** What the relay's thread called and answered, filed in this host's record as if this thread had (`receivedRow`, `heardRead`). */
function heardFromRelay(calls: Unnumbered[], received: RelayReceived[]): void {
  for (const call of calls) traffic.add(call)
  for (const one of received) {
    let request: Request
    try {
      request = new Request(one.url, { method: one.method, headers: one.headers })
    } catch {
      continue
    }
    tag(request, one.tag)
    const response = new Response(null, { status: one.status, headers: one.length === null ? {} : { 'content-length': one.length } })
    void (async () => {
      const finding = needsLookup(request, receivedFrom, one.client) ? peers.find(one.client!.port).catch(() => null) : null
      const found = finding ? await Promise.race([finding, new Promise<undefined>((done) => setTimeout(() => done(undefined), one.tag.caller !== undefined ? NAMED_MS : FIND_MS))]) : one.client ? undefined : null
      const row = receivedRow(request, response, one.at, one.ms, receivedFrom, one.client, found)
      if (row) traffic.add(row)
      if (row && one.read) heardRead(repeats, request, Promise.resolve(one.read.question), Promise.resolve(one.read.answer), row)
    })()
  }
}

if (ADDRESSES) {
  const started = await relayStarting
  if (started?.ok) {
    relay = started.relay
    moduleAddresses.held(PORT)
  } else {
    if (started) console.log(`kehikko: module relay: ${started.why}; this thread relays modules' frames itself`)
    holdV6Here()
  }
}

async function answerRequest(request: Request): Promise<Response> {
    const url = new URL(request.url)

    /* Before anything is routed: where this request came from. One check for
       every route, so none can be added without it. See `guard.ts`. */
    const refused = refusal({ method: request.method, pathname: url.pathname, headers: request.headers }, OWN)
    if (refused) return json({ ok: false, error: refused.why, why: refused.why }, refused.status)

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
    const orchestratorAnswer = await orchestratorRoutes.route(request, url)
    if (orchestratorAnswer) return orchestratorAnswer

    /* A space's own worktree, made. `projects/spaceCheckout.ts`. */
    const spaceCheckoutAnswer = await spaceCheckoutRoutes.route(request, url)
    if (spaceCheckoutAnswer) return spaceCheckoutAnswer

    /* Finish and Reopen on a space, and which are finished. `projects/checkoutCare.ts`. */
    /* And deleted spaces, the preview of a delete, Restore and Delete permanently. `projects/spaceLifecycle.ts`. */
    const careAnswer = await lifecycleRoutes.route(request, url)
    if (careAnswer) return careAnswer

    /* Which git checkouts each space has. `trackers/checkouts.ts`. */
    const checkoutsAnswer = await checkoutRoutes.route(request, url)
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

    /* The official module list, installing from it, and proposing for it. */
    const officialAnswer = (await installs.route(request, url)) ?? (await proposals.route(request, url)) ?? (await mine.route(request, url))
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

    /* A module's server asking what its page would be told. `serverAsk.ts`. */
    if (url.pathname === SERVER_ASK_PATH) {
      if (!callers.size) await sweep()
      const asked = await serverAsk.route(request, url)
      if (asked) return asked
    }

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
