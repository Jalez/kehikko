/*
 * The scoreboard's budgets: a ceiling for every number the other spaces improve, which CI holds and which only ever
 * goes down. `dev/scoreboard/budgets.json` is the list; this judges a measurement against it, judges a change to it
 * against the list it changes, and writes the board people read (docs/scoreboard.md).
 *
 *     node dev/scoreboard/budgets.mjs bench <dir>          a benchmark's results.json (dev/perf/bench.mjs, ENGINES=http)
 *     node dev/scoreboard/budgets.mjs static <file.json>   what `bun dev/scoreboard/static.ts` measured in this checkout
 *     node dev/scoreboard/budgets.mjs ci <file.json>       what `node dev/scoreboard/ciWall.mjs` read of main's runs
 *     node dev/scoreboard/budgets.mjs ratchet <base.json>  this checkout's budgets.json against the one it changes
 *     node dev/scoreboard/budgets.mjs board [--check]      writes the board into docs/scoreboard.md (--check: fails when stale)
 *
 * A number is over when it is above its `max`. For a number a runner measures, `max` is the value it was set from with
 * that number's noise on top (`set.value`, `set.noise`): a slow runner does not fail a change, a real step up does.
 * A budget with `exact` is of a number the runner does not move (a size): over it, any step of `exact` or more above
 * the base is the change's own.
 *
 * Only down: a budget is never removed but by a swap (`swapProblem`), its `max` never rises, and each new `max` is a line of its `history` (the
 * board's trend). A file over `fileLimitKb` keeps its own ceiling in `files`; a file not listed may not pass the limit,
 * and none is added. A space that makes a number better lowers its budget in the same pull request.
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { readings as benchReadings } from './gate.mjs'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const HOST = join(HERE, '..', '..')
const BUDGETS = join(HERE, 'budgets.json')
const BOARD = join(HOST, 'docs', 'scoreboard.md')

export const loadBudgets = (file = BUDGETS) => JSON.parse(readFileSync(file, 'utf8'))

const places = (value, most) => String(Math.round(value * 10 ** most) / 10 ** most)
/** Two decimals at most, never rounded to a whole number: a line that says 556>556 says nothing. Under 1, four: 0.02>0.02 says nothing either. */
const exact = (value) => places(value, Math.abs(value) < 1 ? 4 : 2)
/* Under 1, four decimals: a budget of 0.012 ms said as 0.01 hides its margin. */
const round = (value) =>
  value === null || value === undefined ? '—' : Math.abs(value) >= 100 ? String(Math.round(value)) : Math.abs(value) < 1 ? places(value, 4) : String(Math.round(value * 100) / 100)

/**
 * Each budget of one source judged against what was measured: `{ rows, over }`. A row: the budget, the value and its
 * verdict (`within`, `over`, or `unmeasured` when the measurement does not have it, which fails too: a budget nobody
 * measures holds nothing). Files are judged when the reading `files` is there.
 */
export function judge(budgets, source, measured) {
  const rows = []
  for (const budget of budgets.budgets.filter((one) => one.source === source)) {
    const value = measured[budget.reading]
    const verdict = typeof value !== 'number' || !Number.isFinite(value) ? 'unmeasured' : value > budget.max ? 'over' : 'within'
    rows.push({ ...budget, value: typeof value === 'number' ? value : null, verdict })
  }
  if (source === 'static' && measured.files) {
    const limit = budgets.fileLimitKb * 1024
    for (const [path, bytes] of Object.entries(measured.files)) {
      const max = budgets.files[path] ?? limit
      if (bytes > max) rows.push({ id: `file:${path}`, name: `${path}`, unit: 'bytes', max, value: bytes, verdict: 'over', file: true })
    }
  }
  return { rows, over: rows.filter((row) => row.verdict !== 'within').length }
}

/**
 * The rows over their budget in one line, each with its base when one was measured: `over: pageGzipKb 555.91>555.67
 * (base same)`. "base same" when the base was within the noise the gate allows that reading (`scoreboard.json`), so a
 * change that only inherits main's overshoot says so; '' when nothing is over. An `exact` reading has no noise to hide
 * in: a change that adds `exact` or more says what it adds, `(base 555.31, adds 0.07)`, and is never "base same".
 */
export function overLine({ rows }, base = null, gates = []) {
  const over = rows.filter((row) => row.verdict !== 'within' && !row.file).map((row) => {
    if (row.verdict === 'unmeasured') return `${row.reading} not measured`
    const was = base?.[row.reading]
    const gate = gates.find((one) => one.reading === row.reading)
    const added = typeof was === 'number' ? row.value - was : 0
    /* The small allowance is for 0.01 itself, which a float may hold as 0.00999…. */
    if (row.exact && added >= row.exact - 1e-6) return `${row.reading} ${exact(row.value)}>${exact(row.max)} (base ${exact(was)}, adds ${places(added, 2)})`
    const noise = row.exact ? row.exact : gate ? Math.max(gate.abs ?? 0, (gate.rel ?? 0) * Math.abs(was ?? 0)) : 0
    const said = typeof was !== 'number' ? '' : Math.abs(row.value - was) <= noise ? ' (base same)' : ` (base ${exact(was)})`
    return `${row.reading} ${exact(row.value)}>${exact(row.max)}${said}`
  })
  const files = rows.filter((row) => row.file && row.verdict !== 'within').map((row) => `${row.name} ${row.value}>${row.max} bytes`)
  const all = [...over, ...files]
  return all.length ? `over: ${all.join(', ')}` : ''
}

/** A judgement as Markdown, for a job's summary. */
export function said({ rows, over }, title) {
  const mark = { within: '✓ within', over: '✗ OVER', unmeasured: '✗ not measured' }
  return [
    `## Budgets (${title}): ${over ? `${over} over` : 'every number within its budget'}`,
    '',
    '| number | now | budget | |',
    '|---|---:|---:|---|',
    ...rows.map((row) => `| ${row.name}${row.reading ? ` (\`${row.reading}\`)` : ''} | ${round(row.value)} ${row.unit} | ${round(row.max)} ${row.unit} | ${mark[row.verdict]} |`),
    '',
    over
      ? 'A number over its budget made something worse. Make it better again, or say in the pull request why the budget is wrong and ask Root: a budget only goes down (dev/scoreboard/budgets.json).'
      : 'Made a number better? Lower its budget in this pull request (`max`, and a line of its `history`), so nobody can lose it again.',
  ].join('\n')
}

/** A change to the budgets judged against the list it changes: every way it could let a number go up. */
/** How many times the kept budget's fall must cover what the sum rises by. */
export const SWAP_COVER = 10

/**
 * The one way a budget is removed: a swap. A budget that holds one part of a whole (the lazy chunks) stands in the way
 * of moving weight to that part from another (the first load), which makes the other better. So the part's budget may
 * give way to a budget of both parts together, which says so: `replaces: { removed, kept }`, two budgets' ids.
 *
 * Each of these, or it is refused: the new budget was not there before, and is of the same source and unit; the kept
 * budget stays and falls; and the sum's `max` is above the two old ones together by at most a tenth (`SWAP_COVER`) of
 * that fall. From then on the sum is a budget as any other, and only goes down.
 *
 * `null` for a swap that holds; otherwise why it does not.
 */
export function swapProblem(base, head, removed) {
  const by = head.budgets.find((one) => one.replaces?.removed === removed.id)
  if (!by) return 'removed; a budget is never removed'
  const was = base.budgets.find((one) => one.id === by.replaces.kept)
  const now = head.budgets.find((one) => one.id === by.replaces.kept)
  if (base.budgets.some((one) => one.id === by.id)) return `removed for ${by.id}, which was there before; a swap is for a new budget`
  if (!was || !now || was.id === removed.id) return `removed for ${by.id}, which keeps no other budget (${by.replaces.kept})`
  if ([was, now, by].some((one) => one.source !== removed.source || one.unit !== removed.unit)) return `removed for ${by.id}, which is not of the same source and unit`
  const fall = was.max - now.max
  const rise = by.max - (was.max + removed.max)
  if (fall <= 0) return `removed for ${by.id}, and ${was.id} does not fall (${was.max} → ${now.max})`
  if (rise * SWAP_COVER > fall) return `removed for ${by.id}, which rises ${places(rise, 2)} for a fall of ${places(fall, 2)}; at most a tenth of it`
  return null
}

export function ratchet(base, head) {
  const problems = []
  const byId = new Map(head.budgets.map((one) => [one.id, one]))
  for (const was of base.budgets) {
    const now = byId.get(was.id)
    if (!now) {
      const problem = swapProblem(base, head, was)
      if (problem) problems.push(`${was.id}: ${problem}`)
      continue
    }
    if (now.max > was.max) problems.push(`${was.id}: max ${was.max} → ${now.max}; a budget only goes down`)
    if (now.reading !== was.reading || now.source !== was.source) problems.push(`${was.id}: now measures ${now.source}:${now.reading}, not ${was.source}:${was.reading}`)
  }
  for (const now of head.budgets) {
    const last = now.history?.at(-1)
    if (!last || last.max !== now.max) problems.push(`${now.id}: max ${now.max} is not the last line of its history (${last ? last.max : 'none'})`)
  }
  if (head.fileLimitKb > base.fileLimitKb) problems.push(`fileLimitKb ${base.fileLimitKb} → ${head.fileLimitKb}; it only goes down`)
  for (const [path, max] of Object.entries(head.files)) {
    const was = base.files[path]
    if (was === undefined) problems.push(`files: ${path} added; a file over the limit is made smaller, not listed`)
    else if (max > was) problems.push(`files: ${path} ${was} → ${max} bytes; a file's ceiling only goes down`)
  }
  return problems
}

const trend = (history) => history.map((one) => round(one.max)).join(' → ')

/** The board: every budget, what holds it, its trend and who lowers it. */
export function board(budgets) {
  const held = { bench: 'scoreboard gate (runner)', static: 'test (every PR)', ci: 'CI wall (main)' }
  const files = Object.entries(budgets.files).sort((a, b) => b[1] - a[1])
  return [
    '<!-- budgets:start — written by `node dev/scoreboard/budgets.mjs board`; edit dev/scoreboard/budgets.json -->',
    '',
    '| number | budget | trend (each budget it has had) | held by | lowered by |',
    '|---|---:|---|---|---|',
    ...budgets.budgets.map((one) => `| ${one.name} | ${round(one.max)} ${one.unit} | ${trend(one.history)} | ${held[one.source]} | ${one.owner} |`),
    '',
    `Files over ${budgets.fileLimitKb} KB, each held at its size (no other file may pass ${budgets.fileLimitKb} KB, and none is added):`,
    '',
    '| file | ceiling |',
    '|---|---:|',
    ...files.map(([path, max]) => `| \`${path}\` | ${Math.round(max / 1024)} KB |`),
    '',
    '<!-- budgets:end -->',
  ].join('\n')
}

/** docs/scoreboard.md with the board put between its markers. */
export function withBoard(text, budgets) {
  const start = text.indexOf('<!-- budgets:start')
  const end = text.indexOf('<!-- budgets:end -->')
  if (start < 0 || end < 0) throw new Error('docs/scoreboard.md has no <!-- budgets:start --> … <!-- budgets:end --> markers')
  return `${text.slice(0, start)}${board(budgets)}${text.slice(end + '<!-- budgets:end -->'.length)}`
}

/** A bench directory's readings: the gate's, the median over the runs. */
export function benchFrom(dir) {
  const load = (name) => (existsSync(join(dir, name)) ? JSON.parse(readFileSync(join(dir, name), 'utf8')) : null)
  return benchReadings(load('results.json'), load('door.json'), load('answers.json'))
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [command, arg, flag] = process.argv.slice(2)
  const budgets = loadBudgets()
  const summary = (text) => {
    console.log(text)
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`)
  }
  if (command === 'bench' || command === 'static' || command === 'ci') {
    if (!arg) throw new Error(`usage: node dev/scoreboard/budgets.mjs ${command} <${command === 'bench' ? 'dir [base dir]' : 'file.json'}>`)
    const measured = command === 'bench' ? benchFrom(arg) : JSON.parse(readFileSync(arg, 'utf8'))
    const verdict = judge(budgets, command, measured)
    summary(said(verdict, command))
    /* The one line the summary check shows (scoreboard-gate.yml), and an annotation readable without the log. */
    const base = command === 'bench' && flag && existsSync(join(flag, 'results.json')) ? benchFrom(flag) : null
    const scoreboard = JSON.parse(readFileSync(join(HOST, 'scoreboard.json'), 'utf8'))
    const line = overLine(verdict, base, scoreboard.qualities.flatMap((one) => [one.gate, ...(one.gateAlso ?? [])].filter(Boolean)))
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `line=${line}\n`)
    if (line && process.env.GITHUB_ACTIONS) console.log(`::error title=${line}::Over its budget (dev/scoreboard/budgets.json)`)
    if (verdict.over) process.exit(1)
  } else if (command === 'ratchet') {
    const problems = ratchet(JSON.parse(readFileSync(arg, 'utf8')), budgets)
    summary(problems.length ? `## Budgets only go down: ${problems.length} problem(s)\n\n${problems.map((one) => `- ${one}`).join('\n')}` : '## Budgets only go down: every budget held or lowered')
    if (problems.length) process.exit(1)
  } else if (command === 'board') {
    const text = readFileSync(BOARD, 'utf8')
    const next = withBoard(text, budgets)
    if (arg === '--check' || flag === '--check') {
      if (next !== text) {
        console.error('docs/scoreboard.md: the budgets board is not budgets.json; run node dev/scoreboard/budgets.mjs board')
        process.exit(1)
      }
    } else writeFileSync(BOARD, next)
  } else {
    console.error('usage: node dev/scoreboard/budgets.mjs bench|static|ci|ratchet|board …')
    process.exit(2)
  }
}
