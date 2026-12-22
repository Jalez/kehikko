import { LIMITS, type ChecklistEvaluation, type ObjectiveStatus, type TrackerRow } from 'kehikot-module-protocol'
export type Item = ObjectiveStatus['items'][number]
export type Scope = { module: string; space: string[]; kehikko: string }
export type Goal = Scope & { overrides?: { mr?: string; pr?: string }; status: ObjectiveStatus }
export type Job = {
  id: string
  owner: string[]
  read: string
  head?: string
  base?: string
  run?: string
  at?: string
  retired: string[]
  invalid?: boolean
  cause?: string
  attempts: string[]
  sent: string[]
  who?: string
  since: number
  wakes: number
  message?: number
  verifyAfter?: number
  item: Item
}
export function assess(row: TrackerRow, job: Job, list: ChecklistEvaluation | null): Item {
  const item = (state: Item['state'], reason: string): Item => ({ ref: row.ref, state, reason: reason.slice(0, LIMITS.REASON) })
  if (!list?.checklist) return item('unknown', list ? 'Select a checklist.' : 'The checklist is unavailable.')
  if (!row.headSha || !row.baseSha) return item('unknown', 'Missing source or target revision.')
  if (row.conflicts || row.needsRebase) return item('unmet', row.conflicts ? 'Merge conflict' : 'Rebase required')
  if (row.conflicts === undefined) return item('unknown', 'Conflict check missing.')
  if (job.invalid || !row.pipelineId || row.pipelineSha !== row.headSha || !row.pipeline)
    return item('unknown', 'Waiting for CI on the current revisions.')
  if (row.pipeline === 'failed' || row.pipeline === 'canceled') return item('unmet', 'CI ' + row.pipeline)
  if (row.pipeline !== 'success') return item('unknown', 'CI ' + row.pipeline)
  if (!row.discussions) return item('unknown', 'Discussion count missing.')
  if (row.discussions.unresolved) return item('human', 'Unresolved discussions need review.')
  const missing = ['unmet', 'human', 'unknown'].map((state) => list.items.find((i) => i.state === state)).find(Boolean)
  return missing ? item(missing.state, missing.reason || missing.id) : item('met', 'Current checks pass.')
}

// Run ids are opaque. Once displaced, a run cannot become current on a later delivery.
export function observe(job: Job, row: TrackerRow) {
  if (Date.parse(job.read) > Date.parse(row.readAt)) return false
  const moved = job.base && row.baseSha && row.headSha && (row.baseSha !== job.base || row.headSha !== job.head)
  if (row.pipelineId && job.run !== row.pipelineId) {
    if (job.retired.includes(row.pipelineId) || (job.at && row.pipelineAt && Date.parse(job.at) > Date.parse(row.pipelineAt))) {
      if (!moved && !row.conflicts && !row.needsRebase) return false
      job.invalid = true
    } else {
      if (job.run) job.retired.push(job.run)
      job.run = row.pipelineId
      job.invalid = false
      job.at = row.pipelineAt
    }
  } else if (moved) job.invalid = true
  else if (job.at && row.pipelineAt && Date.parse(job.at) > Date.parse(row.pipelineAt) && !row.conflicts) return false
  else if (row.pipelineAt) job.at = row.pipelineAt
  job.read = row.readAt
  if (row.headSha && row.baseSha) {
    job.head = row.headSha
    job.base = row.baseSha
  }
  return true
}
