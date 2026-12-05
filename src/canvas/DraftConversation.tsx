import type { ModuleContext } from 'kehikot-module-protocol'

import type { CanvasControls } from '@/host/ask.ts'
import type { RegistryView } from '@/host/registry.ts'
import { cannotShow, viewAddress } from '@/host/sessionPanel.ts'
import type { DraftConversation as Draft } from '@/host/serviceCallsClient.ts'
import { framedAddress } from '@/host/theme.ts'
import type { AgentView } from '@/shared/agentViews.ts'
import { FramedView } from './FramedView.tsx'

/**
 * A conversation that only reads for a module's draft (protocol 2.126.0), beneath that module's container: the agent's
 * own `agent.tasks` view, framed as the Spaces Map's side panel frames one (`SessionPanel.tsx`) — the person types into
 * it there. One line above it says whose it is and that it changes nothing. Closing is the module's (its draft's close
 * stops it), so there is no close here; it leaves when the draft does.
 */
export function DraftConversation({ draft, views, registry, theme, context, canvas }: { draft: Draft; views: ReadonlyMap<string, AgentView>; registry: RegistryView | null; theme: 'light' | 'dark'; context: ModuleContext; canvas: CanvasControls | null }) {
  const view = views.get(draft.agent.module)
  const presence = registry?.presences.find((one) => one.id === draft.agent.module)
  const framed = presence?.condition === 'ready' ? presence.module : undefined
  const address = view?.current && framed ? viewAddress(framed.entry, view.view, draft.session) : null
  return (
    <section className="flex min-h-0 basis-[45%] flex-col border-t" aria-label={`${draft.agent.name}, preparing this draft`} data-draft-conversation={draft.draft.id}>
      <p className="text-muted-foreground truncate px-2 py-1 text-xs">{draft.agent.name} reads the project for this draft. It changes nothing.</p>
      {address && framed ? (
        <div className="relative min-h-0 flex-1">
          <FramedView framed={framed} src={framedAddress(address, theme, Boolean(framed.build))} title={`${draft.agent.name}: preparing a draft`} context={context} canvas={canvas} className="bg-card absolute inset-0 h-full w-full border-0" />
        </div>
      ) : (
        <p className="p-2 text-xs" data-draft-conversation-fallback>
          {cannotShow(view?.name ?? draft.agent.name)}
        </p>
      )}
    </section>
  )
}
