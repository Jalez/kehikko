/**
 * The host said what the page reads alongside a project's inbox answers differently now (`{ reads: N, print }` on
 * `/host/watch`, `wake.ts`, #548): each item's line after an adopt (`/host/inbox/afters`) and the conversations
 * preparing a draft (`/host/service-calls/drafts`). Those reads are read again when the print moves, never on every
 * revision of the inbox, where they answered the same again and again. The latest print per project is kept here, and
 * a window event says it moved, like the spaces' one, so nothing above the readers holds it.
 */
const READS_CHANGED = 'kehikot:reads-changed'

const prints = new Map<number, string>()

export function announceReadsChanged(project: number, print: string): void {
  prints.set(project, print)
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent<{ project: number }>(READS_CHANGED, { detail: { project } }))
}

/** The latest print of each project the host told of; a project it has not told of is absent. */
export function readsPrints(): ReadonlyMap<number, string> {
  return new Map(prints)
}

export function onReadsChanged(then: (project: number) => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const heard = (event: Event) => {
    const project = (event as CustomEvent<{ project?: unknown }>).detail?.project
    if (typeof project === 'number') then(project)
  }
  window.addEventListener(READS_CHANGED, heard)
  return () => window.removeEventListener(READS_CHANGED, heard)
}
