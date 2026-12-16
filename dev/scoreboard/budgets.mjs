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
 *
 * Only down: a budget is never removed, its `max` never rises, and each new `max` is a line of its `history` (the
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

const round = (value) => (value === null || value === undefined ? '—' : Math.abs(value) >= 100 ? String(Math.round(value)) : String(Math.round(value * 100) / 100))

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
export function ratchet(base, head) {
  const problems = []
  const byId = new Map(head.budgets.map((one) => [one.id, one]))
  for (const was of base.budgets) {
    const now = byId.get(was.id)
    if (!now) {
      problems.push(`${was.id}: removed; a budget is never removed`)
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
    if (!arg) throw new Error(`usage: node dev/scoreboard/budgets.mjs ${command} <${command === 'bench' ? 'dir' : 'file.json'}>`)
    const measured = command === 'bench' ? benchFrom(arg) : JSON.parse(readFileSync(arg, 'utf8'))
    const verdict = judge(budgets, command, measured)
    summary(said(verdict, command))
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
