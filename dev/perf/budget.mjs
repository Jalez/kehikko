/*
 * The benchmark's budgets: what `dev/perf/bench.mjs` measured, held to `dev/perf/budgets.json`, so a change that
 * makes Kehikot slower again fails CI instead of being found by a person.
 *
 *     node dev/perf/budget.mjs <results.json> [budgets.json]
 *
 * Each budget names an engine, a reading and the most it may be (`max`), for the median of the runs. A run taken
 * while the machine was busy (its load average over `busy` × its cores) is left out and said; when too few runs
 * are left (`minRuns`) the budget is not judged, and says so, rather than failing on a noisy machine or passing
 * on no evidence.
 *
 * Readings are computed from the runs, not read from the summary, so a budget can hold what a person feels:
 *   - `startedAfterOpen`: the page (or its stand-in) says its kehikko → the first module started (the host's holds).
 *   - `seenAfterListen`: a module's port listens → the host has seen it answer (median over every module).
 *   - `openUpAfterOpen`: the page says its kehikko → every module of it up.
 *   - `githubAtStart`: requests to GitHub's raw files while starting (the first look asks none).
 *   - `waitAsksPerModule`: the host's asks of a module it started, per module, during the start.
 *   - any other name: a path into the run (`cold.allGreeted`, `idle.pageRequestsPerMin`, …).
 */
import { readFileSync } from 'node:fs'
import { cpus } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const median = (values) => {
  const sorted = values.filter((one) => typeof one === 'number' && Number.isFinite(one)).sort((a, b) => a - b)
  if (!sorted.length) return null
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}
const step = (run, name) => run.hostSteps?.find((one) => one.step === name)?.at ?? null
const opened = (run) => run.cold?.opened ?? step(run, 'page reported its kehikko')

/** One reading of one run, or null when the run does not have it. */
export function reading(run, name) {
  switch (name) {
    case 'startedAfterOpen': {
      const starts = (run.hostSteps ?? []).filter((one) => one.step.startsWith('started ')).map((one) => one.at)
      const at = opened(run)
      return starts.length && at !== null ? Math.min(...starts) - at : null
    }
    case 'openUpAfterOpen': {
      const at = opened(run)
      const up = run.cold?.openKehikkoUp ?? step(run, 'open kehikko up')
      return at !== null && up !== null ? up - at : null
    }
    case 'seenAfterListen':
      return median(Object.values(run.timeline ?? {}).map((one) => (one.listened != null && one.answered != null ? one.answered - one.listened : null)))
    case 'githubAtStart':
      return run.coldTraffic ? Object.entries(run.coldTraffic).filter(([key]) => key.includes('githubusercontent')).reduce((sum, [, n]) => sum + n, 0) : null
    case 'waitAsksPerModule': {
      if (!run.coldTraffic || !run.timeline) return null
      const asks = Object.entries(run.coldTraffic).filter(([key]) => key.includes('waits for a module it started')).reduce((sum, [, n]) => sum + n, 0)
      return asks / Math.max(1, Object.keys(run.timeline).length)
    }
    default:
      return name.split('.').reduce((value, key) => (value && typeof value === 'object' ? value[key] : undefined), run) ?? null
  }
}

/** Every budget judged: `{ lines, failed }`. */
export function judge(results, budgets, cores = cpus().length) {
  const lines = []
  let failed = 0
  for (const budget of budgets.budgets) {
    const runs = results.runs.filter((one) => one.engine === budget.engine && !one.failed)
    const calm = runs.filter((one) => typeof one.load !== 'number' || one.load <= (budgets.busy ?? 1) * cores)
    const left = runs.length - calm.length
    const value = median(calm.map((one) => reading(one, budget.reading)))
    const name = `${budget.engine} ${budget.reading}`
    if (calm.length < (budgets.minRuns ?? 3) || value === null) {
      lines.push(`  ?  ${name}: not judged (${calm.length} calm run(s)${left ? `, ${left} left out as the machine was busy` : ''})`)
      continue
    }
    const over = value > budget.max
    if (over) failed += 1
    lines.push(`  ${over ? '✗' : '✓'}  ${name}: ${Math.round(value * 10) / 10} (budget ${budget.max})${left ? `, ${left} busy run(s) left out` : ''}${budget.why ? ` — ${budget.why}` : ''}`)
  }
  return { lines, failed }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const results = JSON.parse(readFileSync(process.argv[2], 'utf8'))
  const budgets = JSON.parse(readFileSync(process.argv[3] ?? join(HERE, 'budgets.json'), 'utf8'))
  const { lines, failed } = judge(results, budgets)
  console.log(`performance budgets (${results.commit}, ${results.machine}):`)
  for (const line of lines) console.log(line)
  if (failed) {
    console.log(`\n${failed} over budget`)
    process.exit(1)
  }
}
