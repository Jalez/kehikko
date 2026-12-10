import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { ROOT, sources } from './importGraph.ts'

/**
 * No source file under `src/` and `server/` grows past `LIMIT` lines, and none that already was grows
 * further. `file-size-allowlist.json` is the list of those that were, each with the lines it may not
 * exceed; it only shrinks. A file that does too many things is split by what it does (one reason to
 * change per file), not trimmed to the number: the way past a failure is to move a responsibility out.
 *
 * An entry is a ceiling. A split need not touch the allowlist: a listed file that shrank, fell under the
 * limit or is gone passes with a note, and one tidy change lowers or deletes the entries after a batch of
 * splits. Several splits landing at once then never fight over neighbouring lines of the one file.
 */
const LIMIT = 600

const ALLOWLIST = join(ROOT, 'test/file-size-allowlist.json')

/** One file over the limit when the guard came, and the lines it may not exceed. */
export interface Allowed {
  file: string
  lines: number
}

/** Lines as an editor numbers them: a last line ending in a newline is not one more. */
export function linesOf(text: string): number {
  if (text === '') return 0
  return text.split('\n').length - (text.endsWith('\n') ? 1 : 0)
}

/** The allowlist as it is written: one entry to a line, longest first, so a raised number shows as one line. */
export function allowlistText(entries: readonly Allowed[]): string {
  const sorted = [...entries].sort((a, b) => b.lines - a.lines || a.file.localeCompare(b.file))
  return `[\n${sorted.map((one) => `  ${JSON.stringify({ file: one.file, lines: one.lines })}`).join(',\n')}\n]\n`
}

/** What fails, and what may be tidied: every file held to the limit, or to its entry. */
export function judge(now: readonly Allowed[], allowed: readonly Allowed[], limit: number): { failures: string[]; notes: string[] } {
  const failures: string[] = []
  const notes: string[] = []
  const entries = new Map(allowed.map((one) => [one.file, one.lines]))
  const present = new Map(now.map((one) => [one.file, one.lines]))
  for (const { file, lines } of now) {
    const may = entries.get(file)
    if (may === undefined) {
      if (lines > limit) failures.push(`${file} has ${lines} lines; the limit is ${limit} and it is not on the allowlist. Split it by responsibility: move what it does besides its one job into files of their own. Do not add it to test/file-size-allowlist.json.`)
    } else if (lines > may) {
      failures.push(`${file} has ${lines} lines; the allowlist holds it to ${may} (the limit is ${limit}). It may not grow: move a responsibility out of it.`)
    } else if (lines <= limit) {
      notes.push(`${file} has ${lines} lines, not over the limit of ${limit} now: delete its entry`)
    } else if (lines < may) {
      notes.push(`{"file":${JSON.stringify(file)},"lines":${lines}}  (was ${may})`)
    }
  }
  for (const { file } of allowed) {
    if (!present.has(file)) notes.push(`${file} is gone: delete its entry`)
  }
  return { failures, notes }
}

describe('the judgement', () => {
  const held = (now: Allowed[], was: Allowed[]) => judge(now, was, 10)
  const at = (lines: number, file = 'src/a.ts'): Allowed => ({ file, lines })

  test('a file at the limit, or at its entry, passes', () => {
    expect(held([at(10), at(30, 'src/b.ts')], [at(30, 'src/b.ts')])).toEqual({ failures: [], notes: [] })
  })

  test('a new file over the limit fails, named, and is told to split and not to list itself', () => {
    const { failures } = held([at(11)], [])
    expect(failures).toHaveLength(1)
    for (const said of ['src/a.ts', '11 lines', 'the limit is 10', 'not on the allowlist', 'Split it', 'Do not add it']) expect(failures[0]).toContain(said)
  })

  test('a listed file that grew fails, with both numbers', () => {
    const { failures } = held([at(31)], [at(30)])
    expect(failures).toHaveLength(1)
    for (const said of ['src/a.ts', '31 lines', 'holds it to 30']) expect(failures[0]).toContain(said)
  })

  test('a listed file that shrank passes, with the line to lower its entry to', () => {
    expect(held([at(20)], [at(30)])).toEqual({ failures: [], notes: [expect.stringContaining('"lines":20')] })
  })

  test('an entry under the limit now, or for a file that is gone, passes with a note to delete it', () => {
    expect(held([at(10)], [at(30)])).toEqual({ failures: [], notes: [expect.stringContaining('delete its entry')] })
    expect(held([], [at(30)])).toEqual({ failures: [], notes: [expect.stringContaining('is gone')] })
  })

  test('an entry is a ceiling: a split that leaves the allowlist alone still holds the file to it', () => {
    expect(held([at(25)], [at(30)]).failures).toEqual([])
    expect(held([at(31)], [at(30)]).failures).toEqual([expect.stringContaining('holds it to 30')])
  })

  test('lines are counted as an editor numbers them', () => {
    expect([linesOf(''), linesOf('a'), linesOf('a\n'), linesOf('a\nb'), linesOf('a\nb\n')]).toEqual([0, 1, 1, 2, 2])
  })
})

describe('the source', () => {
  const text = readFileSync(ALLOWLIST, 'utf8')
  const allowed = JSON.parse(text) as Allowed[]

  test('the allowlist is written one entry to a line, longest first', () => {
    expect(text).toBe(allowlistText(allowed))
  })

  test('no file is over the limit but those on the allowlist, and none of those grew', () => {
    const files = [...sources('src'), ...sources('server')]
    expect(files.length).toBeGreaterThan(500)
    const now = files.map((file) => ({ file, lines: linesOf(readFileSync(join(ROOT, file), 'utf8')) }))
    const { failures, notes } = judge(now, allowed, LIMIT)
    if (notes.length) console.log(['The file-size allowlist can be tidied (test/file-size-allowlist.json):', ...notes].join('\n  '))
    if (failures.length) throw new Error(`${failures.length} file(s) over what they may hold:\n\n${failures.join('\n\n')}`)
  })
})
