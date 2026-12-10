/**
 * The page's posts to the Inbox (a report, an act, an answer, …), one after another, by project
 * (`useInbox`). A server answer replaces the page's guess of a project only when none of that
 * project's posts is waiting (`waiting`). News of a revision can come down the stream before the
 * answer of the post that made it, which carries the record: `afterPosts` holds a decision about a
 * project until its posts are answered, so the page does not read back what it is about to be told.
 */
export interface InboxPosts {
  /** `work` run after every earlier post; the project counts as waiting until it settles. */
  queue<T>(id: number, work: () => Promise<T>): Promise<T>
  /** Whether a post of this project is out. */
  waiting(id: number): boolean
  /**
   * Run `then` now when nothing of the project is out, else once its last post is answered —
   * after whoever posted it has taken the answer, as that took it first. Says whether it waited.
   */
  afterPosts(id: number, then: () => void): boolean
}

export function inboxPosts(): InboxPosts {
  const out = new Map<number, number>()
  const last = new Map<number, Promise<unknown>>()
  let chain: Promise<unknown> = Promise.resolve()
  const waiting = (id: number) => (out.get(id) ?? 0) > 0
  return {
    queue<T>(id: number, work: () => Promise<T>): Promise<T> {
      out.set(id, (out.get(id) ?? 0) + 1)
      const run = chain.then(work, work)
      chain = run.then(
        () => undefined,
        () => undefined,
      )
      const settled = run.finally(() => {
        out.set(id, (out.get(id) ?? 1) - 1)
      })
      last.set(id, settled)
      return settled
    },
    waiting,
    afterPosts(id, then) {
      const post = last.get(id)
      if (!post || !waiting(id)) return false
      void post.then(then, then)
      return true
    },
  }
}
