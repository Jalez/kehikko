import type { SpaceEdit } from './spaces.ts'
import { PARENT_OPS, parentEditIn } from './spaceParents.ts'

/** The edit in a request body or a tool's arguments that names exactly one, or null. Pure: read off the body, nothing more. */
export function spaceEditIn(raw: unknown): SpaceEdit | null {
  if (!raw || typeof raw !== 'object') return null
  const said = raw as Record<string, unknown>
  const named = ['create', 'rename', 'move', 'remove', ...PARENT_OPS].filter((key) => said[key] !== undefined && said[key] !== null)
  if (named.length !== 1) return null
  if ((PARENT_OPS as readonly string[]).includes(named[0]!)) return parentEditIn(said, named[0]!)
  const body = said[named[0]!]
  if (!body || typeof body !== 'object') return null
  const ids = (value: unknown): string[] | null =>
    Array.isArray(value) && value.every((one) => typeof one === 'string') ? (value as string[]) : null
  const b = body as Record<string, unknown>
  const after = b.after === null ? null : typeof b.after === 'string' ? b.after : undefined
  switch (named[0]) {
    case 'create': {
      const parent = b.parent === undefined ? [] : ids(b.parent)
      const summary = typeof b.summary === 'string' ? b.summary : undefined
      return parent ? { create: { parent, name: String(b.name ?? ''), id: typeof b.id === 'string' ? b.id : undefined, after, ...(summary !== undefined ? { summary } : {}) } } : null
    }
    case 'rename': {
      const path = ids(b.path)
      return path?.length ? { rename: { path, name: String(b.name ?? '') } } : null
    }
    case 'move': {
      const path = ids(b.path)
      const parent = b.parent === undefined ? undefined : ids(b.parent)
      return path?.length && parent !== null ? { move: { path, after, parent: parent ?? undefined } } : null
    }
    default: {
      const path = ids(b.path)
      return path?.length ? { remove: { path, confirm: b.confirm === true } } : null
    }
  }
}
