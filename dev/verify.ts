/**
 * "Is this done?" — one command: `bun run verify`.
 *
 * Cheapest first, stopping at the first failure:
 *
 *   1. storage    — `bun run check:storage`: nothing writes where it must not.
 *   2. behaviour.md — `docs/behaviour.md` made from the feature files (`behaviour/features/*.feature`); when that
 *                   changed it, the run fails (commit it).
 *   3. use-cases  — `docs/use-cases.md` lists each id once, and `behaviour/uncovered.json` only shrinks
 *                   (`dev/use-cases.ts`); that the scenarios and the use cases hold each other is the behaviour step's.
 *   4. test-files — no new test file: a new test is a scenario (`dev/test-files.ts`).
 *   5. typecheck  — `tsc --noEmit`.
 *   6. unit       — `bun test`.
 *   7. behaviour  — the behaviour suite (`behaviour/features/*.feature`, run by `behaviour/features.behaviour.ts`):
 *                   a real host per scenario. The screens tier skips here; it runs on bee (`--screens`, below).
 *
 * A step that passed on exactly this tree is not run again: its stamp holds a hash of every file git would
 * commit here (tracked, and new files not ignored) and the lockfile's, under `node_modules/.cache/kehikko-verify/`.
 * `--fresh` runs everything. CI runs this whole command on every pull request (`.github/workflows/test.yml`).
 *
 * In CI the unit and behaviour steps go through `dev/ci/flaky.ts`: a failed test is run again on its own up to
 * three times, and one that passes on a retry is FLAKY — recorded, and still a failure unless it is in
 * `test/quarantine.json` with an owner.
 *
 * `VERIFY_STEPS` runs only some of the steps, by name, comma-separated — CI spreads them over runners
 * (`.github/workflows/test.yml`): `storage,behaviour.md,use-cases,test-files,typecheck,quarantine,behaviour` on one, and the unit step
 * cut in shards of equal time on the others, `unit:2/4` being the second of four (`bun test --shard=2/4
 * --timings=test/timings.json`; the timings are refreshed with `bun dev/ci/timings.ts`, see there).
 *
 * `--screens` also runs the screens tier on bee, for the branch checked out here as it is pushed
 * (`dev/bee-browser-tests.sh <branch> ./behaviour/features.behaviour.ts`, which plays its `@world:screens` features). Browsers never start on this machine.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const HOST = join(import.meta.dir, '..')
const STAMPS = join(HOST, 'node_modules', '.cache', 'kehikko-verify')
const args = new Set(process.argv.slice(2))
const FRESH = args.has('--fresh') || process.env.CI === 'true'

interface Step {
  name: string
  command: string[]
  /** What it says when it fails, beyond its own output. */
  failed?: string
}

/** A test command, through the flaky-test retries in CI (`dev/ci/flaky.ts`). */
const tests = (command: string[]) => (process.env.CI === 'true' ? ['bun', 'dev/ci/flaky.ts', '--', ...command] : command)

const STEPS: Step[] = [
  { name: 'storage', command: ['bun', 'run', 'check:storage'] },
  { name: 'behaviour.md', command: ['bun', 'dev/behaviour.ts', 'doc-or-fail'], failed: 'docs/behaviour.md did not match the feature files. If it was written above, commit that.' },
  { name: 'use-cases', command: ['bun', 'dev/use-cases.ts'] },
  { name: 'test-files', command: ['bun', 'dev/test-files.ts'] },
  { name: 'typecheck', command: ['bun', 'x', 'tsc', '--noEmit'] },
  { name: 'quarantine', command: ['bun', 'dev/ci/flaky.ts', '--check-quarantine', ...(process.env.QUARANTINE_BASE ? [process.env.QUARANTINE_BASE] : [])] },
  { name: 'unit', command: tests(['bun', 'test']) },
  { name: 'behaviour', command: tests(['bun', 'dev/behaviour.ts', 'test']) },
]

/** The steps `VERIFY_STEPS` names (all when unset), a `unit:i/n` as that shard of the unit step. */
function chosen(steps: Step[], said: string | undefined): Step[] {
  if (!said?.trim()) return steps
  return said.split(',').map((word) => {
    const [name, shard] = word.trim().split(':')
    const step = steps.find((s) => s.name === name)
    if (!step) throw new Error(`VERIFY_STEPS: no step "${name}" (${steps.map((s) => s.name).join(', ')})`)
    if (!shard) return step
    if (name !== 'unit' || !/^\d+\/\d+$/.test(shard)) throw new Error(`VERIFY_STEPS: only the unit step is cut in shards, as unit:i/n (not "${word}")`)
    return { name: `unit ${shard}`, command: tests(['bun', 'test', `--shard=${shard}`, '--timings=test/timings.json']) }
  })
}

/** A hash of this tree as git would commit it: every tracked file and every new one not ignored. */
function treeHash(): string {
  const listed = Bun.spawnSync(['git', 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: HOST })
  if (listed.exitCode !== 0) return `untracked-${Date.now()}`
  const hash = createHash('sha256').update(Bun.version)
  for (const file of listed.stdout.toString().split('\0').filter(Boolean).sort()) {
    const path = join(HOST, file)
    hash.update(file).update('\0')
    if (existsSync(path)) hash.update(readFileSync(path))
    hash.update('\0')
  }
  return hash.digest('hex')
}

function run(command: string[]): number {
  return Bun.spawnSync(command, { cwd: HOST, stdout: 'inherit', stderr: 'inherit', env: process.env }).exitCode ?? 1
}

const seconds = (since: number) => `${((performance.now() - since) / 1000).toFixed(1)} s`

const hash = treeHash()
mkdirSync(STAMPS, { recursive: true })
const started = performance.now()
for (const step of chosen(STEPS, process.env.VERIFY_STEPS)) {
  const stamp = join(STAMPS, step.name.replace(/[^a-z0-9.]/gi, '-'))
  if (!FRESH && existsSync(stamp) && readFileSync(stamp, 'utf8') === hash) {
    console.log(`verify: ${step.name} — passed on this tree before`)
    continue
  }
  console.log(`verify: ${step.name} …`)
  const at = performance.now()
  if (run(step.command) !== 0) {
    console.error(`verify: ${step.name} FAILED after ${seconds(at)}${step.failed ? ` — ${step.failed}` : ''}`)
    process.exit(1)
  }
  writeFileSync(stamp, hash)
  console.log(`verify: ${step.name} passed in ${seconds(at)}`)
}

if (args.has('--screens')) {
  const branch = Bun.spawnSync(['git', 'rev-parse', '--abbrev-ref', 'HEAD'], { cwd: HOST }).stdout.toString().trim()
  console.log(`verify: screens on bee, for ${branch} as pushed …`)
  if (run([join(HOST, 'dev/bee-browser-tests.sh'), branch, './behaviour/features.behaviour.ts']) !== 0) {
    console.error('verify: screens FAILED')
    process.exit(1)
  }
}
console.log(`verify: done in ${seconds(started)}`)
