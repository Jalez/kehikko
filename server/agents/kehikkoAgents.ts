import type { Database } from 'bun:sqlite'

import { keyOf } from '../../src/shared/spaces.ts'
import type { SpaceKehikot as Remembered } from '../../src/shared/spaceKehikot.ts'
import { listCanvases, type Canvas } from '../projects/canvases.ts'
import { routingSettings } from '../projects/kehikkoSettings.ts'
import { shownPrimary, shownSecondary, shownTertiary } from '../../src/shared/kehikkoSettings.ts'
import { kehikkoOf } from './adoption.ts'
import type { TaskAgentDeps } from './taskAgent.ts'

/** The layout supplies candidates. The target space supplies the saved roles. */

/**
 * Which kehikko work is about: the one a key names; with none, the kehikko of `space` (one space has one kehikko);
 * with no space up to the root remembering one, `prefer` (the kehikko the asker is on) when given, else the one the
 * person's page has open (`shown`, the kehikko ids pages say they show: `Openness.every`) — never the project's first
 * ahead of what the person sees; else the project's first (`kehikkoOf`).
 */
export function kehikkoAtIn(db: Database, memory: () => Remembered, shown: () => readonly number[] = () => []) {
  return (project: number, key: string | null, space?: readonly string[], prefer?: string | null): { id: number; key: string; name: string } | null => {
    const canvases = listCanvases(db)
    const ids = prefer ? [] : shown()
    const keys = prefer ? [prefer] : canvases.flatMap((one) => (ids.includes(one.id) && one.key ? [one.key] : []))
    return kehikkoOf(canvases, project, key, keyOf(space ?? []), memory(), keys)
  }
}

/** The agent modules placed on that kehikko, in order, its name, and the space’s primary (Space settings), as `taskAgentOn` reads them. */
export function agentsOnIn(db: Database, agentModulesOf: (canvas: Canvas) => string[], nameOf: (module: string) => string): (project: number, key: string, space?: readonly string[]) => ReturnType<TaskAgentDeps['agentsOn']> & { secondary: string | null; tertiary: string | null } {
  return (project, key, space) => {
    const canvas = listCanvases(db).find((one) => one.project === project && one.key === key)
    const agents = canvas ? agentModulesOf(canvas) : []
    const names = Object.fromEntries(agents.map((id) => [id, nameOf(id)]))
    const { primary, secondary = null, tertiary = null, conflict } = routingSettings(db, project, key, space && keyOf(space), (_, __, other) => other ? agentModulesOf(other) : [])
    if (conflict) return { agents: [], primary: null, secondary: null, tertiary: null, blocked: true, names, kehikko: canvas?.name ?? null }
    return { agents, primary, secondary, tertiary, names, kehikko: canvas?.name ?? null }
  }
}

/** A kehikko's primary and secondary agent as the person reads them: the chosen ones still there, or its only agent. */
export const rolesOn = (on: { agents: readonly string[]; primary: string | null; secondary: string | null; tertiary?: string | null }) => {
  const settings = { primary: on.primary, secondary: on.secondary, tertiary: on.tertiary, later: [] }
  return { primary: shownPrimary(on.agents, settings), secondary: shownSecondary(on.agents, settings), tertiary: on.primary && on.agents.includes(on.primary) ? shownTertiary(on.agents, settings) : null }
}

export function whileOut(on: ReturnType<ReturnType<typeof agentsOnIn>>, outSince: (module: string) => number | null) {
  const roles = rolesOn(on)
  if (!roles.primary || outSince(roles.primary) === null) return on
  const primary = availableFallback(roles, outSince)
  return primary ? { ...on, primary } : on
}

export function availableFallback(roles: { secondary: string | null; tertiary?: string | null }, out: (id: string) => number | null) {
  for (const id of [roles.secondary, roles.tertiary]) if (id && out(id) === null) return id
  return null
}
