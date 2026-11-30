import { AdoptDialog, type AgentFrame } from '@/canvas/AdoptDialog.tsx'
import type { StandingAt } from '@/host/adoptClient.ts'
import { shownFor } from '@/host/agentHandoff.ts'
import type { RegistryView } from '@/host/registry.ts'
import { framedAddress } from '@/host/theme.ts'
import type { Placement } from '@/shared/canvases.ts'

/**
 * The adoption dialog on the canvas (`AdoptDialog.tsx`), when one is open: the kehikko and the place the
 * person stands in, how an agent module's page is framed here, and, on the person's press, its
 * container put on the kehikko and open (`shownFor`). An item of another project is adopted on that
 * project's own kehikko, and has no container to show here.
 */
export interface AdoptingProps {
  adopting: { project: number; item: { module: string; id: string } } | null
  projectId: number | null
  open: { key?: string | null; placements: readonly Placement[] } | null
  from: StandingAt
  news: string
  registry: RegistryView | null
  theme: 'light' | 'dark'
  onPlacements(placements: Placement[]): void
  /** Bring the container into view and the keyboard to it. */
  onShown(module: string): void
  onClose(): void
}

/** How this page frames an agent module's page: at its entry's origin, in the theme drawn now; null while it does not answer. */
export function agentFrame(registry: RegistryView | null, theme: 'light' | 'dark', module: string): AgentFrame | null {
  const presence = registry?.presences.find((one) => one.id === module)
  if (presence?.condition !== 'ready' || !presence.module) return null
  const framed = presence.module
  return { entry: framed.entry, storage: framed.declares.storage, themed: (address) => framedAddress(address, theme, Boolean(framed.build)) }
}

export function Adopting({ adopting, projectId, open, from, news, registry, theme, onPlacements, onShown, onClose }: AdoptingProps) {
  if (!adopting) return null
  const frameOf = (module: string) => agentFrame(registry, theme, module)
  if (adopting.project !== projectId) return <AdoptDialog key={adopting.item.id} project={adopting.project} item={adopting.item} kehikko={null} news={news} frameOf={frameOf} onClose={onClose} />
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
