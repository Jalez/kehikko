import { AGENT_TASKS, SERVICE_SESSION, serviceDescriptor } from 'kehikot-module-protocol'

import { keepsContract, type AgentView } from '../../src/shared/agentViews.ts'
import { providersOf, type ServiceModule } from '../modules/services.ts'

/**
 * Which agent modules the Map's side panel can frame a conversation of (protocol 2.121.0): every module answering at
 * the last sweep that provides `agent.tasks` with a `view` holding `{session}`, and whether its build keeps the view
 * contract (`keepsContract`: any conversation by its own id, landing when greeted with `go`). An older one is listed
 * with `current: false`, so the panel says it cannot show the conversation yet and offers the kehikko instead.
 * Read off the manifests the sweep carried; no module is named here.
 */
export function agentViews(modules: Iterable<ServiceModule & { build?: { protocol?: string } | null }>): AgentView[] {
  const list = [...modules]
  const builds = new Map(list.map((one) => [one.id, one.build?.protocol ?? null]))
  const out: AgentView[] = []
  for (const provider of providersOf(AGENT_TASKS, list, null)) {
    const tasks = serviceDescriptor(AGENT_TASKS, provider.descriptor)
    if (!tasks?.view.includes(SERVICE_SESSION)) continue
    out.push({ module: provider.module, name: provider.name, view: tasks.view, current: keepsContract(builds.get(provider.module)) })
  }
  return out
}
