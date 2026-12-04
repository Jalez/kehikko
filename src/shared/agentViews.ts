import { compareVersions } from './worksWith.ts'

/**
 * Which agent modules' `agent.tasks` view the Spaces Map's side panel can frame a conversation in (protocol 2.121.0),
 * on the server (`server/agents/agentViews.ts`, `GET /host/map/views`) and the page (`src/host/sessionPanel.ts`) alike.
 */

/** The protocol whose view contract the panel frames: any conversation by its own id, landing on `go`. */
export const VIEW_CONTRACT = '2.121.0'

/** An agent module's view, as `GET /host/map/views` says it: its address with `{session}`, and whether it keeps the contract. */
export interface AgentView {
  module: string
  name: string
  view: string
  /** It runs `VIEW_CONTRACT` or newer: framed. Older: the fallback line. */
  current: boolean
}

/** Whether a module's build keeps the view contract: its protocol package `VIEW_CONTRACT` or newer. Unknown is older. */
export const keepsContract = (protocol: string | null | undefined): boolean => typeof protocol === 'string' && /^\d+\.\d+\.\d+/.test(protocol) && compareVersions(protocol, VIEW_CONTRACT) >= 0
