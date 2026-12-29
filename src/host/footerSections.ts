import { moveBeside } from '@/shared/moveBeside.ts'
import { z } from 'zod'

export type FooterItem = { id: number; key?: string; name: string }
export const itemKey = (item: FooterItem) => item.key ? 'key:' + item.key : 'id:' + item.id
export const storageKey = (project: number) => 'kehikot.footer.v1.' + project
const schema = z.object({
  enabled: z.boolean(),
  order: z.array(z.string()).optional(),
  names: z.array(z.string().trim().min(1).max(48)),
  membership: z.record(z.string(), z.string()),
})
export type Sections = z.infer<typeof schema>

export function available(names: string[], name: string) {
  return !!name.trim() && !['Ungrouped', ...names].some(other => other.toLowerCase() === name.trim().toLowerCase())
}

export function readSections(raw: string | null): Sections {
  if (raw) {
    try {
      const value = schema.parse(JSON.parse(raw))
      if (value.names.every((name, i) => available(value.names.slice(0, i), name))) return value
    } catch { /* An unreadable preference leaves the original reel usable. */ }
  }
  return { enabled: false, names: [], membership: {} }
}

export function changeName(state: Sections, old: string, next: string | null): Sections {
  const names = state.names.flatMap(name => name !== old ? [name] : next ? [next] : [])
  const membership = { ...state.membership }
  for (const [key, name] of Object.entries(membership)) {
    if (name !== old) continue
    if (next) membership[key] = next
    else delete membership[key]
  }
  return { ...state, names, membership }
}

export function footerRows<T extends FooterItem>(state: Sections, order: T[]) {
  if (!state.enabled || !state.names.length) return []
  const groups = new Map([...state.names, 'Ungrouped'].map(name => [name, [] as T[]]))
  for (const item of order) {
    const group = groups.get(state.membership[itemKey(item)] ?? '') ?? groups.get('Ungrouped')!
    group.push(item)
  }
  return Array.from(groups, ([name, items]) => ({ name, items })).filter(row => row.items.length)
}

/** Move to the same position in the next row, clamping in shorter rows. */
export function verticalTarget(rows: { items: FooterItem[] }[], id: number | null, by: -1 | 1) {
  const at = rows.findIndex(row => row.items.some(item => item.id === id))
  const next = rows[at + by]?.items
  if (at < 0 || !next) return
  const column = rows[at]!.items.findIndex(item => item.id === id)
  return next[Math.min(column, next.length - 1)]?.id
}

export function manualOrder<T extends FooterItem>(state: Sections, seed: readonly T[]) {
  const remaining = new Map(seed.map(item => [itemKey(item), item]))
  const items: T[] = []
  for (const key of state.order ?? []) {
    const item = remaining.get(key)
    if (item) items.push(item)
    remaining.delete(key)
  }
  return items.concat([...remaining.values()])
}

export function positionItem(state: Sections, items: FooterItem[], source: FooterItem, target: FooterItem, after: boolean) {
  const key = itemKey(source)
  const membership = { ...state.membership }
  if (state.enabled && state.names.length) {
    const section = membership[itemKey(target)]
    if (section && state.names.includes(section)) membership[key] = section
    else delete membership[key]
  }
  return { ...state, membership, order: moveBeside(items.map(itemKey), key, itemKey(target), after) }
}
