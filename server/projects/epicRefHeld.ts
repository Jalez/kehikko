import { readFileSync } from 'node:fs'

import { epicFile } from '../base/hostData.ts'

const SLUG = /^[a-z0-9][a-z0-9-]{0,79}$/

/**
 * Whether an epic holds `ref` as one of its own adopted refs (`refs`, the field `editEpicRef` writes), and in which of its
 * parts (`partRefs`): what a batch move takes out and its Undo puts back (`server/inbox/batches.ts`). Null when it does
 * not hold it so (a plan may still name it), or the file cannot be read.
 */
export function epicRefHeld(root: string | null | undefined, slug: string, ref: string): { parts: string[] } | null {
  if (!root || !SLUG.test(slug)) return null
  let own: unknown
  try {
    own = JSON.parse(readFileSync(epicFile(root, slug), 'utf8'))
  } catch {
    return null
  }
  if (!own || typeof own !== 'object' || Array.isArray(own)) return null
  const { refs, partRefs } = own as { refs?: unknown; partRefs?: unknown }
  if (!Array.isArray(refs) || !refs.includes(ref)) return null
  const parts: string[] = []
  if (partRefs && typeof partRefs === 'object' && !Array.isArray(partRefs)) {
    for (const [id, list] of Object.entries(partRefs as Record<string, unknown>)) if (Array.isArray(list) && list.includes(ref)) parts.push(id)
  }
  return { parts }
}
