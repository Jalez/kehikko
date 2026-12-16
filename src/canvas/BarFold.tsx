import { CircleHelp, CloudDownload, LayoutGrid, MoreHorizontal, Plug, Settings as Gear, Unplug } from 'lucide-react'
import { useRef, type RefObject } from 'react'

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu.tsx'
import { PopoverAnchor } from '@/components/ui/popover.tsx'
import { cn } from '@/lib/utils'
import { chordSaid } from '@/shared/agentSettings.ts'
import { BAR_MORE_LABEL, type BarControl } from '@/host/barFold.ts'
import { HELP_TITLE } from '@/host/helpMenu.ts'
import { openModuleList } from '@/host/moduleList.ts'
import { onMac, openSettings } from '@/host/openSettings.ts'
import type { AgentAwareness } from '@/host/registry.ts'
import { ATTENTION } from './InboxCount.tsx'
import { FeedbackDialog, useFeedback } from './Feedback.tsx'
import { HelpItems, useHelpState } from './Help.tsx'
import { IconButton } from './IconButton.tsx'
import { toolsSaid } from './Tools.tsx'
import { useUpdates } from './useUpdatesEngine.tsx'

/**
 * The bar's "⋯" in a narrow window: Updates, Settings, Help, the host's tools and Kehikko modules, as rows of one
 * menu (`host/barFold.ts` says which and when). The Inbox control stays in the bar beside it.
 *
 * Each row does what its button does, under the same name: Settings and the tools open their windows, Help is a
 * submenu of the same rows, Updates and Kehikko modules open their own panels, placed under the "⋯" (`FoldAnchor`)
 * and giving the keyboard back to it when they close (`backTo`). A row's action runs once the menu has closed and
 * given focus back to the "⋯", so a window or panel it opens returns there too.
 */

/** Where a folded control's panel is placed and where it gives the keyboard back: the bar's "⋯". */
export interface FoldedAt {
  returnTo: RefObject<HTMLElement | null>
}

/** What a panel opened from the "⋯" is placed against, in place of its own button: the "⋯"'s corner. */
export function FoldAnchor() {
  return (
    <PopoverAnchor asChild>
      <span aria-hidden="true" data-bar-fold-anchor="" className="pointer-events-none absolute top-0 right-0 h-6 w-0" />
    </PopoverAnchor>
  )
}

/** A panel opened from the "⋯" has no button to return to: the "⋯" takes the keyboard back, unless focus went elsewhere. */
export function backTo(folded: FoldedAt) {
  return (event: Event) => {
    event.preventDefault()
    const at = document.activeElement
    if (!at || at === document.body) folded.returnTo.current?.focus()
  }
}

export function BarMore({
  folded,
  returnTo,
  tools,
  onTools,
  modules,
  kehikko,
  space,
}: {
  folded: readonly BarControl[]
  returnTo: RefObject<HTMLButtonElement | null>
  /** The host's own door, as the sweep read it (`registry.host.agent`). */
  tools: AgentAwareness | undefined
  onTools(): void
  /** The Kehikko modules button's words and whether a module needs the person (`modulesButton`). */
  modules: { label: string; needing: number }
  kehikko: string | null
  space: string | null
}) {
  const engine = useUpdates()
  const help = useHelpState()
  const feedback = useFeedback('host')
  /* What a row asked for, run once the menu has closed and the "⋯" has the keyboard again. */
  const pending = useRef<(() => void) | null>(null)
  const later = (run: () => void) => () => {
    pending.current = run
  }
  const door = toolsSaid(tools, 'Kehikot', 'host')
  const shown = engine?.shown ?? null
  const mac = onMac()
  const has = (one: BarControl) => folded.includes(one)
  const loud = modules.needing > 0 || door?.wrong === true || shown?.tone === 'action' || shown?.tone === 'error'

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton
            ref={returnTo}
            label={BAR_MORE_LABEL}
            align="end"
            data-bar-more=""
            className={cn('hover:text-foreground size-6 shrink-0', loud ? ATTENTION : 'text-muted-foreground')}
          >
            <MoreHorizontal className="size-3" />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="w-60 max-w-[calc(100vw-1rem)]"
          data-bar-more-menu=""
          onCloseAutoFocus={() => {
            const run = pending.current
            pending.current = null
            if (run) setTimeout(run, 0)
          }}
        >
          {has('updates') && engine ? (
            <DropdownMenuItem
              data-bar-item="updates"
              className="text-xs"
              onSelect={later(() => (shown?.tone === 'action' ? void engine.restartWaiting() : engine.onOpenChange(true)))}
            >
              <CloudDownload className="size-3" />
              {shown ? `updates — ${shown.label}` : 'check for updates'}
            </DropdownMenuItem>
          ) : null}
          {has('settings') ? (
            <DropdownMenuItem data-bar-item="settings" className="text-xs" onSelect={later(() => openSettings())}>
              <Gear className="size-3" />
              Settings
              <DropdownMenuShortcut>{chordSaid(mac)}</DropdownMenuShortcut>
            </DropdownMenuItem>
          ) : null}
          {has('help') ? (
            <DropdownMenuSub onOpenChange={help.opened}>
              <DropdownMenuSubTrigger data-bar-item="help" className="text-xs">
                <CircleHelp className="size-3" />
                {HELP_TITLE}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-56 max-w-[calc(100vw-1rem)]" data-help-menu="">
                <HelpItems state={help.state} feedback={feedback} />
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          ) : null}
          {has('tools') && door ? (
            <DropdownMenuItem data-bar-item="tools" className="text-xs" onSelect={later(onTools)}>
              {door.wrong ? <Unplug className="size-3" /> : <Plug className="size-3" />}
              {door.title}
            </DropdownMenuItem>
          ) : null}
          {has('modules') ? (
            <DropdownMenuItem data-bar-item="modules" className={cn('text-xs', modules.needing > 0 ? ATTENTION : '')} onSelect={later(() => openModuleList())}>
              <LayoutGrid className="size-3" />
              {modules.label}
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      <FeedbackDialog feedback={feedback} module="host" name="Kehikot" kehikko={kehikko} space={space} />
    </>
  )
}
