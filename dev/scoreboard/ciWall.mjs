/*
 * CI's wall time, read from GitHub: what the budgets of source `ci` hold (`dev/scoreboard/budgets.json`).
 *
 *     node dev/scoreboard/ciWall.mjs [--out file.json]       (GH_TOKEN, or a signed-in `gh`)
 *
 * - `ciWallMin`: how long `ci` (the tests, browser tests and screenshots, whose `ci / result` main requires) RUNS, the
 *   median of its last `RUNS` successful runs on pushes to main, in minutes: the time some job of it was running (its
 *   jobs' run intervals joined; the `early` watcher, which only waits for the others, left out). What changes in this
 *   repository moves it.
 * - `ciQueueMin`: the rest of `ci`'s wall time, waiting for a runner, the median over the same runs. It grows with how
 *   many pull requests run at once (38 minutes at worst on 2026-12-16, 0 when quiet), not with this code: said, not
 *   held by a budget.
 * - `gatesWallMin`: from the first to the last of every workflow a push to main starts (ci, the scoreboard gate, the perf
 *   budget, …), the median over the same commits: how long until main's commit is fully judged.
 *
 * Read on main (scoreboard-gate.yml, after a push and each night), never judged on a pull request: a pull request
 * cannot slow runs that already happened, and its own wall time is not known until it ends.
 */
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'

const REPO = process.env.GITHUB_REPOSITORY ?? 'Jalez/kehikko'
export const RUNS = 10

const api = (path) => JSON.parse(execFileSync('gh', ['api', path], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }))
const minutes = (run) => (Date.parse(run.updated_at) - Date.parse(run.run_started_at ?? run.created_at)) / 60_000

export const median = (values) => {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b)
  if (!sorted.length) return null
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

/** The two readings, from main's completed push runs (newest first, as the API lists them). */
/** Minutes some job was running: the jobs' run intervals joined, the watcher that only waits for the others left out. */
export function running(jobs) {
  const spans = jobs
    .filter((job) => job.started_at && job.completed_at && job.name !== 'early' && job.conclusion !== 'skipped')
    .map((job) => [Date.parse(job.started_at), Date.parse(job.completed_at)])
    .sort((a, b) => a[0] - b[0])
  let total = 0
  let end = -Infinity
  for (const [from, to] of spans) {
    if (to <= end) continue
    total += to - Math.max(from, end)
    end = to
  }
  return total / 60_000
}

/** The readings, from main's completed push runs (newest first, as the API lists them) and each ci run's jobs by its id. */
export function wall(runs, jobsOf = () => null, count = RUNS) {
  const ci = runs.filter((run) => run.path === '.github/workflows/ci.yml' && run.conclusion === 'success').slice(0, count)
  const shas = ci.map((run) => run.head_sha)
  const spans = shas.map((sha) => {
    const all = runs.filter((run) => run.head_sha === sha && run.conclusion !== 'cancelled' && run.conclusion !== 'skipped')
    const start = Math.min(...all.map((run) => Date.parse(run.run_started_at ?? run.created_at)))
    const end = Math.max(...all.map((run) => Date.parse(run.updated_at)))
    return (end - start) / 60_000
  })
  const ran = ci.map((run) => {
    const jobs = jobsOf(run.id)
    return jobs ? running(jobs) : minutes(run)
  })
  return {
    ciWallMin: median(ran),
    ciQueueMin: median(ci.map((run, n) => Math.max(0, minutes(run) - ran[n]))),
    ciWallWithQueueMin: median(ci.map(minutes)),
    gatesWallMin: median(spans),
    runs: ci.length,
    commits: shas,
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const runs = []
  for (let page = 1; page <= 4; page += 1) {
    const said = api(`repos/${REPO}/actions/runs?branch=main&event=push&status=completed&per_page=100&page=${page}`)
    runs.push(...said.workflow_runs)
    if (said.workflow_runs.length < 100) break
  }
  const jobsOf = (id) => api(`repos/${REPO}/actions/runs/${id}/jobs?per_page=100`).jobs
  const measured = wall(runs, jobsOf)
  const text = `${JSON.stringify(measured, null, 2)}\n`
  const at = process.argv.indexOf('--out')
  if (at >= 0) writeFileSync(process.argv[at + 1], text)
  else process.stdout.write(text)
}
