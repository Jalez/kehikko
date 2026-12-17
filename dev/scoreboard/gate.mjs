/*
 * The scoreboard's gate: a pull request may not make any number CI can measure worse than its base beyond that
 * number's noise. "No cons": a gain somewhere never pays for a loss elsewhere.
 *
 *     node dev/scoreboard/gate.mjs <base dir> <head dir> [scoreboard.json]
 *     node dev/scoreboard/gate.mjs first <base dir> <head dir> [scoreboard.json]     # says whether to measure again; never fails
 *
 * A red that only noise may have made is measured again before it counts (`measureAgain`): the same job measures both
 * commits once more, the head first, into `<base dir>-again` and `<head dir>-again`, and each side's best of all its
 * runs is judged (`pooled`). The first time all of the base is measured and then all of the head, so a runner that
 * slowed down in between made a change look slow that was not, and no pick of those runs could tell.
 *
 * Each dir holds what the same runner measured for one commit: `results.json` from `dev/perf/bench.mjs`
 * (ENGINES=http) and, when there, `door.json` from `dev/perf/door-bench.mjs` (JSON=…). Both commits are measured on
 * the same machine in the same job, so a slow runner slows both alike.
 *
 * The numbers held, and the noise each allows, are the `gate` (and `gateAlso`) entries of `scoreboard.json`: head is
 * worse when it is over base by more than `abs` AND by more than `rel` × base. A number either side did not measure is
 * not judged, and says so. Every number here is "lower is better".
 */
import { readFileSync, existsSync, appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = fileURLToPath(new URL('.', import.meta.url))

const median = (values) => {
  const sorted = values.filter((one) => typeof one === 'number' && Number.isFinite(one)).sort((a, b) => a - b)
  if (!sorted.length) return null
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

/**
 * A start's time over the runs: the fastest. On a shared runner noise only ever adds time, and now and then the host
 * notices one module ~400 ms late (its look comes a retry later). One such run flipped a median, two of three
 * (#940) moved any mean, while a change that slows every start still moves the fastest.
 */
export const startTime = (values) => {
  const kept = values.filter((one) => typeof one === 'number' && Number.isFinite(one))
  return kept.length ? Math.min(...kept) : null
}

/** The readings the gate knows, from one commit's measurements: a median over the runs that measured it, a start's time and idle wakes by the best of them (`startTime`). */
export function readings(results, door = null, answers = null) {
  const runs = (results?.runs ?? []).filter((one) => one.engine === 'http' && !one.failed)
  const each = (pick) => median(runs.map(pick))
  const start = (pick) => startTime(runs.map(pick))
  const moduleStart = (run) =>
    median(Object.values(run.timeline ?? {}).map((one) => (one.started != null && one.answered != null ? one.answered - one.started : null)))
  return {
    idleRequestsPerMin: each((run) => run.idle?.requestsPerMin),
    idleCpu: each((run) => run.idle?.allCpu),
    /* The quietest run: one commit's three runs on one runner spread by up to 283, and noise only adds wakes. Replayed
       over 163 gates (16-17 Dec) the median calls 2 worse and the quietest 1, and it finds a 20 % rise more often (80 % to 73 %). */
    idleWakesPerMin: startTime(runs.map((run) => run.idle?.allWakesPerMin)),
    idleRssMb: each((run) => run.idle?.allRssMb),
    openKehikkoUpMs: start((run) => run.cold?.openKehikkoUp),
    /* The first module's page answered, from the host's spawn: the soonest a person can see a frame drawn. */
    firstFrameMs: start((run) => median([Math.min(...Object.values(run.timeline ?? {}).map((one) => one.answered ?? Infinity))].filter(Number.isFinite))),
    moduleStartMs: start(moduleStart),
    processRssMaxMb: each((run) => run.idle?.processRssMaxMb),
    workerHeapMaxMb: each((run) => run.idle?.workerHeapMaxMb),
    loopHolds: each((run) => run.loopHolds?.count),
    loopHoldWorstMs: each((run) => run.loopHolds?.worstMs),
    hostHealthyMs: startTime((results?.hostOnly ?? []).map((one) => one.healthy)),
    /* What the page's first load fetches: the entry and its static imports (dev/perf/firstLoad.mjs). Lazy chunks apart. */
    pageGzipKb: typeof results?.bundles?.page?.firstLoad?.gzip === 'number' ? results.bundles.page.firstLoad.gzip / 1024 : null,
    lazyGzipKb: typeof results?.bundles?.page?.lazy?.gzip === 'number' ? results.bundles.page.lazy.gzip / 1024 : null,
    doorHostShareP95Ms: typeof door?.hostShareP95 === 'number' ? door.hostShareP95 : null,
    /* The host's busiest answers to modules, in process (dev/perf/door-answers-bench.ts). */
    messageReadMs: typeof answers?.messageReadMs === 'number' ? answers.messageReadMs : null,
    messageUnreadMs: typeof answers?.messageUnreadMs === 'number' ? answers.messageUnreadMs : null,
    statusRepeatMs: typeof answers?.statusRepeatMs === 'number' ? answers.statusRepeatMs : null,
  }
}

/** The readings that are the best of their runs, which noise only ever makes worse: more runs can clear them. */
export const BEST_OF = ['idleWakesPerMin', 'openKehikkoUpMs', 'firstFrameMs', 'moduleStartMs', 'hostHealthyMs', 'doorHostShareP95Ms']

/** Whether both commits are worth measuring again: something is worse, and nothing that more runs cannot clear. */
export const measureAgain = ({ rows }) => {
  const worse = rows.filter((row) => row.verdict === 'worse')
  return worse.length > 0 && worse.every((row) => BEST_OF.includes(row.reading))
}

/** One commit's readings over both times it was measured: the better of the two where the best of the runs is read, the first elsewhere. */
export function pooled(first, again) {
  if (!again) return first
  return Object.fromEntries(Object.entries(first).map(([reading, value]) => [reading, BEST_OF.includes(reading) ? startTime([value, again[reading]]) : value]))
}

/** Every gate of the scoreboard: `{ reading, abs, rel, quality }`. */
export function gatesOf(scoreboard) {
  return scoreboard.qualities.flatMap((quality) =>
    [quality.gate, ...(quality.gateAlso ?? [])].filter(Boolean).map((gate) => ({ ...gate, quality: quality.name, unit: quality.unit })),
  )
}

/** Each gate judged: `{ rows, worse }`. A row: reading, base, head, allowed, verdict (better|same|worse|unjudged). */
export function judge(base, head, gates) {
  const rows = []
  let worse = 0
  for (const gate of gates) {
    const was = base[gate.reading]
    const now = head[gate.reading]
    if (typeof was !== 'number' || typeof now !== 'number') {
      rows.push({ ...gate, base: was ?? null, head: now ?? null, allowed: null, verdict: 'unjudged' })
      continue
    }
    const allowed = Math.max(gate.abs ?? 0, (gate.rel ?? 0) * Math.abs(was))
    const delta = now - was
    const verdict = delta > allowed ? 'worse' : delta < -allowed ? 'better' : 'same'
    if (verdict === 'worse') worse += 1
    rows.push({ ...gate, base: was, head: now, allowed, verdict })
  }
  return { rows, worse }
}

const round = (value) => (value === null || value === undefined ? '—' : Math.abs(value) >= 100 ? String(Math.round(value)) : String(Math.round(value * 100) / 100))
const MARK = { better: '✓ better', same: '= same', worse: '✗ WORSE', unjudged: '? not measured' }

/** The worse rows in one line: `worse: openKehikkoUpMs 649→1042`, or '' when nothing is worse. */
export function worseLine({ rows }) {
  const exact = (value) => String(Math.round(value * 100) / 100)
  const worse = rows.filter((row) => row.verdict === 'worse').map((row) => `${row.reading} ${exact(row.base)}→${exact(row.head)}`)
  return worse.length ? `worse: ${worse.join(', ')}` : ''
}

/** The table, as Markdown. */
export function table({ rows, worse }, baseName = 'base', headName = 'head', again = false) {
  const lines = [
    `## Scoreboard gate: ${worse ? `${worse} number(s) worse` : 'nothing worse'}`,
    '',
    `| number | ${baseName} | ${headName} | noise allowed | |`,
    '|---|---:|---:|---:|---|',
    ...rows.map((row) => `| ${row.quality} (${row.reading}) | ${round(row.base)} | ${round(row.head)} | ±${round(row.allowed)} ${row.unit} | ${MARK[row.verdict]} |`),
    '',
    'Noise: worse means over base by more than both `abs` and `rel` × base (scoreboard.json). Both commits are measured on the same runner in the same job.',
    ...(again ? ['', `Measured again, the head first: ${BEST_OF.join(', ')} are each side's best of both times.`] : []),
  ]
  return lines.join('\n')
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2)
  const first = args[0] === 'first'
  const [baseDir, headDir, file] = first ? args.slice(1) : args
  if (!baseDir || !headDir) {
    console.error('usage: node dev/scoreboard/gate.mjs <base dir> <head dir> [scoreboard.json]')
    process.exit(2)
  }
  const load = (dir, name) => (existsSync(join(dir, name)) ? JSON.parse(readFileSync(join(dir, name), 'utf8')) : null)
  const scoreboard = JSON.parse(readFileSync(file ?? join(HERE, '..', '..', 'scoreboard.json'), 'utf8'))
  const baseResults = load(baseDir, 'results.json')
  const headResults = load(headDir, 'results.json')
  if (!headResults || headResults.failed) {
    console.error(`the head's benchmark did not measure: ${headResults?.failed ?? 'no results.json'}`)
    process.exit(1)
  }
  const read = (dir) => {
    const results = load(dir, 'results.json')
    return results && !results.failed ? readings(results, load(dir, 'door.json')) : null
  }
  /* Both sides or neither: one side's best of six against the other's best of three is no comparison. */
  const [baseAgain, headAgain] = first ? [null, null] : [read(`${baseDir}-again`), read(`${headDir}-again`)]
  const again = baseAgain !== null && headAgain !== null
  const verdict = judge(
    pooled(readings(baseResults, load(baseDir, 'door.json')), again ? baseAgain : null),
    pooled(readings(headResults, load(headDir, 'door.json')), again ? headAgain : null),
    gatesOf(scoreboard),
  )
  if (first) {
    const measure = measureAgain(verdict)
    console.log(measure ? `${worseLine(verdict)}: measured again before it counts` : 'nothing to measure again')
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `again=${measure}\n`)
    process.exit(0)
  }
  const said = table(verdict, `base ${baseResults?.commit ?? '?'}`, `head ${headResults.commit}`, again)
  console.log(said)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${said}\n`)
  /* The one line the summary check shows (scoreboard-gate.yml), and an annotation readable without the log. */
  const line = worseLine(verdict)
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `line=${line}\n`)
  if (line && process.env.GITHUB_ACTIONS) console.log(`::error title=${line}::Worse than its base beyond its noise (dev/scoreboard/gate.mjs)`)
  if (verdict.worse) process.exit(1)
}
