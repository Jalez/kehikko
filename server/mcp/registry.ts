import { askTrackerDecision } from './tools/trackerDecision.ts'
import { listing, type Tool, type ToolSchema } from './tool.ts'
import { arrangeModules } from './tools/arrangeModules.ts'
import { closeMyItems, proposeClearing } from './tools/clearing.ts'
import { createKehikko } from './tools/createKehikko.ts'
import { editKehikko, readKehikot } from './tools/kehikot.ts'
import { finishSpace, tidyWorktrees } from './tools/finishSpace.ts'
import { createEpicTool, editSpace, reorganizationComplete, setParts } from './tools/editSpace.ts'
import { foldModules } from './tools/foldModules.ts'
import { jump, offerJump } from './tools/jump.ts'
import { kehikkoSkills } from './tools/kehikkoSkills.ts'
import { linkSpaces } from './tools/linkSpaces.ts'
import { markDisposition } from './tools/markDisposition.ts'
import { messageTools } from './tools/messages.ts'
import { moduleSettings } from './tools/moduleSettings.ts'
import { noticeBoardTools } from './tools/notices.ts'
import { orchestratorTools } from './tools/orchestrator.ts'
import { moveSessionTool } from './tools/moveSession.ts'
import { myPlaceTool, setMyPlaceTool } from './tools/myPlace.ts'
import { openAddress } from './tools/openAddress.ts'
import { placeModules } from './tools/placeModules.ts'
import { pressItem } from './tools/pressItem.ts'
import { adoptItem, readUnadopted } from './tools/adoptItem.ts'
import { readCanvas } from './tools/readCanvas.ts'
import { readInbox } from './tools/readInbox.ts'
import { readLogsTool } from './tools/readLogs.ts'
import { recordPerformance } from './tools/recordPerformance.ts'
import { selectModules } from './tools/selectModules.ts'
import { storage } from './tools/storage.ts'
import { moveToTree } from './tools/moveToTree.ts'
import { reloadContainer } from './tools/reloadContainer.ts'
import { restartModule } from './tools/restartModule.ts'
import { uninstallModule } from './tools/uninstallModule.ts'
import { connectAppTool, readConnections, setConnectionRoute } from './tools/connections.ts'
import { readTracker, setTrackerSource } from './tools/tracker.ts'
import { moduleVersions, pinVersion } from './tools/versions.ts'
import { myWorktreeTool } from './tools/myWorktree.ts'

/**
 * Every advertised tool of the host's door, each in a module of its own under `tools/` (one per tool or per small
 * group) that says its name, what `tools/list` says of it, and what answers a call.
 *
 * The order is the order `tools/list` gives them in, which agents have always been given; a new tool
 * goes where it reads best, and `test/fixtures/mcp-tool-list.json` changes with it (`bun dev/check-door-list.ts --write`;
 * verify fails while the file and the door differ).
 */
const REGISTERED: readonly Tool[] = [
  myPlaceTool,
  setMyPlaceTool,
  storage,
  /* A project still in the layout from before the tree of spaces: moved now, or offered to the person. `moveToTree.ts`. */
  moveToTree,
  readLogsTool,
  /* A performance recording of the host, for a report of slowness: started and waited for. `recordPerformance.ts`. */
  recordPerformance,
  moduleSettings,
  kehikkoSkills,
  readCanvas,
  readInbox,
  askTrackerDecision,
  /* An agent clearing Inbox items: its own conversation's, or a proposal for the person. `clearing.ts`. */
  closeMyItems,
  proposeClearing,
  pressItem,
  reloadContainer,
  restartModule,
  /* A module uninstalled on the person's word, marked in their Inbox with Reinstall. `agentUninstalls.ts`. */
  uninstallModule,
  jump,
  offerJump,
  openAddress,
  selectModules,
  placeModules,
  createKehikko,
  readKehikot,
  editKehikko,
  editSpace,
  /* Links between spaces, any two at any depth: the host's data, through the one edit a module's server asks too. `linkSpaces.ts`. */
  linkSpaces,
  reorganizationComplete,
  finishSpace,
  tidyWorktrees,
  /* A space's worktree, made the first time its conversation asks: a start works in the project folder. `myWorktree.ts`. */
  myWorktreeTool,
  markDisposition,
  readUnadopted,
  adoptItem,
  readTracker,
  setTrackerSource,
  /* Connected apps: what each sends and where it goes. `connections.ts`. */
  readConnections,
  setConnectionRoute,
  connectAppTool,
  moduleVersions,
  pinVersion,
  foldModules,
  arrangeModules,
  /* Messages between agent sessions (protocol 2.95.0): here, for every conversation. `doorMessages.ts`. */
  ...messageTools,
  /* The project's notice board (protocol 2.114.0), for every conversation. `doorNotices.ts`. */
  ...noticeBoardTools,
  /* The project orchestrator's own (protocol 2.122.0): listed to all, answered for it alone. `tools/orchestrator.ts`. */
  ...orchestratorTools,
  moveSessionTool,
]

const BY_NAME: ReadonlyMap<string, Tool> = new Map([...REGISTERED, createEpicTool, setParts].map((tool) => [tool.name, tool]))

/** The tool of that name, if this door has one. */
export function registered(name: string): Tool | undefined {
  return BY_NAME.get(name)
}

/** Every tool as `tools/list` lists it, in order. */
export function toolList(): ({ name: string } & ToolSchema)[] {
  return REGISTERED.map(listing)
}
