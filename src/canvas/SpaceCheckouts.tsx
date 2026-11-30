import { ChevronDown, ChevronRight } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { nodeAt, type SpaceNode } from 'kehikot-module-protocol'

import { checkoutsUnder, onWords, rowLine, spaceDetails, spaceLine, stateWords, type Checkout, type Checkouts } from '@/shared/checkouts.ts'
import { keyOf } from '@/shared/spaces.ts'

/**
 * The git checkouts in the space picker: a short line beside a space that has its own, and the project's
 * other ones at the list's foot. Read only — nothing here makes, removes or opens one.
 *
 * The list never waits for git: it opens with what was last said of the project (or nothing) and fills in.
 * A line stands in its row's own height, and the foot is under everything, so no row moves when they come.
 * What is drawn is text a repository gave: never markup, a link or an address (`plain`).
 */

/** What was last said of each project, so a list opened again opens with it. This page's memory only. */
const said = new Map<number, Checkouts | null>()
const SAID_MAX = 20

function keep(project: number, checkouts: Checkouts | null): void {
  said.delete(project)
  said.set(project, checkouts)
  for (const first of said.keys()) {
    if (said.size <= SAID_MAX) break
    said.delete(first)
  }
}

export type ReadCheckouts = (project: number, signal: AbortSignal) => Promise<Checkouts | null>

/** A project's checkouts while its list is open: read as it opens and every `every` ms after. Null: not known, or none to say. */
export function useCheckouts(project: number | null, isOpen: boolean, read: ReadCheckouts | null, every: number): Checkouts | null {
  const [, came] = useState(0)
  useEffect(() => {
    if (!isOpen || project === null || read === null) return
    const stop = new AbortController()
    let reading = false
    const look = async (): Promise<void> => {
      if (reading) return
      reading = true
      try {
        const now = await read(project, stop.signal)
        if (stop.signal.aborted) return
        keep(project, now)
        came((n) => n + 1)
      } catch {
        /* What was last said stands. */
      } finally {
        reading = false
      }
    }
    void look()
    const tick = setInterval(() => void look(), every)
    return () => {
      clearInterval(tick)
      stop.abort()
    }
  }, [isOpen, project, read, every])
  return read === null || project === null ? null : (said.get(project) ?? null)
}

/** What the rows ask of the checkouts: worked out once for the whole list. */
export interface CheckoutRows {
  line(key: string, open: boolean): string | null
  details(key: string): string[]
  nameOf(key: string): string
}

/** A space's path of names, from its key; its key when the tree has no such space. */
export function namesOf(tree: readonly SpaceNode[], key: string): string {
  const ids = key.split('/')
  return ids.map((id, depth) => nodeAt(tree, ids.slice(0, depth + 1))?.name || id).join(' › ')
}

export function useCheckoutRows(all: Checkouts | null, tree: readonly SpaceNode[]): CheckoutRows | null {
  return useMemo(() => {
    if (!all) return null
    const under = checkoutsUnder(all)
    const nameOf = (key: string): string => namesOf(tree, key)
    return { line: (key, open) => rowLine(all, under, key, open), details: (key) => spaceDetails(all, key, nameOf), nameOf }
  }, [all, tree])
}

const detailsId = (key: string): string => `space-checkouts-${key}`

/** The ids a row is described by: its time heading, and its checkouts in full when it has any. */
export function describedBy(heading: string | undefined, rows: CheckoutRows | null, ids: readonly string[]): string | undefined {
  const key = keyOf(ids)
  return [heading, rows?.details(key).length ? detailsId(key) : undefined].filter(Boolean).join(' ') || undefined
}

/** A row's line, and the whole of it for a screen reader and the tooltip. */
export function RowCheckouts({ rows, ids, open }: { rows: CheckoutRows | null; ids: readonly string[]; open: boolean }) {
  const key = keyOf(ids)
  const line = rows?.line(key, open) ?? null
  if (!rows || line === null) return null
  const details = rows.details(key)
  return (
    <>
      <bdi data-space-checkouts className="text-muted-foreground max-w-[48%] min-w-0 shrink-0 max-[420px]:max-w-[36%] truncate text-[11px] font-normal" title={details.join('\n') || line}>
        {line}
      </bdi>
      {details.length ? (
        <span hidden id={detailsId(key)}>
          {details.join('; ')}
        </span>
      ) : null}
    </>
  )
}

/** The current space’s line, beside its path at the top of the list: its own checkouts only. Where there is no room for both, its row says it. */
export function CurrentCheckouts({ all, ids }: { all: Checkouts | null; ids: readonly string[] }) {
  const line = all && ids.length ? spaceLine(all, keyOf(ids)) : null
  if (line === null) return null
  return (
    <bdi data-current-checkouts className="text-muted-foreground max-w-[48%] min-w-0 shrink-0 truncate text-[11px] font-normal max-[420px]:hidden" title={line}>
      {line}
    </bdi>
  )
}

/** The checkouts that are no space's own, at the list's foot: how many, and one press shows them. */
export function LooseCheckouts({ all, nameOf }: { all: Checkouts | null; nameOf: ((key: string) => string) | undefined }) {
  const [open, setOpen] = useState(false)
  if (!all || !nameOf || (all.loose.length === 0 && all.unread === 0)) return null
  return (
    <div data-loose-checkouts className="mt-1 border-t pt-1">
      {all.loose.length === 0 ? null : (
        <>
          <button
            type="button"
            aria-expanded={open}
            aria-controls="loose-checkouts"
            className="hover:bg-accent focus-visible:bg-accent text-muted-foreground flex w-full items-center gap-1 rounded-sm px-2 py-1 text-left text-xs outline-hidden"
            onClick={() => setOpen(!open)}
          >
            {open ? <ChevronDown aria-hidden className="size-3 shrink-0" /> : <ChevronRight aria-hidden className="size-3 shrink-0" />}
            <span className="min-w-0 truncate">Other checkouts ({all.loose.length})</span>
            <span className="sr-only">: git checkouts of this project that are no space’s own</span>
          </button>
          {open ? (
            <ul id="loose-checkouts" aria-label="git checkouts that are no space’s own" tabIndex={0} className="max-h-[min(12rem,24vh)] overflow-auto px-2 pb-1 text-[11px] outline-hidden focus-visible:ring-1">
              {all.loose.map((at) => (
                <LooseRow key={at} one={all.checkouts[at]!} nameOf={nameOf} />
              ))}
            </ul>
          ) : null}
        </>
      )}
      {all.unread === 0 ? null : (
        <p className="text-muted-foreground px-2 py-0.5 text-[11px]">
          Git did not answer for {all.unread === 1 ? 'one repository' : `${all.unread} repositories`}, so its checkouts are not shown.
        </p>
      )}
    </div>
  )
}

function LooseRow({ one, nameOf }: { one: Checkout; nameOf: (key: string) => string }) {
  const state = stateWords(one, nameOf)
  return (
    <li className="border-b py-1 [overflow-wrap:anywhere] last:border-b-0">
      <bdi className="font-medium">{onWords(one)}</bdi>
      {one.repository === null ? null : (
        <span className="text-muted-foreground">
          {' in '}
          <bdi>{one.repository}</bdi>
        </span>
      )}
      <div className="text-muted-foreground">
        <bdi>{one.folder}</bdi>
      </div>
      {state.length ? (
        <div className="text-muted-foreground">
          <bdi>{state.join(' · ')}</bdi>
        </div>
      ) : null}
    </li>
  )
}
