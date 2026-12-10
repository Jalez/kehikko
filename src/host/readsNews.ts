/**
 * The host said what one of the page's reads alongside a project's inbox is read from moved (`{ reads: N, read }` on
 * `/host/watch`, `PageRead` in `wake.ts`, #548): `afters`, each item's line after an adopt (`/host/inbox/afters`);
 * `drafts`, the conversations preparing a draft (`/host/service-calls/drafts`); `parents`, the parent spaces' view.
 * Told by the write itself, so that read is made again then and never on an Inbox revision that moved nothing here.
 * A window event, like the spaces' one, so nothing above the readers holds it.
 */
const READS_CHANGED = 'kehikot:reads-changed'

export type PageRead = 'afters' | 'drafts' | 'parents'

export function announceReadsChanged(project: number, read: PageRead): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent<{ project: number; read: PageRead }>(READS_CHANGED, { detail: { project, read } }))
}

export function onReadsChanged(read: PageRead, then: (project: number) => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const heard = (event: Event) => {
    const detail = (event as CustomEvent<{ project?: unknown; read?: unknown }>).detail
    if (typeof detail?.project === 'number' && detail.read === read) then(detail.project)
  }
  window.addEventListener(READS_CHANGED, heard)
  return () => window.removeEventListener(READS_CHANGED, heard)
}
