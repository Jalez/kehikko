import type { NoticeOwner } from '../../src/shared/trackerNotices.ts'
import { refsHeldAt, spaceOfNamed } from '../../src/shared/spaceAddress.ts'
import { spacePathNow } from '../../src/shared/spaces.ts'
import { spaceTreeView } from '../projects/spaces.ts'
import { epicOwnRefs } from './spaceRefs.ts'

export function noticeOwners(root: string, slugs: readonly string[], partsOf: (slug: string) => readonly { id: string; refs: readonly string[] }[]): Map<string, NoticeOwner> {
  const out = new Map<string, NoticeOwner>()
  const tree = spaceTreeView(root)
  for (const slug of slugs) {
    // editEpicRef includes a part's refs in the epic's list too.
    const parts = new Map<string, string>()
    for (const part of partsOf(slug)) {
      for (const ref of part.refs) if (!parts.has(ref)) parts.set(ref, part.id)
    }
    for (const ref of new Set([...epicOwnRefs(root, slug), ...parts.keys()])) {
      if (out.has(ref)) continue
      const part = parts.get(ref)
      out.set(ref, (previous) => {
        const path = previous && spacePathNow(previous, { epic: previous[0], parts: previous.slice(1, 2) }, tree)
        const held = path && refsHeldAt(tree, path)
        if (path && held && held.epic === slug && held.parts[0] === part) return path
        const ids = part ? [part] : []
        return spaceOfNamed(tree, slug, ids)?.ids ?? [slug, ...ids]
      })
    }
  }
  return out
}
