/**
 * "Is this done?" — one command: `bun run verify`.
 *
 * Cheapest first, stopping at the first failure:
 *
 *   1. storage    — `bun run check:storage`: nothing writes where it must not.
 *   1b. security  — `bun run check:security`: the host's own source keeps its security guards (`dev/security-checks.ts`):
 *                   the door's orchestrator guard, PAGE_ONLY and the route tables, the one writer of each thing only
 *                   one place may write, the shipped skills' `allowed-tools`.
 *   1c. door-list — `test/fixtures/mcp-tool-list.json` is what the door answers today, and it lists the tools the door
 *                   answers (`dev/check-door-list.ts`; `--write` writes it). The door-tokens budget is read from it.
 *   1d. official  — `modules.json` is a list every host can use (`dev/check-official.ts`): merged, it is published.
 *   1e. icons     — every icon name the protocol lets a module count on is drawn by the host (`dev/check-icons.tsx`).
 *   2. behaviour.md — `docs/behaviour.md` made from the feature files (`behaviour/features/*.feature`); when that
 *                   changed it, the run fails (commit it).
 *   3. use-cases  — `docs/use-cases.md` lists each id once, and `behaviour/uncovered.json` only shrinks
 *                   (`dev/use-cases.ts`); that the scenarios and the use cases hold each other is the behaviour step's.
 *   4. test-files — no new test file: a new test is a scenario (`dev/test-files.ts`).
 *   4b. for-agents — `FOR_AGENTS.md`'s numbered sections frozen and served byte for byte, every `for-agents/` bullet told
 *                   whole, none renamed (`dev/check-for-agents.ts`).
 *   4c. sidecar   — the desktop host's build keeps its names and asks `asBun` and hands over the changes for agents
 *                   before the server loads (`dev/check-sidecar.ts`).
 *   4d. update-feed — what `dev/update-feed.ts` makes opens with the host's `openFeed` (`dev/check-update-feed.ts`).
 *   4f. host-shape — routes through `answerLogged`, no global timer replaced, zod's patch in place (`dev/check-host-shape.ts`).
 *   4g. route-reasons — every route the host answers has a reason in its record of traffic (`dev/check-route-reasons.ts`).
 *   4h. polling   — every repeating timer of this host says why it runs (`dev/polling-check.ts --host`).
 *   5. typecheck  — `tsc --noEmit`.
 *   6. checks     — `bun test`: what is left in `test/` holds the checkout to its rules and budgets (file sizes,
 *                   complexity, import boundaries and cycles, module-agnostic words, doc paths, the scoreboard's
 *                   budgets, the start and space-switch budgets). Behaviour is never tested there: it is a scenario.
 *   7. behaviour  — the behaviour suite (`behaviour/features/*.feature`, run by `behaviour/features.behaviour.ts`):
 *                   a real host per scenario. The screens tier skips here; it runs on bee (`--screens`, below).
 *
 * A step that passed on exactly this tree is not run again: its stamp holds a hash of every file git would
 * commit here (tracked, and new files not ignored) and the lockfile's, under `node_modules/.cache/kehikko-verify/`.
 * `--fresh` runs everything. CI runs this whole command on every pull request (`.github/workflows/test.yml`).
 *
 * In CI the checks and behaviour steps go through `dev/ci/flaky.ts`: a failed test is run again on its own up to
 * three times, and one that passes on a retry is FLAKY — recorded, and still a failure unless it is in
 * `test/quarantine.json` with an owner.
 *
 * `VERIFY_STEPS` runs only some of the steps, by name, comma-separated — CI runs every step on ubuntu, and the checks
 * and behaviour steps on macOS when a change needs it (`.github/workflows/test.yml`).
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
  { name: 'security', command: ['bun', 'run', 'check:security'] },
  { name: 'door-list', command: ['bun', 'dev/check-door-list.ts'], failed: 'If the door changed on purpose: bun dev/check-door-list.ts --write, and commit the fixture.' },
  { name: 'official', command: ['bun', 'dev/check-official.ts'] },
  { name: 'icons', command: ['bun', 'dev/check-icons.tsx'] },
  { name: 'behaviour.md', command: ['bun', 'dev/behaviour.ts', 'doc-or-fail'], failed: 'docs/behaviour.md and docs/behaviour/ did not match the feature files. If they were written above, commit them.' },
  { name: 'use-cases', command: ['bun', 'dev/use-cases.ts'] },
  { name: 'test-files', command: ['bun', 'dev/test-files.ts'] },
  { name: 'for-agents', command: ['bun', 'dev/check-for-agents.ts'] },
  { name: 'sidecar', command: ['bun', 'dev/check-sidecar.ts'] },
  { name: 'update-feed', command: ['bun', 'dev/check-update-feed.ts'] },
  { name: 'host-shape', command: ['bun', 'dev/check-host-shape.ts'] },
  { name: 'route-reasons', command: ['bun', 'dev/check-route-reasons.ts'] },
  { name: 'polling', command: ['bun', 'dev/polling-check.ts', '--host'], failed: 'Say why the timer runs on its line or the line above: // kehikot-polling: allow <reason>.' },
  { name: 'typecheck', command: ['bun', 'x', 'tsc', '--noEmit'] },
  { name: 'quarantine', command: ['bun', 'dev/ci/flaky.ts', '--check-quarantine', ...(process.env.QUARANTINE_BASE ? [process.env.QUARANTINE_BASE] : [])] },
  { name: 'checks', command: tests(['bun', 'test']) },
  { name: 'behaviour', command: tests(['bun', 'dev/behaviour.ts', 'test']) },
]

/** The steps `VERIFY_STEPS` names (all when unset). */
function chosen(steps: Step[], said: string | undefined): Step[] {
  if (!said?.trim()) return steps
  return said.split(',').map((word) => {
    const step = steps.find((s) => s.name === word.trim())
    if (!step) throw new Error(`VERIFY_STEPS: no step "${word.trim()}" (${steps.map((s) => s.name).join(', ')})`)
    return step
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
