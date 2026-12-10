import { LIMITS, type SpaceNode } from 'kehikot-module-protocol'

import { isLive, type Entry } from '../../../src/shared/inbox.ts'
import { keyOf as nodeKey, spacesOfPlace } from '../../../src/shared/spaces.ts'

/**
 * Every live conversation by the key of each space it is placed in (Root's key: placed in no space), newest first, once
 * each: the Inbox's open entries of their own, each place read where its space is now, after any move (`relocate`).
 * What `Orchestration.liveIn` reads. Pure.
 */
export function liveIndexOf(entries: readonly Entry[], tree: readonly SpaceNode[] | undefined): Map<string, { module: string; session: string }[]> {
  const out = new Map<string, { module: string; session: string }[]>()
  const seen = new Set<string>()
  const live = [...entries].filter((entry) => isLive(entry) && entry.session).sort((a, b) => b.opened - a.opened)
  for (const entry of live) {
    const spaces = spacesOfPlace(entry.place, tree)
    const keys = new Set(spaces.length ? spaces.map((ids) => nodeKey(ids)) : [nodeKey([])])
    const one = { module: entry.module, session: entry.session!.slice(0, LIMITS.SHOW_ID) }
    for (const key of keys) {
      const at = `${key}\n${one.module}\n${one.session}`
      if (seen.has(at)) continue
      seen.add(at)
      const list = out.get(key)
      if (list) list.push(one)
      else out.set(key, [one])
    }
  }
  return out
}
