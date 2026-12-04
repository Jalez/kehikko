import type { ModuleContext } from 'kehikot-module-protocol'

import { AdoptCards } from '@/canvas/AdoptCard.tsx'
import { AdoptDialog, type AgentFrame } from '@/canvas/AdoptDialog.tsx'
import { AdoptManyDialog } from '@/canvas/AdoptManyDialog.tsx'
import type { FramedLanding } from '@/canvas/FramedView.tsx'
import type { CanvasControls } from '@/host/ask.ts'
import { captured, goesToConversation, type Captured } from '@/host/goToIt.ts'
import { needsPerson, type Entry } from '@/shared/inbox.ts'
import type { StandingAt } from '@/host/adoptClient.ts'
import { shownFor } from '@/host/agentHandoff.ts'
import { adoptable } from '@/host/inboxDoor.ts'
import type { RegistryView } from '@/host/registry.ts'
import { framedAddress } from '@/host/theme.ts'
import { batchOf, type AdoptRunView } from '@/shared/adoptRuns.ts'
import type { Placement } from '@/shared/canvases.ts'
import { TRACKER_NOTICES_MODULE } from '@/shared/trackerNotices.ts'

/**
 * The adoption dialog on the canvas (`AdoptDialog.tsx`), when one is open: the kehikko and the place the
 * person stands in, how an agent module's page is framed here, and, on the person's press, its
 * container put on the kehikko and open (`shownFor`). An item of another project is adopted on that
 * project's own kehikko, and has no container to show here.
 *
 * Several items at once (the Inbox's one row of items waiting to be adopted) are `AdoptManyDialog.tsx`,
 * one conversation for all of them. The cards of the adoptions going on stay bottom-right whether a
 * dialog is open or not (`AdoptCard.tsx`); a card's Open opens its run here, and its framed conversation
 * lands on the question when one waits (`landingFor`).
 */
export interface Adopting_ {
  project: number
  item: { module: string; id: string }
  /** Every item waiting in that project, newest first, the pressed one among them; absent for one alone. */
  items?: readonly { module: string; id: string }[]
  /** The run to open, from its card. */
  run?: number | null
}

/** What one Adopt… opens: every item waiting in that project, newest first (`batchOf`), ONE conversation for all; one alone as before. */
export function adoptingAll(entries: readonly Entry[], project: number, key: { module: string; id: string }): Adopting_ {
  const ids = batchOf(entries.filter((entry) => entry.module === key.module && adoptable(entry)), key.id)
  return ids.length > 1 ? { project, item: key, items: ids.map((id) => ({ module: key.module, id })) } : { project, item: key }
}

/** What a card's Open opens: its run, with its items. */
export const openingRun = (run: AdoptRunView): Adopting_ => ({
  project: run.project,
  item: { module: TRACKER_NOTICES_MODULE, id: run.items[0]?.id ?? '' },
  items: run.items.map((one) => ({ module: TRACKER_NOTICES_MODULE, id: one.id })),
  run: run.id,
})

export interface AdoptingProps {
  adopting: Adopting_ | null
  projectId: number | null
  open: { key?: string | null; placements: readonly Placement[] } | null
  from: StandingAt
  news: string
  registry: RegistryView | null
  theme: 'light' | 'dark'
  /**
   * What greets the agent's view as a protocol conversation (protocol 2.121.0, `FramedView`), and the open project's
   * entries and how they are put away, for landing on its question in the dialog. Absent: framed by address alone.
   */
  framing?: { context: ModuleContext; canvas: CanvasControls | null; entries: readonly Entry[]; went(project: number, keys: readonly Captured[]): void }
  onPlacements(placements: Placement[]): void
  /** Bring the container into view and the keyboard to it. */
  onShown(module: string): void
  onClose(): void
  /** A card's Open: its run in the dialog, whose framed conversation lands on the question when one waits. */
  onOpenRun(run: AdoptRunView): void
}

/** How this page frames an agent module's page: at its entry's origin, in the theme drawn now; null while it does not answer. */
export function agentFrame(
  registry: RegistryView | null,
  theme: 'light' | 'dark',
  module: string,
  framing?: { context: ModuleContext; canvas: CanvasControls | null; landing?: (session: string) => FramedLanding | null },
): AgentFrame | null {
  const presence = registry?.presences.find((one) => one.id === module)
  if (presence?.condition !== 'ready' || !presence.module) return null
  const framed = presence.module
  return {
    entry: framed.entry,
    storage: framed.declares.storage,
    themed: (address) => framedAddress(address, theme, Boolean(framed.build)),
    ...(framing ? { greeted: { framed, context: framing.context, canvas: framing.canvas } } : {}),
    ...(framing?.landing ? { landing: framing.landing } : {}),
  }
}

/**
 * The landing for a conversation's question in a framed view (protocol 2.121.0): the newest entry of that module's
 * session that asks the person now, and every open entry of its conversation captured at this call; null when none
 * asks. Only what was captured is put away, and only once the page landed (`waitForLanding`).
 */
export function landingFor(entries: readonly Entry[], module: string, session: string, clear: (keys: readonly Captured[]) => void): FramedLanding | null {
  const asks = entries.filter((one) => one.module === module && one.session === session && goesToConversation(one) && needsPerson(one))
  if (!asks.length) return null
  const entry = asks.reduce((a, b) => (b.entered > a.entered ? b : a))
  return { item: entry.id, keys: captured(entries, entry), clear }
}

export function Adopting(props: AdoptingProps) {
  return (
    <>
      <AdoptingDialog {...props} />
      <AdoptCards news={props.news} onOpen={props.onOpenRun} />
    </>
  )
}

function AdoptingDialog({ adopting, projectId, open, from, news, registry, theme, framing, onPlacements, onShown, onClose }: AdoptingProps) {
  if (!adopting) return null
  /* Landing needs the record of the project the item is in: the open one's, which the page holds. */
  const project = adopting.project
  const frameOf = (module: string) =>
    agentFrame(
      registry,
      theme,
      module,
      framing && {
        context: framing.context,
        canvas: framing.canvas,
        ...(project === projectId ? { landing: (session: string) => landingFor(framing.entries, module, session, (keys) => framing.went(project, keys)) } : {}),
      },
    )
  const here = adopting.project === projectId
  if ((adopting.items?.length ?? 1) > 1) {
    return (
      <AdoptManyDialog
        key={`${adopting.run ?? ''}:${adopting.items!.map((one) => one.id).join('|')}`}
        project={adopting.project}
        items={adopting.items!}
        run={adopting.run ?? null}
        kehikko={here ? (open?.key ?? null) : null}
        {...(here ? { from } : {})}
        news={news}
        frameOf={frameOf}
        onClose={onClose}
      />
    )
  }
  if (!here) return <AdoptDialog key={adopting.item.id} project={adopting.project} item={adopting.item} kehikko={null} news={news} frameOf={frameOf} onClose={onClose} />
  const show = (module: string) => {
    const placements = shownFor(open?.placements ?? [], module)
    if (placements) onPlacements(placements)
    onClose()
    onShown(module)
  }
  return (
    <AdoptDialog key={adopting.item.id} project={adopting.project} item={adopting.item} kehikko={open?.key ?? null} from={from} news={news} frameOf={frameOf} onShow={show} onClose={onClose} />
  )
}

/** The place a conversation started for the person is filed at: the space open, by epic and parts and its path. */
export function standingAt(about: { epic: string | null; parts: readonly string[] }, space: { path: readonly { id: string }[] } | null): StandingAt {
  return { epic: about.epic, parts: about.parts, ...(space ? { space: space.path.map((one) => one.id) } : {}) }
}
