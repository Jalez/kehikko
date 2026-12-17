/**
 * A failed test, tried again: `bun dev/ci/flaky.ts -- bun test …`
 *
 * Runs the command. When it fails, every test it names as `(fail)` is run again on its own, up to three
 * times (`bun test <file> -t <its name>`):
 *
 *   - fails every time        → a real failure: the run fails.
 *   - passes on a retry       → FLAKY. It is recorded (the report below, and an issue with its history,
 *                               `dev/ci/flaky-issues.ts`), and the run STILL FAILS — unless the test is in
 *                               `test/quarantine.json` with an owner and an issue. Fix it, or quarantine it.
 *   - a hook (`beforeAll`, `afterAll` …) has no name to run again by (`(unnamed)`): its whole file is run
 *     again instead, which is the only way a hook runs.
 *   - the command failed and named no test (a type error, a crash) → the run fails, nothing is retried.
 *
 * `test/quarantine.json` only shrinks: it holds at most `cap` entries and `cap` never goes up
 * (`checkQuarantine`, run by `bun dev/ci/flaky.ts --check-quarantine [base.json]`). A quarantined test still
 * fails the run when it fails every retry: quarantine excuses a flake, never a break.
 *
 * The report (JSON) goes to $FLAKY_REPORT when set, and a table to $GITHUB_STEP_SUMMARY.
 * The pure parts (`parseFailures`, `namePattern`, `retryCommand`, `judge`, `checkQuarantine`) are tested in
 * test/flaky.test.ts.
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const HOST = join(import.meta.dir, '..', '..')
export const QUARANTINE = join(HOST, 'test', 'quarantine.json')
export const RETRIES = 3

export interface Failure {
  /** The file bun printed above it, when it printed one. */
  file: string | null
  /** The full name as bun prints it: `describe > test`. */
  name: string
}

/** The `(fail)` lines of a bun test run, each under the file header bun printed before it. Deduplicated. */
export function parseFailures(output: string): Failure[] {
  const found: Failure[] = []
  const seen = new Set<string>()
  let file: string | null = null
  for (const raw of output.split('\n')) {
    // biome-ignore lint/suspicious/noControlCharactersInRegex: colour codes
    // GitHub's runner: bun wraps each file in a log group. It writes `::group::test/x.test.ts:`, which is what is read
    // here; the log page shows that as `##[group]`. Without the file a failed test cannot be run again on its own.
    const line = raw.replace(/\x1b\[[0-9;]*m/g, '').replace(/^(?:::(?:group|endgroup)::|##\[(?:group|endgroup)\])/, '').trimEnd()
    const header = /^(\.?\/?[\w./@-]+\.(?:test|spec|behaviour)\.[cm]?[jt]sx?):$/.exec(line.trim())
    if (header?.[1]) {
      file = header[1].replace(/^\.\//, '')
      continue
    }
    // Bun ends a long run with every failure again ("2 tests failed:"), under no file: the last file it ran is not theirs.
    if (/^\d+ tests? failed:$/.test(line.trim())) {
      file = null
      continue
    }
    const name = /^\(fail\) (.+?)(?: \[[\d.]+m?s\])?$/.exec(line.trim())?.[1]
    if (!name) continue
    const key = `${file}\0${name}`
    if (seen.has(key) || (file === null && found.some((one) => one.name === name))) continue
    seen.add(key)
    found.push({ file, name })
  }
  return found
}

/**
 * A `-t` pattern that matches exactly this test. Bun prints `describe > test` but matches `-t` against the
 * names joined by a space; a ` > ` inside a name is kept as either.
 */
export function namePattern(name: string): string {
  const escaped = name
    .split(' > ')
    .map((part) => part.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'))
    .join('(?: | > )')
  return `^${escaped}$`
}

/** What bun calls a failure outside any test: a hook that threw or ran out of time. */
const HOOK = '(unnamed)'

/** The command that runs a failure again, or null when bun named no file for it. A hook runs only with its file. */
export function retryCommand(failure: Failure): string[] | null {
  if (!failure.file) return null
  // `./` makes it a path: bun reads a bare word as a filter on *.test.* names, and a behaviour file is not one.
  const path = failure.file.startsWith('/') ? failure.file : `./${failure.file}`
  return ['bun', 'test', path, ...(failure.name === HOOK ? [] : ['-t', namePattern(failure.name)])]
}

/** Whether a retry ran no test at all: no evidence either way. */
export function ranNothing(output: string): boolean {
  return (/\b0 pass\b/.test(output) && /\b0 fail\b/.test(output)) || /did not match any test|No tests found|matched 0 tests/i.test(output)
}

export interface QuarantineEntry {
  file: string
  name: string
  owner: string
  issue: string
  since: string
}

export interface Quarantine {
  /** At most this many entries, and it never goes up. */
  cap: number
  tests: QuarantineEntry[]
}

export type Outcome = 'failed' | 'flaky' | 'flaky-quarantined' | 'unknown'

export interface Judged extends Failure {
  attempts: boolean[]
  outcome: Outcome
  quarantine?: QuarantineEntry
}

const same = (a: { file: string | null; name: string }, b: { file: string | null; name: string }) => a.name === b.name && (!a.file || !b.file || a.file === b.file)

/** What one failed test was, from its retries (true = passed); `null` attempts = could not be re-run. */
export function judge(failure: Failure, attempts: boolean[] | null, quarantine: Quarantine): Judged {
  const entry = quarantine.tests.find((q) => same(q, failure))
  if (attempts === null || attempts.length === 0) return { ...failure, attempts: [], outcome: 'unknown' }
  if (!attempts.some(Boolean)) return { ...failure, attempts, outcome: 'failed', quarantine: entry }
  return { ...failure, attempts, outcome: entry ? 'flaky-quarantined' : 'flaky', quarantine: entry }
}

/** Whether a run whose failures were judged so passes: only when every failure was a quarantined flake. */
export function passes(judged: Judged[]): boolean {
  return judged.length > 0 && judged.every((j) => j.outcome === 'flaky-quarantined')
}

/** The quarantine's own rules; `base` is the list on the branch merged into. Problems, in words. */
export function checkQuarantine(now: Quarantine, base: Quarantine | null): string[] {
  const said: string[] = []
  if (!Number.isInteger(now.cap) || now.cap < 0) said.push('`cap` must be a whole number.')
  if (now.tests.length > now.cap) said.push(`${now.tests.length} tests are quarantined, but the cap is ${now.cap}: fix one before quarantining another.`)
  if (base && now.cap > base.cap) said.push(`The cap went up from ${base.cap} to ${now.cap}: the quarantine only shrinks.`)
  for (const t of now.tests) {
    const who = `"${t.name}"`
    if (!t.file || !t.name) said.push(`An entry has no file or name.`)
    if (!t.owner?.trim()) said.push(`${who} has no owner: a quarantined test is somebody's to fix.`)
    if (!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/\d+$|^#\d+$/.test(t.issue ?? '')) said.push(`${who} names no issue (#N or its URL).`)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(t.since ?? '')) said.push(`${who} has no date it was quarantined (since: YYYY-MM-DD).`)
  }
  if (base && now.cap < base.cap && now.tests.length > now.cap) said.push('Lowering the cap needs the list under it.')
  return said
}

export function readQuarantine(path = QUARANTINE): Quarantine {
  if (!existsSync(path)) return { cap: 0, tests: [] }
  return JSON.parse(readFileSync(path, 'utf8')) as Quarantine
}

function summary(judged: Judged[], ok: boolean): string {
  const rows = judged.map((j) => {
    const tries = j.attempts.map((a) => (a ? 'pass' : 'fail')).join(', ') || '—'
    const what = { failed: 'fails every time', flaky: 'FLAKY: passed on a retry', 'flaky-quarantined': `flaky, quarantined (${j.quarantine?.owner}, ${j.quarantine?.issue})`, unknown: 'could not be re-run on its own' }[j.outcome]
    return `| ${j.file ?? '?'} | ${j.name.replace(/\|/g, '\\|')} | ${tries} | ${what} |`
  })
  const head = ok
    ? 'Every failure was a quarantined flake: the run passes.'
    : judged.some((j) => j.outcome === 'flaky')
      ? 'A test passed only on a retry: it is flaky. Fix it, or quarantine it in `test/quarantine.json` with an owner and an issue.'
      : 'A test failed on every retry.'
  return ['### Failed tests, tried again', '', head, '', '| file | test | retries | verdict |', '|---|---|---|---|', ...rows, ''].join('\n')
}

async function runCommand(command: string[]): Promise<{ code: number; output: string }> {
  const child = Bun.spawn(command, { cwd: HOST, stdout: 'pipe', stderr: 'pipe', env: process.env })
  let output = ''
  // Whole lines only: bun's `file:` headers and `(fail)` lines are on stderr, a test's own logs on stdout, and
  // the two arrive in chunks. Joined chunk by chunk, a log could land inside a header and lose the file.
  const pump = async (stream: ReadableStream<Uint8Array>, to: NodeJS.WriteStream) => {
    const decoder = new TextDecoder()
    const reader = stream.getReader()
    let partial = ''
    for (;;) {
      const { done, value } = await reader.read()
      const text = done ? decoder.decode() : decoder.decode(value, { stream: true })
      if (text) to.write(text)
      partial += text
      const cut = done ? partial.length : partial.lastIndexOf('\n') + 1
      output += partial.slice(0, cut)
      partial = partial.slice(cut)
      if (done) break
    }
    if (output && !output.endsWith('\n')) output += '\n'
  }
  await Promise.all([pump(child.stdout, process.stdout), pump(child.stderr, process.stderr)])
  return { code: await child.exited, output }
}

async function retry(failure: Failure): Promise<boolean[] | null> {
  const command = retryCommand(failure)
  if (!command) return null
  const attempts: boolean[] = []
  for (let i = 0; i < RETRIES; i++) {
    console.log(`flaky: retry ${i + 1}/${RETRIES} of ${failure.file} › ${failure.name}`)
    const { code, output } = await runCommand(command)
    // A pattern that matched nothing runs nothing: that is no evidence either way.
    if (ranNothing(output)) return null
    attempts.push(code === 0)
  }
  return attempts
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  if (args[0] === '--check-quarantine') {
    const base = args[1] && existsSync(args[1]) ? (JSON.parse(readFileSync(args[1], 'utf8')) as Quarantine) : null
    const problems = checkQuarantine(readQuarantine(), base)
    for (const p of problems) console.log(`::error file=test/quarantine.json::${p}`)
    if (!problems.length) console.log('test/quarantine.json: within its cap, every entry owned.')
    process.exit(problems.length ? 1 : 0)
  }
  const dash = args.indexOf('--')
  const command = dash >= 0 ? args.slice(dash + 1) : args
  if (!command.length) {
    console.error('usage: bun dev/ci/flaky.ts -- <command> | --check-quarantine [base.json]')
    process.exit(2)
  }
  const first = await runCommand(command)
  if (first.code === 0) process.exit(0)
  const failures = parseFailures(first.output)
  if (!failures.length) {
    console.error('flaky: the command failed and named no failed test; nothing to retry.')
    process.exit(first.code || 1)
  }
  const quarantine = readQuarantine()
  const judged: Judged[] = []
  for (const failure of failures) judged.push(judge(failure, await retry(failure), quarantine))
  const ok = passes(judged)
  const text = summary(judged, ok)
  console.log(`\n${text}`)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`)
  if (process.env.FLAKY_REPORT) {
    const before: Judged[] = existsSync(process.env.FLAKY_REPORT) ? JSON.parse(readFileSync(process.env.FLAKY_REPORT, 'utf8')) : []
    writeFileSync(process.env.FLAKY_REPORT, JSON.stringify([...before, ...judged], null, 2))
  }
  for (const j of judged) {
    if (j.outcome === 'flaky') console.log(`::error file=${j.file}::Flaky: "${j.name}" failed, then passed on a retry (${j.attempts.map((a) => (a ? 'pass' : 'fail')).join(', ')}). Fix it, or quarantine it in test/quarantine.json with an owner.`)
    if (j.outcome === 'flaky-quarantined') console.log(`::warning file=${j.file}::Quarantined flake: "${j.name}" (${j.quarantine?.owner}, ${j.quarantine?.issue}).`)
  }
  process.exit(ok ? 0 : 1)
}
