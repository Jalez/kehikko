/**
 * What one look of the sub-spaces watch reads, read once however many parents of that look ask (`watch.ts`
 * `#lookNow`): a parent's tree holds its sub-parents' runs, so the same conversation is in several parents' rows.
 * Each asked its module again (#548: one Inbox report made 14 `facts` asks of four conversations). Lives as long as
 * the look; nothing outlives it.
 */
export function readOnce<T extends Promise<unknown>>(reads: Map<string, Promise<unknown>> | undefined, key: string, read: () => T): T {
  if (!reads) return read()
  let held = reads.get(key) as T | undefined
  if (!held) reads.set(key, (held = read()))
  return held
}
