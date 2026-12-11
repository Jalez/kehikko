import { BookOpen, CircleHelp, Info, MessageSquare, Newspaper, Presentation } from 'lucide-react'
import { useRef } from 'react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu.tsx'
import type { HelpEntry } from '@/host/headerOffer.ts'
import { HELP_SAID, HELP_TITLE, helpHint, helpRowSaid } from '@/host/helpMenu.ts'
import { OverflowSection, type OverflowPart } from './OverflowColumns.tsx'
import { focusAfter, type Closing } from '@/shared/header.ts'
import { focusIsInModule } from '@/host/headerFocus.ts'
import { FeedbackRows } from './Feedback.tsx'
import { IconButton } from './IconButton.tsx'
import { ROW } from './HeaderRow.tsx'
import { KEYBOARD_RING, modal, returning, useOpen } from './menuFocus.ts'
import type { FrameParts } from './frameParts.ts'

/** Which of the Help menu's rows a container has, for `layoutOf`. Feedback always: every module has authors. */
export function helpEntriesOf(parts: FrameParts): HelpEntry[] {
  const out: HelpEntry[] = []
  if (parts.onIntro) out.push('intro')
  if (parts.onHelp) out.push('help')
  if (parts.onNotes) out.push('notes')
  out.push('feedback')
  return out
}

/**
 * The container's Help rows, in `HELP_ENTRIES` order and with the app Help menu's words
 * (`host/helpMenu.ts`): drawn in its "?" menu, and as the Help section of the merged "⋯".
 */
function HelpRows({ parts, entries }: { parts: FrameParts; entries: readonly HelpEntry[] }) {
  const { name, feedback } = parts
  const has = (entry: HelpEntry) => entries.includes(entry)
  return (
    <>
      {has('intro') && parts.onIntro ? (
        <DropdownMenuItem className={ROW} title={`a short introduction to ${name}, in its own words`} data-help="intro" onSelect={parts.onIntro}>
          <Presentation className="text-muted-foreground size-3.5" />
          <span className="flex-1">{HELP_SAID.intro}</span>
        </DropdownMenuItem>
      ) : null}
      {has('help') && parts.onHelp ? (
        <DropdownMenuItem
          className={ROW}
          title={parts.helpWritten ? `how to use ${name}, in its own words` : `what ${name} is, from its own summary and the module list`}
          data-help="help"
          data-help-written={parts.helpWritten ? 'yes' : 'no'}
          onSelect={parts.onHelp}
        >
          {parts.helpWritten ? <BookOpen className="text-muted-foreground size-3.5" /> : <Info className="text-muted-foreground size-3.5" />}
          <span className="flex-1">{helpRowSaid(name, parts.helpWritten === true)}</span>
        </DropdownMenuItem>
      ) : null}
      {has('notes') && parts.onNotes ? (
        <DropdownMenuItem className={ROW} title={`the notes of ${name}'s releases`} data-help="notes" onSelect={parts.onNotes}>
          <Newspaper className="text-muted-foreground size-3.5" />
          <span className="flex-1">{HELP_SAID.notes}</span>
        </DropdownMenuItem>
      ) : null}
      {has('feedback') ? (
        <DropdownMenuSub onOpenChange={feedback.opened}>
          <DropdownMenuSubTrigger className={ROW} data-help="feedback" title={`what you have told ${name}'s authors, and something new`}>
            <MessageSquare className="text-muted-foreground size-3.5" />
            <span className="flex-1">{HELP_SAID.feedback}</span>
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-72 max-w-[calc(100vw-1rem)]">
            <FeedbackRows feedback={feedback} />
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      ) : null}
    </>
  )
}

/** The Help section of an overflow: the same rows, under the same title as the "?" menu. */
export function helpPart(parts: FrameParts, entries: readonly HelpEntry[]): OverflowPart {
  return {
    key: 'help',
    kind: 'help',
    size: entries.length + 1,
    draw: (first: boolean) => (
      <OverflowSection name="help" title={HELP_TITLE} first={first}>
        <HelpRows parts={parts} entries={entries} />
      </OverflowSection>
    ),
  }
}

/**
 * The container's "?": the app's Help menu ("?" in the bar), scoped to the module — the same icon,
 * label, order and words. Drawn while the header has room (`layoutOf`); under that its rows are the
 * Help section of the "⋯".
 */
export function ContainerHelpMenu({ parts, entries }: { parts: FrameParts; entries: readonly HelpEntry[] }) {
  const { name } = parts
  const closing = useRef<Closing>('dismissed')
  const quiet = useRef(false)
  const [open, setOpen] = useOpen(() => {}, closing)
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <IconButton
          label={`${HELP_TITLE.toLowerCase()} for ${name}`}
          about={helpHint(name, entries, parts.helpWritten === true)}
          side="bottom"
          align="end"
          quiet={quiet}
          data-menu="help"
          {...modal}
          className={`text-muted-foreground hover:text-foreground data-[state=open]:bg-accent data-[state=open]:text-foreground pointer-events-auto relative size-6 shrink-0 cursor-default ${KEYBOARD_RING}`}
          onMouseDown={(event) => event.stopPropagation()}
        >
          <CircleHelp className="size-3" aria-hidden />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="max-w-64 min-w-48"
        data-menu-content="help"
        onCloseAutoFocus={(event) => {
          const to = focusAfter(closing.current, focusIsInModule(document.activeElement))
          closing.current = 'dismissed'
          if (to === 'trigger') returning(quiet)
          else event.preventDefault()
        }}
      >
        <DropdownMenuLabel className="truncate py-1 text-[11px] font-normal" title={name}>
          {HELP_TITLE}
        </DropdownMenuLabel>
        <HelpRows parts={parts} entries={entries} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
