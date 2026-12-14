/**
 * Protocol 2.179.0: the topics a piece of `/host/watch` news moved, and each one's revision now (`topics` on the news,
 * `server/page/newsLedger.ts`). The page keeps the newest revision per project and topic, so a reader of ONE topic reads
 * again only when that topic moved — not on every piece of news that happens to arrive with it. Readers subscribe here
 * (`onTopicMoved`), so nothing above them holds it.
 */

/** Per `<project>\u0001<topic>` (`*` for a topic of the host's), the newest revision heard. */
const revisions = new Map<string, string>()

const key = (project: number | null, topic: string) => `${project ?? '*'}\u0001${topic}`

/** The newest revision heard of `topic` in `project`, or null when none was heard since the page opened. */
export function topicRevision(project: number | null, topic: string): string | null {
  return revisions.get(key(project, topic)) ?? revisions.get(key(null, topic)) ?? null
}

/** Take the `topics` of one piece of news about `project` (null: about no one project). Only a revision that moved is told. */
/** Who hears a topic move: one page, one set, no window events (nothing outside this page needs them). */
const hearers = new Set<(project: number | null, topic: string) => void>()

export function heardTopics(project: number | null, topics: unknown): void {
  if (!topics || typeof topics !== 'object' || Array.isArray(topics)) return
  for (const [topic, rev] of Object.entries(topics as Record<string, unknown>)) {
    if (typeof rev !== 'string' || rev.length > 64) continue
    const at = key(project, topic)
    if (revisions.get(at) === rev) continue
    revisions.set(at, rev)
    for (const hear of [...hearers]) hear(project, topic)
  }
}

/** Hear one topic move. `then` is told the project it moved in (null: a topic of the host's). */
export function onTopicMoved(topic: string, then: (project: number | null) => void): () => void {
  const hear = (project: number | null, moved: string) => {
    if (moved === topic) then(project)
  }
  hearers.add(hear)
  return () => void hearers.delete(hear)
}

let generation = 0

/** Who reads again when the stream reopens (`onTopicsReopened`). */
const reopenHearers = new Set<() => void>()

/** The stream reopened: what moved meanwhile was told to nobody, so every reader reads again once. */
export function topicsReopened(): void {
  generation++
  for (const hear of [...reopenHearers]) hear()
}

/** Hear the stream reopen, for a reader that holds its answer itself (not through `topicsGeneration`). */
export function onTopicsReopened(then: () => void): () => void {
  reopenHearers.add(then)
  return () => void reopenHearers.delete(then)
}

/** Moves each time the stream reopens: a reader keeping an answer keeps it only within one. */
export function topicsGeneration(): number {
  return generation
}

/** For tests: forget every revision. */
export function forgetTopics(): void {
  revisions.clear()
  generation++
}
