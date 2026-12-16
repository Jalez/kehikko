/**
 * How long each test file takes in CI, for `bun test --shard=i/n --timings=<file>` to cut a suite into shards of
 * equal TIME rather than of equal count (test.yml's unit shards, browser.yml's browser shards).
 *
 *   bun dev/ci/timings.ts <run id> <job name pattern> <out.json>
 *
 * Reads the logs of every job of that run whose name matches (with `gh`), and writes bun's timings file,
 * `{ version: 1, files: { "<file>": ms } }`: each file
 * from the moment bun starts it (its `##[group]<file>:` line in a GitHub log) to the moment the next one starts,
 * so imports, `beforeAll` and a spawned host are counted, not only the tests' own durations. A file in several
 * jobs keeps its longest. Files not in the log are left to bun's estimate: a stale file only unbalances the
 * shards, it never leaves a test out.
 *
 *   bun dev/ci/timings.ts 49694202564 '^test / test \(ubuntu' test/timings.json
 *   bun dev/ci/timings.ts 49694202564 '^browser / browser tests' test/timings-browser.json
 */
import { writeFileSync } from 'node:fs'

const STAMP = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z) (.*)$/
const START = /^(?:##\[group\])?((?:\.\/)?[\w./-]+\.(?:test|behaviour)\.tsx?):$/
const END = /^Ran \d+ tests? across \d+ files?\./

/** Per-file wall time in ms, from one GitHub job log (each line stamped by the runner). */
export function timingsFromLog(log: string): Record<string, number> {
  const out: Record<string, number> = {}
  let open: { file: string; at: number } | null = null
  const close = (at: number) => {
    if (open) out[open.file] = Math.max(out[open.file] ?? 0, Math.max(0, Math.round(at - open.at)))
    open = null
  }
  for (const line of log.split('\n')) {
    const [, stamp, text] = STAMP.exec(line.replace(/\r$/, '')) ?? []
    if (!stamp || text === undefined) continue
    const at = Date.parse(stamp)
    const file = START.exec(text)?.[1]
    if (file) {
      close(at)
      open = { file: file.replace(/^\.\//, ''), at }
    } else if (END.test(text)) close(at)
  }
  return out
}

/** Several logs' timings as one: a file timed twice keeps its longest. Sorted, so the file diffs well. */
export function merge(...all: Record<string, number>[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const one of all) for (const [file, ms] of Object.entries(one)) out[file] = Math.max(out[file] ?? 0, ms)
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)))
}

if (import.meta.main) {
  const [run, pattern, outFile] = process.argv.slice(2)
  if (!run || !pattern || !outFile) {
    console.error('usage: bun dev/ci/timings.ts <run id> <job name pattern> <out.json>')
    process.exit(2)
  }
  const gh = (args: string[]) => {
    const done = Bun.spawnSync(['gh', ...args], { stderr: 'inherit' })
    if (done.exitCode !== 0) process.exit(done.exitCode ?? 1)
    return done.stdout.toString()
  }
  const repo = gh(['repo', 'view', '--json', 'nameWithOwner', '-q', '.nameWithOwner']).trim()
  const jobs = JSON.parse(gh(['api', `repos/${repo}/actions/runs/${run}/jobs?per_page=100`])).jobs as { id: number; name: string }[]
  const matching = jobs.filter((j) => new RegExp(pattern).test(j.name))
  if (!matching.length) {
    console.error(`No job of run ${run} matches ${pattern}.`)
    process.exit(1)
  }
  const timings = merge(...matching.map((j) => timingsFromLog(gh(['api', '--allow-escape-sequences', `repos/${repo}/actions/jobs/${j.id}/logs`]))))
  writeFileSync(outFile, `${JSON.stringify({ version: 1, files: timings }, null, 2)}\n`)
  const total = Object.values(timings).reduce((a, b) => a + b, 0)
  console.log(`${outFile}: ${Object.keys(timings).length} files, ${(total / 1000).toFixed(0)} s, from ${matching.map((j) => j.name).join(', ')}`)
}
