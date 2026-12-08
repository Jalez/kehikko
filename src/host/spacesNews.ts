/**
 * The host said a project's spaces changed — a link, a parent space switched, stopped or acting (`{ map: N }` on
 * `/host/watch`, `wake.ts`): every reader of them reads again. A window event, like the messages' one, so nothing above
 * the readers holds it. (The wire keeps its older name, `map`.)
 */
const SPACES_CHANGED = 'kehikot:spaces-changed'

export function announceSpacesChanged(project: number): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent<{ project: number }>(SPACES_CHANGED, { detail: { project } }))
}

export function onSpacesChanged(then: (project: number) => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const heard = (event: Event) => {
    const project = (event as CustomEvent<{ project?: unknown }>).detail?.project
    if (typeof project === 'number') then(project)
  }
  window.addEventListener(SPACES_CHANGED, heard)
  return () => window.removeEventListener(SPACES_CHANGED, heard)
}
