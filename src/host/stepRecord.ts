import type { RecordRow } from 'kehikot-module-protocol'

import { DAY, HOUR, MINUTE } from '../shared/relativeTime.ts'

/**
 * The page's side of a step's own page (protocol 2.124.0, `server/agents/stepRecord.ts`): read a step's record and
 * the sections beside it (`GET /host/step-record`), the words a row is drawn with, and the news that the view was
 * taken to a step (an agent's jump, a taken offer), which opens the step's page folded. Nothing is kept here.
 */

/** A step, as the page names it: by its id, or by its 1-based number in the space's steps (a jump's). */
export type StepAsked = { epic: string } & ({ module: string; id: string } | { n: number })

export interface StepPageRead {
  step: { module: string; epic: string; id: string; title: string; n: number }
  rows: RecordRow[]
  earlier: boolean
  sections: { module: string; id: string; title: string; view: string }[]
  links: Record<string, { title: string; state: string }>
}

/** Read a step's page; `since` reads only the rows after it. Null when it could not be read, with why when the host said. */
export async function fetchStepPage(project: number, step: StepAsked, since?: string | null): Promise<StepPageRead | { why: string } | null> {
  const query = new URLSearchParams({ project: String(project), epic: step.epic })
  if ('n' in step) query.set('n', String(step.n))
  else {
    query.set('module', step.module)
    query.set('id', step.id)
  }
  if (since) query.set('since', since)
  try {
    const response = await fetch(`/host/step-record?${query}`)
    const got = (await response.json().catch(() => null)) as (StepPageRead & { ok?: unknown; why?: unknown }) | null
    if (got?.ok === true && Array.isArray(got.rows) && got.step) return got
    return typeof got?.why === 'string' ? { why: got.why } : null
  } catch {
    return null
  }
}

/** Rows read again after `since`, laid after what is held: each once, oldest first. */
export function withLater(held: readonly RecordRow[], later: readonly RecordRow[]): RecordRow[] {
  const ids = new Set(held.map((row) => row.id))
  return [...held, ...later.filter((row) => !ids.has(row.id))]
}

/** The host's own id: its rows are said as Kehikot's. */
const HOST = 'kehikko'

/** Who a row is by, in words: the person, Kehikot, or the module by the name it is registered under. */
export function whoSaid(row: Pick<RecordRow, 'by'>, nameOf: (module: string) => string | null): string {
  if (row.by.person) return 'You'
  if (row.by.module === HOST) return 'Kehikot'
  return nameOf(row.by.module) ?? row.by.module
}

/** When, in a few words: "just now", "5 min ago", "3 h ago", "2 d ago", else the date. */
export function whenSaid(at: string, now: number = Date.now()): string {
  const then = Date.parse(at)
  if (!Number.isFinite(then)) return ''
  const ago = Math.max(0, now - then)
  if (ago < MINUTE) return 'just now'
  if (ago < HOUR) return `${Math.floor(ago / MINUTE)} min ago`
  if (ago < DAY) return `${Math.floor(ago / HOUR)} h ago`
  if (ago < 30 * DAY) return `${Math.floor(ago / DAY)} d ago`
  return new Date(then).toISOString().slice(0, 10)
}

/** What a `link` row adds from the tracker reading: its title and state, or that the reading has not read it. */
export function linkSaid(row: Pick<RecordRow, 'kind' | 'ref'>, links: StepPageRead['links']): string | null {
  if (row.kind !== 'link' || !row.ref) return null
  const read = Object.hasOwn(links, row.ref) ? links[row.ref] : undefined
  return read ? `${row.ref} · ${read.title} · ${read.state}` : `${row.ref} · not read yet`
}

/** The view was taken to a step (a jump, a taken offer): the step's page opens, folded. A window event, so nothing above it holds it. */
const STEP_SHOWN = 'kehikot:step-shown'
export interface StepShown {
  project: number
  epic: string
  n: number
}
export function announceStepShown(shown: StepShown): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent<StepShown>(STEP_SHOWN, { detail: shown }))
}
export function onStepShown(then: (shown: StepShown) => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const heard = (event: Event) => {
    const said = (event as CustomEvent<Partial<StepShown>>).detail
    if (said && typeof said.project === 'number' && typeof said.epic === 'string' && typeof said.n === 'number') then({ project: said.project, epic: said.epic, n: said.n })
  }
  window.addEventListener(STEP_SHOWN, heard)
  return () => window.removeEventListener(STEP_SHOWN, heard)
}
