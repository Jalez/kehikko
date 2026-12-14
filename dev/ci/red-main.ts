/**
 * Main went red, or green again: `bun dev/ci/red-main.ts` (from .github/workflows/red-main.yml).
 *
 * Reads the run that just completed on main ($RUN_ID, of workflow $WORKFLOW) and the run of the same workflow
 * on main before it. `decide` (pure, tested in test/red-main.test.ts) says what to do:
 *
 *   - this one failed, the one before passed → OPEN an issue: main is red since <merge>, by <PR>, these jobs.
 *   - this one failed, the one before failed → ADD this run to the open issue (main is still red).
 *   - this one passed, an issue is open      → CLOSE it, naming the merge that made main green.
 *   - otherwise                              → nothing.
 *
 * One issue per time main went red, per workflow, titled `Main is red: <workflow>` with the label `red-main`.
 * Uses `gh` with GH_TOKEN (issues: write, actions: read).
 */

export interface Run {
  id: number
  conclusion: string | null
  sha: string
  title: string
  url: string
  created: string
}

export type Action =
  | { kind: 'open'; title: string; body: string }
  | { kind: 'comment'; body: string }
  | { kind: 'close'; body: string }
  | { kind: 'nothing'; why: string }

const RED = new Set(['failure', 'timed_out'])

export const titleFor = (workflow: string) => `Main is red: ${workflow}`

/** What to do about the run that just completed, given the one before it on main and whether an issue is open. */
export function decide(input: { workflow: string; run: Run; before: Run | null; open: boolean; pr: number | null; failedJobs: string[] }): Action {
  const { workflow, run, before, open, pr, failedJobs } = input
  const merge = `${run.sha.slice(0, 8)} ("${run.title}")${pr ? `, #${pr}` : ''}`
  if (RED.has(run.conclusion ?? '')) {
    const jobs = failedJobs.length ? failedJobs.map((j) => `- ${j}`).join('\n') : '- (no job marked failed)'
    if (open) return { kind: 'comment', body: `Still red at ${merge}: ${run.url}\n\n${jobs}` }
    const wasGreen = !before || !RED.has(before.conclusion ?? '')
    const since = wasGreen ? `Main turned red at ${merge}.` : `Main is red at ${merge} (the run before was red too, with no issue open).`
    return {
      kind: 'open',
      title: titleFor(workflow),
      body: [
        since,
        '',
        `Run: ${run.url}`,
        before ? `Last run on main before it: ${before.conclusion} (${before.sha.slice(0, 8)}, ${before.url})` : 'No run on main before it.',
        '',
        'Failed jobs:',
        jobs,
        '',
        `Fix main first: revert ${pr ? `#${pr}` : run.sha.slice(0, 8)} or land the fix. This issue closes itself when \`${workflow}\` is green on main again.`,
      ].join('\n'),
    }
  }
  if (run.conclusion === 'success' && open) return { kind: 'close', body: `Main is green again at ${merge}: ${run.url}` }
  return { kind: 'nothing', why: `${run.conclusion}, ${open ? 'an issue open' : 'no issue open'}` }
}

function gh(args: string[]): string {
  const run = Bun.spawnSync(['gh', ...args], { stdout: 'pipe', stderr: 'pipe', env: process.env })
  if (run.exitCode !== 0) throw new Error(`gh ${args.slice(0, 3).join(' ')}: ${run.stderr.toString().trim()}`)
  return run.stdout.toString()
}

const asRun = (r: { id: number; conclusion: string | null; head_sha: string; display_title: string; html_url: string; created_at: string }): Run => ({
  id: r.id,
  conclusion: r.conclusion,
  sha: r.head_sha,
  title: r.display_title,
  url: r.html_url,
  created: r.created_at,
})

if (import.meta.main) {
  const repo = process.env.GITHUB_REPOSITORY as string
  const workflow = process.env.WORKFLOW as string
  const runId = process.env.RUN_ID as string
  const raw = JSON.parse(gh(['api', `repos/${repo}/actions/runs/${runId}`]))
  const run = asRun(raw)
  const listed = JSON.parse(gh(['api', `repos/${repo}/actions/workflows/${raw.workflow_id}/runs?branch=main&event=push&per_page=20`])) as { workflow_runs: Parameters<typeof asRun>[0][] }
  const before =
    listed.workflow_runs
      .filter((r) => r.created_at < run.created && r.id !== run.id && r.conclusion !== null && r.conclusion !== 'cancelled' && r.conclusion !== 'skipped')
      .map(asRun)[0] ?? null
  const title = titleFor(workflow)
  const issues = JSON.parse(gh(['issue', 'list', '--repo', repo, '--state', 'open', '--label', 'red-main', '--json', 'number,title'])) as { number: number; title: string }[]
  const issue = issues.find((i) => i.title === title)
  const prs = JSON.parse(gh(['api', `repos/${repo}/commits/${run.sha}/pulls`])) as { number: number }[]
  const jobs = JSON.parse(gh(['api', `repos/${repo}/actions/runs/${runId}/jobs?filter=latest&per_page=100`])) as { jobs: { name: string; conclusion: string | null; html_url: string }[] }
  const failedJobs = jobs.jobs.filter((j) => RED.has(j.conclusion ?? '')).map((j) => `[${j.name}](${j.html_url})`)
  const action = decide({ workflow, run, before, open: Boolean(issue), pr: prs[0]?.number ?? null, failedJobs })
  if (action.kind === 'open') {
    gh(['label', 'create', 'red-main', '--repo', repo, '--color', 'b60205', '--description', 'main is red', '--force'])
    console.log(gh(['issue', 'create', '--repo', repo, '--title', action.title, '--label', 'red-main', '--body', action.body]).trim())
    console.log(`::error::${action.body.split('\n')[0]}`)
  } else if (action.kind === 'comment' && issue) {
    gh(['issue', 'comment', String(issue.number), '--repo', repo, '--body', action.body])
    console.log(`#${issue.number}: still red`)
  } else if (action.kind === 'close' && issue) {
    gh(['issue', 'close', String(issue.number), '--repo', repo, '--comment', action.body])
    console.log(`#${issue.number}: closed, main is green`)
  } else console.log(`nothing to do: ${action.kind === 'nothing' ? action.why : action.kind}`)
}
