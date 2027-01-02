import { keyOf } from '../../src/shared/spaces.ts'
import { listCanvases, type Canvas } from '../projects/canvases.ts'
import { SpaceKehikot } from '../projects/spaceKehikot.ts'
import { canvasConnections, readingOrder } from './canvasText.ts'
import type { Door, Sighting } from './door.ts'
import { quoted } from './words.ts'

/**
 * The recorded layout, the space's effective layout and any open layouts when the project shows that space.
 * Keep additional groups to arrangement and declared connection metadata. Live container data
 * belongs to the individual canvas read, and session doors are resolved separately.
 */
export function spaceLayoutsText(
  door: Door,
  target: Canvas,
  seen: readonly Sighting[],
  space: readonly string[],
  subjectSpace: readonly string[],
  recorded: number | undefined,
  watched: readonly number[],
): string {
  const project = target.project
  if (project === null) return ''
  const assigned = new SpaceKehikot(door.db).of(project, space)?.id
  const spaceKey = keyOf(space)
  const visible = new Set(spaceKey === keyOf(subjectSpace) ? watched : [])
  const known = new Map(seen.map((module) => [module.id, module]))
  const lines = ['', `Layouts for ${spaceKey ? `space [${spaceKey}]` : 'Root'} in this project:`]
  for (const canvas of listCanvases(door.db)) {
    if (canvas.project !== project) continue
    const roles = [
      canvas.id === recorded ? 'conversation’s recorded layout' : null,
      canvas.id === assigned ? 'space’s assigned layout' : null,
      visible.has(canvas.id) ? 'open on a page in this space' : null,
    ].filter(Boolean)
    if (!roles.length) continue
    const modules = readingOrder(canvas.placements).map(({ i }) => i).join(', ') || 'none'
    lines.push(`  kehikko ${canvas.id} ${quoted(canvas.name)} (${roles.join(', ')}) — modules: ${modules}`)
    if (canvas.id !== target.id && canvas.placements.length) lines.push(...canvasConnections(canvas, known).map((line) => `    ${line}`))
  }
  if (lines.length === 2) return ''
  lines.push('Tool access is determined by the conversation’s existing grants.')
  return lines.join('\n')
}
