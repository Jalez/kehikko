import { agentSpaceKeys } from './spaceAgents.ts'
import { kehikkoOfSpace, type SpaceKehikot } from '../../src/shared/spaceKehikot.ts'
import { z } from 'zod'
import { place } from '../../src/shared/canvases.ts'
import { shownPrimary } from '../../src/shared/kehikkoSettings.ts'
import type { ProjectPrimary } from '../../src/shared/projectPrimary.ts'
import { json } from '../base/routes.ts'
import { PLACEMENTS_MAX, listCanvases, type Canvas } from './canvases.ts'
import { fittedIn } from './fittedIn.ts'
import type { Database } from 'bun:sqlite'
import { editKehikkoSettings, routingSettings } from './kehikkoSettings.ts'
import { projectById } from './projects.ts'

const request = z.object({
  project: z.number(),
  target: z.string().nullable(),
  apply: z.string().optional(),
}).strict()

type Row = ProjectPrimary['rows'][number]

function status(canvas: Canvas, agents: string[], target: string, primary: string | null, secondary: string | null, tertiary: string | null): Row['status'] {
  if (!agents.includes(target)) {
    const before = canvas.placements
    if (before.some(one => one.i === target)) return 'unavailable'
    return before.length >= PLACEMENTS_MAX || !fittedIn(before, place(before, target), target) ? 'full' : 'missing'
  }
  if (primary === target) return 'already'
  if (secondary === target) return 'secondary'
  if (tertiary === target) return 'tertiary'
  return 'change'
}

/** Only from the page-only settings POST. Compare the entire preview under the write lock.
 * The host previews each space separately, including spaces sharing a layout. */
export function projectPrimary(deps: ProjectPrimaryDeps, project: number, input: unknown): Response {
  const parsed = request.safeParse(input)
  const { db, agentModulesOfCanvas, kehikkoSettingsAnswer } = deps
  const owner = projectById(db, project)
  if (!owner || !parsed.success || parsed.data.project !== project) return json({ error: 'Check the project and preview again.' }, 400)
  const { target, apply } = parsed.data
  const choices = [...new Map(deps.taskAgents(owner.path).map(({ module, name }) => [module, { module, name }])).values()]
  if (target === null && apply === undefined) return json({ project, name: owner.name, choices, target, rows: [], applied: [] })
  if (!target || !choices.some(one => one.module === target)) return json({ error: 'Choose an agent that can take new work.' }, 400)

  return db.transaction(() => {
    const canvases = listCanvases(db).filter(one => one.project === project)
    const memory = deps.spaceKehikot.all()
    const targets = agentSpaceKeys(owner.path, memory[project]).flatMap(space => {
          const canvas = kehikkoOfSpace(memory, project, space, canvases) ?? (canvases.length === 1 ? canvases[0] : null)
          return canvas ? [{ canvas, space }] : []
        })

    const plan = targets.map(({ canvas, space }) => {
      const agents = agentModulesOfCanvas(canvas)
      const settings = routingSettings(db, project, canvas.key, space, (_, __, layout) => layout ? agentModulesOfCanvas(layout) : [])
      const primary = settings.primary ?? shownPrimary(agents, settings)
      const secondary = settings.secondary ?? null
      const tertiary = settings.tertiary ?? null
      // Keep the schema field order for the serialized approval snapshot.
      const row: Row = {
        id: canvas.id, space, key: canvas.key, name: (space || 'Root') + ' · ' + canvas.name, primary, secondary, tertiary,
        status: settings.conflict ? 'unavailable' : status(canvas, agents, target, primary, secondary, tertiary),
      }
      return { canvas, agents, row }
    })
    const rows = plan.map(one => one.row)
    const applied = []
    if (apply !== undefined) {
      if (apply !== JSON.stringify([project, target, rows])) return json({ error: 'The preview changed. Preview again before applying.' }, 409)
      for (const { canvas, agents, row } of plan) {
        if (row.status !== 'change') continue
        const done = editKehikkoSettings(db, project, canvas.key, { primary: target }, agents, undefined, row.space)
        if (!done.ok) throw new Error(done.why)
        applied.push({ id: canvas.id, space: row.space, answer: kehikkoSettingsAnswer(canvas, project, row.space) })
      }
    }
    return json({ project, name: owner.name, choices, target, rows, applied })
  }).immediate()
}

export interface ProjectPrimaryDeps {
  spaceKehikot: { all(): SpaceKehikot }
  db: Database
  agentModulesOfCanvas(canvas: Canvas): string[]
  taskAgents(root: string): readonly { module: string; name: string }[]
  kehikkoSettingsAnswer(canvas: Canvas, project: number, space?: string): unknown
}
