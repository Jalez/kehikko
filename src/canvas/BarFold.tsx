import { CircleHelp, CloudDownload, LayoutGrid, MoreHorizontal, Plug, Settings as Gear, Unplug } from 'lucide-react'
import { useRef, type RefObject } from 'react'

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu.tsx'
import { cn } from '@/lib/utils'
import { BAR_MORE_LABEL, type BarControl } from '@/host/barFold.ts'
import { HELP_TITLE } from '@/host/helpMenu.ts'
import { openModuleList } from '@/host/moduleList.ts'
import { openSettings } from '@/host/openSettings.ts'
import type { AgentAwareness } from '@/host/registry.ts'
import { ATTENTION } from './InboxCount.tsx'
import { FeedbackDialog } from './FeedbackDialog.tsx'
import { useFeedback } from './Feedback.tsx'
import { HelpItems, useHelpState } from './Help.tsx'
import { IconButton } from './IconButton.tsx'
import { toolsSaid } from './toolsSaid.ts'
import { useUpdates } from './useUpdatesEngine.tsx'

type BarMoreProps = {
  folded: readonly BarControl[]
  returnTo: RefObject<HTMLButtonElement | null>
  /** The host's own door, as the sweep read it (`registry.host.agent`). */
  tools: AgentAwareness | undefined
  onTools(): void
  /** The Kehikko modules button's words and whether a module needs the person (`modulesButton`). */
  modules: { label: string; needing: number }
  kehikko: string | null
  space: string | null
}

function useBarMenu({ folded, tools }: Pick<BarMoreProps, 'folded' | 'tools'>) {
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
  const has = (one: BarControl) => folded.includes(one)

  return { engine, help, feedback, pending, later, door, shown, has }
}

/**
 * The bar's "⋯" in a narrow window: Updates, Settings, Help, the host's tools and Kehikko modules, as rows of one
 * menu (`host/barFold.ts` says which and when). The Inbox control stays in the bar beside it.
 *
 * Each row does what its button does, under the same name: Settings and the tools open their windows, Help is a
 * submenu of the same rows, Updates and Kehikko modules open their own panels, placed under the "⋯" (`FoldAnchor`)
 * and giving the keyboard back to it when they close (`backTo`). A row's action runs once the menu has closed and
 * given focus back to the "⋯", so a window or panel it opens returns there too.
 */

export function BarMore(props: BarMoreProps) {
  const { returnTo, onTools, modules, kehikko, space } = props
  const { engine, help, feedback, pending, later, door, shown, has } = useBarMenu(props)

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton
            ref={returnTo}
            label={BAR_MORE_LABEL}
            align="end"
            data-bar-more=""
            className={cn('hover:text-foreground size-6 shrink-0', modules.needing > 0 ? ATTENTION : 'text-muted-foreground')}
          >
            <MoreHorizontal className="size-3" />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="w-60"
          data-bar-more-menu=""
          onCloseAutoFocus={() => {
            const run = pending.current
            pending.current = null
            if (run) setTimeout(run, 0)
          }}
        >
          {has('updates') && engine ? (
            <DropdownMenuItem
              className="text-xs"
              onSelect={later(() => (shown?.tone === 'action' ? void engine.restartWaiting() : engine.onOpenChange(true)))}
            >
              <CloudDownload className="size-3" />
              {shown ? `updates — ${shown.label}` : 'check for updates'}
            </DropdownMenuItem>
          ) : null}
          {has('settings') ? (
            <DropdownMenuItem className="text-xs" onSelect={later(() => openSettings())}>
              <Gear className="size-3" />
              Settings
            </DropdownMenuItem>
          ) : null}
          {has('help') ? (
            <DropdownMenuSub onOpenChange={help.opened}>
              <DropdownMenuSubTrigger className="text-xs">
                <CircleHelp className="size-3" />
                {HELP_TITLE}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-56">
                <HelpItems state={help.state} feedback={feedback} />
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          ) : null}
          {has('tools') && door ? (
            <DropdownMenuItem className="text-xs" onSelect={later(onTools)}>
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
