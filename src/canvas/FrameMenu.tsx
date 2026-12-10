import {
  AppWindow,
  Ellipsis,
  LoaderCircle,
  Maximize2,
  MessageSquareText,
  Minimize2,
  Plug,
  RotateCcw,
  ScrollText,
  Settings,
  TriangleAlert,
  Unplug,
} from 'lucide-react'
import { scopeTooltip, type ContainerScope } from '@/shared/scope.ts'
import { ScopeIcon } from './Scope.tsx'
import { RESTART_LABEL, type Restartable, type RestartState } from '@/host/restartModule.ts'
import { useRef } from 'react'

import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu.tsx'
import { EXPAND_WORD, SHRINK_WORD } from '@/host/expand.ts'
import { CONTROLS_TITLE, FRAME_TITLE, frameHint, type Control, type FrameEntry, type HelpEntry } from '@/host/headerOffer.ts'
import { HELP_TITLE } from '@/host/helpMenu.ts'
import { ControlRows, RemoveRow, type ControlParts } from './HeaderControls.tsx'
import { ReloadRow } from './Reloading.tsx'
import { OverflowSection, OverflowSections, contentClass, onColumnKeys, useColumns, type OverflowPart } from './OverflowColumns.tsx'
import { focusAfter, type Closing } from '@/shared/header.ts'
import { focusIsInModule } from '@/host/headerFocus.ts'
import type { AgentAwareness } from '@/host/registry.ts'
import { skillsSaying } from '@/shared/skills.ts'
import { MESSAGES_USE, messagesOffTitle, messagesOnTitle } from '@/host/messagesUse.ts'
import type { FeedbackState } from './Feedback.tsx'
import type { StandingRow } from './Standing.tsx'
import { IconButton } from './IconButton.tsx'
import { ROW } from './HeaderRow.tsx'
import { helpPart } from './HeaderHelp.tsx'
import { KEYBOARD_RING, modal, returning, useOpen } from './menuFocus.ts'

/* ------------------------------------------------------------------ *
 * The host's own menu
 * ------------------------------------------------------------------ */

/**
 * Container: what the host offers about a placed module. Called "Frame" before;
 * the code keeps the `frame` spelling.
 *
 * Three controls used to stand in the header one by one — the tools plug,
 * feedback, prompts — and each was a twenty-four pixel icon on every
 * container, whatever was in it. They are one trigger now and the row has
 * forty-eight pixels and two gaps back, which is what pays for a module's
 * own menus at the width people keep their containers.
 *
 * ## What had to stay visible, and does
 *
 * Two of the three said something at a glance, without being pressed.
 *
 * The plug was LOUD when a module offered tools and no agent had been told —
 * the one state in which somebody should do something. That is kept on the
 * trigger: it goes from muted to foreground and carries a dot, and its
 * tooltip is the sentence the plug had. A connected plug was quiet, and is
 * now a row saying "connected".
 *
 * The prompts icon was foreground for a module that uses a prompt. That is
 * kept as a word on its row. It is not on the trigger: it is a fact about
 * the module that never changes, not a thing to act on.
 *
 * Feedback said nothing until it was opened, and its list opens beside this
 * menu as it opened under its own button.
 *
 * Checkbox, icon and name stay direct on the left, and fold and remove on the
 * right: those are pressed without thinking, and a menu in front of them
 * would be a second press on the commonest things a person does here
 * (`ROW_PRIORITY` in `host/headerOffer.ts`).
 *
 * Drawn on every container, folded too, as the three were — as its own
 * trigger at 220 px and wider, and under that as the last section of the one
 * "⋯", with the module's menus when it has any (`layoutOf`): the same rows
 * either way, so nothing is reachable at one width and not at another.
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
   * "Expand" / "Shrink back" (`host/expand.ts`): the container shown large over the canvas for a
   * while, and put back. Nothing in the arrangement changes. Absent: no row.
   */
  expand?: { on: boolean; onChange(on: boolean): void }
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

/** Which of the host's entries a container has, for `layoutOf`. */
export function frameEntriesOf(parts: FrameParts): FrameEntry[] {
  const out: FrameEntry[] = []
  if (parts.standing?.length) out.push('standing')
  if (parts.expand) out.push('expand')
  if (parts.scope) out.push('scope')
  if (parts.onSettings) out.push('settings')
  if (toolsSaying(parts.agent, parts.name)) out.push('tools')
  if (parts.onSkills && skillsSaying(parts.skills, parts.name)) out.push('skills')
  if (parts.inbox) out.push('inbox')
  if (parts.messages) out.push('messages')
  out.push('prompts')
  if (parts.reload) out.push('reload')
  if (parts.restart) out.push('restart')
  if (parts.onRemove) out.push('remove')
  return out
}

/**
 * The host's rows about a module, in `FRAME_ENTRIES` order: drawn in the Container menu, and as the
 * last section of the merged "⋯" under 220 px — the same rows, words and order in both.
 */
export function FrameRows({ parts, entries }: { parts: FrameParts; entries: readonly FrameEntry[] }) {
  const { name, scope, onSettings, onTools, onSkills, prompted, onPrompts } = parts
  const tools = toolsSaying(parts.agent, name)
  const offered = onSkills ? skillsSaying(parts.skills, name) : null
  const has = (entry: FrameEntry) => entries.includes(entry)
  return (
    <>
      {has('standing') && parts.standing?.length ? (
        <DropdownMenuGroup data-frame="standing">
          {parts.standing.map((row) => (
            <DropdownMenuItem key={row.key} className={ROW} title={row.title} data-standing={row.key} disabled={row.disabled} onSelect={row.onSelect}>
              <row.icon className="text-muted-foreground size-3.5" aria-hidden />
              <span className="flex-1">{row.label}</span>
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
        </DropdownMenuGroup>
      ) : null}
      {has('expand') && parts.expand ? (
        <DropdownMenuItem
          className={ROW}
          title={parts.expand.on ? `put ${name} back in its place on the kehikko (Esc)` : `show ${name} large over the canvas for a while; nothing in the arrangement changes`}
          data-frame="expand"
          data-on={parts.expand.on ? 'true' : 'false'}
          onSelect={() => parts.expand?.onChange(!parts.expand.on)}
        >
          {parts.expand.on ? <Minimize2 className="text-muted-foreground size-3.5" /> : <Maximize2 className="text-muted-foreground size-3.5" />}
          <span className="flex-1">{parts.expand.on ? SHRINK_WORD : EXPAND_WORD}</span>
        </DropdownMenuItem>
      ) : null}
      {has('scope') && scope ? (
        <DropdownMenuItem className={ROW} title={scopeTooltip(scope)} data-frame="scope" data-scope={scope.active} disabled={!onSettings} onSelect={onSettings}>
          <ScopeIcon scope={scope.active} className="text-muted-foreground size-3.5" />
          <span className="flex-1">Scope: {scope.name}</span>
          <span className="text-muted-foreground text-[10px]">{scope.isDefault ? 'default' : 'changed'}</span>
        </DropdownMenuItem>
      ) : null}
      {has('settings') && onSettings ? (
        <DropdownMenuItem className={ROW} title={`${name} settings`} data-frame="settings" onSelect={onSettings}>
          <Settings className="text-muted-foreground size-3.5" />
          <span className="flex-1">Settings…</span>
        </DropdownMenuItem>
      ) : null}
      {has('tools') && tools ? (
        <DropdownMenuItem className={ROW} title={tools.hint} data-frame="tools" onSelect={onTools}>
          {tools.loud ? <Unplug className="size-3.5" /> : <Plug className="text-muted-foreground size-3.5" />}
          <span className="flex-1">Tools…</span>
          <span className={tools.loud ? 'text-[10px] font-medium' : 'text-muted-foreground text-[10px]'}>{tools.state}</span>
        </DropdownMenuItem>
      ) : null}
      {has('skills') && offered && onSkills ? (
        <DropdownMenuItem className={ROW} title={offered.hint} data-frame="skills" onSelect={onSkills}>
          <ScrollText className="text-muted-foreground size-3.5" />
          <span className="flex-1">Skills…</span>
          <span className="text-muted-foreground text-[10px]">{offered.state}</span>
        </DropdownMenuItem>
      ) : null}
      {has('inbox') && parts.inbox ? (
        <DropdownMenuCheckboxItem
          className={ROW}
          checked={parts.inbox.on}
          data-frame="inbox"
          data-on={parts.inbox.on ? 'true' : 'false'}
          title={
            parts.inbox.on
              ? `what ${name} says is shown, sounded and counted in the Inbox — untick to stop, on this computer`
              : `${name} is muted: nothing it says is shown, sounded or counted in the Inbox — tick to show it again`
          }
          onCheckedChange={(checked) => parts.inbox?.onChange(checked === true)}
        >
          <span className="flex-1">Use inbox</span>
          {parts.inbox.on ? null : <span className="text-muted-foreground text-[10px]">muted</span>}
        </DropdownMenuCheckboxItem>
      ) : null}
      {has('messages') && parts.messages ? (
        <DropdownMenuCheckboxItem
          className={ROW}
          checked={parts.messages.on}
          data-frame="messages"
          data-on={parts.messages.on ? 'true' : 'false'}
          title={parts.messages.on ? messagesOnTitle(name) : messagesOffTitle(name)}
          onCheckedChange={(checked) => parts.messages?.onChange(checked === true)}
        >
          <span className="flex-1">{MESSAGES_USE}</span>
          {parts.messages.on ? null : <span className="text-muted-foreground text-[10px]">muted</span>}
        </DropdownMenuCheckboxItem>
      ) : null}
      {has('prompts') ? (
        <DropdownMenuItem
          className={ROW}
          title={
            prompted
              ? 'prompts — this module uses one, and this is where it is written'
              : 'prompts — what this container says to another module, and what it is told'
          }
          data-frame="prompts"
          onSelect={onPrompts}
        >
          <MessageSquareText className="text-muted-foreground size-3.5" />
          <span className="flex-1">Prompts…</span>
          {prompted ? <span className="text-[10px] font-medium">uses one</span> : null}
        </DropdownMenuItem>
      ) : null}
      {has('reload') && parts.reload ? <ReloadRow name={name} reload={parts.reload} /> : null}
      {has('restart') && parts.restart ? <RestartRow name={name} restart={parts.restart} /> : null}
      {has('remove') && parts.onRemove ? (
        <>
          <DropdownMenuSeparator />
          <RemoveRow name={name} onRemove={parts.onRemove} />
        </>
      ) : null}
    </>
  )
}

/**
 * "Restart module": stop the process this host started for the module and start it again. A
 * spinner while a press is in hand, a mark after one that did not bring it back, and disabled with
 * the reason as text for a module this host did not start. Every string here is the host's.
 */
function RestartRow({ name, restart }: { name: string; restart: NonNullable<FrameParts['restart']> }) {
  const { can, state, onRestart } = restart
  const busy = state?.kind === 'restarting'
  const failed = state?.kind === 'failed'
  const why = can.ok ? null : can.why
  return (
    <DropdownMenuItem
      className={`${ROW} data-[disabled]:pointer-events-auto`}
      title={why ?? (failed ? state.why : `stop ${name} and start it again; its page reloads once it answers`)}
      data-frame="restart"
      data-state-run={busy ? 'busy' : failed ? 'failed' : 'idle'}
      disabled={why !== null || busy}
      onSelect={onRestart}
    >
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-2">
          {busy ? (
            <LoaderCircle className="size-3.5 motion-safe:animate-spin" aria-label="running" />
          ) : failed ? (
            <TriangleAlert className="text-destructive size-3.5" aria-label="failed" />
          ) : (
            <RotateCcw className="text-muted-foreground size-3.5" aria-hidden />
          )}
          <span className="flex-1">{RESTART_LABEL}</span>
          {failed ? <span className="text-destructive shrink-0 text-[10px]">did not come back</span> : null}
        </span>
        {why ? (
          <span className="text-[10px] leading-tight whitespace-normal" data-reason>
            {why}
          </span>
        ) : null}
      </span>
    </DropdownMenuItem>
  )
}

/**
 * The Container menu's trigger and its rows: its own trigger (`which: 'frame'`), or — under 220 px,
 * for a module with no menus of its own — the "⋯" that holds Container alone (`which: 'more'`).
 * Not drawn where the module's "⋯" holds the rows (`layoutOf`).
 */
export function FrameMenu({
  parts,
  entries,
  which = 'frame',
  controls = [],
  help = [],
}: {
  parts: FrameParts
  entries: readonly FrameEntry[]
  which?: 'frame' | 'more'
  /** The module's row controls, a section before Container's in the "⋯". */
  controls?: readonly Control[]
  /** The Help rows, a section just before Container's in the "⋯". */
  help?: readonly HelpEntry[]
}) {
  const { name } = parts
  const closing = useRef<Closing>('dismissed')
  const quiet = useRef(false)
  const [open, setOpen] = useOpen(() => {}, closing)
  const tools = toolsSaying(parts.agent, name)
  const more = which === 'more'
  const Glyph = more ? Ellipsis : AppWindow
  const helped = more && help.length ? help : null
  const said = more
    ? `${name}'s menus: ${[...(controls.length ? [CONTROLS_TITLE.toLowerCase()] : []), ...(helped ? [HELP_TITLE.toLowerCase()] : []), FRAME_TITLE.toLowerCase()].join(', ')}`
    : frameHint(entries)
  const label = more ? `menus of ${name}` : `${FRAME_TITLE.toLowerCase()} menu of ${name}`
  const shown = more && controls.length && parts.controls ? parts.controls : null
  const sections: OverflowPart[] = [
    ...(shown ? [{ key: 'controls', kind: 'controls' as const, size: controls.length + 1, draw: (first: boolean) => <ControlRows parts={shown} controls={controls} first={first} /> }] : []),
    ...(helped ? [helpPart(parts, helped)] : []),
    {
      key: 'frame',
      kind: 'frame' as const,
      size: entries.length + 1,
      draw: (first: boolean) => (
        <OverflowSection name="frame" title={FRAME_TITLE} first={first}>
          <FrameRows parts={parts} entries={entries} />
        </OverflowSection>
      ),
    },
  ]
  const columns = useColumns(open && more, sections.length)

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <IconButton
          label={tools?.loud ? `${label} — tools ${tools.state}` : label}
          about={tools?.loud ? `${said}. ${tools.hint}` : said}
          side="bottom"
          align="end"
          quiet={quiet}
          data-menu={which}
          data-tools={tools?.loud ? 'loud' : undefined}
          {...modal}
          className={
              tools?.loud
                ? `text-foreground data-[state=open]:bg-accent pointer-events-auto relative size-6 shrink-0 cursor-default ${KEYBOARD_RING}`
                : `text-muted-foreground hover:text-foreground data-[state=open]:bg-accent data-[state=open]:text-foreground pointer-events-auto relative size-6 shrink-0 cursor-default ${KEYBOARD_RING}`
            }
          onMouseDown={(event) => event.stopPropagation()}
        >
          <Glyph className="size-3" aria-hidden />
          {tools?.loud ? (
            <span className="bg-foreground ring-card absolute top-0.5 right-0.5 size-1.5 rounded-full ring-1" aria-hidden />
          ) : null}
        </IconButton>
      </DropdownMenuTrigger>

      <DropdownMenuContent
        align="end"
        className={contentClass(columns, 'max-w-64 min-w-48')}
        data-menu-content={which}
        onKeyDownCapture={columns > 1 ? onColumnKeys : undefined}
        onCloseAutoFocus={(event) => {
          /* The host's own rows open a dialog or act in this document: focus
             returns to the trigger, quietly — unless it has gone to a module. */
          const to = focusAfter(closing.current, focusIsInModule(document.activeElement))
          closing.current = 'dismissed'
          if (to === 'trigger') returning(quiet)
          else event.preventDefault()
        }}
      >
        <DropdownMenuLabel className="truncate py-1 text-[11px] font-normal" title={name}>
          {name}
        </DropdownMenuLabel>
        {/* In the "⋯", the section says what it is, as it does beside a module's menus. */}
        {more ? <OverflowSections parts={sections} columns={columns} /> : <FrameRows parts={parts} entries={entries} />}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * What the Container menu says about a module's tools: the word on the row, the
 * sentence behind it, and whether it is the state somebody should act on.
 * `null` for a module with no MCP door, which has no row. The sentences are
 * the ones the plug had; see `ToolsMark` in `Tools.tsx`, which the host's own
 * strip still draws.
 */
export function toolsSaying(
  agent: AgentAwareness | undefined,
  name: string,
): { state: string; hint: string; loud: boolean } | null {
  if (!agent || agent.kind === 'none') return null
  if (agent.kind === 'untold') {
    return {
      state: 'not connected',
      loud: true,
      hint: `${name} offers tools to an agent, and no agent has been told about them. Open the container menu to see the tools and to connect them.`,
    }
  }
  if (agent.kind === 'elsewhere') {
    return {
      state: 'points elsewhere',
      loud: true,
      hint: `An MCP server called "${agent.as}" is configured, and it points at ${agent.pointsAt} rather than at this module. An agent will reach that address and get nothing. Open the container menu to repoint it.`,
    }
  }
  if (agent.kind === 'renamed') {
    return {
      state: 'connected under an old name',
      loud: true,
      hint: `${name}'s tools are connected as "${agent.as}", and the module now asks to be connected as "${agent.to}". Open the container menu to reconnect it under that name.`,
    }
  }
  if (agent.kind === 'refused') {
    return { state: 'name refused', loud: true, hint: agent.why }
  }
  return {
    state: 'connected',
    loud: false,
    hint: `${name}'s tools are connected, as "${agent.as}". Open this to see what it offers, or to disconnect it.`,
  }
}
