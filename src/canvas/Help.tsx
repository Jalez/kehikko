import { CircleHelp, MessageSquare, Newspaper, Play, RotateCcw } from 'lucide-react'
import { memo, useCallback, useState } from 'react'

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
import { APP_HELP_HINT, HELP_SAID, HELP_TITLE, TOUR_SAID } from '@/host/helpMenu.ts'
import { continuable, type Onboarding } from '@/shared/onboarding.ts'
import { fetchOnboarding, openIntro, openTour } from '@/host/onboardingClient.ts'
import { TOUR_ORDER } from '@/host/tourSteps.ts'
import { openWhatsNew } from '@/host/whatsNewClient.ts'
import { FeedbackDialog } from './FeedbackDialog.tsx'
import { FeedbackRows, useFeedback, type FeedbackState } from './Feedback.tsx'
import { KehikkoMark } from './Mark.tsx'
import { IconButton } from './IconButton.tsx'

/**
 * The "?" in the bar: help with Kehikot itself, whenever it is wanted. Every container has the same
 * menu for its module (`ContainerHelpMenu` in `HeaderHelp.tsx`), with the same icon, title, order
 * and words (`host/helpMenu.ts`): Introduction…, then the tour where a module has "How to use…",
 * then What's new…, then Feedback.
 *
 * "Continue tour" is here only while the tour is paused, and picks it up at the step it was paused
 * on; "Restart tour" starts it from the first thing not yet done. Its own control, beside and apart
 * from the Settings gear. Layouts are not here: they are under + New kehikko in the footer.
 * Feedback is filed in the host's own repository (`server/git/feedback.ts`), as a container's is filed
 * in its module's.
 */
function HelpMenuNow({
  read = fetchOnboarding,
  kehikko = null,
  space = null,
}: {
  read?: (signal?: AbortSignal, fresh?: boolean) => Promise<Onboarding | null>
  /** The open kehikko's name and the space the project is in (ids joined by `/`; null for Root), for the line under an issue filed from here. */
  kehikko?: string | null
  space?: string | null
}) {
  const help = useHelpState(read)
  const feedback = useFeedback('host')

  return (
    <>
      <DropdownMenu onOpenChange={help.opened}>
        <DropdownMenuTrigger asChild>
          <IconButton
            label={HELP_TITLE}
            about={APP_HELP_HINT}
            data-tour="help"
            className="text-muted-foreground hover:text-foreground size-6"
          >
            <CircleHelp className="size-3" />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56" data-help-menu="">
          <DropdownMenuLabel>{HELP_TITLE}</DropdownMenuLabel>
          <HelpItems state={help.state} feedback={feedback} />
        </DropdownMenuContent>
      </DropdownMenu>
      <FeedbackDialog feedback={feedback} module="host" name="Kehikot" kehikko={kehikko} space={space} />
    </>
  )
}

/** Where the person is in the introduction and the tour, read again each time the menu opens. */
export function useHelpState(read: (signal?: AbortSignal, fresh?: boolean) => Promise<Onboarding | null> = fetchOnboarding) {
  const [state, setState] = useState<Onboarding | null>(null)
  const opened = useCallback((open: boolean) => (open ? void read(undefined, true).then(setState) : undefined), [read])
  return { state, opened }
}

/**
 * The Help menu's rows: Introduction…, the tour, What's new…, Feedback. The bar's own "?" holds them, and in a
 * narrow window the bar's "⋯" holds them as its Help submenu (`host/barFold.ts`), the same rows in the same order.
 */
export function HelpItems({ state, feedback }: { state: Onboarding | null; feedback: FeedbackState }) {
  const paused = continuable(state)
  const at = TOUR_ORDER.findIndex((id) => id === state?.tour.step)
  const started = state !== null && (state.tour.step !== null || state.tour.finished || state.tour.paused)
  return (
    <>
      <DropdownMenuItem onSelect={() => openIntro()} data-help="intro">
        <KehikkoMark working={false} className="size-3.5" />
        {HELP_SAID.intro}
      </DropdownMenuItem>
      {paused ? (
        <DropdownMenuItem onSelect={() => openTour('resume')} data-help="continue">
          <Play className="size-3.5" />
          {TOUR_SAID.resume}
          {at >= 0 ? (
            <span className="text-muted-foreground ml-auto text-[11px] tabular-nums">
              {at + 1}/{TOUR_ORDER.length}
            </span>
          ) : null}
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuItem onSelect={() => openTour('over')} data-help="restart">
        <RotateCcw className="size-3.5" />
        {started ? TOUR_SAID.restart : TOUR_SAID.take}
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => openWhatsNew()} data-help="notes">
        <Newspaper className="size-3.5" />
        {HELP_SAID.notes}
      </DropdownMenuItem>
      <DropdownMenuSub onOpenChange={feedback.opened}>
        <DropdownMenuSubTrigger data-help="feedback">
          <MessageSquare className="size-3.5" />
          {HELP_SAID.feedback}
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="w-72 max-w-[calc(100vw-1rem)]">
          <FeedbackRows feedback={feedback} />
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    </>
  )
}

/* Drawn again only when its own props change, not on every render of the page around it (`dev/perf/renders.mjs`). */
export const HelpMenu = memo(HelpMenuNow)
