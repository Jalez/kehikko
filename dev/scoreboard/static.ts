/**
 * The scoreboard's numbers that are read from the checkout itself, the same on every machine: what the budgets of
 * source `static` hold (`dev/scoreboard/budgets.json`, judged by `budgets.mjs static`).
 *
 *     bun dev/scoreboard/static.ts [--out file.json]
 *
 * - **File sizes**: the bytes of every file git tracks that is over the limit (`files`), and how many (`largeFiles`).
 *   Lock files, test fixtures, pictures and fonts are data, not text anybody reads, and are left out.
 * - **Duplicates**: lines of code that are in a copy (`duplicateLines`) — every run of `WINDOW` lines that are the same,
 *   after trimming, somewhere else in `server/`, `src/` or `dev/` (tests left out). Blank lines, comments, imports and
 *   lone brackets are not counted and do not break a run.
 * - **UI invariant violations**: the entries of `test/ui/allowlist.json`, the violations allowed (`uiAllowed`).
 * - **Tokens sent to agents**: the host door's tool list and instructions every agent session is given
 *   (`test/fixtures/mcp-tool-list.json`, byte for byte what `tools/list` answers, held to the door by `dev/check-door-list.ts`) at four bytes a token
 *   (`doorTokens`); and Root's context an hour the host's wakes cost, the recorded day of 2026-12-14 replayed through
 *   today's rules (`wakeReplay.ts`), at the 100x baseline's tokens a wake (`wakeTokensPerHour`); and the text those
 *   wakes put into a parent's conversation in a reference hour of sub-space events, sent by the watcher itself
 *   (`wakeLoad.ts`, `wakeLoadTokensPerHour`).
 * - The turns a conversation is started on only to be told what it read already, on the sequence of Jalez/kehikko#1066
 *   (`reportWakes.ts`, `redundantReportWakes`).
 * - **GitHub**: the GraphQL points an idle hour with three projects costs the person (`githubReplay.ts`,
 *   `githubPointsPerHour`).
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// @ts-expect-error a plain .mjs script, no types
import { loadBudgets } from './budgets.mjs'
import { githubHour } from './githubReplay.ts'
import { reportWakes } from './reportWakes.ts'
import { wakeLoad } from './wakeLoad.ts'
import { AFTER, DAY_LOGS, TOKENS_A_WAKE, logOf, wakesAnHour } from './wakeReplay.ts'

const HOST = join(import.meta.dir, '..', '..')
export const WINDOW = 8
const CODE = /\.(ts|tsx|mjs|js|cjs)$/
const DATA = [/(^|\/)bun\.lock$/, /^test\/fixtures\//, /(^|\/)package-lock\.json$/, /\.(png|jpe?g|gif|webp|ico|icns|woff2?|ttf)$/i]

const tracked = (): string[] => execFileSync('git', ['ls-files', '-z'], { cwd: HOST, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\0').filter(Boolean)

/** Files over the limit, by path, in bytes. */
export function largeFiles(paths: readonly string[], limitBytes: number, size: (path: string) => number): Record<string, number> {
  const out: Record<string, number> = {}
  for (const path of paths) {
    if (DATA.some((one) => one.test(path))) continue
    const bytes = size(path)
    if (bytes > limitBytes) out[path] = bytes
  }
  return out
}

/** A line as it is compared: trimmed and its spaces folded; null when it is not counted (blank, comment, import, bracket). */
export function significant(line: string): string | null {
  const text = line.trim().replace(/\s+/g, ' ')
  if (text.length < 4) return null
  if (/^(\/\/|\/\*|\*|\*\/)/.test(text)) return null
  if (/^(import|export \* from|export \{[^}]*\} from)\b/.test(text)) return null
  if (/^[\])};,]+$/.test(text)) return null
  return text
}

/** Lines that are in a copy: each line of every run of `window` significant lines that is found in more than one place. */
export function duplicateLines(files: ReadonlyMap<string, string>, window = WINDOW): { lines: number; byFile: Record<string, number> } {
  const kept = new Map<string, string[]>()
  for (const [path, text] of files) kept.set(path, text.split('\n').map(significant).filter((one): one is string => one !== null))
  const seen = new Map<string, { path: string; at: number }[]>()
  for (const [path, lines] of kept) {
    for (let at = 0; at + window <= lines.length; at += 1) {
      const key = lines.slice(at, at + window).join('\n')
      const where = seen.get(key)
      if (where) where.push({ path, at })
      else seen.set(key, [{ path, at }])
    }
  }
  const copied = new Map<string, Set<number>>()
  for (const where of seen.values()) {
    if (where.length < 2) continue
    for (const { path, at } of where) {
      const set = copied.get(path) ?? new Set<number>()
      for (let n = at; n < at + window; n += 1) set.add(n)
      copied.set(path, set)
    }
  }
  const counts: [string, number][] = [...copied].map(([path, set]) => [path, set.size])
  counts.sort((a, b) => b[1] - a[1])
  return { lines: counts.reduce((sum, [, one]) => sum + one, 0), byFile: Object.fromEntries(counts) }
}

/** Every static reading of this checkout. */
export async function measure() {
  const budgets = loadBudgets()
  const paths = tracked()
  const files = largeFiles(paths, budgets.fileLimitKb * 1024, (path) => {
    try {
      return statSync(join(HOST, path)).size
    } catch {
      return 0
    }
  })
  const code = new Map<string, string>()
  for (const path of paths) {
    if (!CODE.test(path) || !/^(server|src|dev)\//.test(path) || /\.test\.[jt]sx?$/.test(path)) continue
    try {
      code.set(path, readFileSync(join(HOST, path), 'utf8'))
    } catch {}
  }
  const copies = duplicateLines(code)
  const allow = JSON.parse(readFileSync(join(HOST, 'test/ui/allowlist.json'), 'utf8')) as { allowed: unknown[] }
  const door = readFileSync(join(HOST, 'test/fixtures/mcp-tool-list.json'))
  const day = DAY_LOGS.map((name) => wakesAnHour(logOf(name), AFTER))
  const wakes = day.reduce((sum, one) => sum + one.wakes, 0)
  const hours = day.reduce((sum, one) => sum + one.hours, 0)
  return {
    files,
    largeFiles: Object.keys(files).length,
    duplicateLines: copies.lines,
    duplicateTop: Object.fromEntries(Object.entries(copies.byFile).slice(0, 15)),
    uiAllowed: allow.allowed.length,
    doorTokens: Math.ceil(door.byteLength / 4),
    wakesPerHour: wakes / hours,
    wakeTokensPerHour: Math.round((wakes / hours) * TOKENS_A_WAKE),
    githubPointsPerHour: (await githubHour()).points,
    wakeLoadTokensPerHour: (await wakeLoad()).tokens,
    redundantReportWakes: (await reportWakes()).length,
  }
}

if (import.meta.main) {
  const at = process.argv.indexOf('--out')
  const measured = await measure()
  const text = `${JSON.stringify(measured, null, 2)}\n`
  if (at >= 0) writeFileSync(process.argv[at + 1]!, text)
  else process.stdout.write(text)
}
