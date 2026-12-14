import { NEWS_SAFETY_MS } from 'kehikot-module-protocol'

import { onReadsChanged } from './readsNews.ts'
import { onTopicsReopened } from './topicsNews.ts'

/** What `followParents` listens to and reads on: the page's own, or a test's. */
export interface ParentsFollowWays {
  /** Hear `reads: parents` news for a project (`onReadsChanged('parents', …)`). */
  heard(then: (project: number) => void): () => void
  /** Hear the page's stream reopen (`onTopicsReopened`). */
  reopened(then: () => void): () => void
  /** The safety clock: call `then` every `ms`; returns its stop. */
  every(then: () => void, ms: number): () => void
  /** Whether the page is on screen; the safety clock reads only then. */
  visible(): boolean
}

const PAGE_WAYS: ParentsFollowWays = {
  heard: (then) => onReadsChanged('parents', then),
  reopened: onTopicsReopened,
  every: (then, ms) => {
    const clock = setInterval(then, ms) // kehikot-polling: allow safety net — push is never the only way news arrives
    return () => clearInterval(clock)
  },
  visible: () => typeof document === 'undefined' || document.visibilityState === 'visible',
}

/**
 * Protocol 2.179.0: the parent spaces of one project, read once now and again only when something says they may have
 * moved — `reads: parents` news for this project, the page's stream reopening (what moved while it was down was told to
 * nobody), or the slow safety clock (`NEWS_SAFETY_MS`) while the page is on screen: push is never the only way.
 * `useParents` (`src/canvas/SubSpaces.tsx`) is this, in a hook. Returns its stop.
 */
export function followParents<V>(
  project: number,
  load: (project: number) => Promise<V>,
  set: (view: V) => void,
  ways: ParentsFollowWays = PAGE_WAYS,
  safetyMs: number = NEWS_SAFETY_MS,
): () => void {
  let live = true
  const read = () =>
    void load(project).then(
      (got) => live && set(got),
      () => {},
    )
  read()
  const offHeard = ways.heard((changed) => changed === project && read())
  const offReopened = ways.reopened(read)
  const offSafety = safetyMs > 0 ? ways.every(() => ways.visible() && read(), safetyMs) : () => {}
  return () => {
    live = false
    offHeard()
    offReopened()
    offSafety()
  }
}
