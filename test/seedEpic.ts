import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { newEpicFile } from '../server/base/hostData.ts'

/**
 * Write an epic's record by hand, as a test sets one up, wherever the project keeps epics now: `epics/<slug>.json` in
 * the layout from before the tree, or `epic.json` in its own space's folder on the tree (protocol 2.136.0). The path.
 */
export function seedEpic(root: string, slug: string, body: Record<string, unknown> | string): string {
  const title = typeof body === 'string' ? slug : String(body.title ?? slug)
  const file = newEpicFile(root, slug, title)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body))
  return file
}
