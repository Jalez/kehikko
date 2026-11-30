import { describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Every file the notes for agents name under `server/`, `src/`, `test/`, `dev/` or `docs/` is here: a
 * file that moves takes its mentions with it. Only whole paths are held; a bare file name or a folder
 * is not.
 */

const ROOT = join(import.meta.dir, '..')
const FOR_AGENTS = existsSync(join(ROOT, 'for-agents')) ? readdirSync(join(ROOT, 'for-agents')).map((name) => `for-agents/${name}`) : []
const DOCS = ['CLAUDE.md', 'FOR_AGENTS.md', 'docs/README.md', ...FOR_AGENTS]

/** Paths named that are not in this repository, and why. One nobody names any more goes. */
const ELSEWHERE: Readonly<Record<string, string>> = {
  'docs/bundles.md': 'the protocol repository’s: the format of a ready-built bundle',
  'docs/building-a-module.md': 'the protocol repository’s: the guide to building a module',
  'docs/footer.md': 'the protocol repository’s: what goes in a footer',
  'docs/header.md': 'the protocol repository’s: what goes in a header',
  'docs/parts.md': 'the protocol repository’s: the parts of an epic',
}

/** The files a text names: a whole path from the repository's top, with an extension; not the tail of a longer path. */
export function pathsIn(text: string): string[] {
  const found = text.match(/(?<![\w./<>~-])(?:server|src|test|dev|docs)\/(?:[\w.-]+\/)*[\w.-]*\.(?:tsx?|mjs|js|css|json|sh|md|html|png|svg|yml|toml)\b/g)
  return [...new Set(found ?? [])].sort()
}

const said = DOCS.map((doc) => ({ doc, paths: pathsIn(readFileSync(join(ROOT, doc), 'utf8')) }))

describe('the paths the notes for agents name', () => {
  test('are read from the text as they are written', () => {
    expect(pathsIn('`server/guard.ts`, (`src/canvas/Bar.tsx`) and test/setup.ts. `dev/a.drive.mjs`; docs/README.md')).toEqual([
      'dev/a.drive.mjs', 'docs/README.md', 'server/guard.ts', 'src/canvas/Bar.tsx', 'test/setup.ts',
    ])
    expect(pathsIn('`server/`, `src/app/*`, `server.ts`, `<project>/.kehikot/server/x.json`, `host/rows.ts`, `~/src/a.ts`')).toEqual([])
    expect(said.find(({ doc }) => doc === 'CLAUDE.md')!.paths.length).toBeGreaterThan(150)
  })

  test('are all here', () => {
    const missing = said.flatMap(({ doc, paths }) => paths.filter((path) => !(path in ELSEWHERE) && !existsSync(join(ROOT, path))).map((path) => `${doc}: ${path}`))
    expect(missing).toEqual([])
  })

  test('and each exception is still named, and still not here', () => {
    const named = new Set(said.flatMap(({ paths }) => paths))
    expect(Object.keys(ELSEWHERE).filter((path) => !named.has(path) || existsSync(join(ROOT, path)))).toEqual([])
  })
})
