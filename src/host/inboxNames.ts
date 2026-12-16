import { nodeAt, spaceAt } from 'kehikot-module-protocol'

import type { Namer } from '../shared/activity.ts'
import type { Entry } from '../shared/inbox.ts'
import { treeOf, type Epics } from '../shared/projects.ts'

/**
 * What names the place of an Inbox item, in any project: the project's spaces as read off its folder
 * (`fetchEpics`) and its kehikot, which the page holds for every project. A project whose spaces are
 * not read yet names none; its items then say no space, never an id.
 */
export function namerOf(held: Epics | null, kehikot: readonly { key?: string; name: string }[]): Namer {
  const tree = treeOf(held)
  return {
    /* A space is named by its epic record, else by the tree: a space moved up from a part has no record of its own. */
    epic: (slug) => {
      const row = held?.epics.find((one) => one.slug === slug)
      return row ? (row.title ?? row.slug) : (nodeAt(tree, [slug])?.name ?? null)
    },
    part: (epic, id) => {
      const rows = epic === null ? [] : (held?.epics.find((one) => one.slug === epic)?.parts ?? [])
      return rows.find((part) => part.id === id)?.heading ?? (epic === null ? null : (nodeAt(tree, [epic, id])?.name ?? null))
    },
    kehikko: (key) => kehikot.find((one) => one.key === key)?.name ?? null,
    space: (ids) => {
      for (let deep = ids.length; deep > 0; deep -= 1) {
        const path = spaceAt(tree, ids.slice(0, deep))
        if (path) return path
      }
      return null
    },
  }
}

/** Whether any entry names a space these do not have: they are not read yet, or are older than the entry. */
export function namesMissing(held: Epics | null, entries: readonly Pick<Entry, 'place'>[]): boolean {
  const names = namerOf(held, [])
  return entries.some(({ place }) => {
    if (place?.epic === undefined) return false
    const ids = place.space ?? [place.epic]
    if ((names.space?.(ids)?.length ?? 0) < ids.length) return true
    return (place.parts ?? []).some((id) => names.part(place.epic!, id) === null)
  })
}

/** Who hears that a project's spaces changed: what holds their names. */
const listeners = new Set<(project: number | null) => void>()

/** Hear each change of a project's spaces (null: any may have changed); returns the way to stop. */
export function onSpacesChanged(listener: (project: number | null) => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** A project's spaces changed (null: any may have). */
export function spacesChanged(project: number | null): void {
  for (const listener of [...listeners]) listener(project)
}
