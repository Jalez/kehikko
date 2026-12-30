import type { ContainerScope } from '@/shared/scope.ts'
import type { Restartable, RestartState } from '@/host/restartModule.ts'
import type { AgentAwareness } from '@/host/registry.ts'
import type { ControlParts } from './HeaderControls.tsx'
import type { FeedbackState } from './Feedback.tsx'
import type { StandingRow } from './Standing.tsx'

/** This kehikko's primary agent, as an agent module's container offers it (`FrameParts.primary`). */
export interface PrimaryParts {
  crowned: boolean
  inTile?: boolean
  secondary?: boolean
  tertiary?: boolean
  onSecondary?(): void
  /** The other agent modules on this kehikko, by the names the person knows them by. */
  others: readonly { id: string; name: string }[]
  /** Make this module (no id) or another agent here (its id) the kehikko's primary. */
  onMake(id?: string): void
}

/*
 * What the host's own rows about a container are drawn from: the Container menu (`FrameMenu.tsx`),
 * its "?" (`HeaderHelp.tsx`) and the sections of the "⋯" (`HeaderMenus.tsx`). A file of its own so
 * the menus that read it do not import each other for it.
 */

/** What the Container rows are drawn from, wherever they are drawn: the Container menu, or the last section of "⋯". */
export interface FrameParts {
  module: string
  name: string
  /**
   * A folded container's state, when its page is not what is showing: the press its cover or
   * notice would offer in the body, first in this menu (`standingRows` in `Standing.tsx`). Absent
   * or empty: no rows.
   */
  standing?: readonly StandingRow[]
  /** The feedback list behind the Help menu's "Feedback" row: one per container, so its dialog is drawn once (`Container`). */
  feedback: FeedbackState
  /**
   * "Use inbox" (`host/inboxUse.ts`): whether what this module says reaches the Inbox, machine-wide,
   * and the person's change. A checkbox row at every width and fold, its state in the row. Absent: no row.
   */
  inbox?: { on: boolean; onChange(on: boolean): void }
  /**
   * "Messages to agents" (`host/messagesUse.ts`): whether this module's own messages reach the agent
   * sessions in this project, and the person's change. A checkbox row right after "Use inbox", at
   * every width and fold, its state in the row. Absent: no row.
   */
  messages?: { on: boolean; onChange(on: boolean): void }
  /**
   * "Move to space…" (`SessionMove.tsx`, #817): for a module with sessions open in the project's Inbox, the dialog
   * that files one of them under another space. Absent: no row.
   */
  move?: { onMove(): void }
  /**
   * "Make primary agent" (`PrimaryCrown.tsx`): for an agent module on this kehikko, whether it is the kehikko's primary
   * (then the row says so, and offers the others), the other agent modules here, and the person's press that makes one
   * primary. Absent: not an agent here, no row.
   */
  primary?: PrimaryParts
  /**
   * "Expand" / "Shrink back" (`host/expand.ts`): the container shown large over the canvas for a
   * while, and put back. Nothing in the arrangement changes. Absent: no row.
   */
  expand?: { on: boolean; onChange(on: boolean): void }
  /** The fold button as a row, where the header is under `FOLD_IN_MENU_BELOW` (`foldAct`). Absent: the button is in the row. */
  fold?: { label: string; shut: boolean; press(): void }
  /**
   * The module's settings (protocol 2.15.0). A "Settings…" row only where the header's gear is not
   * drawn (`layoutOf`): one entry, never two.
   */
  onSettings?(): void
  /**
   * The container's scope (protocol 2.29.0): a "Scope: Epic (default)" row at every width — the one
   * place the header says it. Opens the settings window, where it is picked.
   */
  scope?: ContainerScope | null
  /** What the sweep read of the agent's configuration for this module. `none` or absent: no door, no row. */
  agent: AgentAwareness | undefined
  onTools(): void
  /**
   * The agent skills the module's manifest offers (protocol 2.5.0). None or absent: no row.
   * A row beside Tools rather than a mark of its own on the header: the header is one row that has
   * to fit at 380, 280, 220, 200 and 160 pixels and folded, and this menu is on it at every one.
   */
  skills?: readonly { name: string }[]
  onSkills?(): void
  /**
   * Open the module's "How to use" (protocol 2.52.0, `help` in its manifest), or — for a module that
   * wrote none — "About <name>", the same dialog filled from its summary and list entry. Given for
   * every module, so the Help menu always has this row, at every width, folded too.
   */
  onHelp?(): void
  /** The module wrote a how-to (`help`): the row says "How to use…"; otherwise "About <name>…". */
  helpWritten?: boolean
  /**
   * Open the module's own introduction (protocol 2.57.0, `intro` in its manifest), in the app's
   * introduction dialog. Given only for a module that has one: "Introduction…", first in the Help menu.
   */
  onIntro?(): void
  /** Open What's new at this module's release notes, as the app's Help menu opens the app's. Absent: no row. */
  onNotes?(): void
  /** Whether this module has said it uses a prompt. */
  prompted: boolean
  onPrompts(): void
  /** The module's own row controls (filter, clear, refresh), for the "⋯" that holds them under 220 px. */
  controls?: ControlParts
  /**
   * "Restart module" (`host/restartModule.ts`): the host's row, on every container whatever the
   * module declared. `can` says whether this host may restart it, and why not; `state` is a press in
   * hand or one that failed. Disabled with its reason, never left out. Absent: no row.
   */
  restart?: { can: Restartable; state?: RestartState; onRestart(): void }
  /**
   * "Reload page" (`shared/frameReload.ts`): a new document for the module's page in this window. `can`
   * says whether there is one to reload, and why not; `ends` that the module holds live sessions a
   * reload may end, and then it takes two presses. Absent: no row.
   */
  reload?: { can: Restartable; ends: boolean; onReload(): void }
  /** Take the container off the kehikko: a "Remove from this kehikko" row where the × is not drawn (`layoutOf`). */
  onRemove?(): void
}
