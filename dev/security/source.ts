/**
 * Reading this host's own source, for the security checks (`dev/security-checks.ts`).
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const HOST = join(import.meta.dir, '..', '..')

/** One security check: what it holds, which deleted test it replaced, and what is wrong now (empty when it holds). */
export interface Check {
  name: string
  replaces: string
  problems(): string[]
}

/** A file of this host, by its path from the repository's root. */
export const read = (path: string): string => readFileSync(join(HOST, path), 'utf8')

/** Every `.ts`/`.tsx` file under a directory of this host, by path from the repository's root. */
export function sourcesUnder(dir: string, pattern = /\.tsx?$/): string[] {
  return readdirSync(join(HOST, dir), { recursive: true })
    .map(String)
    .filter((file) => pattern.test(file) && !file.endsWith('.d.ts') && !file.includes('node_modules'))
    .map((file) => join(dir, file))
    .sort()
}

/** Code without its comments, so a comment may name what the code must not do. */
export const withoutComments = (text: string): string => text.replace(/\/\*[\s\S]*?\*\/|(^|[^:'"`])\/\/.*$/gm, '$1')

/** The text of a function or object member from `start` to the first line that closes it at `close`. */
export function slice(text: string, start: string, close = '\n}\n'): string {
  const at = text.indexOf(start)
  if (at < 0) return ''
  const end = text.indexOf(close, at)
  return text.slice(at, end < 0 ? undefined : end)
}

/** The problems of a list of files that must not match `bad`, by file, with what matched. */
export function noneMatch(files: readonly string[], bad: RegExp, why: string): string[] {
  const out: string[] = []
  for (const file of files) {
    const hits = withoutComments(read(file)).match(new RegExp(bad.source, bad.flags.includes('g') ? bad.flags : `${bad.flags}g`))
    if (hits?.length) out.push(`${file}: ${[...new Set(hits)].join(', ')} — ${why}`)
  }
  return out
}

/** The difference between two lists, said both ways. */
export function sameList(what: string, found: readonly string[], expected: readonly string[]): string[] {
  const out: string[] = []
  const extra = found.filter((one) => !expected.includes(one))
  const missing = expected.filter((one) => !found.includes(one))
  if (extra.length) out.push(`${what}: not expected ${extra.join(', ')}`)
  if (missing.length) out.push(`${what}: expected but missing ${missing.join(', ')}`)
  return out
}
