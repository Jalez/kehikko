/*
 * CI's wall time, read from GitHub: what the budgets of source `ci` hold (`dev/scoreboard/budgets.json`).
 *
 *     node dev/scoreboard/ciWall.mjs [--out file.json]       (GH_TOKEN, or a signed-in `gh`)
 *
 * - `ciWallMin`: how long `ci` (the tests, browser tests and screenshots, whose `ci / result` main requires) takes from
 *   its start to its end, the median of its last `RUNS` successful runs on pushes to main, in minutes. A pull
 *   request waits about as long for the same check.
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
export function wall(runs, count = RUNS) {
  const ci = runs.filter((run) => run.path === '.github/workflows/ci.yml' && run.conclusion === 'success').slice(0, count)
  const shas = ci.map((run) => run.head_sha)
  const spans = shas.map((sha) => {
    const all = runs.filter((run) => run.head_sha === sha && run.conclusion !== 'cancelled' && run.conclusion !== 'skipped')
    const start = Math.min(...all.map((run) => Date.parse(run.run_started_at ?? run.created_at)))
    const end = Math.max(...all.map((run) => Date.parse(run.updated_at)))
    return (end - start) / 60_000
  })
  return { ciWallMin: median(ci.map(minutes)), gatesWallMin: median(spans), runs: ci.length, commits: shas }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const runs = []
  for (let page = 1; page <= 4; page += 1) {
    const said = api(`repos/${REPO}/actions/runs?branch=main&event=push&status=completed&per_page=100&page=${page}`)
    runs.push(...said.workflow_runs)
    if (said.workflow_runs.length < 100) break
  }
  const measured = wall(runs)
  const text = `${JSON.stringify(measured, null, 2)}\n`
  const at = process.argv.indexOf('--out')
  if (at >= 0) writeFileSync(process.argv[at + 1], text)
  else process.stdout.write(text)
}
