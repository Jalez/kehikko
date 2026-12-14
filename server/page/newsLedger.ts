import { randomBytes } from 'node:crypto'

import { NEWS_COALESCE_MS, NEWS_GLOBAL_TOPICS, NEWS_KEPT, type ContentChange, type NewsHello, type NewsMoved } from 'kehikot-module-protocol'

/**
 * Protocol 2.179.0. The host's revision of every topic, per project: what `/host/news` (a module's server) and the
 * `topics` of `/host/watch` (the host's page) say moved. See docs/content.md#news in the protocol.
 *
 * - **Memory only.** `boot` is new each start; a revision is `<boot>.<n>`. Nothing is written per move: no file, no row.
 * - **One writer per topic.** Every `Wakes.*Changed` moves its topic here (`Wakes.#tell`), so nothing new announces
 *   anything: a topic moves where its write already says so.
 * - **A short memory of moves** (`NEWS_KEPT`, a ring, memory only) so a feed that comes back with `since` is told what
 *   it missed instead of reading everything again. Past the ring, it is told `replayed: false` and reads every topic.
 * - **Each feed is accounted for**: what it was last sent, how far it is behind, how often it came back. A feed whose
 *   writes are not draining is marked stale (`feeds()`).
 */

/** One move, as kept for a replay. `project` null for a topic of the host's (`NEWS_GLOBAL_TOPICS`). */
interface Kept {
  seq: number
  project: number | null
  topic: string
  rev: string
  epic: string | null
}

/** One open feed: what it follows and how it stands. */
export interface Feed {
  module: string
  project: number | null
  topics: readonly string[]
  /** The seq it was last sent (its hello's, at first). */
  last: number
  opened: number
  /** Whether it came back with `since`, and whether that was replayed. */
  resumed: 'no' | 'replayed' | 'read-all'
  /** Writes it was sent. */
  sent: number
  /** When a move for it began waiting to be written, or null. */
  waitingSince: number | null
  write(kind: 'moved', data: NewsMoved): boolean
  /** End the stream from the host's side: its follower sees the end and comes back with `since`. */
  end?(): void
}

/** What one feed looks like to whoever asks (`/host/news/feeds`). */
export interface FeedSeen {
  module: string
  project: number | null
  topics: readonly string[]
  last: number
  /** Moves of its topics after `last`: how far behind it is. */
  behind: number
  /** How long its oldest unsent move has waited, in ms. */
  lagMs: number
  resumed: Feed['resumed']
  sent: number
  openedAt: string
  /** Behind for longer than `STALE_MS`: its writes are not draining. */
  stale: boolean
}

/** A feed whose move has waited this long to be written is stale. */
export const STALE_MS = 5_000

const key = (project: number | null, topic: string) => `${project ?? '*'}\u0001${topic}`

export class NewsLedger {
  readonly boot: string
  #seq = 0
  readonly #revs = new Map<string, number>()
  readonly #kept: Kept[] = []
  readonly #feeds = new Set<Feed>()
  /** Per feed, the topics waiting to be written in this burst. */
  readonly #pending = new Map<Feed, Map<string, Kept>>()
  #flush: ReturnType<typeof setTimeout> | null = null
  /** The newest instant seen per project and content source, so only a change that is new moves its topic. */
  readonly #content = new Map<number, Map<string, number>>()
  /** Feeds that came back, per module: for `feeds()`. */
  readonly #reconnects = new Map<string, number>()

  constructor(boot: string = randomBytes(6).toString('base64url')) {
    this.boot = boot
  }

  get seq(): number {
    return this.#seq
  }

  /** A topic's revision now. A global topic ignores `project`. */
  revision(project: number | null, topic: string): string {
    return `${this.boot}.${this.#revs.get(key(NEWS_GLOBAL_TOPICS.includes(topic) ? null : project, topic)) ?? 0}`
  }

  /** The hello for a feed of `topics` in `project`. */
  hello(project: number | null, topics: readonly string[], replayed?: boolean): NewsHello {
    return {
      boot: this.boot,
      seq: this.#seq,
      topics: Object.fromEntries(topics.map((topic) => [topic, this.revision(project, topic)])),
      ...(replayed !== undefined ? { replayed } : {}),
    }
  }

  /** Move `topic` in `project` (null, or any project, for a global topic). Answers the move's revision. */
  move(project: number | null, topic: string, epic: string | null = null): string {
    const of = NEWS_GLOBAL_TOPICS.includes(topic) ? null : project
    const k = key(of, topic)
    const n = (this.#revs.get(k) ?? 0) + 1
    this.#revs.set(k, n)
    const kept: Kept = { seq: ++this.#seq, project: of, topic, rev: `${this.boot}.${n}`, epic }
    this.#kept.push(kept)
    if (this.#kept.length > NEWS_KEPT) this.#kept.shift()
    for (const feed of this.#feeds) if (this.#follows(feed, kept)) this.#queue(feed, kept)
    return kept.rev
  }

  /**
   * The content sources in `changes` that are newer than what was seen for `project`, each moved as its own topic (the
   * protocol's `context.content` sources are topics). The first list for a project moves all of it: one re-read too many, never one too few.
   */
  contentMoved(project: number, changes: readonly ContentChange[]): { topic: string; rev: string; epic: string | null }[] {
    const had = this.#content.get(project)
    const now = had ?? new Map<string, number>()
    const moved = new Map<string, string | null | undefined>()
    for (const one of changes) {
      const at = Date.parse(one.at)
      const k = `${one.source}\u0001${one.epic ?? ''}`
      if (!Number.isFinite(at) || at <= (now.get(k) ?? Number.NEGATIVE_INFINITY)) continue
      now.set(k, at)
      /* Two epics of one source in one list: the move is of any epic. */
      moved.set(one.source, moved.has(one.source) && moved.get(one.source) !== one.epic ? null : one.epic)
    }
    this.#content.set(project, now)
    return [...moved].map(([topic, epic]) => ({ topic, epic: epic ?? null, rev: this.move(project, topic, epic ?? null) }))
  }

  /**
   * Open a feed. With `since` of this boot and every move after it still kept, the missed moves are queued to it and the
   * hello says `replayed: true`; otherwise `false` (read every topic) when it asked with `since`, and nothing when it did not.
   */
  open(feed: Omit<Feed, 'last' | 'resumed' | 'sent' | 'waitingSince' | 'opened'>, since: { boot: string; seq: number } | null): { feed: Feed; hello: NewsHello; replay: Kept[] } {
    const replayable = since !== null && since.boot === this.boot && since.seq <= this.#seq && (this.#kept.length === 0 ? since.seq === this.#seq : this.#kept[0]!.seq <= since.seq + 1)
    const full: Feed = { ...feed, last: replayable ? since!.seq : this.#seq, opened: Date.now(), resumed: since === null ? 'no' : replayable ? 'replayed' : 'read-all', sent: 0, waitingSince: null }
    if (since !== null) this.#reconnects.set(feed.module, (this.#reconnects.get(feed.module) ?? 0) + 1)
    const replay = replayable ? this.#kept.filter((one) => one.seq > since!.seq && this.#follows(full, one)) : []
    const hello = this.hello(feed.project, feed.topics, since === null ? undefined : replayable)
    this.#feeds.add(full)
    return { feed: full, hello, replay }
  }

  /** Write the replay of a feed just opened, after its hello, in order, each after the one before. */
  replay(feed: Feed, kept: readonly Kept[]): void {
    for (const one of kept) this.#send(feed, one)
  }

  /** End every open feed (the host stopping, or a test dropping them mid-change): each follower comes back with `since`. */
  endAll(): void {
    for (const feed of [...this.#feeds]) {
      this.close(feed)
      feed.end?.()
    }
  }

  close(feed: Feed): void {
    this.#feeds.delete(feed)
    this.#pending.delete(feed)
  }

  /** Every open feed, for whoever looks (Monitor, an agent, a test). */
  feeds(now: number = Date.now()): FeedSeen[] {
    return [...this.#feeds].map((feed) => {
      const behind = this.#kept.filter((one) => one.seq > feed.last && this.#follows(feed, one)).length
      const lagMs = feed.waitingSince === null ? 0 : now - feed.waitingSince
      return {
        module: feed.module,
        project: feed.project,
        topics: feed.topics,
        last: feed.last,
        behind,
        lagMs,
        resumed: feed.resumed,
        sent: feed.sent,
        openedAt: new Date(feed.opened).toISOString(),
        stale: lagMs > STALE_MS,
      }
    })
  }

  /** How many times each module's feed came back since the host started. */
  reconnects(): Record<string, number> {
    return Object.fromEntries(this.#reconnects)
  }

  #follows(feed: Pick<Feed, 'project' | 'topics'>, kept: Kept): boolean {
    return feed.topics.includes(kept.topic) && (kept.project === null || kept.project === feed.project)
  }

  #queue(feed: Feed, kept: Kept): void {
    const pending = this.#pending.get(feed) ?? new Map<string, Kept>()
    const was = pending.get(kept.topic)
    /* One topic in one burst is one move; two epics in it are a move of any epic. */
    pending.set(kept.topic, was && was.epic !== kept.epic ? { ...kept, epic: null } : kept)
    this.#pending.set(feed, pending)
    feed.waitingSince ??= Date.now()
    if (this.#flush) return
    this.#flush = setTimeout(() => {
      this.#flush = null
      for (const [one, moves] of [...this.#pending]) {
        this.#pending.delete(one)
        for (const move of [...moves.values()].sort((a, b) => a.seq - b.seq)) this.#send(one, move)
      }
    }, NEWS_COALESCE_MS)
    ;(this.#flush as { unref?: () => void }).unref?.()
  }

  #send(feed: Feed, kept: Kept): void {
    const ok = feed.write('moved', { topic: kept.topic, rev: kept.rev, ...(kept.epic ? { epic: kept.epic } : {}), seq: kept.seq, after: feed.last })
    if (!ok) return
    feed.last = kept.seq
    feed.sent++
    feed.waitingSince = null
  }
}
