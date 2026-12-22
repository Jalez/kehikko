import type { PipelineState, TrackerRow } from 'kehikot-module-protocol'

import { endedRuns, sameRun, type Run, type RunNow, type WorkflowRun } from '../trackers/headRun.ts'

/**
 * What a watch on a change's CI says when a run finished (`refWatches.ts`, Jalez/kehikko#1174): which run it was, by id,
 * page and commit; the change's head and when both were read; and whether that run still counts. Pure. A tracker's
 * words are text; what it did not say is said to be unknown, and nobody is named for a cancel.
 */

export const PIPELINE_SAID: Record<PipelineState, string> = {
  success: 'CI passed',
  failed: 'CI failed',
  canceled: 'CI was canceled',
  skipped: 'CI was skipped',
  manual: 'CI stopped at a manual job',
  running: 'CI is running',
  pending: 'CI is pending',
}

/** Workflow runs a report names, at most. */
const NAMED = 4

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)
const line = (text: string) => text.replace(/[\s\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').trim()
export const titled = (row: TrackerRow) => (line(row.title) ? ` — ${clip(line(row.title), 100)}` : '')

const commit = (sha: string | undefined) => (sha ? `commit ${sha}` : 'an unknown commit')
/** "pipeline 501 on commit 1a2b… — https://…". */
export const runSaid = (run: Run): string => `${run.id ? `pipeline ${run.id}` : 'a run'} on ${commit(run.sha)}${run.url ? ` — ${run.url}` : ''}`
const workflowSaid = (run: WorkflowRun): string =>
  `run ${run.id} ${JSON.stringify(clip(line(run.name), 60))}${run.attempt > 1 ? `, attempt ${run.attempt}` : ''}${run.url ? ` — ${run.url}` : ''}`

/** The runs seen going before the one now: newer ones took their place. */
const earlierSaid = (seen: readonly Run[], now: Run): string[] =>
  seen.filter((one) => !sameRun(one, now)).map((one) => `Superseded before it: ${runSaid(one)}, going when read at ${one.read}. How it ended was not read.`)

/** The run a watch that ends without a verdict last saw going, and those before it, as lines after its sentence. */
export function goingSaid(seen: readonly Run[]): string {
  const last = seen.at(-1)
  return last ? `\n${[`Last seen going: ${runSaid(last)}, read at ${last.read}.`, ...earlierSaid(seen, last)].join('\n')}` : ''
}

export interface Ended {
  id: string
  ref: string
  row: TrackerRow
  run: RunNow
  /** The runs this watch saw going (`RefWatch.runs`). */
  seen: readonly Run[]
  /** Whether the tracker answered at this look. */
  asked: boolean
  /** GitHub's own runs on the commit, asked for this report. Null: not asked, or no answer. */
  workflows: readonly WorkflowRun[] | null
}

type Standing = { superseded: boolean; said: string }

/** Whether the run still counts, by the commits: a newer head, or a relation the tracker does not give. */
function byCommit({ run, seen, asked, row }: Ended): Standing | null {
  if (!asked) return { superseded: false, said: 'Unknown whether a newer run or commit took its place: the tracker did not answer just now.' }
  if (!run.sha || !run.head) return { superseded: false, said: 'Unknown whether it is of the head commit: the tracker did not give both commits.' }
  if (run.sha === run.head) return null
  if (seen.some((one) => one.head === run.sha)) return { superseded: true, said: `Superseded: ${row.ref} has a newer head than the commit it ran on, and no run on that head was read. Watch ${row.ref} again for that one.` }
  return { superseded: false, said: 'Unknown whether it tested the head: its commit is not the head (a pipeline on the merged result has a commit of its own).' }
}

function byRuns({ run, row, workflows }: Ended, ended: ReturnType<typeof endedRuns>): Standing {
  if (row.tracker !== 'github') return { superseded: false, said: 'Current: no newer pipeline or head when read.' }
  if (!workflows) return { superseded: false, said: 'It ran on the head commit. Unknown whether a newer run took its place: GitHub did not say its runs.' }
  if (ended.newer) {
    const how = ended.newer.conclusion || ended.newer.status.replace(/_/g, ' ') || 'unknown'
    return { superseded: true, said: `Superseded by a newer run on the same commit: ${workflowSaid(ended.newer)}, now ${line(how)}.` }
  }
  if (!ended.ended.length) return { superseded: false, said: `It ran on the head commit. Unknown whether a newer run took its place: none of GitHub’s workflow runs on ${commit(run.sha)} ended this way.` }
  return { superseded: false, said: 'Current: no newer run or head when read.' }
}

/** The report of a finished run. */
export function endedSaid(of: Ended): string {
  const { id, ref, row, run, seen, workflows } = of
  const ended = endedRuns(run.state, workflows ?? [])
  const standing = byCommit(of) ?? byRuns(of, ended)
  const which = ended.ended.length
    ? `It was ${ended.ended.slice(0, NAMED).map(workflowSaid).join('; ')}${ended.ended.length > NAMED ? `; and ${ended.ended.length - NAMED} more` : ''}, on ${commit(run.sha)}.${run.url ? ` All checks: ${run.url}` : ''}`
    : `It was ${runSaid(run)}.${run.id ? '' : ' Its id is unknown.'}`
  return [
    `Your watch ${id} on ${ref} ended: ${PIPELINE_SAID[run.state]} on ${standing.superseded ? `a superseded run of ${ref}, not its current one` : ref}${titled(row)}.`,
    which,
    `Head of ${ref}: ${run.head ?? 'unknown'}, read at ${run.read}.`,
    standing.said,
    ...earlierSaid(seen, run),
    ...(run.state === 'canceled' ? ['Who canceled it, and why, is unknown.'] : []),
  ].join('\n')
}
