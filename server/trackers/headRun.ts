import { type PipelineState, type TrackerRow } from 'kehikot-module-protocol'

import { list, obj, str } from './common.ts'

/**
 * Which run a change's CI word is of (Jalez/kehikko#1174), for the report a watch ends with (`server/answers/refWatches.ts`):
 * its id, page and commit, and the head it was read beside. What the tracker did not say is absent, never worked out.
 */

/**
 * A GitLab row whose head pipeline did not test the head commit as far as its commit says: an older head's, or one run
 * on a merge of its own (merged results). The protocol's `pipeline` is left out of such a row, since it proves nothing of
 * the head; the watch still has to say what ended. This host's own field, lost when a reading is stored.
 */
export type HeadRunRow = TrackerRow & { headRun?: { state: PipelineState; url?: string; at?: string } }

/** The row with `headRun` when it has no `pipeline` though the tracker named one. */
export function withHeadRun(row: TrackerRow | null, state: PipelineState | undefined, url: string | undefined, at: string | undefined): TrackerRow | null {
  if (!row || row.pipeline || !state) return row
  const headRun = { state, ...(url ? { url } : {}), ...(at ? { at } : {}) }
  return Object.assign(row, { headRun })
}

/** One run as a reading showed it. */
export interface Run {
  /** GitLab's pipeline number. GitHub's rollup has none: its runs are asked for when a report is about to be said (`WorkflowRun`). */
  id?: string
  /** The commit it ran on, and the change's head beside it. */
  sha?: string
  head?: string
  url?: string
  /** When the reading that showed it was made. */
  read: string
}

export interface RunNow extends Run {
  state: PipelineState
  /** When its state last moved, ms; NaN when the tracker did not say. */
  moved: number
}

/** The run a row's CI is of now, or null when it shows none. */
export function runOf(row: HeadRunRow | undefined): RunNow | null {
  const state = row?.pipeline ?? row?.headRun?.state
  if (!row || !state) return null
  const id = row.tracker === 'gitlab' ? /(\d+)$/.exec(row.pipelineId ?? '')?.[1] : undefined
  const url = row.pipeline ? row.pipelineUrl : row.headRun?.url
  return {
    state,
    moved: Date.parse((row.pipeline ? row.pipelineAt : row.headRun?.at) ?? ''),
    read: row.readAt,
    ...(id ? { id } : {}),
    ...(row.pipelineSha ? { sha: row.pipelineSha } : {}),
    ...(row.headSha ? { head: row.headSha } : {}),
    ...(url ? { url } : {}),
  }
}

/** Whether two readings showed one run. What cannot be told apart is not called two. */
export const sameRun = (a: Run, b: Run): boolean => (a.id && b.id ? a.id === b.id : !a.sha || !b.sha || a.sha === b.sha)

/** One run of a GitHub workflow. */
export interface WorkflowRun {
  id: number
  name: string
  url?: string
  /** Of the runs of one workflow for one event, the larger `number` is the newer. */
  of: string
  number: number
  attempt: number
  /** GitHub's conclusion, or '' while it has none. */
  conclusion: string
  status: string
}

/** The path of the one question asked of GitHub when a report is about to be said: the runs on that commit. */
export const runsPath = (repo: string, sha: string) => `repos/${repo}/actions/runs?head_sha=${sha}&per_page=100`

export function workflowRuns(body: string, host: string): WorkflowRun[] | null {
  let said: unknown
  try {
    said = JSON.parse(body)
  } catch {
    return null
  }
  if (!Array.isArray(obj(said).workflow_runs)) return null
  return list(obj(said).workflow_runs).map(obj).flatMap((one) => {
    if (typeof one.id !== 'number' || typeof one.run_number !== 'number') return []
    const url = str(one.html_url)
    return [{
      id: one.id,
      name: str(one.name),
      ...(url.startsWith(`https://${host}/`) && /\/actions\/runs\/\d+$/.test(url) ? { url } : {}),
      of: `${String(one.workflow_id)}|${str(one.event)}`,
      number: one.run_number,
      attempt: typeof one.run_attempt === 'number' ? one.run_attempt : 1,
      conclusion: str(one.conclusion),
      status: str(one.status),
    }]
  })
}

const ENDS: Partial<Record<PipelineState, readonly string[]>> = {
  success: ['success'],
  failed: ['failure', 'timed_out', 'startup_failure', 'action_required'],
  canceled: ['cancelled'],
}

/**
 * The runs that ended as the rollup said, newest first, and the newer one that took their place, when each of them has
 * one: GitHub keeps an older run's canceled check beside a newer run's on the same commit. A run started again after
 * the reading (a later attempt, not finished) is its own newer one.
 */
export function endedRuns(state: PipelineState, runs: readonly WorkflowRun[]): { ended: WorkflowRun[]; newer?: WorkflowRun } {
  const newest = new Map<string, WorkflowRun>()
  for (const one of runs) if (one.number > (newest.get(one.of)?.number ?? -1)) newest.set(one.of, one)
  const ended = runs.filter((one) => ENDS[state]?.includes(one.conclusion))
  const standing = ended.filter((one) => newest.get(one.of) === one)
  if (standing.length) return { ended: standing }
  const first = ended[0]
  if (first) return { ended: [first], newer: newest.get(first.of)! }
  const again = [...newest.values()].find((one) => one.attempt > 1 && one.status !== 'completed')
  return { ended: [], ...(again ? { newer: again } : {}) }
}

