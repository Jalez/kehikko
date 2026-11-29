import { useCallback, useEffect, useRef, useState } from 'react'

import type { Elsewhere } from '@/canvas/useInbox.ts'
import { namesMissing, onSpacesChanged } from '@/host/inboxNames.ts'
import { fetchEpics } from '@/host/projectsClient.ts'
import type { Epics } from '@/shared/projects.ts'

/**
 * The spaces of the other projects whose items the Inbox shows, for the names of their places. Read
 * only for a project with an item that names a space not known by name, once for each revision of its
 * record, and again when the host says that project's spaces changed. A read that fails leaves what is
 * held: the next revision reads again.
 */
export function useInboxNames(others: readonly Elsewhere[]): Readonly<Record<number, Epics>> {
  const [held, setHeld] = useState<Readonly<Record<number, Epics>>>({})
  /** The revision of the record each project was last read for. */
  const readFor = useRef(new Map<number, number>())
  /** The read of each project that was started last: the answer of one before it is dropped. */
  const turns = useRef(new Map<number, number>())
  /** Read before its spaces changed: read again when next shown. */
  const changed = useRef(new Set<number>())
  const [heard, setHeard] = useState(0)
  const read = useCallback((project: number) => {
    const turn = (turns.current.get(project) ?? 0) + 1
    turns.current.set(project, turn)
    void fetchEpics(project).then(
      (found) => {
        if (turns.current.get(project) !== turn) return
        setHeld((was) => (JSON.stringify(was[project]) === JSON.stringify(found) ? was : { ...was, [project]: found }))
      },
      () => undefined,
    )
  }, [])
  useEffect(
    () =>
      onSpacesChanged((project) => {
        const read = project === null ? [...readFor.current.keys()] : readFor.current.has(project) ? [project] : []
        if (!read.length) return
        for (const id of read) {
          readFor.current.delete(id)
          changed.current.add(id)
        }
        setHeard((was) => was + 1)
      }),
    [],
  )
  useEffect(() => {
    for (const { project, rev, entries } of others) {
      if (readFor.current.get(project.id) === rev) continue
      if (!changed.current.has(project.id) && !namesMissing(held[project.id] ?? null, entries)) continue
      changed.current.delete(project.id)
      readFor.current.set(project.id, rev)
      read(project.id)
    }
  }, [others, held, heard, read])
  return held
}
