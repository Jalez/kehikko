import { AGENT_TASKS, type ServiceProvider } from 'kehikot-module-protocol'

import { taskAgentFor } from '../../src/shared/adoption.ts'

export { startAgentRefusal } from './startAgentHere.ts'

/** An agent module that can do a task, by the name the person knows it by. */
export interface Agent {
  module: string
  name: string
}

/** What `taskAgentOn` reads. */
export interface TaskAgentDeps {
  providers(service: string, root: string): ServiceProvider[]
  /**
   * The agent modules placed on a kehikko of the project, in order, and its chosen primary (Kehikko
   * settings; null when none). Which of them does a task is `taskAgentFor`.
   */
  agentsOn(project: number, kehikko: string, space?: readonly string[]): { blocked?: boolean; agents: string[]; primary: string | null; names?: Readonly<Record<string, string>>; kehikko?: string | null }
  /** The modules known to provide `agent.tasks` that are not answering now: they can, once brought up. */
  resting?(): readonly { module: string; name: string }[]
}

/** Who a task goes to on a kehikko, or who could take it. */
export interface TaskAgentPicked {
  agent: Agent | null
  /** Two or more can and none is primary: the person chooses. */
  choose: Agent[]
  /** Agent modules on the kehikko too old to take one. */
  update: Agent[]
  /** False: the agents offered are on no container of this kehikko. */
  placed: boolean
  /** The kehikko's name, for the words a refused start says (`chooseSaid`, #632). */
  kehikko?: string | null
}

/**
 * Which agent does the task on that kehikko (`taskAgentFor`): its primary, its only agent module, or
 * the one that can; `choose` when two or more can and none is primary. One not running now can too
 * (`resting`): it is brought up when it is started. With NO agent module on the kehikko, the installed
 * ones that can (`placed: false`): never a dead end for want of a container. Nothing at no kehikko.
 *
 * `asker`: the agent module of the conversation that asked for the start (a parent space's conversation calling
 * `start_in_space`, or any conversation's `agent.tasks` call). When the kehikko has no primary and that module is one
 * of those that could do it, the work goes to it: the person chose that agent for the conversation that asks, which
 * is a choice the person made, not one the host makes for them — and a person's own conversation is never refused
 * for a setting they did not know they needed (#632). A primary, when there is one, still wins: that is the person's
 * explicit word for this kehikko. A start the person presses on a page has no asker; its dialog asks them.
 */
export function taskAgentOn(deps: TaskAgentDeps, project: number, root: string, kehikko: string | null, asker?: string | null, space?: readonly string[]): TaskAgentPicked | null {
  if (!kehikko) return null
  const named = new Map<string, Agent>()
  for (const one of deps.resting?.() ?? []) named.set(one.module, { module: one.module, name: one.name })
  for (const one of deps.providers(AGENT_TASKS, root)) named.set(one.module, { module: one.module, name: one.name })
  const able = [...named.keys()]
  const on = deps.agentsOn(project, kehikko, space)
  const placed = on.agents.length > 0
  // An explicit choice never authorizes another provider, even if the layout is empty.
  if (on.blocked || (on.primary && (!on.agents.includes(on.primary) || !named.has(on.primary)))) {
    return { agent: null, choose: [], update: [], placed, kehikko: on.kehikko ?? null }
  }
  const found = placed ? taskAgentFor(on.agents, able, on.primary) : taskAgentFor(able, able, null)
  const pick = !found.agent && asker && found.choose.includes(asker) ? { agent: asker, choose: [] } : found
  /* No agent there can: the ones that might after an update (an older version, before `agent.tasks`). */
  const update = !pick.agent && !pick.choose.length ? on.agents.map((module) => ({ module, name: on.names?.[module] ?? module })) : []
  return { agent: pick.agent ? (named.get(pick.agent) ?? null) : null, choose: pick.choose.flatMap((one) => named.get(one) ?? []), update, placed, kehikko: on.kehikko ?? null }
}

export function agentSpace(target: { step: { under: string[] } } | { space: string[] } | null, fallback: readonly string[]) {
  return target ? ('step' in target ? target.step.under : target.space) : fallback
}
