import { readTrackerRef, type TrackerRow } from 'kehikot-module-protocol'
import { identity, rowIdentity } from './identity.ts'
import { refAt, sourceKey, type Source } from './sources.ts'

/**
 * The refs somebody asked for that a read still did not settle — no row, not said to be gone, their
 * source not failed — each as a log line saying how the read went at its source, so a ref that stays
 * "pending" read after read shows where it falls through (#407).
 */
export function unsettledLines(r: {
  refs: readonly string[]
  sources: readonly Source[]
  rows: readonly TrackerRow[]
  notFound: readonly string[]
  failed: (key: string) => boolean
  listed: (key: string) => boolean
  how: (key: string) => { since: boolean } | undefined
  askedByName: (key: string, id: string) => boolean
  by: string
}): string[] {
  const rowIds = new Set(r.rows.map(rowIdentity))
  const gone = new Set(r.notFound)
  const out: string[] = []
  for (const ref of r.refs) {
    const name = readTrackerRef(ref)
    if (!name) continue
    const found = refAt(r.sources, ref)
    if (!found) continue
    const { source } = found
    const id = identity(found.at, name.kind, name.number)
    const key = sourceKey(source)
    if (rowIds.has(id) || gone.has(id) || r.failed(key)) continue
    const how = r.how(key)
    const listing = !r.listed(key) ? 'not listed' : how ? (how.since ? 'listed what changed' : 'listed whole') : 'listing not finished'
    out.push(`tracker: ${ref} is still unread after a ${r.by} read of ${key} (${listing}; ${r.askedByName(key, id) ? 'asked by name' : 'not asked by name'})`)
  }
  return out
}
