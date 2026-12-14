import { NEWS_NOTICES, NEWS_SAFETY_MS } from 'kehikot-module-protocol'

import { topicRevision, topicsGeneration } from './topicsNews.ts'

/**
 * Protocol 2.179.0: the notice board, read again only when its topic moved (`notices` on `/host/watch`). Before, the
 * Inbox module read `/host/notices` on every Inbox revision — 22 reads in a few minutes of agents working, mostly the
 * same answer. What was read is kept per project with the revision it was read at, and handed out again while that
 * revision stands, for at most `NEWS_SAFETY_MS`: push is never the only way, so an answer that old is read again anyway.
 */
export function noticesReader<T>(read: (project: number) => Promise<T>, now: () => number = Date.now, keep: (answer: T) => boolean = () => true) {
  const kept = new Map<number, { rev: string | null; generation: number; at: number; answer: Promise<T> }>()
  return (project: number): Promise<T> => {
    const rev = topicRevision(project, NEWS_NOTICES)
    const generation = topicsGeneration()
    const had = kept.get(project)
    if (had && had.rev === rev && had.generation === generation && now() - had.at < NEWS_SAFETY_MS) return had.answer
    const answer = read(project)
    kept.set(project, { rev, generation, at: now(), answer })
    /* A read that failed (or that `keep` refuses, as a board read as null) is not kept: the next ask reads again. */
    const forget = () => kept.get(project)?.answer === answer && kept.delete(project)
    answer.then((got) => keep(got) || forget(), forget)
    return answer
  }
}
