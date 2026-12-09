import { useEffect, useMemo, useRef, useState } from 'react'
import { instanceFor, instanceSpaceOf } from '@/shared/instances.ts'
import type { FilterChoice, ModuleContext, ModuleScope } from 'kehikot-module-protocol'

import { readableBy } from '@/host/context.ts'

import { whileAway, whileFrozen } from '@/host/context.ts'
import { Conversation, type ConversationWatcher } from '@/host/conversation.ts'
import { answeredFor } from '@/shared/division.ts'
import { makeAsk, type CanvasControls } from '@/host/ask.ts'
import { forwarded } from '@/host/forwarded.ts'
import type { EventBus } from '@/host/events.ts'
import type { Presses } from '@/host/presses.ts'
import type { FramedModule } from '@/host/registry.ts'
import { enterFullscreen, leaveFullscreen } from '@/host/surface.ts'
import { framedAddress } from '@/host/theme.ts'
import { whyFramed } from '@/host/addressCheck.ts'
import { addressOnly } from '@/shared/logLine.ts'
import { codedFrame } from '@/shared/moduleAddress.ts'
import { freshFrameCode } from '@/host/frameCode.ts'
import { decide } from '@/host/pageLog.ts'
import { frameScheme, pageAppearance } from '@/shared/appearance.ts'
import { useAppearance } from '@/host/appearanceStore.ts'
import { coveredBy, useRevealed, type Covers, type Reveals } from '@/host/reveal.ts'

/**
 * A module's own page, embedded, and the conversation that goes with it.
 *
 * The frame and the conversation are created together and destroyed together,
 * and that is the whole reason they are one component. A conversation without
 * its frame has nobody to talk to; a frame without its conversation is a page
 * running inside the host that the host has never greeted, which is exactly the
 * state a module cannot recover from on its own.
 *
 * ## Greet on load, every load
 *
 * The greeting goes out on the frame's `load` event and not on mount. A module
 * greeted before its own script has run never hears the greeting, and a host
 * that guessed at a delay long enough to be safe would still lose on a slow
 * machine — the failure is silent on both sides, which is the worst kind. The
 * `load` event is the browser saying the document is there.
 *
 * And on EVERY load, because a frame that navigates or reloads itself has
 * forgotten the conversation. Greeting it again is cheaper than either side
 * wondering which of them is confused.
 */

/**
 * What happened to a frame's document. See `Covers` in `host/standing.ts` for
 * the three it is told; `replaced` is for whoever remembers what the document
 * SAID — the frame is the same and the page inside it is a new one, about to
 * be greeted. It comes before that `loaded`, and before the greeting.
 */
export type DocumentEvent = 'mounted' | 'loaded' | 'unmounted' | 'replaced'

/**
 * A frame's address with a fresh frame code (protocol 2.151.0): asked for as the frame is made
 * (`freshFrameCode`), since a code is good once, for a minute, and so is never taken from a reading
 * of the modules. Null until it comes: the frame has no `src` until then, and is loaded once.
 */
function useCodedAddress(address: string, id: string): string | null {
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    void freshFrameCode(id).then((code) => {
      if (live) setSrc(codedFrame(address, code))
    })
    return () => {
      live = false
    }
  }, [address, id])
  return src
}

/** The page log's line for this frame's address and why (`addressCheck.ts`): origin and path, never the query. */
function useFramedLine(src: string | null, framed: FramedModule): void {
  const framedHow = useRef(framed)
  framedHow.current = framed
  useEffect(() => {
    if (src) decide('frames', `${framedHow.current.id}: framed at ${addressOnly(src)} — ${whyFramed(framedHow.current)}`)
  }, [src])
}

/** The frame's page loaded again from its address, with a fresh code, while `still()` holds. */
function reloadCoded(frame: HTMLIFrameElement, id: string, still: () => boolean): void {
  void freshFrameCode(id).then((code) => {
    const src = frame.getAttribute('src')
    if (src && still()) frame.setAttribute('src', codedFrame(src, code))
  })
}

export function ModuleFrame({
  module: framed,
  context,
  canvas,
  bus,
  presses,
  watcher,
  onDocument,
  state,
  pinned,
  prompt,
  filters,
  scope,
  away = false,
  visible = true,
  reveals = null,
  covers = null,
}: {
  module: FramedModule
  context: ModuleContext
  canvas: CanvasControls
  /**
   * Where events are delivered from, and where this frame signs up to hear
   * them. One bus for the whole canvas; see `host/events.ts`.
   */
  bus: EventBus
  /**
   * Where this frame signs up to be PRESSED, as opposed to told.
   *
   * Joined and left on the conversation's own lifetime, in the same effect as
   * the bus — see the essay on that below, which is about a receiver and a
   * conversation being reachable only together, and applies here word for word.
   * `presses.ts` has why a destructive message travels this way at all rather
   * than as a prop that changes.
   */
  presses: Presses
  watcher: ConversationWatcher
  /**
   * Told when this frame's document is mounted, every time it finishes
   * loading, and when it goes — which is what puts the host's cover back up
   * over a page that is not ready. The frame cannot see a navigation begin
   * (the document is on another origin), so `loaded` is the earliest it knows.
   */
  onDocument?: (id: string, event: DocumentEvent) => void
  /**
   * Whatever the host is keeping for this module, or null when it keeps
   * nothing. Handed straight into the greeting and never read here.
   */
  state: string | null
  /** Whether this container is pinned. See the context effect below. */
  pinned: boolean
  /** What this kehikko says to this module, composed by the host. */
  prompt: string | null
  /**
   * Which filter values are chosen for this container, group id to option id.
   *
   * Per container like the pin, and merged into the context here for the same
   * reason: a module's page is loaded once and shown on whichever canvas asks
   * for it, so anything that differs between two places the same module appears
   * has to ride on the channel the host re-sends when the canvas moves.
   */
  filters: FilterChoice
  /**
   * What this container is told in `context.scope` (protocol 2.29.0): per
   * container, like the pin and the filters, because two containers of one
   * module can be at two scopes. Absent: the canvas's own. See `scopeToTell`.
   */
  scope?: ModuleScope
  /**
   * Its module is not on the open kehikko: the page is kept, hidden, and is
   * not told the open kehikko's context — see `whileAway`. Coming back sends
   * the context as it is then.
   */
  away?: boolean
  /**
   * Whether the person can see this page now: on the open kehikko, in a
   * container that is not folded, and drawn. Told to the page (`kehikot.visible`,
   * protocol 2.45.0), which cannot see a CSS hide from inside its frame.
   */
  visible?: boolean
  /** Focus mode's reveal, or `null` outside focus mode. Read only for a module with `covers`. */
  reveals?: Reveals | null
  /**
   * Which of its container's rows reveal over this page, for a module that says
   * `reveal: 'over'`; `null` for one that is pushed. See `host/reveal.ts`.
   */
  covers?: Covers | null
}) {
  const frameRef = useRef<HTMLIFrameElement>(null)
  const conversationRef = useRef<Conversation | null>(null)
  /* What focus mode's rows cover of this page now; see the effect that tells it, below. */
  const coveredRef = useRef({ top: 0, bottom: 0 })
  /* Whether the page is on screen now; see the effect that tells it, below. */
  const visibleRef = useRef(visible)
  visibleRef.current = visible

  /* Held in refs and read inside the effects rather than listed as
     dependencies. The conversation must survive a re-render caused by the
     context changing — tearing it down and rebuilding it would reload the
     module's page every time the person changed the subject, throwing away
     whatever they had typed in it. */
  /* The pin travels with the context, because to a module it IS part of the
     context: it says whether what it has just been told is the last it will
     hear. Merged here rather than upstream because the pin is per container and the
     context is one object shared by every frame on the canvas.

     Memoised, and that is not a performance nicety. This object is the
     dependency of the effect that POSTS the context, so a fresh one per render
     is a `kehikot.context` per render — measured at seventeen identical
     broadcasts to three modules during one startup. Nothing looked wrong,
     because every module already ignores a context that tells it nothing new;
     it was still the host saying the same thing seventeen times, and the first
     module to react to context ARRIVING rather than to context CHANGING would
     have inherited a bug that looked like its own. */
  /* Compared by content rather than by identity, because the caller builds a
     fresh record on every render out of the stored choice and the live offer.
     A new object each time would be a `kehikot.context` each time — the
     seventeen-identical-broadcasts problem this memo exists to prevent, in a
     new field. */
  const filtersKey = JSON.stringify(filters)
  /* And the parts, cut to what THIS module can read. The host lists up to
     `LIMITS.PARTS` (128 since protocol 1.2.0); a module built with a package
     before that parses the context with a schema that stops at 32 and drops
     the WHOLE message past it — no epic, no project, no greeting. `readableBy`
     (`partsFor`) is the protocol's answer, by the version in the module's own manifest:
     every picked part kept, the rest in order, up to what it can take; an
     unknown build is treated as an old one. Per frame, like the pin, because
     the context is one object shared by every frame and the builds differ. */
  const builtWith = framed.build?.protocol ?? null
  /* Protocol 2.82.0: whether the container draws its card behind the page, so the page leaves its own
     surface off when it does not (the protocol's client does that). Per frame, like the theme it rides
     with: a pinned or away frame is still told it (`whileFrozen`, `whileAway`). */
  const background = useAppearance().background
  const told: ModuleContext = useMemo(
    () => ({
      ...readableBy(context, builtWith),
      appearance: pageAppearance(background),
      pinned,
      prompt,
      filters: JSON.parse(filtersKey) as FilterChoice,
      ...(scope ? { scope } : {}),
      /* Protocol 2.51.0: what the module kept for THIS container, carried on
         every context so its page has the other kehikko's when the person
         moves. The same string the greeting carries; the page never reads it. */
      kept: state,
      /* Protocol 2.133.0: the instance this frame is — its module in the space the page shows. What it
         keeps is filed under it, so a kehikko swap in the space shows the same. */
      instance: instanceFor(instanceSpaceOf(context), framed.id),
    }),
    [context, builtWith, background, pinned, prompt, filtersKey, scope, state, framed.id],
  )

  const contextRef = useRef(told)
  contextRef.current = told
  const awayRef = useRef(away)
  awayRef.current = away
  /* Same reason as the context, and the timing matters more here: the kept
     state arrives with the registry sweep, which can land either side of the
     frame's load. A module greeted with `null` because the sweep had not
     returned yet would draw its defaults and never be told otherwise. */
  const stateRef = useRef(state)
  stateRef.current = state
  const watcherRef = useRef(watcher)
  watcherRef.current = watcher
  const canvasRef = useRef(canvas)
  canvasRef.current = canvas
  const onDocumentRef = useRef(onDocument)
  onDocumentRef.current = onDocument
  /* What this module says it consumes, read through a ref for the same reason
     as everything else here: a manifest re-read that changed the array identity
     must not tear down the conversation and reload the page. The bus reads it
     on every emit rather than holding a copy, so a module whose manifest
     changed under a running frame is heard about the moment the sweep lands. */
  const opensRef = useRef<readonly string[]>(framed.opens ?? [])
  opensRef.current = framed.opens ?? []
  const consumesRef = useRef(framed.extensions.consumes)
  consumesRef.current = framed.extensions.consumes

  /*
   * A module that asked for storage gets its own origin back, and is therefore
   * addressable by it. One that did not runs opaque, has no origin string, and
   * is addressed by its window alone — see the essay in `conversation.ts`.
   *
   * `declares.storage` is the one field in a manifest that changes what this
   * host does, and it still decides nothing: the host chooses whether to hand
   * an origin back, and a host that always refused would be a conforming host.
   * This one honours it, because the alternative is a module whose own
   * localStorage is empty for a reason it can never discover.
   */
  const wantsOrigin = framed.declares.storage
  /* Read through a ref, like the canvas: a manifest re-read with another list
     must not tear the conversation down. */
  const usesRef = useRef(framed.declares.uses)
  usesRef.current = framed.declares.uses
  const origin = wantsOrigin ? new URL(framed.entry).origin : null

  useEffect(() => {
    const frame = frameRef.current
    if (!frame) return

    const conversation = new Conversation(
      frame,
      framed.id,
      origin,
      /* Every control the canvas has, read through the ref at each call (`host/forwarded.ts`): a
         control left off a list here was answered as absent — "This canvas shows nothing large." */
      makeAsk(framed.id, forwarded(canvasRef, {
        /* The kehikko THIS frame was last told it is on, pinned or not (protocol 2.51.0). */
        kehikko: () => contextRef.current.kehikko?.id ?? null,
        /* The instance THIS frame was last told it is, pinned or not (protocol 2.133.0). */
        instance: () => contextRef.current.instance?.key ?? null,
        /* Where this frame stands, pinned or not, for a call of another module's service (protocol 2.116.0):
           what its page was last sent, which a pin holds still. */
        stands: () => {
          const sent = sentContext.current ?? contextRef.current
          return {
            pinned: sentPinned.current === true,
            projectId: sent.projectId ?? null,
            epic: sent.epic ?? null,
            parts: (sent.parts ?? []).filter((part) => part.picked).map((part) => part.id),
            ...(sent.space ? { space: sent.space.path.map((one) => one.id) } : {}),
          }
        },
        /* Where this frame stands, for the by-line of the person's message (protocol 2.50.0). */
        place: () => {
          const told = contextRef.current
          return {
            epic: told.epic ?? null,
            parts: (told.parts ?? []).filter((part) => part.picked).map((part) => part.id),
            kehikko: told.kehikko?.key ?? null,
          }
        },
      }),
      /* Held to what the manifest asks for, as the registry last read it. */
      (capability) => usesRef.current.includes(capability)),
      {
        ready: (p, build, hold) => watcherRef.current.ready(p, build, hold),
        drawn: () => watcherRef.current.drawn?.(),
        silent: (line, more) => {
          decide('quiet', `${framed.id} reported silent: ${line}`)
          watcherRef.current.silent(line, more)
        },
        fault: (line) => watcherRef.current.fault(line),
        height: (px) => watcherRef.current.height(px),
        /* Straight through to the canvas, which is the only thing that can
           draw it. Read via the ref like every other handler here, so a
           re-render cannot tear down the conversation. */
        filters: (groups) => watcherRef.current.filters(groups),
        /* Straight through like the filter offer. What the label counts is the
           module's, and what to draw for it is the canvas's. */
        clearable: (label) => watcherRef.current.clearable(label),
        /* And the third offer. `at` in particular passes through untouched and
           is never checked against anything this host knows: it is the module's
           statement about its own data, and the one fact in this conversation a
           host would otherwise be tempted to infer from when it last asked. */
        refreshable: (state) => watcherRef.current.refreshable(state),
        /* The module's menus, as declared. Held by the canvas; see
           `shared/header.ts`. */
        header: (items) => watcherRef.current.header(items),
        footer: (items) => watcherRef.current.footer?.(items),
        pointer: (phase, at) => watcherRef.current.pointer?.(phase, at),
        /* The page again, from the same address: setting `src` navigates even
           when it is unchanged, and the new document is greeted on its `load`.
           With a fresh frame code: the one it was opened with is used. */
        retry: () => {
          decide('quiet', `${framed.id}: its page did not answer; loading it again once before it is called silent`)
          reloadCoded(frame, framed.id, () => conversationRef.current === conversation)
        },
        /* The page is from an address the module left (`moved`): the canvas reads the modules
           again, and a new entry is a new frame (`Frames.tsx` keys on it). */
        behind: () => {
          decide('frames', `${framed.id}: its page is from an address the module left; reading the modules again to follow it`)
          watcherRef.current.behind?.()
        },
        findResult: (result) => watcherRef.current.findResult?.(result),
        findOpen: (open) => watcherRef.current.findOpen?.(open),
      },
      { name: framed.name, entry: framed.entry },
    )
    conversationRef.current = conversation
    /* A new conversation for this frame starts from what the rows cover now. */
    conversation.sendCovered(coveredRef.current)
    conversation.sendVisible(visibleRef.current)

    /* One listener for this frame. The window receives messages from every
       frame on the page and from anything else with a handle on it; the
       conversation's own `receive` does the filtering, starting with the frame
       handle, and answers whether it took the message. */
    const onMessage = (event: MessageEvent) => {
      conversation.receive(event)
    }
    window.addEventListener('message', onMessage)

    /* A second `load` in the same frame is a page that reloaded or navigated
       itself: a new document, which has said nothing. Whoever holds what the
       old one said is told BEFORE the greeting, so that the greeting does not
       hand the new page its predecessor's passage as though a neighbour were
       pointing there. The canvas forgets synchronously (`onDocument` in
       `App.tsx`), which is what makes `contextRef` current on the next line. */
    let loads = 0
    const onLoad = () => {
      /* A frame still waiting for its code has no address: its blank document is nobody's to greet. */
      if (!frame.getAttribute('src')) return
      if (loads++ > 0) onDocumentRef.current?.(framed.id, 'replaced')
      /* What this host will answer for THIS module, from the manifest it last
         read. A manifest not read gives `null`: unknown, never a wrong list. */
      const uses = usesRef.current
      /* A page that reloads while its kehikko is not open is greeted with
         what it was last told there, not with the open kehikko's context. */
      const greeting = awayRef.current && sentContext.current ? sentContext.current : contextRef.current
      conversation.greet(greeting, stateRef.current, Array.isArray(uses) ? answeredFor(uses) : null)
      onDocumentRef.current?.(framed.id, 'loaded')
    }
    frame.addEventListener('load', onLoad)
    onDocumentRef.current?.(framed.id, 'mounted')

    /*
     * Signed up for events for as long as this conversation exists, and on the
     * SAME lifetime as the conversation rather than in an effect of its own.
     *
     * The two must be created and destroyed together for the reason the whole
     * component exists: a receiver registered without a live conversation is an
     * entry in the bus posting into a window that has gone, and a conversation
     * without a receiver is a module the host greeted and then never delivered
     * anything to. Splitting them into two effects made both states reachable
     * for one render, which is long enough for an event to be lost.
     *
     * Joining regardless of whether this container is on the OPEN canvas is
     * deliberate. Its page is loaded, its conversation is live, and the event
     * says which kehikko it happened on — so a module on another canvas can
     * still record it and decide for itself whether it is near or far. Hiding
     * it here would turn the module's filter into the host's rule.
     */
    bus.join(framed.id, {
      get consumes() {
        return consumesRef.current
      },
      send: (event) => conversation.sendEvent(event),
    })

    /* And the register of frames a header control can press, on exactly the
       same lifetime and in exactly the same effect, for exactly the reason
       above. A frame registered as pressable without a live conversation is a
       delete button posting into a window that has gone. */
    presses.join(framed.id, {
      clear: () => conversation.sendClear(),
      /* The refresh press, and the refresh TICK, arrive the same way. A timer
         holding a `Pressable` would be a timer posting into a window that has
         gone; looking the frame up at the moment it fires is what makes a
         container that was removed simply stop refreshing. */
      refresh: () => conversation.sendRefresh(),
      /* And a walk, which is a press with an answer. See `Pressable.walk`. */
      walk: (target) => conversation.goto(target),
      /* And one item of the module's own header. See `Pressable.item`. */
      item: (press) => conversation.press(press.item, press.value, press.place === 'footer' ? 'footer' : undefined, press.carried, press.text),
      /* And an Inbox item of its own that the person opened, once the host came to its place. */
      opened: (item, land) => conversation.sendOpened(item, land),
      /* And the person's Inbox changed, or they asked for the next thing (protocol 2.79.0). */
      inbox: (signal) => conversation.sendInbox(signal),
      /* And a search for the find bar over its container (protocol 2.69.0, `host/find.ts`). */
      find: (ask) => conversation.sendFind(ask),
      /* And a file another module's page let go over this frame (protocol 2.94.0, `host/drops.ts`). */
      dropFrame: {
        element: frame,
        box: () => {
          const rect = frame.getBoundingClientRect()
          return rect.width > 0 && rect.height > 0 ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height } : null
        },
        get opensFiles() {
          return opensRef.current.includes('file')
        },
        drop: (file, at) => conversation.sendDrop(file, at),
      },
      /* And the keyboard, after a press that closed its menu. The frame's
         window, which a parent may focus whatever origin is in it; the
         element is the fallback for a frame whose window is not there yet. */
      /* Full screen is the FRAME element's, requested from the click handler of
         a run that says `surface: 'fullscreen'` — see `host/surface.ts`. */
      fullscreen: () => enterFullscreen(frame),
      leaveFullscreen: () => leaveFullscreen(frame),
      focus: () => {
        const window = frame.contentWindow
        if (window) window.focus()
        else frame.focus()
      },
    })

    return () => {
      presses.leave(framed.id)
      bus.leave(framed.id)
      frame.removeEventListener('load', onLoad)
      window.removeEventListener('message', onMessage)
      conversation.close()
      conversationRef.current = null
      onDocumentRef.current?.(framed.id, 'unmounted')
    }
  }, [framed.id, framed.name, framed.entry, origin, bus, presses])

  /**
   * Context, re-sent whenever it changes — unless this container is pinned.
   *
   * `sendContext` is a no-op before the greeting, so a change arriving while the
   * page is still loading is dropped here and carried in the greeting instead,
   * which is why `hello` carries the context at all.
   *
   * ## The pin, and the one message that still goes out after it
   *
   * A pinned container keeps what it was last told and hears nothing more about this
   * canvas. That is the whole feature: two containers on two epics, side by side.
   *
   * But the pin itself is sent, in both directions, and that is not a
   * contradiction. The message announcing the freeze is the last one through and
   * the message lifting it is the first — because a module that was pinned and
   * never told would go on describing itself as showing the open epic while
   * showing a remembered one, with no way to tell a person's pin from the canvas
   * not having moved. That is precisely why this host refused to pin at all
   * until the protocol grew a word for it; see `pinned` in the protocol's
   * `wire.ts`.
   *
   * So: while pinned, send only when the pin itself changed. The ref remembers
   * what was last SENT rather than what is current, which is the distinction
   * that makes "the transition, and only the transition" expressible.
   *
   * ## And the theme, which is not part of what was pinned
   *
   * A pin freezes the SUBJECT: the epic, the project, the passage, the
   * selection — what this container is about. It was implemented as freezing the
   * whole context, which also froze the one field in there that is not about
   * anything: `theme`.
   *
   * What that cost was reported as two modules having no light mode. Somebody
   * switched the host from dark to light and the pinned containers stayed dark,
   * for as long as they stayed pinned — which is forever, since a pin is what
   * you press on the containers you want held still. Nothing errored, and the
   * two modules involved were the two the person happened to have pinned, so it
   * read as a fault in them. Both were checked first, and both apply the theme
   * correctly; they had simply never been told.
   *
   * The theme is not a fact about this canvas. It is how the page is being
   * drawn, and a pinned container is still on the same screen as everything
   * else. A person who makes the room light and is left with one dark rectangle
   * in it has not been shown a frozen subject; they have been shown a bug.
   *
   * So a pinned container is sent its OWN last context with the current theme
   * substituted, rather than the live one. That is the distinction the pin is
   * for, kept exactly: every field the pin froze stays frozen, and the field it
   * never had any business freezing gets through.
   */
  const sentPinned = useRef<boolean | null>(null)
  /* What went out last, so a pinned container can be re-sent ITS context rather
     than the canvas's. Not `told`, which is where the canvas has moved on to. */
  const sentContext = useRef<ModuleContext | null>(null)

  useEffect(() => {
    /* On another kehikko: what it was told on its own stays, but for the theme. */
    if (away) {
      const relit = whileAway(sentContext.current, told)
      if (!relit) return
      sentContext.current = relit
      conversationRef.current?.sendContext(relit)
      return
    }

    const froze = sentPinned.current !== pinned
    sentPinned.current = pinned

    if (!pinned || froze) {
      sentContext.current = told
      conversationRef.current?.sendContext(told)
      return
    }

    /* Pinned, and not the transition. What may pass is decided in one place and
       tested there; see `whileFrozen`. */
    const relit = whileFrozen(sentContext.current, told)
    if (!relit) return
    sentContext.current = relit
    conversationRef.current?.sendContext(relit)
  }, [told, pinned, away])

  /*
   * What focus mode's rows cover of this page, for a module that says
   * `reveal: 'over'` (protocol 2.42.0). Its frame is never resized by a
   * reveal — the rows are drawn over it — so this is how it learns to move its
   * last line out from under them. Subscribed per container, so a hover
   * re-renders this frame alone; the conversation keeps the latest and tells
   * the page only what changed, and again after a greeting. See `host/reveal.ts`.
   */
  const revealed = useRevealed(covers ? reveals : null, framed.id, covers?.by ?? 'hover')
  const coveredTop = coveredBy(covers, revealed).top
  const coveredBottom = coveredBy(covers, revealed).bottom
  coveredRef.current = { top: coveredTop, bottom: coveredBottom }
  useEffect(() => {
    conversationRef.current?.sendCovered({ top: coveredTop, bottom: coveredBottom })
  }, [coveredTop, coveredBottom])

  /*
   * Whether the page is on screen (protocol 2.45.0). A page hidden on a
   * kehikko the person left keeps running, and a module that counts what the
   * person saw from what its page shows must not count it there. The
   * conversation tells only a change, and once after every greeting.
   */
  useEffect(() => {
    conversationRef.current?.sendVisible(visible)
  }, [visible])

  /*
   * The frame's address: the entry, with the theme the host is drawing in NOW
   * so the module's first paint is in it — see `framedAddress`.
   *
   * Decided when the address is first needed and again only if the entry
   * itself changes, which is a different document anyway. The theme and the
   * build are read through refs and are NOT dependencies: a new `src` reloads
   * the module, and a person switching theme has not asked for every module on
   * the canvas to lose what it was showing. The switch reaches the page in
   * `kehikot.context`, as it always has.
   *
   * The frame code (protocol 2.151.0) is asked for as the frame is made
   * (`freshFrameCode`), and again on each retry: a code is good once, for a
   * minute, so it is never taken from a reading of the modules. Until it comes
   * the frame has no `src` (and `onLoad` greets nothing), so the module's page
   * is loaded once, with its code.
   */
  const themeRef = useRef(context.theme)
  themeRef.current = context.theme
  const plumbedRef = useRef(!!framed.build)
  plumbedRef.current = !!framed.build
  const address = useMemo(() => framedAddress(framed.entry, themeRef.current, plumbedRef.current), [framed.entry])
  const src = useCodedAddress(address, framed.id)
  useFramedLine(src, framed)

  return (
    <iframe
      ref={frameRef}
      title={framed.name}
      src={src ?? undefined}
      /*
       * The theme's own card colour behind the document, never white.
       *
       * A module's document is empty until its script has run, and an empty
       * document has the default `color-scheme`, light. A frame whose own
       * scheme differs from its document's is given an OPAQUE canvas by the
       * browser — so under the dark theme (`color-scheme: dark` on the page)
       * every reload of a module was a white rectangle for some tens of
       * milliseconds, whatever was behind it. Saying `light` here matches the
       * empty document, the canvas stays transparent, and what shows is this
       * element's background. A module that then declares its own dark scheme
       * paints its own dark canvas. Measured in WebKit: 50 ms of #ffffff
       * before, the card colour after, and the module's first paint unchanged.
       *
       * With the container's background off (Settings › Appearance) the frame
       * says the theme's scheme instead, the same one the page puts on its
       * `<html>` (protocol 2.82.0), so the browser gives it no backdrop and the
       * canvas shows through; the frame's own background is cleared in
       * `index.css`. `frameScheme` decides.
       */
      className="bg-card h-full w-full border-0"
      style={{ colorScheme: frameScheme(background, context.theme === 'dark' ? 'dark' : 'light') }}
      allowTransparency
      /*
       * `allow-scripts` because a module is a program. `allow-forms` and
       * `allow-popups` because a module is a program somebody chose to run and
       * refusing those would break ordinary pages for no gain — there is no
       * untrusted publisher here; everything on this canvas belongs to the same
       * person.
       *
       * `allow-same-origin` only when the manifest declared storage. Without it
       * the document is on an opaque origin: it cannot reach its own cookies or
       * localStorage, and — the part that matters to the host — it has no
       * origin string, so the wire is addressed by window handle. With it, the
       * module gets its storage back and an origin the host can check as a
       * second condition.
       *
       * ## No `allow-modals`, and it costs a module author an afternoon
       *
       * `alert`, `confirm` and `prompt` are absent, deliberately. They block the
       * whole browser — not the container, the browser — so one module could freeze
       * a canvas holding five other people's programs, and a host that let a
       * container do that would not be a host.
       *
       * The reason it is written down here is the FAILURE MODE. A blocked
       * `confirm()` does not throw and does not warn: it returns `false`, which
       * is the same value a person clicking Cancel produces. The checklist
       * module guarded withdrawing an agreement behind one, and the button
       * simply did nothing, forever, with nothing in the console — a bug that
       * looks entirely like the module's own and is found only by measuring.
       *
       * A module wanting to confirm something builds it in its own page: a
       * two-press arm, an inline are-you-sure. Those are better anyway, since
       * they can say what will happen in the module's own words rather than in
       * a browser chrome dialog. And anything that must be BIGGER than a container
       * belongs to the host — see `Prompts.tsx`.
       */
      sandbox={
        wantsOrigin
          ? 'allow-scripts allow-forms allow-popups allow-same-origin'
          : 'allow-scripts allow-forms allow-popups'
      }
      /**
       * The one permission this host delegates, and why it has to be said here.
       *
       * `clipboard-write` has a default allowlist of `self`, which means the
       * page and same-origin frames. Every module is on its own port, so every
       * module frame is CROSS-origin, so `navigator.clipboard.writeText` in a
       * module resolves to a permission failure — not an exception a person
       * would see, just a promise that rejects while the menu item they pressed
       * appears to have worked. That is the silent-failure shape this workspace
       * keeps finding, and it is one attribute away.
       *
       * Granted rather than refused because writing is not reading. There is no
       * `clipboard-read` here and there should not be: reading the clipboard
       * would let a module see whatever a person last copied anywhere on their
       * machine, which is a genuine secret and none of a module's business.
       * Writing needs a user gesture, cannot observe anything, and its worst
       * outcome is a clipboard holding something the person did not want —
       * annoying, and recoverable by copying again.
       *
       * It is here rather than per-module because a permission a module could
       * ask for would be a permission every module asks for, and the person
       * approving them would learn to press yes without reading. A module that
       * does not copy anything is not harmed by being able to.
       *
       * `fullscreen` for the same reason and with the same shape of harm: a
       * slide deck presents by taking the screen, it takes a press to ask for,
       * and Escape gives the screen back. A frame without it is told no by the
       * browser and has no way to say why.
       */
      allow="clipboard-write; fullscreen"
      referrerPolicy="no-referrer"
    />
  )
}
