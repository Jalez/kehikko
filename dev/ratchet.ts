/**
 * A list in this repository that only shrinks, held against the branch merged into: the file as it was where this
 * branch left `RATCHET_BASE` (`origin/main` when unset). `null` when the base does not have the file yet.
 */
import { join } from 'node:path'

const HOST = join(import.meta.dir, '..')

export function git(...args: string[]): string {
  const run = Bun.spawnSync(['git', ...args], { cwd: HOST })
  if (run.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr.toString().trim()}`)
  return run.stdout.toString()
}

/** The commit this branch left its base at. Throws when git cannot say: a ratchet held against nothing holds nothing. */
export const baseCommit = (): string => git('merge-base', process.env.RATCHET_BASE || 'origin/main', 'HEAD').trim()

export function listAt(commit: string, path: string): string[] | null {
  if (!git('ls-tree', '--name-only', commit, '--', path).trim()) return null
  return JSON.parse(git('show', `${commit}:${path}`)) as string[]
}

/** Prints the problems as CI annotations and answers the exit code. */
export function report(file: string, problems: readonly string[], fine: string): number {
  for (const problem of problems) console.error(process.env.CI === 'true' ? `::error file=${file}::${problem}` : `${file}: ${problem}`)
  if (!problems.length) console.log(fine)
  return problems.length ? 1 : 0
}
