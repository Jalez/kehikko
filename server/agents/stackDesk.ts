import { z } from 'zod'
import { checklistHolderSchema } from 'kehikot-module-protocol'
import { json } from '../base/routes.ts'
import { projectById } from '../projects/projects.ts'
import { spaceTreeView } from '../projects/spaces.ts'
import type { Objectives } from './objectives.ts'
import type { Database } from 'bun:sqlite'

const path = z.array(z.string().min(1).max(200)).max(32)
const ask = z.object({
  project: z.number().int(),
  uid: z.string().min(1),
  space: path,
  control: z
    .union([
      z.object({ action: z.literal('start'), kehikko: z.string().min(1).max(128), steps: z.array(path).min(1).max(20) }),
      z.object({ action: z.enum(['pause', 'resume', 'stop']) }),
    ])
    .optional(),
})

export function stackDesk(deps: { db: Database; holders(): string[]; holder(module: string): unknown }, objectives: Objectives) {
  return async (request: Request) => {
    const body = ask.safeParse(await request.json().catch(() => null)).data
    const at = body && projectById(deps.db, body.project)
    if (!body || !at || at.missing || at.uid !== body.uid) return json({ error: 'Reload this project.' }, 400)
    const { space, control } = body
    const choices: string[][] = []
    function walk(nodes: ReturnType<typeof spaceTreeView>, parent: string[]) {
      for (const node of nodes) {
        const ids = [...parent, node.id]
        if (ids.length > space.length && space.every((id, i) => ids[i] === id)) choices.push(ids)
        walk(node.children, ids)
      }
    }
    walk(spaceTreeView(at.path), [])
    let view = objectives.stack(at.id)
    if (control?.action === 'start') {
      const module = deps.holders().find((id) => checklistHolderSchema.safeParse(deps.holder(id)).data?.forRef?.evaluate)
      if (!module) return json({ error: 'Open a checklist holder with objective evaluation.' }, 409)
      const selected = new Set(control.steps.map((ids) => JSON.stringify(ids)))
      if (
        view.state !== 'off' ||
        selected.size !== control.steps.length ||
        choices.filter((ids) => selected.has(JSON.stringify(ids))).length !== selected.size
      )
        return json({ error: 'Refresh and choose distinct spaces.' }, 409)
      view = objectives.stack(at.id, { ...control, space, module })
    } else if (control) view = objectives.stack(at.id, control)
    return json({ view, choices })
  }
}
