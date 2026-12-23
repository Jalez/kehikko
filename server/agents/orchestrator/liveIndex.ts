import { LIMITS, type SpaceNode } from 'kehikot-module-protocol'

import { isLive, type Entry } from '../../../src/shared/inbox.ts'
import { keyOf as nodeKey, spaceOfPlace } from '../../../src/shared/spaces.ts'

/**
 * Every live conversation by the key of the one space it is placed in (Root's key: placed in no space), newest first,
 * once each: the Inbox's open entries of their own, each place read where its space is now, after any move
 * (`relocate`), and its own space, never a part it picked there (#672). `attached`: those the person looked at or put
 * away too, which are still there. What `Orchestration.liveIn` reads. Pure.
 */
export function liveIndexOf(entries: readonly Entry[], tree: readonly SpaceNode[] | undefined, which: 'live' | 'attached' = 'live'): Map<string, { module: string; session: string }[]> {
  const out = new Map<string, { module: string; session: string }[]>()
  const seen = new Set<string>()
  const live = [...entries].filter((entry) => (which === 'live' ? isLive(entry) : entry.closed === null) && entry.place && entry.session).sort((a, b) => b.opened - a.opened)
  for (const entry of live) {
    const key = nodeKey(spaceOfPlace(entry.place, tree) ?? [])
    const one = { module: entry.module, session: entry.session!.slice(0, LIMITS.SHOW_ID) }
    const at = `${key}\n${one.module}\n${one.session}`
    if (seen.has(at)) continue
    seen.add(at)
    const list = out.get(key)
    if (list) list.push(one)
    else out.set(key, [one])
  }
  return out
}
