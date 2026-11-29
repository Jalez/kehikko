import { describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { importsOf, named, ROOT, sources, type Import } from './importGraph.ts'

/**
 * Which part of this repository may import which. Types count as values do (`importGraph.ts`).
 *
 * The server and the page are two programs. The server may read the rules in `src/host/`; nothing
 * else of the page, and the page nothing of the server. Inside the page the imports go one way:
 *
 *     App.tsx, main.tsx → app/ → canvas/ → components/ → lib/
 *                                  ↘ host/ ↙ (App and app too; never components)
 */

/** The parts a file can be in; a file directly under `src/` is the page's entry. */
export function partOf(file: string): string {
  const [top, next, more] = file.split('/')
  if (top === 'server') return 'server'
  if (top !== 'src') return 'outside'
  return more === undefined ? 'src/(entry)' : `src/${next}`
}

/** What each part may import, beside itself. A part that is not here may not exist. */
const MAY: Record<string, readonly string[]> = {
  server: ['src/host'],
  'src/(entry)': ['src/app', 'src/canvas', 'src/components', 'src/host', 'src/lib'],
  'src/app': ['src/canvas', 'src/components', 'src/host', 'src/lib'],
  'src/canvas': ['src/components', 'src/host', 'src/lib'],
  'src/components': ['src/lib'],
  'src/host': [],
  'src/lib': [],
}

/** Files that are not code and belong to no part: the list of modules, the skills, what the package says. */
const DATA = /\.(json|md|css)$/

export function crossings(imports: readonly Import[]): string[] {
  return imports
    .filter(({ from, to }) => to !== null && !DATA.test(to) && partOf(from) !== partOf(to) && !MAY[partOf(from)]?.includes(partOf(to)))
    .map(({ from, to }) => `${from} → ${to}`)
}

describe('import boundaries', () => {
  const crossed = (from: string, code: string) => crossings(importsOf([from], () => code, named))

  test('each rule refuses what it is for', () => {
    const refused: [from: string, to: string][] = [
      ['src/canvas/Bar.tsx', 'server/updates.ts'],
      ['src/host/jump.ts', 'server/updates.ts'],
      ['src/app/live.ts', 'server/updates.ts'],
      ['src/App.tsx', 'server/updates.ts'],
      ['server/updates.ts', 'src/canvas/Bar.tsx'],
      ['server/mcp/door.ts', 'src/app/live.ts'],
      ['server/updates.ts', 'src/components/ui/button.tsx'],
      ['server/updates.ts', 'src/lib/utils.ts'],
      ['server/updates.ts', 'src/App.tsx'],
      ['src/host/jump.ts', 'src/canvas/Bar.tsx'],
      ['src/host/jump.ts', 'src/app/live.ts'],
      ['src/host/jump.ts', 'src/components/ui/button.tsx'],
      ['src/host/jump.ts', 'src/App.tsx'],
      ['src/components/ui/button.tsx', 'src/host/jump.ts'],
      ['src/components/ui/button.tsx', 'src/canvas/Bar.tsx'],
      ['src/components/ui/button.tsx', 'src/app/live.ts'],
      ['src/canvas/Bar.tsx', 'src/app/live.ts'],
      ['src/canvas/Bar.tsx', 'src/App.tsx'],
      ['src/app/live.ts', 'src/App.tsx'],
      ['server/updates.ts', 'test/setup.ts'],
      ['src/new/one.ts', 'src/host/jump.ts'],
    ]
    for (const [from, to] of refused) {
      const spec = `${'../'.repeat(from.split('/').length - 1)}${to}`
      for (const code of [`import { x } from '${spec}'`, `import type { X } from '${spec}'`, `export type X = import('${spec}').X`, `export * from '${spec}'`, `const x = import('${spec}')`]) {
        expect([code, crossed(from, code)]).toEqual([code, [`${from} → ${to}`]])
      }
      if (to.startsWith('src/')) expect(crossed(from, `import { x } from '@/${to.slice(4)}'`)).toEqual([`${from} → ${to}`])
    }
  })

  test('and lets through what is allowed', () => {
    expect(crossed('server/updates.ts', "import { x } from '../src/host/jump.ts'\nimport list from '../modules.json'\nimport { z } from 'zod'")).toEqual([])
    expect(crossed('src/App.tsx', "import { x } from './app/live.ts'\nimport './index.css'")).toEqual([])
    expect(crossed('src/canvas/Bar.tsx', "import { x } from '@/host/jump.ts'\nimport { y } from './Menu.tsx'")).toEqual([])
  })

  const files = [...sources('src'), ...sources('server')]
  const imports = importsOf(files)

  test('every import of ours names a file', () => {
    expect(files.length).toBeGreaterThan(400)
    expect(imports.filter(({ to }) => to !== null && !existsSync(join(ROOT, to))).map(({ from, spec }) => `${from}: ${spec}`)).toEqual([])
  })

  test('nothing under src/ and server/ crosses one', () => {
    expect(crossings(imports)).toEqual([])
  })
})
