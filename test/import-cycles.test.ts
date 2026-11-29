import { describe, expect, test } from 'bun:test'

import { cyclesOf, graphOf, importsOf, named, sources } from './importGraph.ts'

/**
 * No import cycles under `src/` and `server/`: two files that import each other (or a ring of
 * them) load in an order that depends on who was imported first, and a value read at load time is
 * `undefined` for one of them. Each cycle the audit found was broken at a seam — a helper both sides
 * needed moved into a file of its own (`host/settingsClient.ts`, `host/dialogs.ts`,
 * `canvas/LayoutPreview.tsx`, `server/base/quietEnv.ts`, `server/base/trafficContext.ts`,
 * `server/base/processTable.ts`) — and this keeps them from coming back.
 *
 * Type imports count, and so do dynamic ones. Neither is part of the load order, but a ring of them
 * is still files that can only be read, moved or tested together, and one `type` taken off is a ring
 * that loads. The shapes both sides needed have files of their own too (`canvas/containerProps.ts`,
 * `server/modules/updatePlaces.ts`, `server/trackers/stored.ts`).
 */

describe('import cycles', () => {
  const ringsIn = (files: Record<string, string>) => cyclesOf(graphOf(importsOf(Object.keys(files), (file) => files[file]!, named)))

  test('the walk finds a ring of values', () => {
    expect(
      ringsIn({
        'src/a.ts': "import { b } from './b.ts'\nexport const a = b",
        'src/b.ts': "import { c } from '@/c.ts'\nexport const b = c",
        'src/c.ts': "import { a } from './a.ts'\nexport const c = () => a",
        'src/d.ts': "import { a } from './a.ts'\nexport const d = a",
      }),
    ).toEqual([['src/a.ts', 'src/b.ts', 'src/c.ts']])
  })

  test('a ring of types is one, however the type is named', () => {
    const back = [
      "import type { A } from './a.ts'\nexport type B = A",
      "import { type A } from './a.ts'\nexport type B = A",
      "export type B = import('./a.ts').A",
      "export type { A as B } from './a.ts'",
      "export * from './a.ts'",
      "export const b = () => import('./a.ts')",
      "export const b = () => require('./a.ts')",
    ]
    for (const b of back) expect(ringsIn({ 'src/a.ts': "import type { B } from './b.ts'\nexport type A = B | 1", 'src/b.ts': b })).toEqual([['src/a.ts', 'src/b.ts']])
  })

  test('a file that imports itself is one', () => {
    expect(ringsIn({ 'src/a.ts': "import type { A } from './a.ts'\nexport type A = 1" })).toEqual([['src/a.ts']])
  })

  test('there are none under src/ and server/', () => {
    const files = [...sources('src'), ...sources('server')]
    expect(files.length).toBeGreaterThan(100)
    expect(cyclesOf(graphOf(importsOf(files))).map((ring) => ring.join(' ↔ '))).toEqual([])
  })
})
