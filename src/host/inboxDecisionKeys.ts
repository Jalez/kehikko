import type { Entry } from '../shared/inboxEntry.ts'

// The module's answer API accepts an item key, so put the displayed revision in that key.
export function shownId(entry: Entry): string {
  return entry.question?.trackerTargets ? `${entry.id}:${entry.entered}` : entry.id
}

type Key = Pick<Entry, 'module' | 'id'>

export function inboxActKeys(keys: Key[] | undefined, act: unknown, find: (key: Key) => Entry | null) {
  return keys?.flatMap((key) => {
    if (!key.id.startsWith('tracker-decision:') || act === 'forget') return [key]
    const entry = find(key)
    return entry ? [{ module: entry.module, id: entry.id }] : []
  })
}

/** A conversation's key as a page is given it: short, of plain characters, the same for the same conversation. */
export function threadKey(thread: string): string {
  let a = 0x811c9dc5
  let b = 0x01000193
  for (let i = 0; i < thread.length; i += 1) {
    const code = thread.charCodeAt(i)
    a = Math.imul(a ^ code, 0x01000193) >>> 0
    b = Math.imul(b ^ code, 0x5bd1e995) >>> 0
  }
  return `c${a.toString(36)}${b.toString(36)}`
}
