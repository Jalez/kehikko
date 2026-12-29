import type { ConnectDoor } from '../connect/connectWiring.ts'
import type { LateDoors } from './lateDoors.ts'
import type { Database } from 'bun:sqlite'
import type { FooterItem, HeaderItem, InboxAdoptResult, SharedAddress, SharedLocation, SpaceNode, SpacesLinkResult, SpacesLinksResult, SpacesStatesResult, StepsStatusResult } from 'kehikot-module-protocol'

import type { SettingsOrder } from '../../src/shared/settingsJump.ts'
import type { Checkouts } from '../../src/shared/checkouts.ts'
import type { ConnectionModule } from '../../src/shared/connections.ts'
import type { Pressing } from '../../src/shared/header.ts'
import type { SettingsAnswer, SettingsListed } from '../../src/shared/moduleSettings.ts'
import type { StorageReport } from '../../src/shared/storage.ts'
import type { AgentMessages } from '../messages/agentMessages.ts'
import type { AgentTrackers } from '../answers/answers.ts'
import type { DoorMessageDeps } from '../messages/doorMessages.ts'
import type { DoorNoticeDeps } from '../notices/doorNotices.ts'
import type { Here, Looking, Unrecorded } from '../messages/doorPlaces.ts'
import type { AgentReloads } from '../modules/agentReloads.ts'
import type { AgentRestarts } from '../modules/agentRestarts.ts'
import type { AgentUninstalls } from '../modules/agentUninstalls.ts'
import type { Came } from '../page/headers.ts'
import type { Inbox } from '../inbox/inbox.ts'
import type { ClearingDesk } from '../inbox/clearing.ts'
import type { Unadopted } from '../../src/shared/adoption.ts'
import type { WhichKehikko } from '../page/open.ts'
import type { Pinned, VersionListing } from '../modules/pins.ts'
import type { AgentWho, EditWho, SpacesLinkParams } from '../answers/spaceMap.ts'
import type { Project } from '../projects/projects.ts'
import type { RefWatches } from '../answers/refWatches.ts'
import type { SpaceEdit } from '../projects/spaces.ts'
import type { ArrangeNote, FoldNote, FrameOrder } from '../page/wake.ts'
import type { ParentCaller } from '../../src/shared/orchestrator.ts'
import type { WorktreeHad } from '../../src/shared/worktreeOnDemand.ts'

import type { SpacePreview } from '../../src/shared/spaceLifecycle.ts'
import type { Refiler } from '../../src/shared/refile.ts'
import type { ConversationPlace } from 'kehikot-module-protocol'
/**
 * What the host's own door is handed, and what a tool answers.
 *
 * `server/mcp/mcp.ts` is the door (its essay says what is on it and why); this is the shape of the
 * rest of the host as the door sees it, shared by every tool under `server/mcp/tools/`.
 */

/** What a tool says back: a sentence, and whether it is a refusal (sent as a tool error). */
export interface Answer {
  text: string
  failed: boolean
}

/**
 * Parent spaces as the door sees them (protocol 2.128.0, `Orchestration` in
 * `server/agents/orchestrator/orchestration.ts`): where a call stands, a parent's three tools, what is logged after a
 * call of a parent's, and a space's family for `my_place`.
 */
export interface OrchestrationDoor {
  who(here: Here | null | undefined): ParentCaller
  startInSpace(here: Here | null | undefined, caller: ParentCaller, args: Record<string, unknown>): Promise<Answer>
  watch(here: Here | null | undefined, caller: ParentCaller, args: Record<string, unknown>): Answer
  readOrchestration(here: Here | null | undefined, caller: ParentCaller): Promise<Answer>
  closeRun(here: Here | null | undefined, caller: ParentCaller, args: Record<string, unknown>, clearing?: Door['clearing']): Answer
  followRun?(here: Here | null | undefined, caller: ParentCaller, args: Record<string, unknown>): Answer
  /** `cancel_start` (#744): one of the parent's own queued starts taken out of its queue. */
  cancelStart(here: Here | null | undefined, caller: ParentCaller, args: Record<string, unknown>): Answer
  /** A conversation named a place of its own (`set_my_place`): parent records naming its token let it go. */
  released?(token: string): void
  /** The family paragraph of `my_place`: its parent space and its conversation, its sub-spaces, and its powers over them. */
  familyWords?(here: Here): string[]
}

/**
 * The conversation's place and what the person is looking at, for an answer that says both.
 * Absent (`undefined`) when the call came through no route that resolves places.
 */
export interface Placed {
  here: Here | null
  looking: Looking | null
  unrecorded?: Unrecorded | null
}

/** What the host knows of a module before an agent may reload its page: see `ReloadFacts` in `src/shared/frameReload.ts`. */
export interface ReloadSeen {
  name: string
  runsAgents: boolean
  answers: boolean
  busy: boolean
  restarting: boolean
  holds: boolean
  programs: readonly string[] | null
}

/** What one registered program is, as far as a sweep could tell. */
export interface Sighting {
  id: string
  name: string | null
  condition: string
  /** The module's own one line of what it is, when its manifest has one. */
  summary?: string
  /** What the module says its presence obliges an agent to do, when it says. */
  guidance?: string
  /** Which scopes it can show (protocol 2.9.0): `project` is "All epics". Absent is one epic at a time. */
  scopes?: readonly ('epic' | 'project')[]
  /**
   * The scopes it can work at, one mode each, its default first (protocol 2.29.0), with what it
   * shows at each. Read through `scopeOfContainer`; absent is one epic.
   */
  modes?: readonly { id?: string; scope?: unknown; scopeSays?: unknown }[]
  /**
   * It and this Kehikot do not fit (protocol 2.22.0, `fitOf`), in the
   * protocol's words: "Monitor needs a newer Kehikot. It uses the call log,
   * added in protocol 2.20." The container shows that in place of its page.
   */
  fit?: string
  /**
   * The manifest as the sweep last read it, for the connections between the modules on a kehikko
   * (`src/shared/connections.ts`). Absent for a module that is not answering.
   */
  manifest?: ConnectionModule
}

/**
 * What the door needs from the rest of the host, handed in rather than reached for.
 *
 * The database, a way to say which kehikko is open, two ways to wake the
 * page, and a way to find out which modules are actually answering. Passed as
 * an object so that every one of these is a thing a test can supply — the
 * argument checking and the kehikko lookup are the two halves most likely to
 * be got wrong, and neither should need a browser or a running module to
 * exercise.
 */
export interface Door {
  db: Database
  /** Messages between agent sessions (protocol 2.95.0): the desk and the modules that deliver. `doorMessages.ts`. */
  messaging?: DoorMessageDeps
  /** The project's notice board (protocol 2.114.0): post, end and read, for the session the call's key names. `doorNotices.ts`. */
  notices?: DoorNoticeDeps
  /** Which kehikko a call that named none means. See `open.ts`. */
  which(): WhichKehikko
  /**
   * Say that a kehikko has changed under the page. See `wake.ts`. With a
   * note when what changed is a fold, so the page can say who made it.
   */
  wake(kehikko: number, folded?: FoldNote, arranged?: ArrangeNote): void
  /**
   * Whether the person has a hand in this kehikko's arrangement right now — a drag or a resize, or
   * what it left not yet stored (`server/page/arranging.ts`). `arrange_modules` is refused while it does.
   * Absent: nobody is known to be arranging.
   */
  arranging?(kehikko: number): boolean
  /**
   * When each caller's recent `arrange_modules` changes were made, for the pace it keeps
   * (`ARRANGE_PER_MINUTE`). The server hands every request the one map it made at start (`doorPaces`
   * in `paces.ts`). Absent: nothing is remembered between calls, so nothing is paced.
   */
  arranges?: Map<string, number[]>
  /**
   * Every kehikko some page of this host has open — `every` in `open.ts`.
   * `fold_modules` acts only on one of these. Absent, the one `which` names
   * is the only kehikko known to be open.
   */
  watched?(): number[]
  /** Say that a project's epics are not what the page last read. See `wake.ts`. */
  epicsChanged(project: number): void
  /** Say that the host gave a space its kehikko: the pages read each space's kehikko again. See `wake.ts`. */
  spaceKehikotChanged?(): void
  /**
   * A parent space's log of its acts (`ParentStore.log`): each is an Inbox item with Take back (`parentActItem`). What
   * `edit_space` swap logs a kehikko swap in. Absent: no swap is made, since the person would not see it.
   */
  parentLog?: {
    log(parent: number, act: 'kehikko' | 'kehikko-name' | 'kehikko-removed', target: string, undo: Record<string, unknown> | null): number
    logged(parent: number, limit?: number): { act: string; undo: Record<string, unknown> | null; takenBack: number | null }[]
  }
  /** The door wrote this epic: every container showing it reads it again. See `server/projects/content.ts`. */
  epicWritten?(project: number, slug: string): void
  /** A project's dispositions file changed; see `dispositionsChanged` in `wake.ts`. */
  dispositionsChanged(project: number): void
  /** Every registered module and whether it is answering, from a sweep. */
  seen(): Promise<Sighting[]>
  /**
   * What the containers on a kehikko have declared for their headers, and a
   * way to have one item pressed — both through a page that has that kehikko
   * open, which is the only place a module's frame is. See `headers.ts`.
   *
   * `on` is `null` when no listening page has the kehikko open. `press`
   * resolves to `null` when the page went away before it could be asked.
   */
  headers?: {
    on(kehikko: number): ReadonlyMap<string, readonly HeaderItem[]> | null
    /** What the containers declared for their footers (protocol 2.38.0), as `on` says their headers. */
    footers?(kehikko: number): ReadonlyMap<string, readonly FooterItem[]> | null
    press(kehikko: number, module: string, press: Pressing): Promise<Came | null>
    /**
     * Where in a change's code somebody is pointing on a kehikko (protocol
     * 2.13.0), as the page that has it open last said: `null` for nobody,
     * `undefined` when no listening page has it open.
     */
    location?(kehikko: number): SharedLocation | null | undefined
    /**
     * The last web address handed to a kehikko (protocol 2.16.0), as the page
     * that has it open last said: `null` for none, `undefined` when no
     * listening page has it open.
     */
    address?(kehikko: number): SharedAddress | null | undefined
    /**
     * An agent's `open_address`, made by the page that has the kehikko open —
     * into a container that shows pages, and nowhere else. `null` when no
     * listening page has it open.
     */
    openAddress?(kehikko: number, url: string, title?: string): Promise<Came | null>
    /**
     * An agent's `jump`, carried out by the page that has `kehikko` — the one
     * on screen — open, which says what came of it and who followed a step.
     * `null` when no listening page has it open. See `src/shared/jump.ts`.
     */
    jump?(kehikko: number, ask: { project?: number; kehikko?: string; epic?: string; parts?: string[]; step?: number; title?: string; settings?: SettingsOrder['settings']; inbox?: { module: string; id: string; project: number } }): Promise<Came | null>
    /**
     * An agent's `reload_container`: what the page that has the kehikko open knows of a module's frame
     * (`look`), and the frame given a new document (`reload`), judged there again. `null` when no
     * listening page has it open. See `src/shared/frameReload.ts`.
     */
    frame?(kehikko: number, ask: Omit<FrameOrder, 'id' | 'page' | 'kehikko'>): Promise<Came | null>
    /** How many listening windows have a kehikko open. */
    windows?(kehikko: number): number
  }
  /**
   * What `reload_container` needs of the host: the record and the person's rules (`agentReloads.ts`),
   * what is known of a module now, and whose process is calling. Absent: the tool says so.
   */
  reloads?: {
    record: AgentReloads
    module(id: string): Promise<ReloadSeen>
    /**
     * The module whose process is at the other end of this call (`callers.ts`): its id, or null for a
     * program that is no module's. `undefined` when the process could not be found.
     */
    caller(): Promise<string | null | undefined>
  }
  /**
   * What `restart_module` needs beyond `reloads`: the record of restarts and the person's Inbox items
   * (`agentRestarts.ts`), and whether the module is this host's to restart and was stopped by the
   * person. Absent: the tool says so.
   */
  restarts?: {
    desk: AgentRestarts
    module(id: string): Promise<{ notOurs: string | null; stopped: boolean }>
  }
  /** `uninstall_module`: the desk (`agentUninstalls.ts`) and a module's registered name, for who called. Absent: the tool says so. */
  uninstalls?: {
    desk: Pick<AgentUninstalls, 'run'>
    nameOf(module: string): string
  }
  /**
   * When an agent last jumped the view (key 0), for the pace `jump` keeps. The server hands every
   * request the one map it made at start (`doorPaces` in `paces.ts`). Absent: nothing is remembered
   * between calls, so nothing is paced.
   */
  jumps?: Map<number, number>
  /** One line for the host log. Absent: `console.info`. */
  log?(line: string): void
  /** Say that a project's Inbox is not what the pages last read: `offer_jump` filed an offer there. */
  inboxChanged?(project: number, rev: number): void
  /**
   * Whose turn each step of an epic is (`steps.status`, protocol 2.119.0), worked out on the ask and kept
   * nowhere (`server/agents/stepStatus.ts`): what `read_canvas` and `my_place` say of the steps whose turn is
   * the person's. Absent: they say nothing of it.
   */
  /** Protocol 2.138.0: whose turn each loose step of a space's plans is, at any depth. */
  stepTurns?: { status(root: string, space: readonly string[]): Promise<StepsStatusResult | null> }
  /** Protocol 2.138.0: every space's state and each child's turn (`spaces.states`), for the turn words. */
  spaceStates?: { states(root: string, space?: readonly string[]): Promise<SpacesStatesResult | null> }
  /**
   * The links between spaces (`spaces.links`, plans' order included) and their one edit (`SpaceMap.edit`, held to
   * `linkRefusal` and marked with whose it is): what a sub-space's place in its parent's chain is read from and written
   * through (`edit_space`'s follows/precedes, my_place's next up). `byAgent` is an agent's own edit (`link_spaces`), the
   * same one a module's server asks for its conversation with `spaces.link`. Absent: neither is said nor made.
   */
  spaceLinks?: {
    links(root: string): SpacesLinksResult | null
    edit(project: Project, raw: unknown, who: EditWho): SpacesLinkResult
    byAgent?(project: Project, params: SpacesLinkParams, who: AgentWho, here: Here | null): SpacesLinkResult
  }
  /** The clock `jump`'s pace reads. Absent: `Date.now`. */
  now?(): number
  /**
   * The Inbox: what the modules said they are doing, and what happened while
   * nobody was looking. Read-only here. See `server/inbox/inbox.ts`.
   */
  inbox?: Inbox
  /**
   * An agent clearing Inbox items (`server/inbox/clearing.ts`): `close_my_items` closes only what its own
   * conversation raised, `propose_clearing` only files a proposal for the person. Absent: the tools say so.
   */
  clearing?: Pick<ClearingDesk, 'close' | 'propose' | 'retire'>
  /**
   * Adopting the tracker items no space names (`read_unadopted`, `adopt_item`; the `/kehikko-spaces` skill):
   * the list, and each one placed in a space or not tracked, through the same writers as the person's own
   * acts (`adoption.ts`), so the item's line in the Inbox says it and its Undo takes it back. Absent: the
   * tools say so.
   */
  adoption?: {
    unadopted(project: number): Unadopted[]
    /** The item a ref names in a project's notices, or null. */
    idOf(project: number, ref: string): string | null
    adopt(
      project: number,
      id: string,
      epic: string,
      parts: readonly string[],
      kehikko: string | null,
      also: readonly string[],
      space: readonly string[] | null,
    ): Promise<InboxAdoptResult>
    untrack(project: number, id: string): { outcome: 'done' | 'declined'; changed: number; why: string }
    /** An adopted item's ref moved to another space's holding key (`epic`, `parts`), said as moved to `where`. */
    move?(project: number, id: string, epic: string, parts: readonly string[], where: string): InboxAdoptResult
  }
  /**
   * Messages between agent sessions (protocol 2.41.0): only how many a project
   * keeps, for `my_place`. No tool here reads anybody else's, sends, deletes or
   * clears one — an agent reads its own through the module that runs it.
   */
  messages?: Pick<AgentMessages, 'count'>
  /**
   * The storage overview, for `storage`: every project's `.kehikot/` by module
   * and this machine's Kehikot data. Read-only. See `server/projects/storage.ts`.
   */
  storage?(fresh: boolean): Promise<StorageReport>
  /**
   * A project moved into the tree of spaces now, or — when git tracks its `.kehikot` — the person asked again in
   * its Inbox, for `move_to_tree`. See `ask` in `server/inbox/treeOffer.ts`.
   */
  moveToTree?(project: Project): Answer
  /**
   * Modules' settings (protocol 2.15.0), for `module_settings`: READ only. A change is the
   * module's, at its own door; nothing here changes one. See `server/modules/moduleSettings.ts`.
   */
  moduleSettings?: {
    list(): Promise<readonly SettingsListed[]>
    read(module: string, project: string | null): Promise<SettingsAnswer>
  }
  /** A project's git checkouts by space, for `my_place`: worked out when asked, null where there is no repository. */
  checkouts?(project: Project): Promise<Checkouts | null>
  /** The shared tracker reading, for `read_tracker`. Absent, the tool says so. */
  trackers?: AgentTrackers
  /** Connected apps, for `read_connections` and `set_connection_route`. Absent: the tools say so. */
  connections?: ConnectDoor
  /** A module's versions and a container's pin, for `module_versions` and `pin_version`. See `pins.ts`. */
  versions?: {
    list(module: string, kehikko: number): Promise<VersionListing | { why: string; status: number }>
    pin(kehikko: number, module: string, version: string | null): Promise<Pinned>
  }
  /**
   * The place this call is in — its token, or its MCP session's binding —
   * resolved by the server (`resolveHere` in `doorPlaces.ts`). Absent or null:
   * the call has none, and every tool answers about the open kehikko as before.
   */
  here?: Here | null
  /** A token the call carried whose record could not be read, and why. */
  unrecorded?: Unrecorded | null
  /**
   * Protocol 2.126.0: the call's conversation only reads, as this host's record of its start says (`prepareOfToken`,
   * resolved by the server). The door then lists and runs only the tools that say they only read. Absent: false.
   */
  readsOnly?: boolean
  /** This call settled the connection in `here`, with nobody asked (`settle` in placeRoutes.ts): its answer says so. */
  settled?: boolean
  /** The MCP session the call carried (`Mcp-Session-Id`), when the door gave it one. */
  session?: string | null
  /**
   * The project orchestrator (protocol 2.122.0): who a call is to it (`who`), its four tools, and what is logged after
   * a call of its. The guard in `call` (`orchestratorGuard.ts`) reads it. Absent: no call is the orchestrator's.
   */
  orchestration?: OrchestrationDoor
  /** Watches on a change's CI, any conversation's (`server/answers/refWatches.ts`, Jalez/kehikko#567). Absent: none. */
  refWatches?: Pick<RefWatches, 'watch' | 'remove'>
  /**
   * Telling spaces of a reorganization of the tree (`server/agents/orchestrator/reorganize.ts`): an edit_space edit
   * collected for its conversation, and `reorganization_complete`. Absent: nobody is told.
   */
  /** What is filed under a space and its sub-spaces, counted per kind: what `edit_space remove` without confirm says (`spaceLifecycle.ts`). */
  spacePreview?(project: Project, path: readonly string[]): SpacePreview | null
  /**
   * `finish_space`: a space folded under Finished by a conversation, said in its Inbox with Reopen — only once none of
   * its worktrees is left: the safe ones are removed, and one holding work refuses the finish (`checkoutCare.ts`).
   */
  finishSpace?(project: number, path: readonly string[], module: string | null): Promise<{ ok: true; said: string[] } | { ok: false; why: string }>
  /** `tidy_worktrees`: the safe worktrees of the finished spaces at or under `within` removed, the rest said (`checkoutCare.ts`). */
  tidyWorktrees?(project: number, within: readonly string[]): Promise<{ ok: true; said: string[] } | { ok: false; why: string }>
  /** `my_worktree`: the asking conversation's space's worktree, made the first time it is asked for (`worktreeOnDemand.ts`). */
  worktree?: { mine(here: Here | null | undefined): Promise<WorktreeHad> }
  reorganizations?: {
    edited(project: { id: number; path: string }, organizer: string | null, edit: SpaceEdit, before: readonly SpaceNode[]): number
    complete(project: number, organizer: string, summary: string | null): { told: { module: string; session: string; space: string }[] }
  }
  /**
   * Module doors connected after a conversation started, relayed as `<server>__<tool>` until it restarts and has them
   * itself (`lateDoors.ts`, Jalez/kehikko#773).
   */
  late?: Pick<LateDoors, 'kick' | 'refresh' | 'toolsFor' | 'find' | 'call'>
  /** The calling session's own place token, when it has one: what a relayed call carries, as its direct call would. */
  placeToken?: string | null
  /**
   * Re-filing a session under another space through the module that keeps its record (`server/agents/refile.ts`,
   * Jalez/kehikko#817): `set_my_place` for a session's own, `move_session` for a parent's. Absent: neither can.
   */
  refile?: {
    move(ask: { project: Project; module: string; session: string; to: readonly string[]; who: Refiler; from?: ConversationPlace | null }): Promise<{ ok: true; said: string; to: string[] } | { ok: false; why: string }>
  }
  /** Sessions and places: what `my_place` and `set_my_place` need. See `doorPlaces.ts`. */
  places?: {
    /** A new MCP session, for `initialize`. `client` is what the client calls itself. */
    open(client: string): string
    /** Bind the session to a place in a project; the answer says what was bound. */
    bind(session: string, project: Project, place: { epic: string | null; parts: string[]; kehikko: string | null; space?: string[] | null }): Here | null
  }
}
