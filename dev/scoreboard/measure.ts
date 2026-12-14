/**
 * The daily measurement: today's number for every quality of the scoreboard (`scoreboard.json`), written to the
 * project's own scoreboard data and said in one line.
 *
 *     bun dev/scoreboard/measure.ts --project <path> [--bench <dir>] [--set <id>=<value> …]
 *
 * Writes only `<project>/.kehikot/scoreboard/latest.json` and appends to `.../daily.jsonl`; never the machine
 * directory, never the running app. What it reads, all read-only:
 *   - the benchmark: `--bench <dir>` (a `results.json` from `dev/perf/bench.mjs`, ENGINES=http, which runs on a
 *     scratch host: every KEHIKOT_* location and HOME in a temporary folder), else the newest `scoreboard` artifact
 *     of main on CI (`.github/workflows/scoreboard-gate.yml`);
 *   - the app's logs (`~/Library/Logs/Kehikot`): the host's startup timelines (cold start) and the page's presses
 *     answered "not done" (a dead end's trace);
 *   - GitHub, through `gh`: issues, pull requests and workflow runs of Jalez/kehikko and Jalez/kehikko-desktop;
 *   - Claude Code's transcripts of the kehikko projects (`~/.claude/projects/*kehikko*`): the tokens agents' requests
 *     carried, divided by the pull requests merged in Jalez/kehikko* (context tokens per merged change).
 * What only an agent's tools can read (the Monitor's live idle requests and memory, record_performance's door p95) is
 * passed in with `--set`: `--set idle-requests=150 --set memory=3400 --set door-call=76`.
 *
 * The line it prints is what the daily job posts to Root; a number worse than the day before is marked ✗.
 */
import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync, createReadStream } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { moduleDir } from 'kehikot-module-protocol'

// @ts-expect-error a plain .mjs script, no types
import { readings } from './gate.mjs'

type Quality = { id: string; name: string; unit: string; target: number | null }
type Today = Record<string, { value: number | null; p95?: number | null; where: string }>

const args = process.argv.slice(2)
const flag = (name: string) => {
  const at = args.indexOf(name)
  return at >= 0 ? args[at + 1] : undefined
}
const project = flag('--project') ?? process.cwd()
const HOST = join(import.meta.dir, '..', '..')
const scoreboard = JSON.parse(readFileSync(join(HOST, 'scoreboard.json'), 'utf8')) as { qualities: Quality[] }
const DAY = 86_400_000
const now = Date.now()
const iso = (ms: number) => new Date(ms).toISOString()
const gh = (...words: string[]) => JSON.parse(execFileSync('gh', words, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }))
const median = (values: number[]) => {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b)
  if (!sorted.length) return null
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}
const pct = (values: number[], p: number) => {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b)
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : null
}
const today: Today = {}
const said = (id: string, value: number | null, where: string, p95?: number | null) => {
  today[id] = { value, where, ...(p95 === undefined ? {} : { p95 }) }
}
const attempt = (what: string, work: () => void) => {
  try {
    work()
  } catch (error) {
    console.error(`${what}: ${(error as Error).message.split('\n')[0]}`)
  }
}

/* ---------- the benchmark ---------- */

attempt('benchmark', () => {
  let dir = flag('--bench')
  let where = `bench ${dir}`
  if (!dir) {
    const [run] = gh('run', 'list', '-R', 'Jalez/kehikko', '--workflow', 'scoreboard-gate.yml', '--branch', 'main', '--status', 'success', '--limit', '1', '--json', 'databaseId,headSha')
    if (!run) throw new Error('no scoreboard run on main yet')
    const into = mkdtempSync(join(tmpdir(), 'kehikko-scoreboard-'))
    execFileSync('gh', ['run', 'download', String(run.databaseId), '-R', 'Jalez/kehikko', '-n', 'scoreboard', '-D', into])
    dir = existsSync(join(into, 'head')) ? join(into, 'head') : into
    where = `CI main ${String(run.headSha).slice(0, 8)}`
  }
  const results = JSON.parse(readFileSync(join(dir, 'results.json'), 'utf8'))
  const door = existsSync(join(dir, 'door.json')) ? JSON.parse(readFileSync(join(dir, 'door.json'), 'utf8')) : null
  const got = readings(results, door)
  said('idle-cpu', got.idleCpu, `${where}, host + modules idle`)
  said('idle-wakes', got.idleWakesPerMin, `${where}, host + modules idle (Linux only)`)
  said('module-start', got.moduleStartMs, `${where}, median over modules`)
  said('page-bundle', got.pageGzipKb, where)
  if (got.idleRequestsPerMin !== null) said('idle-requests', got.idleRequestsPerMin, `${where}, host + modules, a page's stream open`)
  if (got.idleRssMb !== null) said('memory', got.idleRssMb, `${where}, host + 8 official modules`)
  if (got.doorHostShareP95Ms !== null) said('door-call', got.doorHostShareP95Ms, `${where}, the host's share of a door call's p95`)
  said('cold-start', got.openKehikkoUpMs, `${where}, 8 modules`)
})

/* ---------- the app's logs (read only) ---------- */

const LOGS = join(homedir(), 'Library', 'Logs', 'Kehikot')
attempt('startup timelines', () => {
  const files = ['host.log.1', 'host.log'].map((name) => join(LOGS, name)).filter(existsSync)
  const ups = files
    .flatMap((file) => readFileSync(file, 'utf8').split('\n'))
    .filter((line) => line.includes('startup timeline (the open kehikko is up)'))
    .map((line) => Number(/(\d+) ms\s+\(\+\s*\d+\)(?:\s+cpu\s+\d+ ms)?\s+open kehikko up/.exec(line)?.[1]))
    .filter(Number.isFinite)
    .slice(-30)
  if (ups.length) said('cold-start', median(ups), `live app, last ${ups.length} starts (host.log)`, pct(ups, 0.95))
})
attempt('dead ends', () => {
  const file = join(LOGS, 'page.log')
  if (!existsSync(file)) return
  const since = iso(now - DAY)
  const lines = readFileSync(file, 'utf8').split('\n').filter((line) => line.slice(0, 24) >= since)
  const notDone = lines.filter((line) => /\[press\] .*: not done$/.test(line)).length
  said('dead-ends', notDone, `live app: presses answered "not done" in 24 h (page.log); the No dead ends audit is the count`)
})

/* ---------- GitHub ---------- */

type Issue = { number: number; title: string; body: string; createdAt: string }
const FEATURE = /^(Let |Try it|Issues? and MRs?|Add |Support |Show |Allow |Make |Feature|Proposal|Propose )/i
const BY_CHECK = /found-by:check|(found by|caught by|seen) (the )?(CODE HEALTH audit|audit|CI|bee|a test|the test|benchmark|the gate|traffic-counts|record_performance|Monitor|daily)|on bee|\bCI\b fail|behaviour harness/i
let issues: Issue[] = []
attempt('issues', () => {
  issues = gh('issue', 'list', '-R', 'Jalez/kehikko', '--state', 'all', '--limit', '1000', '--search', `created:>=${iso(now - 31 * DAY).slice(0, 10)}`, '--json', 'number,title,body,createdAt,labels')
  const week = issues.filter((one) => one.createdAt >= iso(now - 7 * DAY) && !FEATURE.test(one.title))
  const byCheck = week.filter((one) => BY_CHECK.test(`${one.title}\n${(one.body ?? '').slice(0, 1500)}`))
  said('person-noticed', week.length - byCheck.length, `${week.length} defect issues in 7 days, ${byCheck.length} found by a check`)
})
attempt('issue to fix', () => {
  const prs = gh('pr', 'list', '-R', 'Jalez/kehikko', '--state', 'merged', '--limit', '500', '--search', `merged:>=${iso(now - 30 * DAY).slice(0, 10)}`, '--json', 'mergedAt,closingIssuesReferences')
  const created = new Map(issues.map((one) => [one.number, Date.parse(one.createdAt)]))
  const hours: number[] = []
  for (const pr of prs) for (const ref of pr.closingIssuesReferences ?? []) if (created.has(ref.number)) hours.push((Date.parse(pr.mergedAt) - created.get(ref.number)!) / 3_600_000)
  said('issue-to-fix', median(hours), `${hours.length} issue → fix pairs, 30 days`, pct(hours, 0.9))
})
attempt('failed releases', () => {
  const since = iso(now - 30 * DAY)
  const release = gh('run', 'list', '-R', 'Jalez/kehikko-desktop', '--workflow', 'auto-release.yml', '--branch', 'main', '--limit', '300', '--json', 'conclusion,createdAt').filter((one: { createdAt: string }) => one.createdAt >= since)
  const main = ['test.yml', 'perf-budget.yml', 'scoreboard-gate.yml'].flatMap((workflow) => {
    try {
      return gh('run', 'list', '-R', 'Jalez/kehikko', '--workflow', workflow, '--branch', 'main', '--event', 'push', '--limit', '300', '--json', 'conclusion,createdAt').filter((one: { createdAt: string }) => one.createdAt >= since)
    } catch {
      return []
    }
  })
  const failed = (runs: { conclusion: string }[]) => runs.filter((one) => one.conclusion === 'failure').length
  said('failed-releases', failed(release) + failed(main), `30 days: desktop auto-release ${failed(release)} of ${release.length}, main after merge ${failed(main)} of ${main.length}`)
})
attempt('flaky tests', () => {
  const runs = gh('run', 'list', '-R', 'Jalez/kehikko', '--limit', '1000', '--json', 'attempt,createdAt,workflowName').filter((one: { createdAt: string }) => one.createdAt >= iso(now - 7 * DAY))
  const again = runs.filter((one: { attempt: number }) => one.attempt > 1)
  said('flaky-tests', again.length, `runs needing another attempt, 7 days, of ${runs.length}`)
})

/* ---------- context tokens per merged change ---------- */

async function tokens() {
  const root = join(homedir(), '.claude', 'projects')
  if (!existsSync(root)) return
  const since = iso(now - 7 * DAY)
  const seen = new Set<string>()
  let total = 0
  const files: string[] = []
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      const info = statSync(path)
      if (info.isDirectory()) walk(path)
      else if (name.endsWith('.jsonl') && info.mtimeMs >= now - 8 * DAY) files.push(path)
    }
  }
  for (const name of readdirSync(root)) if (name.includes('kehikko')) walk(join(root, name))
  for (const file of files) {
    for await (const line of createInterface({ input: createReadStream(file), crlfDelay: Infinity })) {
      if (!line.includes('"usage"')) continue
      let entry
      try {
        entry = JSON.parse(line)
      } catch {
        continue
      }
      if ((entry.timestamp ?? '') < since) continue
      const usage = entry.message?.usage
      const id = entry.message?.id ?? entry.requestId
      if (!usage || !id || seen.has(id)) continue
      seen.add(id)
      total += (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.output_tokens ?? 0)
    }
  }
  const repos = execFileSync('gh', ['repo', 'list', 'Jalez', '--limit', '300', '--json', 'name', '-q', '.[].name'], { encoding: 'utf8' })
    .split('\n')
    .filter((name) => name.toLowerCase().includes('kehikko'))
  let merged = 0
  for (const repo of repos) merged += gh('pr', 'list', '-R', `Jalez/${repo}`, '--state', 'merged', '--limit', '1000', '--search', `merged:>=${since.slice(0, 16)}`, '--json', 'number').length
  said('context-tokens', merged ? Math.round(total / merged) : null, `${(total / 1e9).toFixed(2)} B tokens over ${seen.size} requests / ${merged} PRs merged in ${repos.length} repositories, 7 days`)
}
try {
  await tokens()
} catch (error) {
  console.error(`tokens: ${(error as Error).message}`)
}

/* ---------- what an agent's tools read, passed in ---------- */

for (let at = args.indexOf('--set'); at >= 0; at = args.indexOf('--set', at + 1)) {
  const [id, value] = String(args[at + 1]).split('=')
  said(id, Number(value), 'live app, read by the daily job with its tools')
}

/* ---------- written and said ---------- */

const dir = moduleDir(project, 'scoreboard')
if (!dir) throw new Error(`not a project: ${project}`)
mkdirSync(dir, { recursive: true })
const history = join(dir, 'daily.jsonl')
const before = existsSync(history)
  ? (readFileSync(history, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)).at(-1)?.today as Today | undefined)
  : undefined
const day = { when: iso(now), today }
appendFileSync(history, `${JSON.stringify(day)}\n`)
writeFileSync(join(dir, 'latest.json'), JSON.stringify(day, null, 2))

/** Two significant figures at most, so a target of 0.02 % or 0.15/min is not said as 0. */
const figure = (value: number) => (value === 0 ? '0' : Math.abs(value) >= 100 ? String(Math.round(value)) : String(Number(value.toPrecision(2))))
const short = (value: number | null, unit: string) =>
  value === null
    ? '—'
    : unit === 'ms' && value >= 1000
      ? `${figure(value / 1000)} s`
      : unit === 'tokens'
        ? value >= 1e6
          ? `${figure(value / 1e6)}M`
          : `${figure(value / 1e3)}k`
        : unit === 'MB' && value >= 1000
          ? `${figure(value / 1000)} GB`
          : `${figure(value)}${unit.startsWith('%') ? '%' : unit.startsWith('/') ? unit : ` ${unit}`}`
let worse = 0
const parts = scoreboard.qualities
  .filter((quality) => today[quality.id])
  .map((quality) => {
    const value = today[quality.id].value
    const was = before?.[quality.id]?.value
    const down = typeof value === 'number' && typeof was === 'number' && value > was * 1.1 && value - was > 0.5
    if (down) worse += 1
    return `${down ? '✗ ' : ''}${quality.name.split(/[,:(]/)[0].trim()} ${short(value, quality.unit)} (→${short(quality.target, quality.unit)})`
  })
console.log(`Scoreboard ${iso(now).slice(0, 10)}: ${parts.join(' · ')} — ${worse ? `${worse} worse than the day before` : 'nothing worse than the day before'}. ${join(dir, 'latest.json')}`)
