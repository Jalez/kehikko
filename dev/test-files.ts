/**
 * `bun run check:test-files`: a new test is a scenario (`behaviour/features/*.feature`), not a new test file.
 *
 * `test/test-files.json` lists the test files there were when the rule came, and only shrinks: a test file not on it
 * fails, and so does an entry whose file is gone, or whose file the branch merged into does not have. A file git sees
 * as renamed takes its entry with it. (A file that reached that branch unlisted, merged beside this rule, is added.)
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { baseCommit, git, report } from './ratchet.ts'

const HOST = join(import.meta.dir, '..')
const LIST = 'test/test-files.json'

/** The files `bun test` picks up by name, in a `git … -z` listing. */
export const testFiles = (listing: string): string[] => [...new Set(listing.split('\0').filter((file) => /[._](test|spec)\.[cm]?[jt]sx?$/.test(file)))]

/** `renamed` is the new name of each file git sees as renamed, with its old one. */
export function problemsOf(files: readonly string[], list: readonly string[], onBase: ReadonlySet<string>, renamed: ReadonlyMap<string, string>): string[] {
  const said: string[] = []
  const here = new Set(files)
  const listed = new Set(list)
  const before = (file: string) => onBase.has(file) || onBase.has(renamed.get(file) ?? '')
  for (const file of files) {
    if (listed.has(file)) continue
    said.push(before(file) ? `${file} is not on the list: add it.` : `${file} is a new test file. Write it as a scenario in behaviour/features/ instead: docs/use-cases.md says how.`)
  }
  for (const file of listed) {
    if (!here.has(file)) said.push(`${file} is gone: take it off the list.`)
    else if (!before(file)) said.push(`${file} was added to the list, which only shrinks.`)
  }
  if (list.length !== listed.size) said.push('An entry is there twice.')
  return said
}

if (import.meta.main) {
  const files = testFiles(git('ls-files', '-z', '--cached', '--others', '--exclude-standard')).filter((file) => existsSync(join(HOST, file)))
  const list = JSON.parse(readFileSync(join(HOST, LIST), 'utf8')) as string[]
  const base = baseCommit()
  const renamed = new Map<string, string>()
  const moves = git('diff', '-M', '--diff-filter=R', '--name-status', '-z', base).split('\0')
  for (let at = 0; at + 2 < moves.length; at += 3) renamed.set(moves[at + 2]!, moves[at + 1]!)
  const problems = problemsOf(files, list, new Set(testFiles(git('ls-tree', '-r', '-z', '--name-only', base))), renamed)
  process.exit(report(LIST, problems, `${LIST}: ${list.length} test files, none new.`))
}
