import { LIMITS, type FilterChoice } from 'kehikot-module-protocol'
import { STORED_GROUPS } from '../../src/shared/filters.ts'

/**
 * A container's filter choice, read back out of its column.
 *
 * The same shape of function as `refsFrom` (`canvasSubject.ts`) and for the same reason: the
 * column is JSON this host wrote, so in practice it parses, and a database on
 * somebody's own disk can still be hand-edited, restored from an older version,
 * or corrupted. Nothing chosen is a state the whole design already handles —
 * every group falls back to whatever the module says its resting option is — so
 * a column that will not read costs a person their filter and never a canvas.
 */
export function filtersFrom(raw: string | null): FilterChoice {
  if (!raw) return {}
  try {
    const parsed: unknown = JSON.parse(raw)
    return filtersIn(parsed)
  } catch {
    return {}
  }
}

/**
 * A filter choice, bounded before it is written.
 *
 * Every string here was invented by a framed module and passed through a page,
 * and the host has never known what any of it means. `LIMITS.FILTER_ID` and
 * `LIMITS.FILTER_GROUPS` are the protocol's own numbers, applied here as well
 * as at the wire because this is also what a hand-edited column goes through on
 * the way back out.
 *
 * ## Which bound holds which half
 *
 * A key is a group id and always a `FILTER_ID`. A string VALUE is held to
 * `FILTER_TEXT`, because this function cannot tell a text group's query from a
 * choice group's option id — the offer that would say which is the page's, not
 * this table's — and the wider bound is the only one that does not throw away
 * what somebody typed. It used to be `FILTER_ID` here too, and a search longer
 * than sixty-four characters worked on screen and was gone after a reload. An
 * over-long option id that gets through is dropped by the page reconciling it
 * against the live offer, which is where that was always decided.
 *
 * A LIST value is a `toggles` group's set, and every item in it is an option id,
 * so each is held to `FILTER_ID`. A list with a bad item is dropped whole rather
 * than trimmed: a set with one id quietly taken out is a set nobody chose. An
 * empty list is the group at rest, and rest is stored as nothing.
 *
 * `Object.hasOwn` rather than `in`, and the three reserved names refused
 * outright: a record is a plain object, and `__proto__` as a key does not store
 * anything — it re-parents the object. The protocol refuses these ids at the
 * wire; this is the second half of the same defence, at the other door, because
 * a value in this column did not necessarily come through that one.
 */
export function filtersIn(value: unknown): FilterChoice {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
  const kept: FilterChoice = {}
  let count = 0
  for (const group of Object.keys(value as Record<string, unknown>)) {
    /* More than the wire's four: the room is for groups not on offer now. */
    if (count >= STORED_GROUPS) break
    if (RESERVED_FILTER_IDS.has(group)) continue
    if (!group || group.length > LIMITS.FILTER_ID) continue
    const chosen = (value as Record<string, unknown>)[group]
    if (typeof chosen === 'string') {
      if (!chosen || chosen.length > LIMITS.FILTER_TEXT) continue
      kept[group] = chosen
    } else if (Array.isArray(chosen)) {
      const ids = togglesIn(chosen)
      if (!ids) continue
      kept[group] = ids
    } else {
      continue
    }
    count += 1
  }
  return kept
}

const RESERVED_FILTER_IDS = new Set(['__proto__', 'constructor', 'prototype'])

/** A toggles set as stored, or null when it is empty or any item is not an option id. */
function togglesIn(list: readonly unknown[]): string[] | null {
  if (!list.length || list.length > LIMITS.FILTER_OPTIONS) return null
  const seen = new Set<string>()
  for (const id of list) {
    if (typeof id !== 'string' || !id || id.length > LIMITS.FILTER_ID) return null
    if (RESERVED_FILTER_IDS.has(id) || seen.has(id)) return null
    seen.add(id)
  }
  return [...seen]
}
