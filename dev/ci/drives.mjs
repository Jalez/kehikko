/*
 * The browser drives that hold a budget or a rule, run as checks: CI's browser job, one shard per group
 * (`.github/workflows/browser.yml`, job `drives`). Never on the person's Mac — a drive starts browsers.
 *
 *     node dev/ci/drives.mjs <group>        # space-switch, starts, keep-frames, switches, switch-frames, header-fit
 *     node dev/ci/drives.mjs --list         # the groups and their drives
 *
 * Each drive runs on its own scratch host (`dev/scratch-host.mjs`) with `CHECK=1` where it takes it, and passes when it
 * exits 0 AND says the line it says only when every check held — a drive that stopped early, or ran without judging,
 * does not pass by exiting quietly. Every drive of the group runs, whatever the one before did; its whole output is
 * kept in `DRIVE_LOGS` (a directory; the job uploads it), and its last lines go in the job's summary.
 *
 * The space switch also writes what it measured (`MEASURED`), which `dev/perf/space-switch-budget.mjs judge` holds to
 * `dev/perf/space-switch-budget.json` after it: every budget there measured, none over, and the ones the numbers
 * allow lower said.
 *
 * These were run by test files the unit-test deletion took (Jalez/kehikko#1092): `space-switch.test.ts`,
 * `cold-start.test.ts`, `cold-start-page.test.ts`, `idle-page.test.ts`, `keep-frames.test.ts` and
 * `header-fit-browser.test.ts`; the calm switch was run by hand only.
 *
 * And the switch's frames (`dev/switch-frames.drive.mjs`): every page at its container once a switch is shown, and the
 * canvas never showing through where a page stands, in Chromium and WebKit, light and dark. Left out at first because
 * in Chromium it found a page drawn 10 px from its container after a glide (Jalez/kehikko#1120).
 *
 * Not here: the other drives, which hold behaviour a scenario should hold.
 */
import { spawn } from 'node:child_process'
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HOST = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..')
const LOGS = process.env.DRIVE_LOGS ?? join(process.env.RUNNER_TEMP ?? '/tmp', 'drive-logs')
const MEASURED = join(LOGS, 'space-switch-measured.jsonl')
const MINUTE = 60_000

/** A drive: its file, its environment, the line it says only when every check held, and how long it may take. */
const drive = (name, file, held, minutes, env = {}, args = []) => ({ name, file, held, timeout: minutes * MINUTE, env, args })
const TRAFFIC = 'the counts were read from the record of traffic'

const GROUPS = {
  'space-switch': [
    drive('space switch', 'dev/space-switch.drive.mjs', 'every check held', 8, { REDUCED: '0', MEASURED }),
    drive('space switch, reduced motion', 'dev/space-switch.drive.mjs', 'every check held', 8, { REDUCED: '1', MEASURED }),
  ],
  starts: [
    drive('cold start', 'dev/cold-start.drive.mjs', TRAFFIC, 4),
    drive('cold start with the page', 'dev/cold-start-page.drive.mjs', `${TRAFFIC}, with the page in Chromium`, 5),
    drive('a page left alone', 'dev/idle-page.drive.mjs', `${TRAFFIC}, with the page in Chromium`, 6),
  ],
  'keep-frames': [
    drive('kept frames', 'dev/keep-frames.drive.mjs', 'every check held', 6, { REDUCED: '0' }),
    drive('kept frames, reduced motion', 'dev/keep-frames.drive.mjs', 'every check held', 6, { REDUCED: '1' }),
  ],
  /* Under reduced motion only: a switch between kehikot that share modules GLIDES them to their places (#935,
     `src/host/glide.ts`), which the calm switch's "nothing seen moves once it is shown" predates. With reduced motion
     nothing glides, and the rule is the host's own again. */
  switches: [drive('calm switch, reduced motion', 'dev/ci/calm-switch.mjs', 'every switch back to a place already seen held still', 6, { REDUCED: '1' })],
  'switch-frames': [drive('switch frames', 'dev/switch-frames.drive.mjs', 'every switch held its pages and its canvas', 10, {}, [join(LOGS, 'switch-frames')])],
  'header-fit': [drive('header fit', 'dev/header-fit.drive.mjs', 'never overlap', 8, { HEADER_FIT_SHOTS: join(LOGS, 'header-fit') })],
}

/** Runs one drive to its end or its time; answers whether it held, and its output. */
function run(one) {
  return new Promise((done) => {
    const started = Date.now()
    const child = spawn(process.execPath, [join(HOST, one.file), ...one.args], {
      cwd: HOST,
      env: { ...process.env, BUN: process.env.BUN ?? 'bun', CHECK: '1', ...one.env },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    })
    let out = ''
    const take = (chunk) => {
      out += chunk
      process.stdout.write(chunk)
    }
    child.stdout.on('data', take)
    child.stderr.on('data', take)
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      /* The drive and every host and browser it started: they are in its process group. */
      try {
        process.kill(-child.pid, 'SIGKILL')
      } catch {}
    }, one.timeout)
    child.on('exit', (code) => {
      clearTimeout(timer)
      const seconds = Math.round((Date.now() - started) / 1000)
      const held = code === 0 && !timedOut && out.includes(one.held)
      const why = timedOut ? `still running after ${one.timeout / MINUTE} min` : code !== 0 ? `exit ${code}` : !out.includes(one.held) ? `exit 0 without saying “${one.held}”` : ''
      done({ held, why, seconds, out })
    })
  })
}

const group = process.argv[2]
if (group === '--list' || !GROUPS[group]) {
  for (const [name, drives] of Object.entries(GROUPS)) console.log(`${name}: ${drives.map((one) => one.name).join(', ')}`)
  process.exit(group === '--list' ? 0 : 2)
}
mkdirSync(LOGS, { recursive: true })
const results = []
for (const one of GROUPS[group]) {
  console.log(`\n=== ${one.name} (${one.file}${Object.keys(one.env).length ? `, ${Object.entries(one.env).filter(([key]) => key !== 'MEASURED').map(([key, value]) => `${key}=${value}`).join(' ')}` : ''})\n`)
  const result = await run(one)
  const slug = one.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()
  writeFileSync(join(LOGS, `${slug}.log`), result.out)
  results.push({ ...one, ...result })
  console.log(`\n=== ${one.name}: ${result.held ? 'held' : `FAILED (${result.why})`} in ${result.seconds} s`)
  if (!result.held && process.env.CI === 'true') console.log(`::error title=drive ${one.name}::${one.file} ${result.why}; its output is in the drive-logs artifact (${slug}.log).`)
}
if (process.env.GITHUB_STEP_SUMMARY) {
  const tail = (text) => text.trim().split('\n').slice(-25).join('\n')
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    `## Drives: ${group}\n\n${results.map((one) => `### ${one.held ? '✓' : '✗'} ${one.name} — ${one.held ? 'held' : one.why}, ${one.seconds} s\n\n\`\`\`\n${tail(one.out)}\n\`\`\`\n`).join('\n')}\n`,
  )
}
process.exit(results.every((one) => one.held) ? 0 : 1)
