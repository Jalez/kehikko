/**
 * Every flaky test gets an issue that keeps its history: `bun dev/ci/flaky-issues.ts <report.json>…`
 *
 * Reads the reports `dev/ci/flaky.ts` wrote ($FLAKY_REPORT) and, for each test that passed only on a
 * retry, finds the open issue titled `Flaky: <file> › <test>` (label `flaky`) or opens one, and adds a
 * comment with this run: when, where (workflow, job, runner, branch, commit), and its retries. The issue is
 * the test's history; it is closed by hand when the test is fixed (and leaves the quarantine, if it was in it).
 *
 * Needs `gh` and GH_TOKEN with issues: write. A fork's pull request has a read-only token: then it says so
 * and stops, green. Never fails the build: the test step already did.
 */
import { existsSync, readFileSync } from 'node:fs'

import type { Judged } from './flaky'

function gh(args: string[]): { ok: boolean; out: string } {
  const run = Bun.spawnSync(['gh', ...args], { stdout: 'pipe', stderr: 'pipe', env: process.env })
  return { ok: run.exitCode === 0, out: `${run.stdout}${run.stderr}`.trim() }
}

export function titleOf(j: Pick<Judged, 'file' | 'name'>): string {
  const title = `Flaky: ${j.file ?? '?'} › ${j.name}`
  return title.length > 250 ? `${title.slice(0, 249)}…` : title
}

export function commentOf(j: Judged, env: Record<string, string | undefined>): string {
  const run = env.GITHUB_SERVER_URL && env.GITHUB_REPOSITORY && env.GITHUB_RUN_ID ? `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}` : '(not on GitHub)'
  const tries = j.attempts.map((a) => (a ? 'pass' : 'fail')).join(', ')
  return [
    `Failed, then passed on a retry: ${tries}.`,
    '',
    `- when: ${new Date().toISOString()}`,
    `- run: ${run}`,
    `- job: ${env.GITHUB_JOB ?? '?'} on ${env.RUNNER_OS ?? '?'}${env.FLAKY_JOB ? ` (${env.FLAKY_JOB})` : ''}`,
    `- ref: ${env.GITHUB_HEAD_REF || env.GITHUB_REF_NAME || '?'} @ ${(env.GITHUB_SHA ?? '?').slice(0, 8)}`,
    j.quarantine ? `- quarantined by ${j.quarantine.owner} since ${j.quarantine.since}` : '- not quarantined: this failed the run',
  ].join('\n')
}

if (import.meta.main) {
  const judged: Judged[] = []
  for (const path of process.argv.slice(2)) if (existsSync(path)) judged.push(...(JSON.parse(readFileSync(path, 'utf8')) as Judged[]))
  const flaky = judged.filter((j) => j.outcome === 'flaky' || j.outcome === 'flaky-quarantined')
  if (!flaky.length) process.exit(0)
  gh(['label', 'create', 'flaky', '--color', 'f9d0c4', '--description', 'A test that passed only on a retry', '--force'])
  for (const j of flaky) {
    const title = titleOf(j)
    const found = gh(['issue', 'list', '--state', 'open', '--label', 'flaky', '--search', `"${title.slice(7, 120).replace(/"/g, '')}" in:title`, '--json', 'number,title', '--jq', `.[] | select(.title == ${JSON.stringify(title)}) | .number`])
    const number = found.ok ? found.out.split('\n')[0] : ''
    const body = commentOf(j, process.env)
    const done = number
      ? gh(['issue', 'comment', number, '--body', body])
      : gh(['issue', 'create', '--title', title, '--label', 'flaky', '--body', `${j.file} › ${j.name}\n\nThis test passed only on a retry. Each comment below is one time it did. Fix it, or quarantine it in \`test/quarantine.json\` with an owner and this issue; close this when it is fixed.\n\n${body}`])
    console.log(done.ok ? `flaky: ${number ? `#${number} updated` : 'issue opened'} for ${title}` : `::warning::Could not file the flaky issue for ${title}: ${done.out}`)
  }
}
