import type { AgentAwareness } from '@/host/registry.ts'

/**
 * What the plug says about a door: its name (`title`), the sentence under it (`label`) and whether it is loud.
 * Null: no door, nothing drawn. Shared by the plug and the bar's "⋯" row for the host's own door (`host/barFold.ts`).
 */
export function toolsSaid(
  agent: AgentAwareness | undefined,
  name: string,
  about: 'module' | 'host' = 'module',
): { wrong: boolean; title: string; label: string } | null {
  if (!agent || agent.kind === 'none') return null

  const wrong = agent.kind !== 'told'
  const thing = about === 'host' ? 'Kehikot' : 'this module'

  const label =
    agent.kind === 'untold'
      ? `${name} offers tools to an agent, and no agent has been told about them. Open this to see the tools and to connect them.`
      : agent.kind === 'elsewhere'
        ? `An MCP server called "${agent.as}" is configured, and it points at ${agent.pointsAt} rather than at ${thing}. An agent will reach that address and get nothing. Open this to repoint it.`
        : agent.kind === 'renamed'
          ? `${name}'s tools are connected as "${agent.as}", and the module now asks to be connected as "${agent.to}". Open this to reconnect it under that name.`
          : agent.kind === 'refused'
            ? agent.why
            : `${name}'s tools are connected, as "${agent.as}". Open this to see what it offers, or to disconnect it.`
  const title =
    agent.kind === 'untold'
      ? 'tools not known to any agent'
      : agent.kind === 'elsewhere'
        ? 'tools configured elsewhere'
        : agent.kind === 'renamed'
          ? 'tools connected under an old name'
          : agent.kind === 'refused'
            ? 'tools not connected: the name is taken'
            : 'tools, connected'
  return { wrong, title, label }
}
