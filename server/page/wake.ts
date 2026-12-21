import type { ArrangeNote } from '../../src/shared/arrange.ts'
import type { PageRead } from '../../src/shared/pageRead.ts'
import {
  NEWS_INBOX, NEWS_NOTICES, NEWS_ORCHESTRATION, NEWS_PROJECTS, NEWS_REGISTRY, NEWS_TRACKER, CONTENT_HOST,
  CONTENT_MESSAGES, type ContentChange,
} from 'kehikot-module-protocol'
import { NewsLedger } from './newsLedger.ts'
import { HeldOrders, type OrderKind } from './heldOrders.ts'
import {
  type News, type NewsKind, type Topics, type PressOrder, type AddressOrder, type JumpOrder, type FrameOrder, type FoldNote,
} from './wakeEvents.ts'
export { type News, type Topics, type PressOrder, type AddressOrder, type JumpOrder, type FrameOrder, type FoldNote } from './wakeEvents.ts'

/**
 * What rides with a wake when an agent arranged a kehikko (`arrange_modules` in `mcp.ts`): who,
 * which containers, and every container's place before and after, so the page can mark them and
 * offer Undo, which puts back the arrangement before exactly. See `src/shared/arrange.ts`. A page
 * before this ignores it and re-reads.
 */
export type { ArrangeNote } from '../../src/shared/arrange.ts'

/** A listener that has been handed one piece of news. */
type Woken = (news: News) => void

export class Wakes {
  /** Protocol 2.179.0: the revision of every topic, per project, and the module servers' feeds (`/host/news`). */
  readonly news: NewsLedger
  #listeners = new Set<Woken>()
  /** Which page each stream said it is, for the one kind that is addressed. Absent for a stream that named none. */
  #pages = new Map<Woken, string>()
  /** Per project: the last `changedAt` told, so a tracker read that changed nothing moves no news. */
  #trackerChangedAt = new Map<number, string | null>()

  /**
   * Start hearing about changed kehikot. Call what comes back to stop.
   *
   * `page` is who is listening, when the stream said — the same id a page
   * reports what it has open under. It is not a credential: it decides which
   * streams an order is written to, and nothing is trusted on the strength
   * of it.
   */
  constructor(news: NewsLedger = new NewsLedger()) {
    this.news = news
  }

  listen(woken: Woken, page: string | null = null): () => void {
    this.#listeners.add(woken)
    if (page !== null) {
      this.#pages.set(woken, page)
      /* A page back from resting: what was kept for it goes down its new stream. */
      for (const news of this.#held.back(page)) woken(news)
    }
    return () => {
      this.#listeners.delete(woken)
      this.#pages.delete(woken)
    }
  }

  /** Orders kept for pages that let go of their stream while hidden. See `heldOrders.ts`. */
  #held = new HeldOrders<News>()

  /** Whether a stream of this page is open right now, or it is resting and an order would be kept for it. */
  hears(page: string): boolean {
    for (const listening of this.#pages.values()) if (listening === page) return true
    return this.#held.resting(page)
  }

  /** The page said it lets go of its stream while hidden (`true`), or reported without resting (`false`). */
  resting(page: string, rests: boolean): void {
    if (rests) this.#held.rest(page)
    else this.#held.awake(page)
  }

  /**
   * Hand one page a press to make. Answers whether any stream of that page
   * was written to; `false` is "that page is not listening", which the
   * caller says rather than waits out, and `'held'` is a page resting while
   * hidden, which gets it when it is back (`heldOrders.ts`).
   *
   * Only that page's streams. Every other listener hears nothing at all —
   * not even that a press happened.
   */
  press(order: PressOrder): boolean | 'held' {
    return this.#order(order.page, { press: order }, 'press')
  }

  /** Hand one page an address an agent asked to have shown. The rule `press` keeps: that page's streams only. */
  address(order: AddressOrder): boolean | 'held' {
    return this.#order(order.page, { address: order }, 'address')
  }

  /** Hand one page an agent's jump. The rule `press` keeps: that page's streams only. */
  jump(order: JumpOrder): boolean | 'held' {
    return this.#order(order.page, { jump: order }, 'jump')
  }

  /** Hand one page a look at a module's frame, or its reload. The rule `press` keeps: that page's streams only. */
  frame(order: FrameOrder): boolean | 'held' {
    return this.#order(order.page, { frame: order }, 'frame')
  }

  #order(to: string, news: News, kind: OrderKind): boolean | 'held' {
    let told = false
    for (const [listener, page] of [...this.#pages]) {
      if (page !== to) continue
      try {
        listener(news)
        told = true
      } catch {
        /* A closed stream; see `#tell`. */
      }
    }
    if (!told && this.#held.hold(to, kind, news)) return 'held'
    return told
  }

  /**
   * Say that a kehikko has changed under somebody.
   *
   * Every listener is told, including the page that is not looking at that
   * kehikko — deciding here which pages care would mean this file knowing what
   * each page has open, which is `open.ts`'s business and is a claim that can be
   * stale. A page that hears about a kehikko it does not have open does
   * nothing, cheaply.
   *
   * A listener that throws does not stop the others. These are writes into
   * sockets and a socket closes whenever a browser feels like it; one dead tab
   * must not swallow the news for a live one.
   */
  woke(kehikko: number): void {
    this.#tell({ kehikko })
  }

  /**
   * Say that a kehikko changed because something other than the person folded
   * or unfolded containers on it, and who. One message, so the page re-reads
   * and signs the fold in the same breath.
   */
  folded(kehikko: number, note: FoldNote): void {
    this.#tell({ kehikko, folded: note })
  }

  /** An agent resized, moved or showed containers (`arrange_modules`): the page re-reads and marks them, with Undo. */
  arranged(kehikko: number, note: ArrangeNote): void {
    this.#tell({ kehikko, arranged: note })
  }

  /**
   * Say that what is registered, or what is answering, is no longer what the
   * pages were last told.
   *
   * Only ever sent because the host FOUND SOMETHING OUT — a module that was
   * answering and is not, or one that was not and now is. Never on a tick that
   * merely elapsed. That restraint is the whole design: a page told on every
   * tick would sweep on every tick, and the interval this exists to avoid would
   * have moved into a different process rather than gone away.
   *
   * `modules`: the reading itself, when the host has just made it (see `News`).
   */
  registryChanged(modules?: unknown): void {
    this.#tell(modules === undefined ? { registry: true } : { registry: true, modules }, this.#moved(null, NEWS_REGISTRY))
  }

  /**
   * Say that what the automatic module updates did or wait for changed: one
   * began, finished or failed, or one now waits to be off screen. Sent by
   * `AutoUpdates` only, never on a tick.
   */
  updatesChanged(): void {
    this.#tell({ updates: true })
  }

  /** Say that an app restart held behind queued work moved: held, let go, or cancelled (`restartHold.ts`). */
  restartChanged(): void {
    this.#tell({ restart: true })
  }

  /** Say that the marks of agents' restarts changed: one was made or ended, or the person took one off. */
  agentRestartsChanged(): void {
    this.#tell({ agentRestarts: true })
  }

  /** Say that an install or update began, changed step or ended. Sent by `JobSteps` only. */
  stepsChanged(): void {
    this.#tell({ steps: true })
  }

  /** Say that the host gave a space its kehikko (`newSpaceKehikko.ts`): the pages read each space's kehikko again. */
  spaceKehikotChanged(): void {
    this.#tell({ spaceKehikot: true })
  }

  /**
   * Say that the list of projects changed under the pages: a project was
   * pointed at the folder it moved to. Sent by the route that did it.
   */
  projectsChanged(): void {
    this.#tell({ projects: true }, this.#moved(null, NEWS_PROJECTS))
  }

  /**
   * Say that a project's `.kehikot/host/epics` has a file in it that it did not have.
   *
   * Sent by whatever wrote the file — the route the page's `+` posts to and
   * the door's `create_epic` both do — and never by watching the directory.
   * A refresh rewrites `.kehikot/host/` under a running host, and a
   * watcher would have the page re-reading its epics on every one of those,
   * which is the tick-driven read this file refuses. What this host wrote,
   * this host says; what something else wrote is read on the next project
   * switch, as before.
   *
   * That is still true of the DROPDOWN. What an epic holds is another matter
   * and is watched — `ContentWatch` in `content.ts` says why, and what it does
   * about the objection above.
   */
  epicsChanged(project: number): void {
    this.#tell({ epics: project }, this.#moved(project, CONTENT_HOST))
  }

  /**
   * Say that a project's dispositions are not what the pages last read.
   *
   * Sent by whatever wrote the file — a module's `disposition.set` relayed
   * through `/host/call`, or the door's `mark_disposition` — and only when the
   * file changed. A hand-edit is read on the next project switch, as epics are.
   */
  dispositionsChanged(project: number): void {
    this.#tell({ dispositions: project })
  }

  /**
   * Say that a project's spaces are not what the pages and modules last read (protocol 2.121.0): a link was made,
   * taken back or kept, or a parent space was switched, stopped or acted. Sent by whatever wrote it (`answers/spaceMap.ts`,
   * the parent spaces). The wire keeps the older name, `map`.
   */
  mapChanged(project: number): void {
    this.#tell({ map: project }, this.#moved(project, 'spaces'))
  }

  /**
   * Say that a project's inbox changed: a module's list was taken, a line was
   * kept, or a person saw, dismissed or forgot something. See `server/inbox/inbox.ts`.
   */
  inboxChanged(project: number, rev: number): void {
    this.#tell({ inbox: project, rev }, this.#moved(project, NEWS_INBOX))
  }

  /**
   * Say that what one of the page's reads is read from moved (#548): sent by the write itself, never on news that
   * may have moved nothing, so an agent's words in the Inbox wake no page to read these again.
   */
  readsChanged(project: number, read: PageRead): void {
    /* The parents' view is the project's orchestration: its runs, queue, budget and switches. */
    this.#tell({ reads: project, read }, read === 'parents' ? this.#moved(project, NEWS_ORCHESTRATION) : undefined)
  }

  /**
   * Say that a project's messages between agent sessions changed: one was sent,
   * or the person cleared them (`server/messages/messageRoutes.ts`). Only that there is
   * something to re-read: never what a message says.
   */
  messagesChanged(project: number): void {
    this.#tell({ messages: project }, this.#moved(project, CONTENT_MESSAGES))
  }

  /**
   * Say that a project's shared tracker reading started a read, or landed one.
   *
   * Sent by the reader itself (`server/trackers/reading.ts`) and only then:
   * a person's "Refresh all", a module's `tracker.refresh`, the project's
   * schedule, or a module asking about a ref nobody had read. The page puts it
   * in `context.tracker`, and every module that `reacts` to `tracker` re-asks.
   */
  trackerChanged(project: number, signal: { at: string | null; refreshing: boolean; changedAt?: string | null }): void {
    /* Only a read that landed AND changed the reading (`changedAt`, protocol 2.185.0) moves the topic. */
    const { at, refreshing, changedAt } = signal
    const moved = !refreshing && (changedAt === undefined || changedAt !== this.#trackerChangedAt.get(project))
    if (!refreshing && changedAt !== undefined) this.#trackerChangedAt.set(project, changedAt)
    this.#tell({ tracker: project, at, refreshing, ...(changedAt !== undefined ? { changedAt } : {}) }, moved ? this.#moved(project, NEWS_TRACKER) : undefined)
  }

  /**
   * Say that the material kept for a project's epics changed: an epic the
   * host wrote, a module's report of its own write, or an edit to the
   * project's `.kehikot/` by something else. See `server/projects/content.ts`. The
   * page puts the list in `context.content`, and every module that `reacts`
   * to `content` re-reads what it shows.
   */
  contentChanged(project: number, changes: ContentChange[]): void {
    const moved = this.news.contentMoved(project, changes)
    this.#tell({ content: project, changes }, moved.length ? Object.fromEntries(moved.map((one) => [one.topic, one.rev])) : undefined)
  }

  /**
   * Protocol 2.179.0: say that a project's notice board moved — a notice posted, kept, declined, ended or out of date.
   * Sent by the board's one writer (`noticesChanged` in `server.ts`).
   */
  noticesChanged(project: number): void {
    this.#tell({ notices: project }, this.#moved(project, NEWS_NOTICES))
  }

  /** Move one topic, and answer what rides on the page's news for it. */
  #moved(project: number | null, topic: string): Topics {
    return { [topic]: this.news.move(project, topic) }
  }

  #tell(news: NewsKind, topics?: Topics): void {
    const told = topics ? { ...news, topics } : news
    for (const listener of [...this.#listeners]) {
      try {
        listener(told)
      } catch {
        /* A closed stream. It will be removed when its own cleanup runs. */
      }
    }
  }

  /** How many streams are open. For tests, and for saying so at startup. */
  get watching(): number {
    return this.#listeners.size
  }
}
