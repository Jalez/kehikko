import { clampHeight, MESSAGE, type FileDrag, type FilterGroup, type FooterItem, type HeaderItem, type ModuleMessage, type PagePoint } from 'kehikot-module-protocol'

/*
 * What a module's page says that the host only hands on to the canvas, as parsed: its height, the pointer, a find, a
 * drag, and what it offers the container's chrome. Out of `conversation.ts`, which judges a message and acts on the
 * rest; the canvas's side of it is `CanvasHands`, which `ConversationWatcher` extends.
 */

/** The canvas's hands for what a page says of itself and offers its container. */
export interface CanvasHands {
  height(px: number): void
  /**
   * What this module says it can be narrowed by, right now.
   *
   * The whole offer every time, replacing whatever was last said — including an
   * empty one, which is a module WITHDRAWING the control rather than a module
   * saying nothing. A merge could never take a group away, so a module that
   * stopped offering something would leave a control behind that a person could
   * press and nothing would answer.
   *
   * Reported like `height` rather than answered like a request, because it is
   * the same kind of thing: a module saying something about itself that the
   * host may act on, with no reply and nothing waiting on it.
   */
  filters(groups: FilterGroup[]): void
  /**
   * What this module says can be cleared of what it is showing, right now.
   *
   * A label in the module's own words, or `null` — which is a module saying
   * there is nothing on screen to clear, and is the reason the host takes the
   * control away rather than leaving a button that deletes nothing. Reported
   * like `filters` and `height`, with no reply and nothing waiting on it.
   *
   * The host never learns what is behind the label and never asks. See
   * `sendClear` for the other half.
   */
  clearable(label: string | null): void
  /**
   * What this module says about being refreshed: whether it can be, when it
   * last was, and whether it is reading right now.
   *
   * Reported like `filters` and `clearable`, with no reply and nothing waiting
   * on it. The middle field is the one that could not have come from anywhere
   * else: this host knows when it ASKED, and when it asked is not when the data
   * is from — the module may have answered out of a cache, the read may have
   * failed over a reading it is still showing, or it may have refreshed itself
   * for a reason nothing here can see. A freshness line that can be wrong is
   * worse than no freshness line, so the host prints what it was told and never
   * a guess of its own.
   *
   * `null` for `at` is a real answer meaning "I cannot say", and it is not the
   * same as `can: false`, which is the withdrawal. See `sendRefresh` for the
   * other half.
   */
  refreshable(state: { can: boolean; at: string | null; busy: boolean }): void
  /**
   * What this module declares for its container's menus, right now
   * (`kehikot.header`, protocol 1.1.0): its view switches, toggles, jumps and
   * runs.
   *
   * The whole list every time, replacing the last — `[]` takes the module's
   * menus away — and the module owns all the state in it: which option a
   * switch is on, whether a run is busy. The host holds the latest and
   * remembers nothing else. Reported like `filters`, with no reply.
   */
  header(items: HeaderItem[]): void
  /**
   * What this module declares for its container's footer, right now
   * (`kehikot.footer`, protocol 2.38.0): status text, meters, and the
   * header's kinds of item. Whole, replacing the last, like `header`; `[]`
   * takes the footer away.
   */
  footer?(items: FooterItem[]): void
  /**
   * The person pressed, or let go, inside this module's page
   * (`kehikot.pointer`, protocol 2.49.0): `at` is the page's own clock, for
   * the length of a press. How a container's rows are revealed on a click or
   * a held press inside its page (`shared/rows.ts`).
   */
  pointer?(phase: 'down' | 'up' | 'cancel', at: number): void
  /**
   * What a search came to (`kehikot.find.result`, protocol 2.69.0): the count,
   * or `unsupported`, for the `kehikot.find` whose id it carries. See `host/find.ts`.
   */
  findResult?(result: { id: string; total: number; current: number; unsupported: boolean }): void
  /**
   * The person pressed ⌘F (or ⌘G, `step`) inside this module's page
   * (`kehikot.find.open`, protocol 2.69.0): open the find bar for its container.
   */
  findOpen?(open: { query?: string; step?: 'next' | 'prev' }): void
  /**
   * The page is dragging a file of the project, or let go of it (`kehikot.drag`, protocol 2.94.0):
   * where, in its own coordinates, and whether anything took it. See `host/drops.ts`.
   */
  drag?(drag: { phase: 'start' | 'end'; file: FileDrag; at?: PagePoint; dropped: boolean }): void
}

/** What the page says of itself — its height, the pointer, a find, a drag — handed on to the canvas as parsed. */
export function handOn(watcher: CanvasHands, message: ModuleMessage): boolean {
  switch (message.type) {
  case MESSAGE.RESIZE: {
    /* The host runs its own copy of the arithmetic over the raw value, which
       is what the protocol package says to do and why `clampHeight` is
       offered as a prediction rather than as the check. The schema has
       already refused a non-finite height; the clamp is what keeps a module
       from being two pixels tall or taller than the screen. */
    watcher.height(clampHeight(message.height))
    return true
  }
  case MESSAGE.POINTER: {
    watcher.pointer?.(message.phase, message.at)
    return true
  }
  case MESSAGE.FIND_RESULT: {
    /* Handed on as parsed: the schema has held `current` inside `total`. Which search it answers is
       the bar's to judge, by the id (`host/find.ts`). */
    watcher.findResult?.({ id: message.id, total: message.total, current: message.current, unsupported: message.unsupported })
    return true
  }
  case MESSAGE.DRAG: {
    /* Handed on as parsed: the schema has kept the path inside the project and the point bounded.
       Where it lands is `host/drops.ts`'s to judge, from where the frames are. */
    watcher.drag?.({ phase: message.phase, file: message.file, ...(message.at ? { at: message.at } : {}), dropped: message.dropped })
    return true
  }
  case MESSAGE.FIND_OPEN: {
    watcher.findOpen?.({ ...(message.query ? { query: message.query } : {}), ...(message.step ? { step: message.step } : {}) })
    return true
  }
  default:
    return handOnOffer(watcher, message)
  }
}

/** What the page offers the container's chrome — filters, clearing, refreshing, its header and footer — handed on as parsed. */
export function handOnOffer(watcher: CanvasHands, message: ModuleMessage): boolean {
  switch (message.type) {
  case MESSAGE.FILTERS: {
    /* Handed on exactly as parsed, and nothing here looks inside it. The
       schema has already bounded every string, refused the three ids that are
       not really keys, and checked that each group's fallback names one of
       its own options — which is all the host is entitled to know about
       somebody else's vocabulary. What to DRAW is the canvas's business and
       what any of it MEANS is the module's; see `shared/filters.ts`. */
    watcher.filters(message.groups)
    return true
  }
  case MESSAGE.CLEARABLE: {
    /* Handed on exactly as parsed, like the filter offer, and for the same
       reason: the schema has bounded the one string in it and there is
       nothing else here the host is entitled to know. What the label counts,
       and what pressing the control would destroy, are the module's. */
    watcher.clearable(message.label)
    return true
  }
  case MESSAGE.REFRESHABLE: {
    /* Handed on exactly as parsed, like the two offers above it. The schema
       has already checked that `at` is a real instant with an offset, which
       is the only thing the host is entitled to insist on: it is going to
       format that into a sentence a person reads beside a list, and it can
       only do that from an instant. What the reading contains, where it came
       from and whether it was worth making are the module's. */
    watcher.refreshable({ can: message.can, at: message.at, busy: message.busy })
    return true
  }
  case MESSAGE.HEADER: {
    /* Handed on exactly as parsed, like the offers above. The schema has
       bounded every string, refused duplicate ids and a switch whose value
       is not one of its options; what any item DOES is the module's. */
    watcher.header(message.items)
    return true
  }
  case MESSAGE.FOOTER: {
    /* As the header: handed on as parsed. Text and meters only say
       something; what a pressable item does is the module's. */
    watcher.footer?.(message.items)
    return true
  }
  default:
    return true
  }
}
