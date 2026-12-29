import { isDismissable, isDismissed, rowKey, type Entry } from '../shared/inbox.ts'

/** The keys of those a dismissal puts away now: not what it may not, and not what was away already. */
export function dismissing(entries: readonly Entry[], current: readonly Entry[], keys: readonly { module: string; id: string }[]) {
  const wanted = new Set(keys.map(rowKey))
  const latest = new Map(current.map(one => [rowKey(one), one]))
  return entries
    .filter((one) => wanted.has(rowKey(one)) && isDismissable(one) && !isDismissed(one))
    .filter(one => {
      const now = latest.get(rowKey(one))
      return now && now.entered === one.entered && now.state === one.state && now.session === one.session
    })
    .map(({ module, id, entered, state, session }) => ({ module, id, entered, state, session: session ?? null }))
}
