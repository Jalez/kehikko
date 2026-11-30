import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'

/*
 * "Next that needs me" is written in one place, `nextChordSaid` (`src/shared/agentSettings.ts`), so every
 * text the host shows writes it as this computer does. Comments may spell it; a string may not.
 */

const ROOT = join(import.meta.dir, '..')

test('no text of the host writes the chord itself', () => {
  const found: string[] = []
  for (const dir of ['src', 'server']) {
    for (const name of readdirSync(join(ROOT, dir), { recursive: true }) as string[]) {
      if (!/\.tsx?$/.test(name)) continue
      const file = join(dir, name)
      const source = ts.createSourceFile(file, readFileSync(join(ROOT, file), 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
      const visit = (node: ts.Node) => {
        if ((ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node) || ts.isJsxText(node)) && /Alt\+Shift\+N|⌥⇧N/.test(node.text)) found.push(file)
        ts.forEachChild(node, visit)
      }
      visit(source)
    }
  }
  expect(found).toEqual(['src/shared/agentSettings.ts', 'src/shared/agentSettings.ts'])
})
