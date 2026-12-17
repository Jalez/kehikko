import type { Database } from 'bun:sqlite'

import { keyOf } from '../../src/shared/spaces.ts'
import type { SpaceKehikot as Remembered } from '../../src/shared/spaceKehikot.ts'
import { listCanvases, type Canvas } from '../projects/canvases.ts'
import { readKehikkoSettings } from '../projects/kehikkoSettings.ts'
import { kehikkoOf } from './adoption.ts'
import type { TaskAgentDeps } from './taskAgent.ts'

/*
 * The two reads every start makes about a kehikko, spelled once (`agentsWiring.ts`), and walked by the scenario
 * "Each kehikko has its own primary agent" (`behaviour/primary.behaviour.ts`). A primary is ONE kehikko's
 * (`kehikko_settings`, keyed by project and kehikko key): which kehikko a start or a piece of news is about decides
 * whose primary it is, and nothing here looks at another kehikko's choice.
 */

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

/** The agent modules placed on that kehikko, in order, its name, and ITS primary (Kehikko settings), as `taskAgentOn` reads them. */
export function agentsOnIn(db: Database, agentModulesOf: (canvas: Canvas) => string[], nameOf: (module: string) => string): TaskAgentDeps['agentsOn'] {
  return (project, key) => {
    const canvas = listCanvases(db).find((one) => one.project === project && one.key === key)
    const agents = canvas ? agentModulesOf(canvas) : []
    const names = Object.fromEntries(agents.map((id) => [id, nameOf(id)]))
    return { agents, primary: readKehikkoSettings(db, project, key).primary, names, kehikko: canvas?.name ?? null }
  }
}
