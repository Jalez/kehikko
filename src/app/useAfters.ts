import { useEffect, useRef, useState } from 'react'

import { fetchAfters } from '@/host/adoptClient.ts'
import { onReadsChanged } from '@/host/readsNews.ts'
import { TRACKER_NOTICES_MODULE } from '@/shared/trackerNotices.ts'

/** Each tracker item's line after its last adopt or untrack (protocol 2.88.0), by `module\u0000id`. */
export type Lines = ReadonlyMap<string, { said: string; undo: boolean }>
const NO_LINES: Lines = new Map()
/** Whether two readings of the items' lines say the same. */
const sameLines = (a: Lines, b: Lines): boolean => a.size === b.size && [...a].every(([key, one]) => b.get(key)?.said === one.said && b.get(key)?.undo === one.undo)

/**
 * The open project's lines, or while an agent has an item, read again when the host says an adoption's record moved
 * (`reads` of `afters`, #548), never on every revision. They are read after the record they belong to was told, so
 * the Inbox modules are told again (`tell`) when a line differs; a page showed the one before otherwise.
 */
export function useAfters(projectId: number | null, tell: () => void): Lines {
  const [afters, setAfters] = useState<Lines>(NO_LINES)
  const tellRef = useRef(tell)
  tellRef.current = tell
  useEffect(() => {
    if (projectId === null) return
    let live = true
    const read = () => void fetchAfters(projectId).then((got) => live && setAfters((was) => (sameLines(was, got) ? was : got)))
    read()
    const off = onReadsChanged('afters', (changed) => changed === projectId && read())
    return () => {
      live = false
      off()
    }
  }, [projectId])
  useEffect(() => tellRef.current(), [afters])
  return afters
}

/**
 * The other projects' lines: read for a record that holds a tracker item, and again when the host says its adoption
 * records moved (counted per project, `news`), as the open project's are.
 */
export function useAftersElsewhere(others: readonly { project: { id: number }; entries: readonly { module: string }[] }[]): Readonly<Record<number, Lines>> {
  const [news, setNews] = useState<Readonly<Record<number, number>>>({})
  useEffect(() => onReadsChanged('afters', (id) => setNews((was) => ({ ...was, [id]: (was[id] ?? 0) + 1 }))), [])
  const [afters, setAfters] = useState<Readonly<Record<number, Lines>>>({})
  const readFor = useRef(new Map<number, number>())
  useEffect(() => {
    for (const { project: { id }, entries } of others) {
      const told = news[id] ?? 0
      if (readFor.current.get(id) === told || !entries.some((one) => one.module === TRACKER_NOTICES_MODULE)) continue
      readFor.current.set(id, told)
      void fetchAfters(id).then((got) => {
        if (readFor.current.get(id) !== told) return
        setAfters((was) => (JSON.stringify([...(was[id] ?? [])]) === JSON.stringify([...got]) ? was : { ...was, [id]: got }))
      })
    }
  }, [others, news])
  return afters
}
