import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import ts from 'typescript'

import { importsOf, named, ROOT, sources, type Import } from './importGraph.ts'

/**
 * Which part of this repository may import which. Types count as values do (`importGraph.ts`).
 *
 * The server and the page are two programs, and `src/shared/` is what both are written from: the
 * shapes they send each other and the rules both decide by. The server reads nothing else of `src/`,
 * and the page nothing of the server. `shared/` reads nothing of either: no React, no document, no
 * request to the host — the page's half of a subject is its own file (`host/projectsClient.ts` beside
 * `shared/projects.ts`). Inside the page the imports go one way:
 *
 *     App.tsx, main.tsx → app/ → canvas/ → components/ → lib/
 *                                  ↘ host/ → shared/ (and every part above reads shared/; never components)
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
  server: ['src/shared'],
  'src/(entry)': ['src/app', 'src/canvas', 'src/components', 'src/host', 'src/lib', 'src/shared'],
  'src/app': ['src/canvas', 'src/components', 'src/host', 'src/lib', 'src/shared'],
  'src/canvas': ['src/components', 'src/host', 'src/lib', 'src/shared'],
  'src/components': ['src/lib'],
  'src/host': ['src/shared'],
  'src/shared': [],
  'src/lib': [],
}

/** The packages the shared rules may read. `react-grid-layout/build/utils` is the grid's own arithmetic, which both sides must agree on. */
const SHARED_PACKAGES = [/^kehikot-module-protocol(\/|$)/, /^zod$/, /^react-grid-layout\/build\/utils$/]

/** What only a page has. A name the file declares itself (a parameter called `document`) is not one. */
const PAGE_ONLY = new Set(['window', 'document', 'navigator', 'localStorage', 'sessionStorage', 'history', 'fetch', 'EventSource', 'BroadcastChannel', 'XMLHttpRequest', 'Audio', 'matchMedia', 'requestAnimationFrame', 'getComputedStyle', 'Window', 'Document', 'Element', 'HTMLElement', 'CustomEvent', 'KeyboardEvent', 'PointerEvent', 'MouseEvent', 'MessageEvent', 'EventTarget', 'MutationObserver', 'ResizeObserver', 'Event'])

export function pageOnlyNames(file: string, text: string): string[] {
  const said: string[] = []
  const own = new Set<string>()
  const uses: string[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node)) {
      const at = node.parent
      const declares = (ts.isParameter(at) || ts.isVariableDeclaration(at) || ts.isBindingElement(at) || ts.isFunctionDeclaration(at) || ts.isInterfaceDeclaration(at) || ts.isTypeAliasDeclaration(at) || ts.isImportSpecifier(at) || ts.isTypeParameterDeclaration(at)) && at.name === node
      const member =
        (ts.isPropertyAccessExpression(at) && at.name === node) ||
        ((ts.isPropertyAssignment(at) || ts.isPropertySignature(at) || ts.isMethodSignature(at) || ts.isMethodDeclaration(at) || ts.isPropertyDeclaration(at)) && at.name === node) ||
        (ts.isBindingElement(at) && at.propertyName === node) ||
        (ts.isJsxAttribute(at) && at.name === node)
      if (declares) own.add(node.text)
      else if (!member && PAGE_ONLY.has(node.text)) uses.push(node.text)
    }
    ts.forEachChild(node, visit)
  }
  visit(ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS))
  for (const name of new Set(uses)) if (!own.has(name)) said.push(`${file}: ${name}`)
  return said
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
      ['server/updates.ts', 'src/host/jump.ts'],
      ['server/mcp/door.ts', 'src/host/projectsClient.ts'],
      ['src/shared/jump.ts', 'src/host/jump.ts'],
      ['src/shared/jump.ts', 'src/canvas/Bar.tsx'],
      ['src/shared/jump.ts', 'src/app/live.ts'],
      ['src/shared/jump.ts', 'src/components/ui/button.tsx'],
      ['src/shared/jump.ts', 'src/lib/utils.ts'],
      ['src/shared/jump.ts', 'src/App.tsx'],
      ['src/shared/jump.ts', 'server/updates.ts'],
      ['src/components/ui/button.tsx', 'src/shared/jump.ts'],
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
    expect(crossed('server/updates.ts', "import { x } from '../src/shared/jump.ts'\nimport list from '../modules.json'\nimport { z } from 'zod'")).toEqual([])
    expect(crossed('src/App.tsx', "import { x } from './app/live.ts'\nimport './index.css'")).toEqual([])
    expect(crossed('src/canvas/Bar.tsx', "import { x } from '@/host/jump.ts'\nimport { z } from '@/shared/jump.ts'\nimport { y } from './Menu.tsx'")).toEqual([])
    expect(crossed('src/host/jump.ts', "import { x } from '../shared/jump.ts'")).toEqual([])
  })

  const files = [...sources('src'), ...sources('server')]
  const imports = importsOf(files)

  test('every import of ours names a file', () => {
    expect(files.length).toBeGreaterThan(400)
    expect(imports.filter(({ to }) => to !== null && !existsSync(join(ROOT, to))).map(({ from, spec }) => `${from}: ${spec}`)).toEqual([])
  })

  test('src/shared/ reads no package of the page’s, and nothing only a page has', () => {
    const shared = sources('src/shared')
    expect(shared.length).toBeGreaterThan(50)
    expect(shared.filter((file) => file.endsWith('.tsx'))).toEqual([])
    const packages = (list: readonly Import[]) => list.filter(({ to, spec }) => to === null && !SHARED_PACKAGES.some((may) => may.test(spec))).map(({ from, spec }) => `${from}: ${spec}`)
    expect(packages(importsOf(['src/shared/x.ts'], () => "import { useState } from 'react'\nimport { z } from 'zod'\nimport Grid from 'react-grid-layout'", named))).toEqual(['src/shared/x.ts: react', 'src/shared/x.ts: react-grid-layout'])
    expect(packages(imports.filter(({ from }) => shared.includes(from)))).toEqual([])
    expect(pageOnlyNames('x.ts', "const a = () => fetch('/host/x')\nwindow.open()\nexport type B = Pick<KeyboardEvent, 'key'>")).toEqual(['x.ts: fetch', 'x.ts: window', 'x.ts: KeyboardEvent'])
    expect(pageOnlyNames('x.ts', "const a = (document: string, o: { window: 1 }) => document + o.window\nconst b = { fetch: a }")).toEqual([])
    expect(shared.flatMap((file) => pageOnlyNames(file, readFileSync(join(ROOT, file), 'utf8')))).toEqual([])
  })

  test('nothing under src/ and server/ crosses one', () => {
    expect(crossings(imports)).toEqual([])
  })
})
