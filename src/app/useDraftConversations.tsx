import { useCallback, useEffect, useState, type ReactNode } from 'react'
import type { ModuleContext } from 'kehikot-module-protocol'

import { DraftConversation as DraftView } from '@/canvas/DraftConversation.tsx'
import type { CanvasControls } from '@/host/ask.ts'
import type { RegistryView } from '@/host/registry.ts'

import { fetchAgentViews } from '@/host/agentView.ts'
import { onReadsChanged } from '@/host/readsNews.ts'
import { fetchDrafts, type DraftConversation } from '@/host/serviceCallsClient.ts'
import type { AgentView } from '@/shared/agentViews.ts'

/**
 * The conversations that only read for a module's draft (protocol 2.126.0), by the module whose draft it is: each is
 * shown beneath that module's container while the draft is open (`DraftConversation.tsx`). Read when the project
 * changes and again when the host says a start's row moved (`reads` of `drafts`, #548); never on a clock, never on
 * an Inbox revision that moved nothing here. The agents' views are read once.
 */
export function useDraftConversations(project: number | null): { drafts: ReadonlyMap<string, DraftConversation>; views: ReadonlyMap<string, AgentView> } {
  const [drafts, setDrafts] = useState<ReadonlyMap<string, DraftConversation>>(() => new Map())
  const [views, setViews] = useState<ReadonlyMap<string, AgentView>>(() => new Map())
  useEffect(() => {
    if (project === null) return setDrafts(new Map())
    let live = true
    const read = () =>
      void fetchDrafts(project).then((got) => {
        if (!live || !got) return
        /* The newest per module: one draft at a time is shown beneath a container. */
        setDrafts(new Map(got.map((one) => [one.module, one])))
      })
    read()
    const off = onReadsChanged('drafts', (changed) => changed === project && read())
    return () => {
      live = false
      off()
    }
  }, [project])
  const any = drafts.size > 0
  useEffect(() => {
    if (!any) return
    let live = true
    void fetchAgentViews().then((got) => live && got && setViews(new Map(got.map((one) => [one.module, one]))))
    return () => {
      live = false
    }
  }, [any])
  return { drafts, views }
}

const NOTHING_BENEATH = (): ReactNode | null => null

/** What is drawn beneath a module's container: its open draft's conversation, framed; null for none. */
export function useDraftBeneath(the: { project: number | null; registry: RegistryView | null; theme: 'light' | 'dark'; context: ModuleContext; canvas: CanvasControls | null }): (module: string) => ReactNode | null {
  const { drafts, views } = useDraftConversations(the.project)
  const { registry, theme, context, canvas } = the
  /* The same function until what it draws from changes: the containers are drawn again only then (`CanvasGrid.tsx`). */
  const draw = useCallback(
    (module: string) => {
      const draft = drafts.get(module)
      return draft ? <DraftView draft={draft} views={views} registry={registry} theme={theme} context={context} canvas={canvas} /> : null
    },
    [drafts, views, registry, theme, context, canvas],
  )
  /* With no draft open, nothing beneath any container, the same function whatever else changed. */
  return drafts.size === 0 ? NOTHING_BENEATH : draw
}
