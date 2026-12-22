import type { Database } from 'bun:sqlite'
import type { Stack } from './mergeStack.ts'

/** Coordinator-only, including paused and finished objectives. A removed objective
 * has no line, so a delayed reminder can never authorize work on its own. */
export function stackLines(db: Database, project: number, space: string[]): string[] {
  if (!db?.query("select 1 from sqlite_master where type='table' and name='objectives'").get()) return []
  const data = db.query<{ data: string }, [number]>('select data from objectives where project=?').get(project)?.data
  const stack: Stack | undefined = data && JSON.parse(data).stack
  if (!stack || JSON.stringify(space) !== JSON.stringify(stack.space)) return []
  return [
    'Merge readiness · ' + stack.state + ' (evidence only, no permissions):',
    ...stack.steps.map((step) => JSON.stringify({ space: step.space, ref: step.ref, reason: step.reason })),
  ]
}
