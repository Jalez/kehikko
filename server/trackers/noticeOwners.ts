import { refsHeldAt, spaceOfNamed } from '../../src/shared/spaceAddress.ts'
import { spacePathNow } from '../../src/shared/spaces.ts'
import { spaceStore } from '../base/spaceStore.ts'
import { epicsIn, listEpics, readParts } from '../projects/holdings.ts'
import { spaceTreeView } from '../projects/spaces.ts'
import { epicOwnRefs } from './spaceRefs.ts'

/** A deep adoption shares a storage key with its enclosing part. Keep its exact path
 * as long as that space still holds this ref. Older records know only the key. */
export type NoticeOwner = (previous?: string[]) => string[]

export function epicsByRef(root: string): Map<string, NoticeOwner> {
  return new Map(spaceStore.derive(root, 'the owner of each tracker notice', () => {
    const out = new Map<string, NoticeOwner>()
    const dir = epicsIn(root)
    if (!dir) return out
    const tree = spaceTreeView(root)
    for (const { slug } of listEpics(dir)) {
      // editEpicRef includes a part's refs in the epic's list too.
      const parts = new Map<string, string>()
      for (const part of readParts(root, slug) ?? []) {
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
  }))
}
