import { StartDialog } from '@/canvas/StartDialog.tsx'
import { shownFor } from '@/host/agentHandoff.ts'
import type { Asking } from '@/host/serviceCalls.ts'
import type { Placement } from '@/shared/canvases.ts'
import type { StandingAt } from '@/host/adoptClient.ts'

/**
 * The host's question before a module has an agent started (`StartDialog.tsx`), when one is open, and
 * Open in it: the agent's container put on the kehikko and open (`shownFor`), and told which conversation
 * the person came for — as Adopt shows it.
 */
export interface StartingProps {
  asking: Asking | null
  news: string
  open: { key?: string | null; name?: string; placements: readonly Placement[] } | null | undefined
  /** The open space's path, by id and name, to say where the conversation is kept. */
  space: { path: readonly { id: string; name?: string }[] } | null
  onPlacements(placements: Placement[]): void
  /** Bring the container into view and the keyboard to it, and say which conversation. */
  onShown(module: string, session: string): void
  onClosed(module: string, dismissed: boolean): void
}

/** Where the conversation is kept, in words: the kehikko, and the space by the names the person gave it. */
export function keptSaid(from: StandingAt, kehikko: string | null, space: StartingProps['space']): string {
  const ids = from.space?.length ? from.space : from.epic ? [from.epic] : []
  const named = space && ids.length && space.path.map((one) => one.id).join('/') === ids.join('/') ? space.path.map((one) => one.name || one.id) : ids
  const where = named.length ? `in ${named.join(' › ')}` : 'in the whole project'
  return kehikko ? `On ${kehikko}, ${where}.` : `${where[0]!.toUpperCase()}${where.slice(1)}.`
}

export function Starting({ asking, news, open, space, onPlacements, onShown, onClosed }: StartingProps) {
  if (!asking) return null
  const close = (dismissed: boolean) => onClosed(asking.call.module, dismissed)
  return (
    <StartDialog
      key={asking.key}
      asking={asking}
      kept={keptSaid(asking.from, asking.offer.at?.name ?? null, space)}
      news={news}
      onOpen={(state) => {
        close(false)
        const placements = shownFor(open?.placements ?? [], state.agent.module)
        if (placements) onPlacements(placements)
        onShown(state.agent.module, state.session!)
      }}
      onClose={close}
    />
  )
}
