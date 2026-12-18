/**
 * Does each open pull request still fit main? `bun dev/ci/fits-main.ts` (from .github/workflows/fits-main.yml).
 *
 * A pull request's checks run on its merge with main as main was then. Two that each pass can still break a rule
 * about the whole tree together: #1010 and #1014 each kept CLAUDE.md inside its budget, and main did not. So after
 * every push to main, each open pull request is merged with the new main and judged again, and the answer is the
 * commit status `fits main` on its head. The workflow first sets each to pending, so none stands answered from before.
 *
 * Only rules read from the files as DATA: the sizes and counts `dev/scoreboard/budgets.json` holds that need nothing
 * run (`read`), and the list of test files (`test/test-files.json`). The merge is made by `git merge-tree`, in the
 * object store: nothing of a pull request is checked out or run, so a stranger's is judged like any other though this
 * job may write statuses. What has to be built or measured (the page's size, a timing) is not judged here.
 */
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'

// @ts-expect-error a plain .mjs script, no types
import { judge, overLine } from '../scoreboard/budgets.mjs'
import { duplicateLines, largeFiles } from '../scoreboard/static.ts'
import { problemsOf, testFiles } from '../test-files.ts'

const HOST = join(import.meta.dir, '..', '..')
export const CONTEXT = 'fits main'
/** The longest description GitHub takes for a status. */
const SAID_MAX = 140

/** A repository's objects, asked by hash: no working tree is read or written. */
export class Trees {
  readonly #texts = new Map<string, string>()
  constructor(readonly root: string) {}

  /** `mayBe1`: the command answers with 1 as well as 0 (`merge-tree` does, for a conflict). */
  git(args: string[], mayBe1 = false): { code: number; out: string } {
    const run = Bun.spawnSync(['git', ...args], { cwd: this.root, stderr: 'pipe' })
    if (run.exitCode !== 0 && !(mayBe1 && run.exitCode === 1)) throw new Error(`git ${args[0]}: ${run.stderr.toString().trim()}`)
    return { code: run.exitCode, out: run.stdout.toString() }
  }

  /** The tree of `head` merged into `main`, or null when they conflict. */
  merged(main: string, head: string): string | null {
    const { code, out } = this.git(['merge-tree', '--write-tree', main, head], true)
    return code === 0 ? out.split('\n')[0]!.trim() : null
  }

  /** Every file of a tree: its blob and its bytes. */
  files(tree: string): Map<string, { blob: string; bytes: number }> {
    const files = new Map<string, { blob: string; bytes: number }>()
    for (const line of this.git(['ls-tree', '-r', '-l', '-z', tree]).out.split('\0')) {
      const found = /^\d+ blob (\S+) +(\d+)\t([\s\S]+)$/.exec(line)
      if (found) files.set(found[3]!, { blob: found[1]!, bytes: Number(found[2]) })
    }
    return files
  }

  /** The text of each blob, read once however many trees hold it. */
  texts(blobs: readonly string[]): (blob: string) => string {
    const wanted = [...new Set(blobs)].filter((blob) => !this.#texts.has(blob))
    if (wanted.length) {
      const run = Bun.spawnSync(['git', 'cat-file', '--batch'], { cwd: this.root, stdin: Buffer.from(`${wanted.join('\n')}\n`) })
      if (run.exitCode !== 0) throw new Error(`git cat-file: ${run.stderr.toString().trim()}`)
      let at = 0
      for (const blob of wanted) {
        const line = run.stdout.indexOf(10, at)
        const size = Number(run.stdout.subarray(at, line).toString().split(' ')[2])
        if (!Number.isInteger(size)) throw new Error(`git cat-file: ${run.stdout.subarray(at, line)}`)
        this.#texts.set(blob, run.stdout.subarray(line + 1, line + 1 + size).toString())
        at = line + 1 + size + 1
      }
    }
    return (blob) => this.#texts.get(blob)!
  }
}

const CODE = /^(server|src|dev)\/.*\.(ts|tsx|mjs|js|cjs)$/
const TEST = /\.test\.[jt]sx?$/

/** What a tree's own files say of the numbers the budgets hold (`measure` in `dev/scoreboard/static.ts`, without what it runs). */
export function read(trees: Trees, tree: string) {
  const files = trees.files(tree)
  const code = [...files].filter(([path]) => CODE.test(path) && !TEST.test(path))
  const json = (path: string): unknown => {
    const file = files.get(path)
    return file ? JSON.parse(trees.texts([file.blob])(file.blob)) : null
  }
  const budgets = json('dev/scoreboard/budgets.json') as { fileLimitKb: number; budgets: { reading: string }[] }
  const large = largeFiles([...files.keys()], budgets.fileLimitKb * 1024, (path) => files.get(path)!.bytes)
  const text = trees.texts(code.map(([, file]) => file.blob))
  const measured: Record<string, unknown> = {
    files: large,
    largeFiles: Object.keys(large).length,
    duplicateLines: duplicateLines(new Map(code.map(([path, file]) => [path, text(file.blob)]))).lines,
    uiAllowed: (json('test/ui/allowlist.json') as { allowed: unknown[] } | null)?.allowed.length,
    doorTokens: Math.ceil((files.get('test/fixtures/mcp-tool-list.json')?.bytes ?? Number.NaN) / 4),
  }
  return { budgets, measured, tests: testFiles([...files.keys()].join('\0')), list: (json('test/test-files.json') ?? []) as string[] }
}

/** What is wrong with a head merged into main, in words; empty when it fits. */
export function unfit(trees: Trees, main: string, head: string): string[] {
  const tree = trees.merged(main, head)
  if (tree === null) return ['conflicts with main: merge main into the branch.']
  const before = read(trees, main)
  const after = read(trees, tree)
  /* A budget this does not measure is the gate's and the tests' to hold, not "not measured" here. */
  const held = { ...after.budgets, budgets: after.budgets.budgets.filter((one) => one.reading in after.measured) }
  const over = overLine(judge(held, 'static', after.measured), before.measured) as string
  const renamed = new Map<string, string>()
  const moves = trees.git(['diff', '-M', '--diff-filter=R', '--name-status', '-z', main, tree]).out.split('\0')
  for (let at = 0; at + 2 < moves.length; at += 3) renamed.set(moves[at + 2]!, moves[at + 1]!)
  return [...(over ? [over] : []), ...problemsOf(after.tests, after.list, new Set(before.tests), renamed)]
}

/** The status of one head, its words cut to what GitHub takes. */
export function statusOf(problems: readonly string[], main: string): { state: 'success' | 'failure'; description: string } {
  const said = problems.length ? `With main ${main.slice(0, 8)}: ${problems.join(' ')}` : `Fits main ${main.slice(0, 8)}.`
  return { state: problems.length ? 'failure' : 'success', description: said.length > SAID_MAX ? `${said.slice(0, SAID_MAX - 1)}…` : said }
}

interface Open {
  number: number
  sha: string
}

async function gh(...args: string[]): Promise<string> {
  const child = Bun.spawn(['gh', 'api', ...args], { stdout: 'pipe', stderr: 'pipe' })
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  if (code !== 0) throw new Error(`gh api ${args[0]}: ${err.trim()}`)
  return out
}

async function run(repo: string, only: number | null): Promise<void> {
  const url = `${process.env.GITHUB_SERVER_URL}/${repo}/actions/runs/${process.env.GITHUB_RUN_ID}`
  const say = (sha: string, state: string, description: string) =>
    gh(`repos/${repo}/statuses/${sha}`, '-f', `state=${state}`, '-f', `context=${CONTEXT}`, '-f', `description=${description}`, '-f', `target_url=${url}`)
  const listed = (await gh('--paginate', `repos/${repo}/pulls?state=open&base=main&per_page=100`, '--jq', '.[]|[.number,.head.sha]|@tsv')).split('\n').filter(Boolean)
  const open: Open[] = listed.map((line) => line.split('\t')).map(([number, sha]) => ({ number: Number(number), sha: sha! })).filter((one) => only === null || one.number === only)
  const trees = new Trees(HOST)
  if (open.length) trees.git(['fetch', '--quiet', 'origin', ...open.map((one) => `+refs/pull/${one.number}/head:refs/fits/${one.number}`)])
  const rows: string[] = []
  const unsaid = new Set<number>()
  let main = ''
  /* Main may move while this judges, and the run for that push may have answered first: judged again, never answered from before. */
  for (let tries = 0; tries < 5; tries += 1) {
    trees.git(['fetch', '--quiet', 'origin', '+refs/heads/main:refs/remotes/origin/main'])
    const now = trees.git(['rev-parse', 'refs/remotes/origin/main']).out.trim()
    if (now === main) break
    main = now
    rows.length = 0
    for (const one of open) {
      const problems = unfit(trees, main, one.sha)
      const { state, description } = statusOf(problems, main)
      /* One that cannot be told (GitHub keeps 1000 statuses a commit, or the head is gone) leaves the others judged. */
      await say(one.sha, state, description).then(() => unsaid.delete(one.number), (error: unknown) => {
        unsaid.add(one.number)
        console.log(`::error::#${one.number} could not be told: ${String(error)}`)
      })
      console.log(`#${one.number} ${state}: ${problems.join(' ') || 'fits'}`)
      rows.push(`| #${one.number} | ${problems.length ? '✗' : '✓'} | ${problems.join('<br>').replace(/\|/g, '\\|') || 'fits'} |`)
    }
  }
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, [`### Open pull requests merged with main ${main.slice(0, 8)}`, '', '| | | |', '|---|---|---|', ...rows, ''].join('\n'))
  if (unsaid.size) process.exitCode = 1
}

if (import.meta.main) {
  const repo = process.env.GITHUB_REPOSITORY
  if (!repo) throw new Error('GITHUB_REPOSITORY is not set: this is run by .github/workflows/fits-main.yml.')
  await run(repo, process.env.PR ? Number(process.env.PR) : null)
}
