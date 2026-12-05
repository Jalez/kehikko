import { useEffect, useState, type ReactNode } from 'react'
import type { ModuleContext } from 'kehikot-module-protocol'

import { DraftConversation as DraftView } from '@/canvas/DraftConversation.tsx'
import type { CanvasControls } from '@/host/ask.ts'
import type { RegistryView } from '@/host/registry.ts'

import { fetchMapViews } from '@/host/mapClient.ts'
import { fetchDrafts, type DraftConversation } from '@/host/serviceCallsClient.ts'
import type { AgentView } from '@/shared/agentViews.ts'

/**
 * The conversations that only read for a module's draft (protocol 2.126.0), by the module whose draft it is: each is
 * shown beneath that module's container while the draft is open (`DraftConversation.tsx`). Read when the project
 * changes and again on news (a start moved: one began, one was closed); never on a clock. The agents' views are read
 * once, as the Spaces Map reads them.
 */
export function useDraftConversations(project: number | null, news: unknown): { drafts: ReadonlyMap<string, DraftConversation>; views: ReadonlyMap<string, AgentView> } {
  const [drafts, setDrafts] = useState<ReadonlyMap<string, DraftConversation>>(() => new Map())
  const [views, setViews] = useState<ReadonlyMap<string, AgentView>>(() => new Map())
  useEffect(() => {
    if (project === null) return setDrafts(new Map())
    let live = true
    void fetchDrafts(project).then((got) => {
      if (!live || !got) return
      /* The newest per module: one draft at a time is shown beneath a container. */
      setDrafts(new Map(got.map((one) => [one.module, one])))
    })
    return () => {
      live = false
    }
  }, [project, news])
  const any = drafts.size > 0
  useEffect(() => {
    if (!any) return
    let live = true
    void fetchMapViews().then((got) => live && got && setViews(new Map(got.map((one) => [one.module, one]))))
    return () => {
      live = false
    }
  }, [any])
  return { drafts, views }
}

/** What is drawn beneath a module's container: its open draft's conversation, framed; null for none. */
export function useDraftBeneath(the: { project: number | null; news: unknown; registry: RegistryView | null; theme: 'light' | 'dark'; context: ModuleContext; canvas: CanvasControls | null }): (module: string) => ReactNode | null {
  const { drafts, views } = useDraftConversations(the.project, the.news)
  return (module) => {
    const draft = drafts.get(module)
    return draft ? <DraftView draft={draft} views={views} registry={the.registry} theme={the.theme} context={the.context} canvas={the.canvas} /> : null
  }
}
