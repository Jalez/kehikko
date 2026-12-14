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
 *
 * `--early` (the `early` job of ci.yml, on a push to main): does not wait for the run to complete. It watches
 * the run's own jobs and acts on the FIRST one that fails, so main red is said within minutes of that job,
 * not after the slowest one (a macOS job waited 10 min for a runner on 7caf55df, and the run was red for
 * 15 min before it completed). The run's completion (red-main.yml) then adds to the issue or closes it.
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

export interface Job {
  name: string
  status: string
  conclusion: string | null
  html_url: string
}

/** While watching a run's jobs, leaving out its own: the failed ones as soon as there is one, else done or wait. */
export function firstRed(jobs: Job[], self: string[]): { kind: 'red'; failed: string[] } | { kind: 'green' } | { kind: 'wait' } {
  const others = jobs.filter((j) => !self.includes(j.name))
  const failed = others.filter((j) => RED.has(j.conclusion ?? ''))
  if (failed.length) return { kind: 'red', failed: failed.map((j) => `[${j.name}](${j.html_url})`) }
  if (others.length && others.every((j) => j.status === 'completed')) return { kind: 'green' }
  return { kind: 'wait' }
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

function act(repo: string, workflow: string, run: Run, workflowId: number, failedJobs: string[]) {
  const listed = JSON.parse(gh(['api', `repos/${repo}/actions/workflows/${workflowId}/runs?branch=main&event=push&per_page=20`])) as { workflow_runs: Parameters<typeof asRun>[0][] }
  const before =
    listed.workflow_runs
      .filter((r) => r.created_at < run.created && r.id !== run.id && r.conclusion !== null && r.conclusion !== 'cancelled' && r.conclusion !== 'skipped')
      .map(asRun)[0] ?? null
  const title = titleFor(workflow)
  const openIssues = () => (JSON.parse(gh(['issue', 'list', '--repo', repo, '--state', 'open', '--label', 'red-main', '--json', 'number,title'])) as { number: number; title: string }[]).filter((i) => i.title === title).sort((a, b) => a.number - b.number)
  const issue = openIssues()[0]
  const prs = JSON.parse(gh(['api', `repos/${repo}/commits/${run.sha}/pulls`])) as { number: number }[]
  const action = decide({ workflow, run, before, open: Boolean(issue), pr: prs[0]?.number ?? null, failedJobs })
  if (process.env.DRY === '1') {
    console.log(`DRY: would ${action.kind}${issue ? ` #${issue.number}` : ''}\n${'title' in action ? `${action.title}\n` : ''}${'body' in action ? action.body : action.why}`)
    return
  }
  if (action.kind === 'open') {
    gh(['label', 'create', 'red-main', '--repo', repo, '--color', 'b60205', '--description', 'main is red', '--force'])
    console.log(gh(['issue', 'create', '--repo', repo, '--title', action.title, '--label', 'red-main', '--body', action.body]).trim())
    console.log(`::error::${action.body.split('\n')[0]}`)
    // The early watch and the run's completion can both open one at once: keep the first, close the rest.
    for (const extra of openIssues().slice(1)) gh(['issue', 'close', String(extra.number), '--repo', repo, '--comment', `Same as #${openIssues()[0]?.number}.`])
  } else if (action.kind === 'comment' && issue) {
    gh(['issue', 'comment', String(issue.number), '--repo', repo, '--body', action.body])
    console.log(`#${issue.number}: still red`)
  } else if (action.kind === 'close' && issue) {
    gh(['issue', 'close', String(issue.number), '--repo', repo, '--comment', action.body])
    console.log(`#${issue.number}: closed, main is green`)
  } else console.log(`nothing to do: ${action.kind === 'nothing' ? action.why : action.kind}`)
}

const jobsOf = (repo: string, runId: string) => (JSON.parse(gh(['api', `repos/${repo}/actions/runs/${runId}/jobs?filter=latest&per_page=100`])) as { jobs: Job[] }).jobs

if (import.meta.main) {
  const repo = process.env.GITHUB_REPOSITORY as string
  const workflow = process.env.WORKFLOW as string
  const runId = process.env.RUN_ID as string
  const raw = JSON.parse(gh(['api', `repos/${repo}/actions/runs/${runId}`]))
  if (process.argv.includes('--early')) {
    const self = (process.env.SELF_JOBS ?? 'early,ci / result').split(',')
    const until = Date.now() + 60 * 60_000
    for (;;) {
      const seen = firstRed(jobsOf(repo, runId), self)
      if (seen.kind === 'red') {
        act(repo, workflow, { ...asRun(raw), conclusion: 'failure' }, raw.workflow_id, seen.failed)
        break
      }
      if (seen.kind === 'green' || Date.now() > until) {
        console.log(seen.kind === 'green' ? 'every job passed' : 'still running after an hour; the run\'s completion will say')
        break
      }
      await Bun.sleep(30_000)
    }
  } else {
    const failedJobs = jobsOf(repo, runId).filter((j) => RED.has(j.conclusion ?? '')).map((j) => `[${j.name}](${j.html_url})`)
    act(repo, workflow, asRun(raw), raw.workflow_id, failedJobs)
  }
}
