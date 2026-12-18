/*
 * The space switch's budgets (`dev/perf/space-switch-budget.json`) against what was measured: the medians
 * `dev/space-switch.drive.mjs` writes with `MEASURED=<file>`, one line per browser and motion setting.
 *
 *     node dev/perf/space-switch-budget.mjs judge <measured.jsonl>…   CI's browser job, after the drive
 *     node dev/perf/space-switch-budget.mjs lower <measured.jsonl>…   lowers every budget the numbers allow
 *
 * `MEASURED_IN` says where the numbers were measured, for the budget's `set.where` (a CI run's address, say).
 *
 * `judge` fails when a reading is over its budget, and when a budget was not measured at all: a budget nobody measures
 * holds nothing, which is how this file was ratcheted for weeks with no drive running it. It says, for each budget, the
 * number measured, and the budget that number allows — the measured value with the budget's own `set.noise` on top,
 * the headroom it was set with — and where that is lower than `max`, that the budget can come down.
 *
 * `lower` writes that: each budget whose allowed number is below its `max` gets it as its new `max`, with a line of
 * `history` saying what was measured where. It never raises one. `test/space-switch-budget.test.ts` holds the file to
 * `origin/main`'s, so a budget, once lowered, only goes down.
 */
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const FILE = join(fileURLToPath(new URL('.', import.meta.url)), 'space-switch-budget.json')

/** Every line of every file: `{ engine, reducedMotion, switches, medians }`. */
function measured(files) {
  const out = []
  for (const file of files) {
    for (const line of readFileSync(file, 'utf8').split('\n')) if (line.trim()) out.push(JSON.parse(line))
  }
  return out
}

/** The budget a measurement allows: the value with the noise the budget was set with on top, rounded up. */
const allowed = (budget, value) => (budget.unit === 'count' ? Math.ceil(value) : Math.ceil(value + (budget.set?.noise ?? 0)))

/** Each budget with what was measured for it (null when nothing was) and what that allows. */
function rows(budgets, readings) {
  return budgets.budgets.map((budget) => {
    const run = readings.find((one) => one.engine === budget.engine && Boolean(one.reducedMotion) === Boolean(budget.reducedMotion))
    const value = run?.medians?.[budget.reading]
    const has = typeof value === 'number' && Number.isFinite(value)
    return { budget, value: has ? value : null, allows: has ? allowed(budget, value) : null, switches: run?.switches ?? 0 }
  })
}

function judge(files) {
  const budgets = JSON.parse(readFileSync(FILE, 'utf8'))
  const table = rows(budgets, measured(files))
  const lines = ['| budget | measured | max | the measurement allows |', '|---|---|---|---|']
  const problems = []
  let lowerable = 0
  for (const { budget, value, allows, switches } of table) {
    const verdict = value === null ? 'not measured' : value > budget.max ? 'OVER' : allows < budget.max ? `${allows} (can come down)` : `${allows}`
    lines.push(`| ${budget.id} | ${value ?? '—'}${value === null ? '' : ` (median of ${switches})`} | ${budget.max} | ${verdict} |`)
    if (value === null) problems.push(`${budget.id} was not measured: a budget nobody measures holds nothing.`)
    else if (value > budget.max) problems.push(`${budget.id}: measured ${value}, over its budget of ${budget.max}.`)
    else if (allows < budget.max) lowerable += 1
  }
  const text = `## Space switch budgets\n\n${lines.join('\n')}\n\n${lowerable ? `${lowerable} budget(s) can come down: \`node dev/perf/space-switch-budget.mjs lower <the space-switch-measured artifact>\`, and commit dev/perf/space-switch-budget.json.\n` : 'No budget can come down on these numbers.\n'}`
  console.log(text)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`)
  for (const problem of problems) console.error(process.env.CI === 'true' ? `::error file=dev/perf/space-switch-budget.json::${problem}` : problem)
  if (lowerable && process.env.CI === 'true') console.log(`::notice file=dev/perf/space-switch-budget.json::${lowerable} space-switch budget(s) can come down on what this run measured (see the job summary).`)
  return problems.length ? 1 : 0
}

function lower(files) {
  const budgets = JSON.parse(readFileSync(FILE, 'utf8'))
  const on = new Date().toISOString().slice(0, 10)
  let lowered = 0
  for (const { budget, value, allows, switches } of rows(budgets, measured(files))) {
    if (value === null || allows >= budget.max) continue
    console.log(`${budget.id}: ${budget.max} → ${allows} (measured ${value})`)
    budget.max = allows
    const where = process.env.MEASURED_IN ?? 'the files given'
    budget.set = { ...budget.set, value, on, where: `dev/space-switch.drive.mjs, median of ${switches} space switches, in ${where}` }
    budget.history.push({ on, max: allows, why: `measured ${value} in ${where}; the budget keeps the headroom it was set with (${budget.set.noise ?? 0})` })
    lowered += 1
  }
  writeFileSync(FILE, `${JSON.stringify(budgets, null, 2)}\n`)
  console.log(lowered ? `${lowered} budget(s) lowered.` : 'No budget can come down on these numbers.')
  return 0
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [what, ...files] = process.argv.slice(2)
  if (!files.length || (what !== 'judge' && what !== 'lower')) {
    console.error('usage: node dev/perf/space-switch-budget.mjs judge|lower <measured.jsonl>…')
    process.exit(2)
  }
  process.exit(what === 'judge' ? judge(files) : lower(files))
}
